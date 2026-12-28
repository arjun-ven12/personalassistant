import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import { EngineeringTransportRequestSchema, type EngineeringTransportRequest, type AllowedWorkspace, type ReadOnlyExecutionRequest } from "@alexa-control/shared";
import { companyScope } from "../companies/scope.js";
import type { CompanyService } from "../companies/service.js";
import { ApiSecurityError } from "../identity/errors.js";
import type { IdentityStore } from "../identity/store.js";
import type { StoredDevice } from "../identity/types.js";
import type { RegistryService } from "../governance/registry-service.js";
import type { CommercialAccessBoundary } from "./access-boundary.js";

const proCapabilities = new Set<EngineeringTransportRequest["capability"]>([
  "repository.initialize_project", "repository.inspect", "repository.search", "repository.file_read",
  "repository.file_create", "repository.file_patch", "repository.git_status", "repository.git_diff",
  "repository.integration_diff", "repository.worktree_create", "repository.worktree_inspect",
  "repository.run_command", "repository.install_dependencies", "repository.dev_server_start",
  "repository.dev_server_status", "repository.dev_server_stop", "repository.dev_server_restart",
  "repository.prepare_commit", "repository.integrate_commit", "repository.resolve_additive_docs_conflict",
]);

const denied = () => new ApiSecurityError(403, "ENGINEERING_SCOPE_DENIED", "A dedicated development root and approved Mac are required.");

export class CommercialEngineering {
  constructor(private readonly boundary: CommercialAccessBoundary,
    private readonly identity: IdentityStore, private readonly registry: RegistryService, private readonly companies: CompanyService) {}

  private async root(ownerId: string, create = false) {
    const home = this.boundary.engineeringHome;
    if (!home || !/^[a-f0-9-]{36}$/i.test(ownerId) || await realpath(home) !== home) throw denied();
    const base = await lstat(home);
    if (!base.isDirectory() || (base.mode & 0o077) || base.uid !== process.getuid?.()) throw denied();
    const rootPath = join(home, ownerId);
    const id = `customer-root-${ownerId}`;
    if (create) {
      await mkdir(rootPath, {mode: 0o700}).catch((error: unknown) => {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
      });
    }
    const folder = await lstat(rootPath);
    if (!folder.isDirectory() || folder.uid !== base.uid || (folder.mode & 0o077) || await realpath(rootPath) !== rootPath) throw denied();
    const current = (await this.registry.listWorkspaces(ownerId)).find(item => item.id === id);
    const root = current ?? (create ? await this.registry.createWorkspace(ownerId, {
      id, rootPath, displayName: "Local development", enabled: true, blockedPatterns: [],
      allowedScripts: [], permissions: {read:true, write:true, createFile:true, modifyFile:true,
        moveFile:false, deleteFile:false, runScripts:true},
      gitPermissions: {status:true, diff:true, createBranch:true, commit:true, push:false},
    }) : undefined);
    if (!root?.enabled || root.rootPath !== rootPath || root.gitPermissions.push) throw denied();
    return root;
  }

  async prepareDevice(ownerId: string, deviceId: string) {
    if (!await this.boundary.engineeringAccess(ownerId)) return;
    const devices = await this.identity.listDevices(ownerId);
    if (!devices.some(d => d.id === deviceId && d.deviceType === "MAC_AGENT" && d.trustStatus === "PENDING") ||
      devices.some(d => d.trustStatus === "TRUSTED")) throw denied();
    await this.root(ownerId, true);
  }

  async checkDevice(ownerId: string, deviceId?: string) {
    const devices = (await this.identity.listDevices(ownerId)).filter(item => item.trustStatus === "TRUSTED");
    const device = devices[0];
    if (devices.length !== 1 || !device || device.deviceType !== "MAC_AGENT" ||
      (deviceId && device.id !== deviceId)) throw denied();
    return device;
  }

  async checkBuild(ownerId: string, rootId: string | null) {
    if (!await this.boundary.engineeringAccess(ownerId)) return;
    const device = await this.checkDevice(ownerId);
    const seen = Date.parse(device.lastSeen ?? "");
    if (!Number.isFinite(seen) || Date.now() - seen > 60_000 || seen > Date.now() + 5_000 ||
      (await this.root(ownerId)).id !== rootId) throw denied();
  }

  async checkExecution(ownerId: string, workspace: AllowedWorkspace, device: StoredDevice, raw: unknown) {
    if (!await this.boundary.engineeringAccess(ownerId)) return;
    await this.checkDevice(ownerId, device.id);
    const root = await this.root(ownerId);
    const request = EngineeringTransportRequestSchema.parse(raw);
    const slug = basename(workspace.rootPath);
    const id = `eng-${createHash("sha256").update(`${request.companyId}:${slug}`).digest("hex").slice(0,24)}`;
    if (workspace.ownerId !== ownerId || !workspace.enabled || request.workspaceLocatorId !== workspace.id ||
      workspace.id !== id || dirname(workspace.rootPath) !== root.rootPath || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) ||
      workspace.gitPermissions.push || !proCapabilities.has(request.capability)) throw denied();
    if (request.capability === "repository.initialize_project" && request.input.projectSlug !== slug) throw denied();
    const target = await lstat(workspace.rootPath).catch((err: unknown) => {
      if (!(err instanceof Error) || !("code" in err) || err.code !== "ENOENT") throw err;
      return undefined;
    });
    if (target ? !target.isDirectory() || target.uid !== process.getuid?.() || await realpath(workspace.rootPath) !== workspace.rootPath
        : request.capability !== "repository.initialize_project") throw denied();
  }

  async checkSigned(device: StoredDevice, request: ReadOnlyExecutionRequest) {
    if (request.ownerId !== device.ownerId || request.deviceId !== device.id ||
      request.toolName !== "engineering.repository_capability") throw denied();
    const company = await this.companies.resolveOwner(device.ownerId, undefined, request.id, "OPERATE");
    if (EngineeringTransportRequestSchema.parse(request.arguments).companyId !== company.companyId) throw denied();
    await companyScope.run(company, async () => {
      const workspace = await this.registry.getWorkspace(device.ownerId, request.workspaceId);
      if (workspace.rootPath !== request.workspaceRootPath) throw denied();
      await this.checkExecution(device.ownerId, workspace, device, request.arguments);
    });
  }
}
