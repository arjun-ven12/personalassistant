import {
  LabRun,
  effectiveCompute,
  labEstimate,
  labRates,
  type LabCommand,
  type Profiles,
} from "@alexa-control/shared";
import { ApiSecurityError } from "../identity/errors.js";
import type { PostgresDatabase } from "../persistence/database.js";

const open = (run: LabRun) => run.status === "running" || run.status === "paused";
const deny = (message: string): never => {
  throw new ApiSecurityError(409, "COMPUTE_LIMIT", message);
};
const elapsed = (from: string, now: number) =>
  Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
const rate = (run: LabRun) =>
  run.quote.placement === "Local" ? 0 : labRates[run.quote.hardware];
const record = (run: LabRun, at: string, action: string) => {
  run.reason = action;
  run.events = [...run.events, { at, action }].slice(-100);
};
function finish(run: LabRun, at: string, reason: string, success = false) {
  run.status = success ? "finished" : "terminated";
  run.changed = at;
  run.reserved = 0;
  record(run, at, reason);
  if (success)
    run.artifact = `Synthetic rehearsal completed · ${run.seconds} seconds · ${run.used} simulated US cents. No resources rented.`;
}
export type LabRow = { workspace: string; run: LabRun };
// Pure, deterministic arithmetic. No provider, worker, payload, tools or billing calls.
export function advanceLab(
  input: LabRow[],
  company: string,
  profilesFor: (workspace: string) => Profiles,
  pro: boolean,
  localAllowed: boolean,
  stopped: boolean,
  agentLimit: number,
  command?: LabCommand,
  now = Date.now(),
) {
  const at = new Date(now).toISOString();
  const rows = input.map(({ workspace, run }) => ({
    workspace,
    run: LabRun.parse(run),
  }));
  const policy = ({ workspace, run }: LabRow) =>
    effectiveCompute(profilesFor(workspace), [
      "workspace",
      ...(run.quote.workload === "engineering" ? ["workforce"] : []),
      run.quote.workload,
    ]);
  const active = () => rows.filter(({ run }) => open(run));
  const spend = (digits: number) =>
    rows.reduce(
      (sum, { run }) =>
        sum +
        (open(run) || run.created.slice(0, digits) === at.slice(0, digits)
          ? run.used + run.reserved
          : 0),
      0,
    );
  const limits = (row: LabRow) => {
    const p = policy(row),
      run = row.run;
    return (
      !localAllowed ||
      run.quote.agents > Math.min(p.agents, agentLimit) ||
      (run.quote.placement === "Cloud" &&
        (!pro ||
          stopped ||
          p.localOnly ||
          p.mode === "Local" ||
          rate(run) > p.hourly ||
          run.used + run.reserved > Math.min(p.session, p.objective) ||
          spend(10) > p.daily ||
          spend(7) > p.monthly))
    );
  };
  for (const row of active()) {
    const run = row.run,
      p = policy(row);
    const max = Math.min(run.quote.minutes, p.minutes, p.lifetime) * 60;
    const age = elapsed(run.created, now);
    const allowedElapsed = Math.max(
      0,
      p.lifetime * 60 - elapsed(run.created, Date.parse(run.changed)),
    );
    const seconds = Math.min(
      max,
      run.seconds +
        (run.status === "running"
          ? Math.min(allowedElapsed, elapsed(run.changed, now))
          : 0),
    );
    const used = Math.min(
      run.used + run.reserved,
      Math.ceil((seconds * rate(run)) / 3600),
    );
    const finalize = (reason: string, success = false) => {
      run.seconds = seconds;
      run.used = used;
      finish(run, at, reason, success);
    };
    if (limits(row)) finalize("Access or limits changed");
    else if (
      active().length > Math.min(p.environments, p.objectives) ||
      active().reduce((n, r) => n + r.run.quote.agents, 0) >
        Math.min(p.agents, agentLimit)
    )
      finalize("Concurrency limits changed");
    else if (run.status === "paused" && elapsed(run.changed, now) >= p.idle * 60)
      finalize("Idle timeout");
    else if (age >= p.lifetime * 60 || seconds >= max)
      finalize(
        seconds >= run.quote.minutes * 60 ? "Duration complete" : "Time limit reached",
        seconds >= run.quote.minutes * 60,
      );
    else if (
      command &&
      command.id === run.id &&
      command.action !== "start" &&
      row.workspace === company &&
      run.status === "running"
    ) {
      run.seconds = seconds;
      run.reserved -= used - run.used;
      run.used = used;
      run.changed = at;
    }
  }
  if (command) {
    const duplicate = rows.find(({ run }) => run.id === command.id);
    if (duplicate && duplicate.workspace !== company)
      throw new ApiSecurityError(404, "UNKNOWN_RUN", "Session unavailable.");
    if (command.action === "start") {
      if (!localAllowed)
        throw new ApiSecurityError(403, "DENIED", "Active account required.");
      const q = command.quote;
      if (q.placement === "Cloud" && !pro)
        throw new ApiSecurityError(
          403,
          "PRO_REQUIRED",
          "Pro required for remote simulation.",
        );
      if (q.placement === "Local" && q.hardware !== "CPU")
        deny("Local rehearsal uses CPU only.");
      if (duplicate) {
        if (JSON.stringify(duplicate.run.quote) !== JSON.stringify(q))
          deny("Request changed.");
      } else {
        const hold = labEstimate(q);
        const run: LabRun = {
          id: command.id,
          quote: q,
          created: at,
          changed: at,
          status: "running",
          seconds: 0,
          used: 0,
          reserved: hold,
          saved: 0,
          reason: "Rehearsal started",
          artifact: null,
          events: [{ at, action: "Rehearsal started" }],
        };
        const row = { workspace: company, run };
        const p = policy(row);
        if (
          limits(row) ||
          q.minutes > Math.min(p.minutes, p.lifetime) ||
          (q.placement === "Cloud" &&
            (spend(10) + hold > p.daily || spend(7) + hold > p.monthly))
        )
          deny("Review access, time and spending limits.");
        if (
          active().length >= Math.min(p.environments, p.objectives) ||
          active().reduce((n, r) => n + r.run.quote.agents, q.agents) >
            Math.min(p.agents, agentLimit)
        )
          deny("Concurrency limit reached.");
        if (rows.length >= 500) deny("Rehearsal history limit reached.");
        rows.unshift(row);
      }
    } else {
      if (!duplicate)
        throw new ApiSecurityError(404, "UNKNOWN_RUN", "Session unavailable.");
      const run = duplicate.run;
      if (open(run)) {
        switch (command.action) {
          case "pause":
            if (run.status === "running") {
              run.status = "paused";
              run.changed = at;
              record(run, at, "Paused by user");
            }
            break;
          case "resume":
            if (run.status === "paused") {
              run.status = "running";
              run.changed = at;
              record(run, at, "Resumed by user");
            }
            break;
          case "checkpoint":
            run.saved = run.seconds;
            record(run, at, "Checkpoint recorded");
            break;
          case "finish":
            finish(run, at, "Completed locally", true);
            break;
          case "terminate":
            finish(run, at, "Stopped by user");
            break;
        }
      }
    }
  }
  return rows;
}
// Runs under the same account transaction lock as policy updates; persistence is owner-scoped.
export async function runLab(
  db: PostgresDatabase,
  owner: string,
  company: string,
  profilesFor: (workspace: string) => Profiles,
  pro: boolean,
  localAllowed: boolean,
  stopped: boolean,
  agentLimit: number,
  command?: LabCommand,
  now = Date.now(),
) {
  const query = db.pool.query.bind(db.pool);
  const result = await query<{ company_id: string; record: unknown }>(
    "SELECT company_id,record FROM compute_rehearsals WHERE owner_id=$1 ORDER BY record->>'created' DESC LIMIT 501",
    [owner],
  );
  const previous = result.rows.map((row) => ({
    workspace: row.company_id,
    run: LabRun.parse(row.record),
  }));
  const rows = advanceLab(
    previous,
    company,
    profilesFor,
    pro,
    localAllowed,
    stopped,
    agentLimit,
    command,
    now,
  );
  for (const { workspace, run } of rows) {
    const old = previous.find((row) => row.run.id === run.id);
    if (!old)
      await query(
        "INSERT INTO compute_rehearsals(owner_id,company_id,id,record) VALUES($1,$2,$3,$4)",
        [owner, workspace, run.id, run],
      );
    else if (JSON.stringify(old.run) !== JSON.stringify(run))
      await query(
        "UPDATE compute_rehearsals SET record=$4 WHERE owner_id=$1 AND company_id=$2 AND id=$3",
        [owner, workspace, run.id, run],
      );
  }
  return rows
    .filter((row) => row.workspace === company)
    .map(({ run }) => {
      if (run.status !== "running") return run;
      const seconds = run.seconds + elapsed(run.changed, now);
      const used = Math.min(
        run.used + run.reserved,
        Math.ceil((seconds * rate(run)) / 3600),
      );
      return { ...run, seconds, used, reserved: run.reserved + run.used - used };
    })
    .sort((a, b) => Number(open(b)) - Number(open(a)))
    .slice(0, 50);
}
