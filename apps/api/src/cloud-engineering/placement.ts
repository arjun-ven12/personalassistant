import type { EngineeringOrchestrationStore } from "../engineering-orchestration/store.js";
import type { EngineeringTransportRequest } from "@alexa-control/shared";
import type { IdentityStore } from "../identity/store.js";
import type { EngineeringExecutionPlacementResolver } from "../execution/service.js";
import type { EngineeringGitHubStore } from "./github-store.js";
import type { EngineeringGitHubService } from "./github.js";

const objectiveOperations = new Set<EngineeringTransportRequest["capability"]>([
  "repository.inspect", "repository.worktree_create", "repository.worktree_inspect",
  "repository.run_command", "repository.install_dependencies", "repository.prepare_commit", "repository.integrate_commit",
  "repository.file_read", "repository.resolve_additive_docs_conflict", "repository.integration_diff",
  "repository.merge_candidate", "repository.dev_server_start", "repository.dev_server_stop",
  "repository.dev_server_restart", "repository.dev_server_status",
]);

/** Company-scoped registered GitHub repos route only to fresh trusted workers. */
export class RegisteredEngineeringPlacementResolver implements EngineeringExecutionPlacementResolver {
  constructor(
    readonly githubStore: EngineeringGitHubStore,
    readonly github: EngineeringGitHubService,
    readonly identities: IdentityStore,
    readonly now: () => Date = () => new Date(),
    readonly tasks?: EngineeringOrchestrationStore,
  ) {}

  async resolve(input: {
    ownerId: string;
    request: EngineeringTransportRequest;
  }): Promise<{ type: "MAC" } | { type: "CLOUD"; workerDeviceId: string }> {
    // Project bootstrap uses the repository identity before an objective exists.
    const bootstrap = input.request.capability === "repository.initialize_project" &&
      input.request.taskId === input.request.repositoryId && input.request.engineeringWorkspaceId === null;
    if (input.request.taskId && !bootstrap) {
      const task = await this.tasks?.findTask(
        input.ownerId,
        input.request.companyId,
        input.request.taskId,
      );
      if (!task) {
        // Integration and preview use the completed objective ID, not an
        // individual task ID. Retain the normal repository placement below.
        const { companyId, repositoryId, taskId, agentId, capability } = input.request;
        const scopedInstall = capability !== "repository.install_dependencies" ||
          Boolean(input.request.engineeringWorkspaceId && input.request.worktreeLocator);
        const objective = agentId && scopedInstall && objectiveOperations.has(capability)
          ? await this.tasks?.findObjective(input.ownerId, companyId, taskId) : undefined;
        if (!objective || objective.repositoryId !== repositoryId)
          throw Error("Canonical Engineering task is unavailable for placement.");
        const tasks = await this.tasks!.listTasks(input.ownerId, companyId, taskId);
        const author = tasks.some(item => item.status === "COMPLETE" && !item.readOnly &&
          item.assignedAgentId === agentId);
        // A repair reopens the objective. Only the registered base inspection
        // is permitted while the new task is active, before any edits.
        const repairInspection = capability === "repository.worktree_inspect" &&
          Boolean(input.request.engineeringWorkspaceId && input.request.worktreeLocator) &&
          tasks.some(item => item.status === "ACTIVE" && item.repairBaseCommit &&
            item.repairIntegrationWorkspaceId === input.request.engineeringWorkspaceId);
        if (!author || (objective.status !== "COMPLETED" && !repairInspection))
          throw Error("Canonical Engineering task is unavailable for placement.");
      }
      if (task?.taskType === "MAC_NATIVE") return { type: "MAC" };
    }
    const registrations = await this.githubStore.list(
      input.ownerId,
      input.request.companyId,
    );
    const registration = registrations.find(
      (item) => item.engineeringRepositoryId === input.request.repositoryId,
    );
    if (!registration) return { type: "MAC" };
    if (registration.status !== "ACTIVE")
      throw Error("Cloud repository registration was revoked.");
    await this.github.requireRegistration(
      input.ownerId,
      input.request.companyId,
      registration.repository.providerRepositoryId,
    );
    const now = this.now().getTime();
    const candidates = (await this.identities.listDevices(input.ownerId))
      .filter(
        (device) =>
          device.deviceType === "CLOUD_WORKER" &&
          device.trustStatus === "TRUSTED" &&
          device.metadata.companyId === input.request.companyId &&
          device.metadata.executionScope === "ENGINEERING_ONLY" &&
          device.metadata.repositoryId === input.request.repositoryId &&
          device.metadata.workspaceLocatorId === input.request.workspaceLocatorId &&
          typeof device.metadata.workloadExpiresAt === "string" &&
          Date.parse(device.metadata.workloadExpiresAt) > now &&
          device.lastSeen &&
          now >= Date.parse(device.lastSeen) &&
          now - Date.parse(device.lastSeen) <= 45_000,
      )
      .sort((a, b) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""));
    const worker = candidates[0];
    if (!worker) throw Error("A healthy registered cloud worker is unavailable.");
    return { type: "CLOUD", workerDeviceId: worker.id };
  }
}
