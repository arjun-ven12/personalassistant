import { it, expect } from "vitest";
import {
  ComputeChange,
  computeDefaults,
  effectiveCompute,
} from "@alexa-control/shared";
import { ComputeSimulation, lifecycle } from "./compute-preview.js";
const account = {
  ...computeDefaults,
  mode: "Automatic" as const,
  localOnly: false,
  files: true,
  external: true,
  monthly: 100,
  daily: 100,
  objective: 100,
  session: 100,
  hourly: 100,
  agents: 5,
  objectives: 5,
  environments: 5,
};
const job = () => ({
  id: crypto.randomUUID(),
  objective: crypto.randomUUID(),
  session: crypto.randomUUID(),
  cents: 60,
  hourly: 50,
  agents: 1,
  files: true,
  external: true,
});
it("defaults to local and blocks paid approval bypass", () => {
  expect(effectiveCompute({}, []).mode).toBe("Local");
  for (const changes of [
    { monthly: -1 },
    { topUp: true },
    { approvals: false },
    { stopAtLimit: false },
    { companyId: "fake" },
    { monthly: 1.1 },
  ]) {
    expect(
      ComputeChange.safeParse({ scope: "account", version: 0, changes }).success,
    ).toBe(false);
  }
});
it("narrows objective and team permissions", () => {
  const key = "objective:" + crypto.randomUUID();
  const p = effectiveCompute(
    {
      account,
      workspace: { monthly: 50, localOnly: true },
      team: { delegation: true },
      [key]: { monthly: 99, files: true, localOnly: false, mode: "Cloud" },
    },
    ["workspace", "team", key],
  );
  expect(p).toMatchObject({
    monthly: 50,
    mode: "Local",
    external: false,
    files: false,
    delegation: false,
  });
});
it("serializes simultaneous simulated holds and settles once", async () => {
  const sim = new ComputeSimulation({ account }, true);
  const first = job();
  const attempts = await Promise.allSettled(
    [first, job()].map((j) => Promise.resolve().then(() => sim.reserve(j))),
  );
  expect(attempts.map((a) => a.status)).toEqual(["fulfilled", "rejected"]);
  sim.reserve(first);
  sim.settle(first.id, 40);
  sim.settle(first.id, 40);
  expect(() => sim.settle(first.id, 39)).toThrow();
  sim.reserve(job());
  expect(sim.downgrade()).toHaveLength(1);
  expect(() => sim.reserve(job())).toThrow();
});
it("denies Free and restricts data even when Pro", () => {
  for (const sim of [
    new ComputeSimulation({ account }, false),
    new ComputeSimulation({ account, workspace: { files: false } }, true),
    new ComputeSimulation({ account, team: { external: false } }, true),
  ])
    expect(() => sim.reserve(job())).toThrow();
});
it("distinguishes idle from waiting and bounds recovery", () => {
  const p = { ...account, checkpoint: true, recovery: true, retries: 1 };
  expect(lifecycle(p, "waiting", 10, 10, 0, 20)).toBe("watch");
  expect(lifecycle(p, "idle", 10, 10, 0, 20)).toBe("terminate");
  expect(lifecycle(p, "lost", 10, 0, 0, 20)).toBe("reconcile");
  expect(lifecycle(p, "lost", 10, 0, 1, 20)).toBe("terminate");
  expect(lifecycle(p, "busy", 10, 0, 0, 0)).toBe("terminate");
  expect(lifecycle(p, "busy", 61, 0, 0, 5)).toBe("terminate");
});
