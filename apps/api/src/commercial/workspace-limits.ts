import { ProductAccountSchema, workspaceLimits } from "@alexa-control/shared";
import type { PoolClient } from "pg";
import { ApiSecurityError } from "../identity/errors.js";

export function activeAccount(ownerId: string, record: unknown) {
  const result = ProductAccountSchema.safeParse(record);
  if (!result.success || result.data.ownerId !== ownerId || result.data.state !== "ACTIVE" ||
      (result.data.validUntil && Date.parse(result.data.validUntil) <= Date.now()))
    throw new ApiSecurityError(403, "ACCOUNT_INACTIVE", "Active account required.");
  return result.data;
}

// All writers take the same account lock before counting. Count across companies.
export async function checkWorkspaceLimit(client: Pick<PoolClient,"query">, ownerId: string,
  resource: "workflows" | "campaigns" | "agents", key?: string, companyId?: string) {
  const owner = await client.query<{account_kind: string}>(
    "SELECT account_kind FROM owners WHERE id=$1", [ownerId]);
  if (owner.rows[0]?.account_kind === "PRIVATE_OWNER") return;
  if (owner.rows[0]?.account_kind !== "CUSTOMER")
    throw new ApiSecurityError(403, "ACCOUNT_AUTHORITY_UNKNOWN", "Unknown account.");
  const account = await client.query<{record: unknown}>(
    "SELECT record FROM commercial_accounts WHERE owner_id=$1 FOR UPDATE", [ownerId]);
  const plan = activeAccount(ownerId, account.rows[0]?.record).plan;
  const limit = workspaceLimits[plan][resource];
  if (limit === null) return;
  // Campaign retries return the existing campaign even at capacity.
  const count = resource === "campaigns"
    ? await client.query("SELECT count(*) AS used, bool_or(idempotency_key=$2 AND company_id=$3) AS retry FROM marketing_campaigns WHERE owner_id=$1", [ownerId, key, companyId])
    : resource === "agents"
      ? await client.query("SELECT count(*) AS used FROM workforce_runtime_tasks WHERE owner_id=$1 AND id<>$2 AND execution_lease_token IS NOT NULL AND execution_lease_expires_at>clock_timestamp() AND status NOT IN ('COMPLETED','FAILED','CANCELLED','EXPIRED')", [ownerId, key])
      : await client.query("SELECT count(*) AS used FROM workflows WHERE owner_id=$1", [ownerId]);
  const row = count.rows[0] as {used: string; retry?: boolean} | undefined;
  if (!row || (!row.retry && !(Number(row.used) < limit)))
    throw new ApiSecurityError(403, "WORKSPACE_LIMIT", `Your plan allows ${limit} ${resource}.`);
}
