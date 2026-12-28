import { describe, expect, it } from "vitest";
import {
  LabCommand,
  computeDefaults,
  type LabQuote,
  type Profiles,
} from "@alexa-control/shared";
import { advanceLab, type LabRow } from "./compute-lab.js";
const at = Date.parse("2026-12-28T00:00:00Z");
const id = "c172d77a-e23a-4cbf-82c4-b36a61945677";
const nextId = "d172d77a-e23a-4cbf-82c4-b36a61945677";
const local: LabQuote = {
  placement: "Local",
  hardware: "CPU",
  minutes: 2,
  agents: 1,
  workload: "workspace",
};
const cloud: LabQuote = { ...local, placement: "Cloud" };
const profiles: Profiles = {
  account: {
    ...computeDefaults,
    mode: "Cloud",
    localOnly: false,
    monthly: 10,
    daily: 10,
    objective: 10,
    session: 10,
    hourly: 90,
    agents: 2,
    objectives: 2,
    environments: 2,
  },
};
const start = (quote: LabQuote, key = id) =>
  LabCommand.parse({ action: "start", id: key, quote, approved: true });
const step = (
  rows: LabRow[],
  command?: LabCommand,
  seconds = 0,
  pro = false,
  p: Profiles = {},
  stopped = false,
  workspace = "a",
  agentLimit = pro ? 2 : 1,
  allowed = true,
) =>
  advanceLab(
    rows,
    workspace,
    () => p,
    pro,
    allowed,
    stopped,
    agentLimit,
    command,
    at + seconds * 1000,
  );
const action = (
  name: "pause" | "resume" | "checkpoint" | "finish" | "terminate",
  key = id,
): LabCommand => ({ action: name, id: key });

describe("zero-spend persisted rehearsal state machine", () => {
  it("runs Free locally with zero budget, pauses, checkpoints, resumes and finishes with no cost", () => {
    let rows = step([], start(local));
    expect(rows[0]?.run).toMatchObject({ status: "running", reserved: 0, used: 0 });
    rows = step(rows, action("checkpoint"), 12);
    expect(rows[0]?.run).toMatchObject({ saved: 12, seconds: 12 });
    rows = step(rows, action("pause"), 20);
    rows = step(rows, action("resume"), 35);
    rows = step(rows, action("finish"), 45);
    expect(rows[0]?.run).toMatchObject({
      status: "finished",
      used: 0,
      reserved: 0,
      seconds: 30,
    });
    expect(rows[0]?.run.events.map((e) => e.action)).toEqual([
      "Rehearsal started",
      "Checkpoint recorded",
      "Paused by user",
      "Resumed by user",
      "Completed locally",
    ]);
  });
  it("rejects Free cloud, inactive accounts, invalid hardware, and stops cloud without stopping local", () => {
    expect(() => step([], start(cloud), 0, false, profiles)).toThrow("Pro required");
    expect(() => step([], start(local), 0, false, {}, false, "a", 1, false)).toThrow(
      "Active account required",
    );
    expect(() => step([], start({ ...local, hardware: "GPU" }))).toThrow("CPU only");
    let rows = step([], start(cloud), 0, true, profiles);
    rows = step(rows, start(local, nextId), 0, true, profiles);
    rows = step(rows, undefined, 2, true, profiles, true);
    expect(rows.find((r) => r.run.id === id)?.run.status).toBe("terminated");
    expect(rows.find((r) => r.run.id === nextId)?.run.status).toBe("running");
  });
  it("holds and settles simulated Pro charges once, with expiry and replay checks", () => {
    let rows = step([], start(cloud), 0, true, profiles);
    expect(rows[0]?.run.reserved).toBe(1);
    rows = step(rows, start(cloud), 1, true, profiles);
    expect(rows.length).toBe(1);
    expect(() =>
      step(rows, start({ ...cloud, minutes: 1 }), 1, true, profiles),
    ).toThrow("Request changed");
    rows = step(rows, undefined, 120, true, profiles);
    expect(rows[0]?.run).toMatchObject({
      status: "finished",
      reserved: 0,
      used: 1,
      seconds: 120,
    });
    expect(step(rows, action("finish"), 121, true, profiles)).toEqual(rows);
  });
  it("blocks stale policy, insufficient caps, concurrency, cross-workspace lifecycle and downgrade", () => {
    expect(() => step([], start(cloud), 0, true, {})).toThrow();
    expect(() =>
      step([], start(cloud), 0, true, { account: { ...profiles.account, daily: 0 } }),
    ).toThrow();
    let rows = step([], start(cloud), 0, true, profiles);
    expect(() =>
      step(rows, start(cloud, nextId), 1, true, profiles, false, "a", 1),
    ).toThrow("Concurrency");
    expect(() =>
      step(rows, action("terminate"), 1, true, profiles, false, "b"),
    ).toThrow("Session unavailable");
    expect(() => step(rows, start(cloud), 1, true, profiles, false, "b")).toThrow(
      "Session unavailable",
    );
    rows = step(rows, undefined, 1, false, profiles);
    expect(rows[0]?.run).toMatchObject({ status: "terminated", reserved: 0 });
  });
  it("terminates paused sessions after idle deadline and clamps elapsed time", () => {
    const p: Profiles = { account: { ...profiles.account, idle: 1, lifetime: 3 } };
    let rows = step([], start(cloud), 0, true, p);
    rows = step(rows, action("pause"), 10, true, p);
    rows = step(rows, undefined, 70, true, p);
    expect(rows[0]?.run).toMatchObject({
      status: "terminated",
      reason: "Idle timeout",
      seconds: 10,
      reserved: 0,
    });
  });
});
