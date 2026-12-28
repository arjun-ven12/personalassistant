import { workspaceLock } from "@alexa-control/shared";
import { activeAccount } from "./workspace-limits.js";
import { resolveProductEntitlements } from "./entitlements.js";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";

// A short explicit allowlist while customer-facing execution paths are reviewed.
// Commercial enrollment must not confer the private owner's existing authority.
const customerAccountRoutes = new Set([
  "GET /api/auth/session",
  "GET /api/auth/sessions",
  "POST /api/auth/sessions/:sessionId/revoke",
  "POST /api/auth/logout",
  "GET /api/security/csrf",
  "POST /api/security/recent-auth/challenge",
  "POST /api/security/recent-auth/verify-password",
  "GET /api/security/recent-auth/status",
  "GET /api/commercial/status",
  "GET /api/commercial/compute",
  "PATCH /api/commercial/compute",
  "GET /api/commercial/onboarding",
  "PATCH /api/commercial/onboarding",
  "PATCH /api/commercial/preview-plan",
  "POST /api/commercial/sandbox/checkout",
  "POST /api/commercial/sandbox/portal",
  "POST /api/commercial/business-enquiries",
]);
const workspaceRoutes = new Map([
  ["GET /api/spatial", "workspace"],
  ["GET /api/command-studio", "automation"],
  ["GET /api/voice", "workspace"],
  ["POST /api/devices/pairing-intents", "workspace"],
  ["POST /api/agents/tasks", "agents"],
  ["POST /api/commands", "automation"],
  ["POST /api/tasks/trigger", "automation"],
  ["GET /api/repositories", "automation"],
  ["POST /api/workflows/:workflowId/approve", "automation"],
  ["POST /api/workflows/:workflowId/advance", "automation"],
  ["POST /api/workflows/:workflowId/pause", "automation"],
  ["POST /api/workflows/:workflowId/cancel", "automation"],
  ["GET /api/commands", "automation"],
  ["GET /api/workspaces", "engineering"],
  ["GET /api/engineering-deliveries", "engineering"],
  ["GET /api/engineering-deliveries/projects", "engineering"],
  ["GET /api/engineering-project-sessions", "engineering"],
  ["GET /api/companies", "workspace"],
  ["GET /api/approvals", "workspace"],
  ["GET /api/memory/center", "memory"],
  ["GET /api/memory-studio", "memory"],
  ["GET /api/conversations", "workspace"],
  ["GET /api/agent-os/dashboard", "agents"],
  ["GET /api/agent-os/external-harvest/brain-summary", "agents"],
  ["GET /api/objectives", "agents"],
  ["GET /api/applications", "workspace"],
  ["GET /api/integrations/connections", "workspace"],
  ["POST /api/integrations/connections", "workspace"],
  ["GET /api/model-connections", "workspace"],
  ["POST /api/model-connections", "workspace"],
  ["GET /api/agents/dashboard", "agents"],
  ["GET /api/agents", "agents"],
  ["GET /api/agents/tasks", "agents"],
  ["GET /api/agents/messages", "agents"],
  ["GET /api/agent-workforce/graph", "agents"],
  ["GET /api/agent-workforce/catalog", "agents"],
  ["GET /api/tasks", "automation"],
  ["POST /api/tasks", "automation"],
  ["POST /api/tasks/goals", "automation"],
  ["POST /api/tasks/routines", "automation"],
  ["POST /api/tasks/checklists", "automation"],
  ["GET /api/workflows", "automation"],
  ["GET /api/workflows/:workflowId", "automation"],
  ["POST /api/workflows", "automation"],
  ["GET /api/marketing-campaigns/:campaignId/telemetry", "marketing"],
  ["GET /api/marketing-campaigns/:campaignId", "marketing"],
  ["GET /api/marketing-campaigns", "marketing"],
  ["POST /api/marketing-campaigns", "marketing"],
] as const);

const engineeringRoutes = new Set([
  "GET /api/devices",
  "POST /api/devices/:deviceId/approve",
  "GET /api/engineering-deliveries/:deliveryId",
  "POST /api/engineering-deliveries",
  "POST /api/engineering-deliveries/:deliveryId/run",
  "POST /api/engineering-deliveries/:deliveryId/pause",
  "POST /api/engineering-deliveries/:deliveryId/resume",
  "POST /api/engineering-deliveries/:deliveryId/recover",
  "POST /api/engineering-deliveries/:deliveryId/cancel",
  "POST /api/engineering-deliveries/:deliveryId/preview/status",
  "POST /api/engineering-deliveries/:deliveryId/preview/restart",
  "POST /api/engineering-deliveries/:deliveryId/preview/stop",
  "GET /api/approvals/:approvalId",
  "POST /api/approvals/:approvalId/approve",
  "POST /api/approvals/:approvalId/reject",
]);

export class CommercialAccessBoundary {
  constructor(private readonly database: PostgresDatabase, readonly engineeringHome?: string) {}

  async connectionAccess(ownerId:string, preview:boolean) {
    if (await this.accountKind(ownerId)==="PRIVATE_OWNER") return [];
    const {account, entitlements}=await this.entitlements(ownerId);
    if(!entitlements?.features.includes("workspace")) return [];
    if (preview && account.plan==="PRO") return ["figma","instagram","mailchimp","ads","gmail"];
    return entitlements.features.includes("integrations") ? entitlements.integrations : [];
  }

  async engineeringAccess(ownerId: string) {
    if (await this.accountKind(ownerId) === "PRIVATE_OWNER") return false;
    const {account, entitlements} = await this.entitlements(ownerId);
    if (!this.engineeringHome || account.plan !== "PRO" || !entitlements?.features.includes("engineering") ||
      !entitlements.features.includes("workspace") || !entitlements.features.includes("agents") ||
      !entitlements.models.includes("customer-ollama/gemma3:4b"))
      throw new ApiSecurityError(403, "ENGINEERING_DENIED", "An authorised Pro engineering environment is required.");
    return true;
  }

  private async entitlements(ownerId: string) {
    const result = await this.database.pool.query<{account: unknown; plan: unknown}>(
      "SELECT c.record AS account,p.record AS plan FROM commercial_accounts c LEFT JOIN commercial_plan_configurations p ON p.plan=c.record->>'plan' WHERE c.owner_id=$1",
      [ownerId],
    );
    const row = result.rows[0];
    const account = activeAccount(ownerId, row?.account);
    return {account, entitlements: resolveProductEntitlements(account, row?.plan)};
  }
  async accountKind(ownerId: string) {
    const result = await this.database.pool.query<{
      account_kind: string;
      commercial: boolean;
    }>(
      "SELECT o.account_kind, (c.owner_id IS NOT NULL) AS commercial FROM owners o LEFT JOIN commercial_accounts c ON c.owner_id=o.id WHERE o.id=$1",
      [ownerId],
    );
    const row = result.rows[0];
    if (
      !row ||
      !["PRIVATE_OWNER", "CUSTOMER"].includes(row.account_kind) ||
      (row.account_kind === "CUSTOMER") !== row.commercial
    )
      throw new ApiSecurityError(
        403,
        "ACCOUNT_AUTHORITY_UNKNOWN",
        "Account authority is unavailable.",
      );
    return row.account_kind === "CUSTOMER"
      ? ("CUSTOMER" as const)
      : ("PRIVATE_OWNER" as const);
  }
  async assertSessionRoute(
    ownerId: string,
    method: string,
    registeredRoute: string | undefined,
  ) {
    const kind = await this.accountKind(ownerId);
    if (
      kind === "PRIVATE_OWNER" ||
      customerAccountRoutes.has(`${method} ${registeredRoute ?? ""}`)
    )
      return;
    const route = `${method} ${registeredRoute ?? ""}`;
    if (route === "POST /api/devices/:deviceId/revoke") return;
    if (engineeringRoutes.has(route) && this.engineeringHome) {
      await this.engineeringAccess(ownerId);
      return;
    }
    const feature = [...workspaceRoutes].find(([route]) => route === `${method} ${registeredRoute ?? ""}`)?.[1];
    if (feature) {
      const {account, entitlements} = await this.entitlements(ownerId);
      const required = registeredRoute === "/api/spatial"
        ? workspaceLock(account.plan, "/spatial")
        : registeredRoute === "/api/command-studio"
          ? workspaceLock(account.plan, "/automation", "demonstrations") : null;
      if (registeredRoute === "/api/devices/pairing-intents" && account.plan !== "PRO")
        throw new ApiSecurityError(403, "PAIRING_UNAVAILABLE", "Mac pairing requests require Pro.");
      if (!required && entitlements?.features.includes(feature)) return;
    }
    throw new ApiSecurityError(
      403,
      "CUSTOMER_ROUTE_DENIED",
      "This account lacks access to the requested operation.",
    );
  }
  async assertLegacyOwner(ownerId: string) {
    if ((await this.accountKind(ownerId)) !== "PRIVATE_OWNER")
      throw new ApiSecurityError(
        403,
        "COMMERCIAL_EXECUTION_NOT_AVAILABLE",
        "This account requires a reviewed commercial capability route.",
      );
  }
}
