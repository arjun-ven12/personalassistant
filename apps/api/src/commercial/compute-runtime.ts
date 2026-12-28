import {
  ComputeProfiles,
  ComputeScope,
  effectiveCompute,
  type ComputePolicy,
} from "@alexa-control/shared";
import { z } from "zod";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";
import { companyScope } from "../companies/scope.js";

// Constructed only by reviewed server paths, never from a model or HTTP body.
export type LocalComputeContext = {
  companyId: string;
  workload: "conversation" | "workforce" | "engineering";
  agentId?: string;
  objectiveId?: string;
};
export type LocalComputeAdmission = {
  policy: ComputePolicy;
  version: number;
  slots: number;
  timeoutMs: number;
};
const deny = (message: string): never => {
  throw new ApiSecurityError(409, "LOCAL_COMPUTE_DENIED", message);
};
export function localComputeAdmission(
  policy: ComputePolicy,
  version: number,
  remote: boolean,
): LocalComputeAdmission {
  // A synthetic USD cap is not real spending authority. Never route these local
  // execution paths to paid models; a separate reviewed grant is required.
  if (remote)
    deny("External inference is not available in the zero-spend compute runtime.");
  if (policy.mode === "Cloud" || ["Hosted", "External"].includes(policy.inference))
    deny(
      "Saved placement requires unavailable remote compute. Select Local or Automatic.",
    );
  return {
    policy,
    version,
    slots: Math.min(policy.agents, policy.inferenceSlots, policy.environments),
    timeoutMs: Math.min(policy.minutes, policy.lifetime) * 60_000,
  };
}
export async function readLocalComputeAdmission(
  db: PostgresDatabase,
  ownerId: string,
  context: LocalComputeContext,
  remote = false,
) {
  z.uuid().parse(ownerId);
  z.uuid().parse(context.companyId);
  if (companyScope.companyId(ownerId) !== context.companyId)
    deny("Authenticated compute workspace required.");
  const result = await db.pool.query<{
    version: number;
    profiles: unknown;
    local_runtime_stopped: boolean;
  }>(
    "SELECT version,profiles,local_runtime_stopped FROM compute_preferences WHERE owner_id=$1",
    [ownerId],
  );
  const row = result.rows[0];
  if (row?.local_runtime_stopped) deny("Local inference is stopped for this account.");
  const stored = z.record(z.string(), z.unknown()).parse(row?.profiles ?? {});
  const profiles = ComputeProfiles.parse({
    ...ComputeProfiles.parse(stored["workspace:" + context.companyId] ?? {}),
    ...(stored.account ? { account: stored.account } : {}),
  });
  const scopes = [
    "workspace",
    ...(context.workload === "engineering" ? ["workforce"] : []),
    context.workload,
  ];
  if (context.agentId)
    scopes.push("team", ComputeScope.parse("agent:" + context.agentId));
  if (context.objectiveId)
    scopes.push(ComputeScope.parse("objective:" + context.objectiveId));
  return localComputeAdmission(
    effectiveCompute(profiles, scopes),
    z
      .number()
      .int()
      .nonnegative()
      .parse(row?.version ?? 0),
    remote,
  );
}

/** Existing provider invocation, not a new executor. Abort queued/running local
 * inference when time or policy is revoked. Completion is verified again before
 * returning; cancellation never claims the local model host physically stopped. */
export async function withLocalCompute<T>(input: {
  check: () => Promise<LocalComputeAdmission>;
  invoke: (signal: AbortSignal, timeoutMs: number) => Promise<T>;
  timeoutMs: number;
  signal?: AbortSignal;
  pollMs?: number;
}) {
  const initial = await input.check();
  const controller = new AbortController();
  const signal = input.signal
    ? AbortSignal.any([input.signal, controller.signal])
    : controller.signal;
  const duration = Math.min(initial.timeoutMs, input.timeoutMs);
  const start = performance.now();
  let pending: Promise<void> | undefined;
  const check = async () => {
    const latest = await input.check();
    if (performance.now() - start >= Math.min(duration, latest.timeoutMs))
      deny("Compute time limit reached.");
  };
  const deadline = setTimeout(() => controller.abort(), duration);
  const heartbeat = setInterval(() => {
    if (pending || signal.aborted) return;
    pending = check()
      .catch(() => controller.abort())
      .finally(() => {
        pending = undefined;
      });
  }, input.pollMs ?? 2_000);
  deadline.unref();
  heartbeat.unref();
  try {
    signal.throwIfAborted();
    const result = await input.invoke(signal, duration);
    await check();
    await pending;
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(deadline);
    clearInterval(heartbeat);
    await pending;
  }
}
