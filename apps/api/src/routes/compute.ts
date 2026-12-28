import {
  LabCommand,
  ComputeChange,
  ComputeView,
  ComputeProfiles,
  ProductAccountSchema,
} from "@alexa-control/shared";
import type { FastifyInstance } from "fastify";
import type { ApiRouteContext } from "./context.js";
import type { PostgresDatabase } from "../persistence/database.js";
import { resolveProductEntitlements } from "../commercial/entitlements.js";
import { ApiSecurityError } from "../identity/errors.js";
import { z } from "zod";

import { runLab } from "../commercial/compute-lab.js";
const command = z.union([
  LabCommand,
  ComputeChange,
  z.strictObject({ stop: z.literal(true) }),
  z.strictObject({ localStop: z.literal(true) }),
]);
export function registerCompute(
  app: FastifyInstance,
  context: ApiRouteContext,
  db: PostgresDatabase,
  rehearsal = false,
  localRuntimeEnabled = false,
) {
  const read = [
    context.security.requireAuthentication,
    context.companyContext.requireCompany,
  ];
  const path = "/api/commercial/compute";
  app.get(path, { preHandler: read }, (request) => handle(request));
  app.patch(
    path,
    {
      preHandler: [
        ...read,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
      ],
    },
    (request) => handle(request, command.parse(request.body)),
  );
  async function handle(
    request: Parameters<typeof context.security.getIdentity>[0],
    input?: z.infer<typeof command>,
  ) {
    const owner = context.security.getIdentity(request).user.id;
    const scope = context.companyContext.get(request);
    if (!scope.companyId || scope.ownerId !== owner || !context.commercialBoundary)
      throw new ApiSecurityError(403, "DENIED", "Workspace required.");
    const company = scope.companyId;
    return db.transaction("compute:" + owner, async () => {
      const query = db.pool.query.bind(db.pool);
      if (input || rehearsal)
        await query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          "compute:" + owner,
        ]);
      const customer =
        (await context.commercialBoundary!.accountKind(owner)) === "CUSTOMER";
      let pro = false;
      let localAllowed = !customer;
      let agentLimit = customer ? 0 : 100;
      if (customer) {
        const result = await query<{ account: unknown; plan: unknown }>(
          "SELECT c.record AS account,p.record AS plan FROM commercial_accounts c LEFT JOIN commercial_plan_configurations p ON p.plan=c.record->>'plan' WHERE c.owner_id=$1",
          [owner],
        );
        const row = result.rows[0];
        const account = ProductAccountSchema.safeParse(row?.account);
        const entitlements =
          account.success && account.data.ownerId === owner
            ? resolveProductEntitlements(row?.account, row?.plan)
            : null;
        localAllowed = Boolean(entitlements?.features.includes("workspace"));
        agentLimit = entitlements?.limits.agentConcurrency ?? 0;
        pro = localAllowed && account.success && account.data.plan === "PRO";
      }
      const row = (
        await query<{
          version: number;
          profiles: Record<string, unknown>;
          stopped: boolean;
          local_runtime_stopped: boolean;
          updated_at: Date;
        }>(
          "SELECT version,profiles,stopped,local_runtime_stopped,updated_at FROM compute_preferences WHERE owner_id=$1",
          [owner],
        )
      ).rows[0];
      let version = Number(row?.version ?? 0);

      let stopped = Boolean(row?.stopped);
      let localStopped = Boolean(row?.local_runtime_stopped);
      let updated = row?.updated_at?.toISOString() ?? null;
      const ids = [owner, company];
      const objectives = (
        await query<{ active: number }>(
          "SELECT count(*)::int AS active FROM executive_records WHERE owner_id=$1 AND company_id=$2 AND kind='OBJECTIVE_EXECUTION' AND record->>'status'='ACTIVE'",
          ids,
        )
      ).rows[0]!.active;
      const agents = (
        await query<{ active: number }>(
          "SELECT count(distinct assigned_agent_id)::int AS active FROM workforce_runtime_tasks WHERE owner_id=$1 AND company_id=$2 AND status='RUNNING' AND execution_lease_expires_at>now()",
          ids,
        )
      ).rows[0]!.active;
      const recent = (
        await query<{ version: number; occurred_at: Date; scope: string }>(
          "SELECT version,occurred_at,scope FROM compute_policy_events WHERE owner_id=$1 AND (scope IN ('account','stop','localStop') OR scope LIKE $2) ORDER BY version DESC LIMIT 5",
          [owner, "workspace:" + company + ":%"],
        )
      ).rows.map((e) => ({
        version: e.version,
        at: e.occurred_at.toISOString(),
        scope: e.scope.split(":")[2] ?? e.scope,
      }));
      const workspace = "workspace:" + company;
      const stored: Record<string, unknown> = row?.profiles ?? {};
      if (input && !("action" in input)) {
        let key = "stop";
        if ("stop" in input) stopped = true;
        else if ("localStop" in input) {
          localStopped = true;
          key = "localStop";
        } else {
          if (input.version !== version)
            throw new ApiSecurityError(
              409,
              "STALE_POLICY",
              "Settings changed. Reload before saving.",
            );
          key = input.scope;
          if (
            key.startsWith("agent:") &&
            !(
              await query(
                "SELECT 1 FROM agents WHERE owner_id=$1 AND company_id=$2 AND id=$3",
                [...ids, key.slice(6)],
              )
            ).rowCount
          )
            throw new ApiSecurityError(404, "UNKNOWN_AGENT", "Agent unavailable.");
          if (
            key.startsWith("device:") &&
            !(
              await query(
                "SELECT 1 FROM devices WHERE owner_id=$1 AND id=$2 AND trust_status='TRUSTED' AND revoked_at IS NULL",
                [owner, key.slice(7)],
              )
            ).rowCount
          )
            throw new ApiSecurityError(
              404,
              "UNKNOWN_DEVICE",
              "Trusted device required.",
            );
          if (
            key.startsWith("objective:") &&
            !(
              await query(
                "SELECT 1 FROM executive_records WHERE owner_id=$1 AND company_id=$2 AND kind='OBJECTIVE_EXECUTION' AND id=$3",
                [...ids, key.slice(10)],
              )
            ).rowCount
          )
            throw new ApiSecurityError(
              404,
              "UNKNOWN_OBJECTIVE",
              "Objective unavailable.",
            );
          if (key === "account") stored.account = input.changes;
          else
            stored[workspace] = {
              ...ComputeProfiles.parse(stored[workspace] ?? {}),
              [key]: input.changes,
            };
        }
        version++;
        updated = (
          await query<{ updated_at: Date }>(
            "INSERT INTO compute_preferences(owner_id,version,profiles,stopped,local_runtime_stopped) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id) DO UPDATE SET version=$2,profiles=$3,stopped=$4,local_runtime_stopped=$5,updated_at=now() RETURNING updated_at",
            [owner, version, stored, stopped, localStopped],
          )
        ).rows[0]!.updated_at.toISOString();
        await query(
          "INSERT INTO compute_policy_events(owner_id,version,scope,changed_fields) VALUES($1,$2,$3,$4)",
          [
            owner,
            version,
            key === "account" || key === "stop" || key === "localStop"
              ? key
              : workspace + ":" + key,
            "changes" in input
              ? Object.keys(input.changes)
              : ["localStop" in input ? "local_runtime_stopped" : "stopped"],
          ],
        );
      }
      const profilesFor = (id: string) =>
        ComputeProfiles.parse({
          ...ComputeProfiles.parse(stored["workspace:" + id] ?? {}),
          ...(stored.account ? { account: stored.account } : {}),
        });
      const profiles = profilesFor(company);
      const action = input && "action" in input ? input : undefined;
      if (action && !rehearsal)
        throw new ApiSecurityError(403, "DISABLED", "Rehearsals disabled.");
      const lab = rehearsal
        ? await runLab(
            db,
            owner,
            company,
            profilesFor,
            pro,
            localAllowed,
            stopped,
            agentLimit,
            action,
          )
        : [];
      const history = customer
        ? (
            await query<{
              request_id: string;
              compute_workload: string;
              state: string;
              created_at: Date;
              compute_finished_at: Date | null;
              charged_units: string | null;
              units: string;
              compute_policy_version: number;
            }>(
              "SELECT request_id,compute_workload,state,created_at,compute_finished_at,charged_units,units,compute_policy_version FROM commercial_usage_reservations WHERE owner_id=$1 AND compute_company_id=$2 ORDER BY created_at DESC LIMIT 30",
              ids,
            )
          ).rows.map((r) => ({
            requestId: r.request_id,
            workload: r.compute_workload,
            state: r.state,
            created: r.created_at.toISOString(),
            finished: r.compute_finished_at?.toISOString() ?? null,
            units: Number(r.charged_units ?? r.units),
            policyVersion: r.compute_policy_version,
          }))
        : [];
      const activeReservations = customer
        ? (
            await query<{ count: number }>(
              "SELECT count(*)::int AS count FROM commercial_usage_reservations WHERE owner_id=$1 AND compute_company_id=$2 AND state='RESERVED'",
              ids,
            )
          ).rows[0]!.count
        : 0;
      return ComputeView.parse({
        version,
        recent,
        profiles,
        lab,
        rehearsal,
        localRehearsal: rehearsal && localAllowed,
        localRuntime: {
          enabled: customer && localRuntimeEnabled,
          stopped: localStopped,
          activeReservations,
          history,
        },
        pro,
        available: false,
        stopped,
        running: objectives,
        agents,
        updated,
      });
    });
  }
}
