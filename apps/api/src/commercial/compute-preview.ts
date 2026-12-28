// Synthetic inputs only. Deliberately has no provider, currency or billing adapter.
import { z } from "zod";
import {
  effectiveCompute,
  ComputeProfiles,
  type Profiles,
} from "@alexa-control/shared";

const job = z.strictObject({
  id: z.uuid(),
  objective: z.uuid(),
  session: z.uuid(),
  cents: z.number().int().positive().max(10000000),
  hourly: z.number().int().positive().max(10000000),
  agents: z.number().int().positive(),
  files: z.boolean(),
  external: z.boolean(),
});
export class ComputeSimulation {
  private holds = new Map<string, z.infer<typeof job>>();
  private final = new Map<string, number>();
  private stopped = false;
  constructor(
    private profiles: Profiles,
    private pro: boolean,
  ) {
    this.profiles = ComputeProfiles.parse(profiles);
  }
  // One synchronous critical section in a single test process.
  reserve(raw: unknown) {
    const input = job.parse(raw);
    const p = effectiveCompute(this.profiles, [
      "workspace",
      "workforce",
      "team",
      "objective:" + input.objective,
    ]);
    if (
      !this.pro ||
      this.stopped ||
      p.localOnly ||
      p.mode === "Local" ||
      input.hourly > p.hourly ||
      (input.files && !p.files) ||
      (input.external && !p.external)
    )
      throw Error("Denied");
    const old = this.holds.get(input.id);
    if (old) {
      if (JSON.stringify(old) !== JSON.stringify(input) || this.final.has(input.id))
        throw Error("Replay");
      return;
    }
    const rows = [...this.holds.values()];
    const active = rows.filter((r) => !this.final.has(r.id));
    const sum = (items: typeof rows) =>
      items.reduce((n, r) => n + (this.final.get(r.id) ?? r.cents), 0);
    const total = sum(rows) + input.cents;
    if (
      total > Math.min(p.monthly, p.daily) ||
      sum(rows.filter((r) => r.objective === input.objective)) + input.cents >
        p.objective ||
      sum(rows.filter((r) => r.session === input.session)) + input.cents > p.session ||
      active.length >= p.environments ||
      active.reduce((n, r) => n + r.agents, input.agents) > p.agents ||
      new Set([...active.map((r) => r.objective), input.objective]).size > p.objectives
    )
      throw Error("Limit");
    this.holds.set(input.id, input);
  }
  settle(id: string, amount: number) {
    const hold = this.holds.get(id);
    if (
      !hold ||
      !Number.isSafeInteger(amount) ||
      amount < 0 ||
      amount > hold.cents ||
      (this.final.has(id) && this.final.get(id) !== amount)
    )
      throw Error("Invalid settlement");
    this.final.set(id, amount);
  }
  stop() {
    this.stopped = true;
    return [...this.holds.keys()].filter((id) => !this.final.has(id));
  }
  downgrade() {
    this.pro = false;
    return this.stop();
  }
}
export function lifecycle(
  policy: ReturnType<typeof effectiveCompute>,
  status: "idle" | "waiting" | "busy" | "failed" | "finished" | "lost",
  ageMinutes: number,
  idleMinutes: number,
  retries: number,
  remaining: number,
) {
  const input = z
    .tuple([
      z.number().nonnegative(),
      z.number().nonnegative(),
      z.number().int().nonnegative(),
      z.number().nonnegative(),
    ])
    .parse([ageMinutes, idleMinutes, retries, remaining]);
  if (
    !input[3] ||
    ageMinutes >= policy.lifetime ||
    ageMinutes >= policy.minutes ||
    (status === "idle" && idleMinutes >= policy.idle) ||
    (status === "failed" && policy.stopOnFailure) ||
    (status === "finished" && policy.stopOnSuccess)
  )
    return "terminate";
  if (status === "lost")
    return policy.recovery && policy.checkpoint && retries < policy.retries
      ? "reconcile"
      : "terminate";
  return "watch";
}
