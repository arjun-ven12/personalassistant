import { useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Cloud, ChevronRight, ShieldCheck } from "lucide-react";
import {
  computeDefaults,
  effectiveCompute,
  type ComputePolicy,
  type ComputeView,
  type ComputeChange,
  LabQuote,
  labEstimate,
  type LabCommand,
} from "@alexa-control/shared";
import { ApiClientError, type ApiClient } from "./api.js";
import "./cloud-compute.css";

const groups = {
  Execution: {
    preferLocal: "Prefer this device",
    fallback: "Suggest cloud when resources run low",
    offline: "Allow remote work while offline",
    background: "Unattended objectives",
    scheduled: "Scheduled objectives",
    recovery: "Recover interrupted workers",
    scaling: "Scale within approved limits",
    minutes: "Task duration · min",
    environments: "Concurrent environments",
  },
  Spending: {
    monthly: "Monthly · USD",
    daily: "Daily · USD",
    objective: "Per objective · USD",
    session: "Per session · USD",
    hourly: "Maximum hourly rate · USD",
    warning: "Budget alert · %",
    lowBalance: "Low balance · USD",
    alerts: "Usage reminders",
  },
  Privacy: {
    localOnly: "Keep compute inputs on device",
    files: "Transfer selected files",
    conversations: "Remote conversations",
    memory: "Sync agent memory",
    credentials: "Use scoped credentials remotely",
    external: "Share task data with external AI",
    apps: "Remote integrations",
    history: "Retain cloud history",
  },
  Workforce: {
    agents: "Parallel agents",
    objectives: "Concurrent objectives",
    delegation: "Allow delegation",
    localFiles: "Read approved local files",
  },
  Lifecycle: {
    idle: "Idle shutdown · min",
    lifetime: "Maximum lifetime · min",
    retries: "Retry limit",
    stopOnSuccess: "Stop after success",
    stopOnFailure: "Stop after failure",
    checkpoint: "Automatic checkpoints",
    checkpointMinutes: "Interval · min",
    retentionDays: "Workspace retention · days",
    quotaGiB: "Storage limit · GiB",
    cleanScratch: "Clean temporary files",
  },
  Inference: { inferenceSlots: "Simultaneous inferences" },
};
const ideas = [
  ["Research & writing", "CPU", "Source review and synthesis"],
  ["Business automation", "CPU", "Scheduled operations"],
  ["Browser automation", "CPU", "Add RAM for parallel tabs"],
  ["Software development", "CPU", "Build and test in isolation"],
  ["Multi-agent workflows", "High memory", "Keep concurrent contexts in memory"],
  ["Remote model inference", "GPU", "Size VRAM for weights and context"],
  ["Machine learning", "GPU", "Accelerate tensor operations"],
  ["Large datasets", "High memory", "Partition data before scaling"],
];
const modes = {
  Local: "Use device resources",
  Cloud: "Run remotely",
  Hybrid: "Split approved work",
  Automatic: "Recommend placement",
};
type Props = { apiClient: ApiClient; scope?: string };
export function CloudCompute({ apiClient, scope = "account" }: Props) {
  const [chosen, choose] = useState(scope);
  const cache = useQueryClient();
  const view = useQuery({
    queryKey: [
      "compute",
      cache.getQueryData<{ user: { id: string } }>(["auth-session"])?.user?.id,
      apiClient.computeCompany(),
    ],
    queryFn: apiClient.getCompute,
    refetchInterval: 15000,
    retry: false,
  });
  useEffect(() => {
    if (scope === "account" && location.hash === "#compute")
      document.getElementById("compute")?.scrollIntoView();
  }, [scope, view.isSuccess]);
  if (view.isError)
    return (
      <div className="cc">
        Compute settings unavailable.{" "}
        <button onClick={() => void view.refetch()}>Retry</button>
      </div>
    );
  if (!view.data) return <p role="status">Loading compute preferences…</p>;
  return (
    <div id={scope === "account" ? "compute" : undefined}>
      {scope === "account" && (
        <label className="cc-context">
          Edit defaults for{" "}
          <select value={chosen} onChange={(event) => choose(event.target.value)}>
            {Object.entries({
              account: "My account",
              workspace: "This workspace",
              workforce: "Workforce",
              team: "Agent teams",
              conversation: "Conversations",
              schedule: "Scheduled tasks",
              engineering: "Engineering",
            }).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <ComputeEditor
        key={chosen + apiClient.computeCompany()}
        apiClient={apiClient}
        scope={chosen}
        view={view.data}
      />
    </div>
  );
}
export function ComputeEditor({
  apiClient,
  view,
  scope = "account",
}: Props & { view: ComputeView }) {
  const cache = useQueryClient();
  const [draft, set] = useState<ComputeChange | null>(null);
  const [tab, select] = useState("Overview");
  const [confirm, ask] = useState(false);
  const [confirmLocal, askLocal] = useState(false);
  const save = useMutation({
    mutationFn: apiClient.saveCompute,
    onSuccess: async () => {
      set(null);
      ask(false);
      askLocal(false);
      await cache.invalidateQueries({ queryKey: ["compute"] });
    },
  });
  const changes = draft?.changes ?? view.profiles[scope] ?? {};
  const profiles = { ...view.profiles, [scope]: changes };
  const parent =
    scope === "account"
      ? computeDefaults
      : {
          ...computeDefaults,
          ...profiles.account,
          ...(scope === "workspace" ? {} : profiles.workspace),
        };
  const values = { ...parent, ...changes };
  const effective = effectiveCompute(
    profiles,
    scope === "account"
      ? []
      : [
          "workspace",
          ...(["team", "engineering"].includes(scope) || scope.startsWith("agent:")
            ? ["workforce"]
            : []),
          ...(scope.startsWith("agent:") ? ["team"] : []),
          scope,
        ],
  );
  const update = (diff: Partial<ComputePolicy>) =>
    set({
      scope,
      version: draft?.version ?? view.version,
      changes: { ...changes, ...diff },
    });
  const stale = draft && draft.version !== view.version;
  const field = (key: keyof ComputePolicy, label: string) => {
    const value = values[key];
    const money = label.includes("USD");
    return (
      <label key={key}>
        <span>{label}</span>
        {typeof value === "boolean" ? (
          <input
            type="checkbox"
            checked={value}
            onChange={(e) => update({ [key]: e.target.checked })}
          />
        ) : (
          <input
            type="number"
            required
            min={["retries", "retentionDays"].includes(key) || money ? 0 : 1}
            step={money ? 0.01 : 1}
            value={Number(value) / (money ? 100 : 1)}
            onChange={(e) =>
              update({ [key]: Math.round(Number(e.target.value) * (money ? 100 : 1)) })
            }
          />
        )}
      </label>
    );
  };
  const group = (key: keyof typeof groups) => (
    <div className="cc-fields">
      {Object.entries(groups[key]).map(([k, label]) =>
        field(k as keyof ComputePolicy, label),
      )}
    </div>
  );
  const overview = tab === "Overview";
  return (
    <section className="cc" aria-label="Cloud Compute">
      <header>
        <Cloud size={23} />
        <strong>Cloud Compute</strong>
        <span>{view.pro ? "Pro" : "Free / local"} · Provisioning unavailable</span>
      </header>
      <p>
        Zero-spend preview · Local specialist and model-test inference consumes saved
        placement, time and slot limits. Rehearsals remain synthetic. No paid provider
        is connected.
      </p>
      {scope === "account" && (
        <nav aria-label="Compute settings">
          {["Overview", "Execution", "Spending", "Privacy", "Environments"].map((t) => (
            <button
              type="button"
              key={t}
              aria-pressed={tab === t}
              onClick={() => select(t)}
            >
              {t}
            </button>
          ))}
        </nav>
      )}
      {overview && scope === "account" && (
        <>
          <div className="cc-stats">
            {[
              [
                "Cloud access",
                view.stopped
                  ? "Stopped"
                  : view.pro
                    ? "Provider offline"
                    : "Requires Pro",
              ],
              ["Monthly limit", "$" + (effective.monthly / 100).toFixed(2)],
              ["Running objectives", view.running],
              ["Agents on lease", view.agents],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <p>
            Activity counts cover this workspace. Real cloud balance, spend and capacity
            are unavailable.
          </p>
          {view.rehearsal && (
            <div className="cc-stats">
              <div>
                <small>Active rehearsals</small>
                <b>
                  {
                    view.lab.filter(
                      (r) => r.status === "running" || r.status === "paused",
                    ).length
                  }
                </b>
              </div>
              <div>
                <small>Simulated held</small>
                <b>
                  ${(view.lab.reduce((n, r) => n + r.reserved, 0) / 100).toFixed(2)}
                </b>
              </div>
              <div>
                <small>Simulated used</small>
                <b>${(view.lab.reduce((n, r) => n + r.used, 0) / 100).toFixed(2)}</b>
              </div>
              <div>
                <small>Actual charges</small>
                <b>$0.00</b>
              </div>
            </div>
          )}
          <div className="cc-links">
            {["Execution", "Spending", "Environments", "Privacy"].map((t) => (
              <button type="button" key={t} onClick={() => select(t)}>
                {t === "Execution"
                  ? "Choose where to run"
                  : t === "Spending"
                    ? "Limits & usage"
                    : t === "Privacy"
                      ? "Data permissions"
                      : "Manage environments"}
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
          <details>
            <summary>Recent changes</summary>
            {view.recent.length === 0 ? (
              <p>No compute settings changes yet.</p>
            ) : (
              view.recent.map((event) => (
                <p key={event.version}>
                  {new Date(event.at).toLocaleString()} ·{" "}
                  {event.scope === "stop"
                    ? "Paid work blocked"
                    : event.scope === "localStop"
                      ? "Local inference stopped"
                      : event.scope + " preferences saved"}
                </p>
              ))
            )}
          </details>
          {view.updated && (
            <p>Last settings change · {new Date(view.updated).toLocaleString()}</p>
          )}
        </>
      )}
      {tab === "Environments" && (
        <>
          {view.localRuntime.enabled && (
            <section className="cc-lab" aria-label="Actual local inference">
              <h3>Actual local inference</h3>
              <p>
                {view.localRuntime.stopped
                  ? "Stopped for this account"
                  : "Registered local inference enabled"}{" "}
                · {view.localRuntime.activeReservations} active reservations in this
                workspace
              </p>
              <p>
                Product usage units only. Reservations are not proof of live hardware
                activity. Real cloud spend is disabled.
              </p>
              {view.localRuntime.history.length === 0 ? (
                <p>
                  No metered local inference yet. Start an existing conversation or
                  specialist assignment to create a record.
                </p>
              ) : (
                view.localRuntime.history.map((run) => (
                  <article key={run.requestId} className="cc-run">
                    <strong>
                      {run.workload} ·{" "}
                      {run.state === "RESERVED"
                        ? "Reserved"
                        : run.state === "SETTLED"
                          ? "Settled"
                          : "Cancelled"}
                    </strong>
                    <p>
                      {new Date(run.created).toLocaleString()} · {run.units} product
                      units · policy v{run.policyVersion}
                    </p>
                  </article>
                ))
              )}
              {!view.localRuntime.stopped &&
                (confirmLocal ? (
                  <div>
                    <p>
                      Stop registered local inference for the account? Active requests
                      will be cancelled at the next policy check. No self-service reset
                      in preview.
                    </p>
                    <button
                      disabled={save.isPending}
                      onClick={() => save.mutate({ localStop: true })}
                    >
                      Confirm local stop
                    </button>
                    <button onClick={() => askLocal(false)}>Cancel</button>
                  </div>
                ) : (
                  <button disabled={save.isPending} onClick={() => askLocal(true)}>
                    Emergency stop local inference
                  </button>
                ))}
            </section>
          )}
          {view.rehearsal && <RehearsalPanel apiClient={apiClient} view={view} />}
          <h3>No connected compute provider</h3>
          <p>
            Live environments, resource history, worker health, logs and deliverables
            cannot be retrieved. Stopping a worker may leave billable storage.
            Termination and storage removal are separate.
          </p>
          {view.stopped ? (
            <strong>New paid work blocked</strong>
          ) : confirm ? (
            <div>
              <p>
                Block paid work and stop simulated cloud sessions across this account?
                This lock has no self-service reset. Local rehearsals are unaffected. No
                real provider is connected.
              </p>
              <button
                onClick={() => save.mutate({ stop: true })}
                disabled={save.isPending}
              >
                Confirm stop
              </button>{" "}
              <button onClick={() => ask(false)}>Cancel</button>
            </div>
          ) : (
            <button onClick={() => ask(true)}>Emergency stop paid compute</button>
          )}
        </>
      )}
      {(!overview || scope !== "account") && tab !== "Environments" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (draft && !stale) save.mutate(draft);
          }}
        >
          {scope !== "account" && (
            <p>Applies to {scope.split(":")[0]} · Stricter inherited limits win.</p>
          )}
          {(tab === "Execution" || overview) && (
            <>
              <div className="cc-links">
                {Object.entries(modes).map(([mode, help]) => (
                  <button
                    type="button"
                    key={mode}
                    aria-pressed={values.mode === mode}
                    onClick={() => update({ mode: mode as ComputePolicy["mode"] })}
                  >
                    <span>
                      {mode}
                      <small>{help}</small>
                    </span>
                  </button>
                ))}
              </div>
              <p>
                Policy result · {effective.mode} execution · {effective.inference}{" "}
                inference. Paid runs always require approval.
              </p>
              <label>
                Preferred hardware
                <select
                  value={values.hardware}
                  onChange={(e) =>
                    update({ hardware: e.target.value as ComputePolicy["hardware"] })
                  }
                >
                  {(
                    ["Automatic", "CPU", "High memory", "GPU", "Advanced"] as const
                  ).map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
              <details>
                <summary>Hardware guide</summary>
                <p>
                  No live offers. Region, sizing and pricing require a verified
                  provider.
                </p>
                {ideas.map(([task, kind, help]) => (
                  <p key={task}>
                    <b>{task}</b> · {kind} · {help}
                  </p>
                ))}
              </details>
              <details>
                <summary>AI & models</summary>
                <p>
                  Compute and model charges are separate. GPU rental includes no model
                  allowance.
                </p>
                <label>
                  Inference preference
                  <select
                    value={values.inference}
                    onChange={(e) =>
                      update({
                        inference: e.target.value as ComputePolicy["inference"],
                      })
                    }
                  >
                    {[
                      "Existing router",
                      "Device only",
                      "Hosted",
                      "External",
                      "Automatic",
                    ].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                {group("Inference")}
                <a href="/ai?tab=models">Model selection, API keys and local models</a>
              </details>
              <details>
                <summary>Scheduling & recovery</summary>
                {group("Execution")}
              </details>
              <details>
                <summary>Agent OS & Workforce</summary>
                <p>
                  Plan and tool permissions still apply. Agent credits remain separate
                  from USD.
                </p>
                {group("Workforce")}
              </details>
              <details>
                <summary>Shutdown & storage</summary>
                <p>
                  Idle time excludes active operations and bounded dependency waits.
                  Maximum lifetime still applies.
                </p>
                {group("Lifecycle")}
                <p>
                  Persisting data can cost money even when compute is off. No volumes or
                  files are stored here.
                </p>
              </details>
              <p>
                Device availability and hardware telemetry are unavailable here. Offline
                devices cannot be woken from this preview.
              </p>
              <a href="/devices">Review device connections</a>
            </>
          )}
          {(tab === "Spending" || overview) && (
            <>
              <h3>Budget limits</h3>
              <p>
                Zero blocks spending. The lowest applicable cap wins. Automatic top-ups
                are off. Additional spend requires approval.
              </p>
              {group("Spending")}
              <p>
                Reminders are saved only. Worker, approval, billing and security
                notifications require event delivery.
              </p>
              {field("environments", "Concurrent paid environments")}
              <details>
                <summary>Usage & billing</summary>
                <p>
                  No real billing feed. Rehearsal estimates, held and used simulated US
                  cents are visible in Environments. No credit purchases or actual
                  charges.
                </p>
              </details>
            </>
          )}
          {(tab === "Privacy" || overview) && (
            <>
              <h3>
                <ShieldCheck size={16} /> Data permissions
              </h3>
              <p>
                Local-only overrides transfer choices. No files, agent memory or
                credentials move through this preview. Existing external model
                connections have separate permissions.
              </p>
              {group("Privacy")}
              <p>
                Transfer preview · No destination. No data selected. No remote
                permissions granted. No retained artifacts.
              </p>
            </>
          )}
          <footer>
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => {
                const blob = new Blob([JSON.stringify(view, null, 2)], {
                  type: "application/json",
                });
                const link = document.createElement("a");
                link.href = URL.createObjectURL(blob);
                link.download = "athena-compute-settings.json";
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
              }}
            >
              Export saved settings
            </button>
            {scope !== "account" && (
              <button
                type="button"
                onClick={() => set({ scope, version: view.version, changes: {} })}
              >
                Inherit defaults
              </button>
            )}
            <button type="button" onClick={() => set(null)}>
              Discard
            </button>
            <button className="primary" disabled={!draft || !!stale || save.isPending}>
              Save preferences
            </button>
          </footer>
          {stale && (
            <p role="alert">
              Changed on another device. Discard and review the latest settings.
            </p>
          )}
        </form>
      )}
      {save.isError && (
        <p role="alert">
          Couldn’t save. Check your limits and reload the latest settings.
        </p>
      )}
      {save.isSuccess && !draft && <p role="status">Saved to your account.</p>}
    </section>
  );
}
export function ComputeShortcut({ apiClient, scope }: Required<Props>) {
  return (
    <details className="cc-shortcut">
      <summary>Execution preferences · Cloud preview</summary>
      <CloudCompute apiClient={apiClient} scope={scope} />
    </details>
  );
}

export function RehearsalPanel({
  apiClient,
  view,
}: {
  apiClient: ApiClient;
  view: ComputeView;
}) {
  const cache = useQueryClient();
  const [quote, setQuote] = useState<LabQuote>({
    placement: "Local",
    hardware: "CPU",
    minutes: 1,
    agents: 1,
    workload: "workspace",
  });
  const [pending, setPending] = useState<Extract<
    LabCommand,
    { action: "start" }
  > | null>(null);
  const mutation = useMutation({
    mutationFn: apiClient.rehearseCompute,
    onSuccess: async () => {
      setPending(null);
      await cache.invalidateQueries({ queryKey: ["compute"] });
    },
  });
  const valid = LabQuote.safeParse(quote).success;
  const canStart =
    view.localRehearsal && (quote.placement === "Local" || (view.pro && !view.stopped));
  const cents = (value: number) => "$" + (value / 100).toFixed(2);
  const policy = effectiveCompute(view.profiles, [
    "workspace",
    ...(quote.workload === "engineering" ? ["workforce"] : []),
    quote.workload,
  ]);
  return (
    <div className="cc-lab">
      <h3>Zero-spend rehearsal</h3>
      <p>
        Local arithmetic simulation only. No jobs, provider calls or actual charges.
        Cloud rehearsal requires Pro and saved non-local policies with positive limits.
      </p>
      <div className="cc-fields">
        <label>
          Execution
          <select
            value={quote.placement}
            disabled={mutation.isPending || !!pending}
            onChange={(e) =>
              setQuote({
                ...quote,
                placement: e.target.value === "Cloud" ? "Cloud" : "Local",
                hardware: "CPU",
              })
            }
          >
            <option>Local</option>
            <option disabled={!view.pro || view.stopped}>Cloud</option>
          </select>
        </label>
        <label>
          Hardware
          <select
            value={quote.hardware}
            disabled={quote.placement === "Local" || !!pending}
            onChange={(e) =>
              setQuote({ ...quote, hardware: e.target.value as LabQuote["hardware"] })
            }
          >
            {["CPU", "Memory", "GPU"].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Duration · min
          <input
            type="number"
            min={1}
            max={120}
            value={quote.minutes}
            disabled={!!pending}
            onChange={(e) => setQuote({ ...quote, minutes: Number(e.target.value) })}
          />
        </label>
        <label>
          Agents
          <input
            type="number"
            min={1}
            max={15}
            value={quote.agents}
            disabled={!!pending}
            onChange={(e) => setQuote({ ...quote, agents: Number(e.target.value) })}
          />
        </label>
        <label>
          Workload
          <select
            value={quote.workload}
            disabled={!!pending}
            onChange={(e) =>
              setQuote({ ...quote, workload: e.target.value as LabQuote["workload"] })
            }
          >
            {["workspace", "conversation", "engineering", "workforce", "schedule"].map(
              (item) => (
                <option key={item}>{item}</option>
              ),
            )}
          </select>
        </label>
      </div>
      <p>
        Estimated simulated hold: {valid ? cents(labEstimate(quote)) : "Invalid quote"}{" "}
        · Actual charge: $0.00
      </p>
      {quote.placement === "Cloud" &&
        (policy.localOnly || policy.mode === "Local" || policy.hourly === 0) && (
          <p role="status">
            Saved policy blocks cloud rehearsal. Review Execution, Privacy and Spending
            first.
          </p>
        )}
      {!view.pro && (
        <p>Free supports local rehearsal. Pro unlocks the cloud simulation.</p>
      )}
      {pending ? (
        <div className="cc-links">
          <button
            disabled={mutation.isPending}
            onClick={() => mutation.mutate(pending)}
          >
            Confirm zero-spend rehearsal
          </button>
          <button
            disabled={mutation.isPending}
            onClick={() => {
              setPending(null);
              mutation.reset();
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          className="primary"
          disabled={!valid || !canStart || mutation.isPending}
          onClick={() => {
            mutation.reset();
            setPending({
              action: "start",
              id: crypto.randomUUID(),
              quote: LabQuote.parse(quote),
              approved: true,
            });
          }}
        >
          Review rehearsal
        </button>
      )}
      {mutation.isError && (
        <p role="alert">
          {mutation.error instanceof ApiClientError &&
          [403, 404, 409].includes(mutation.error.status)
            ? "Rehearsal denied. Check account access, saved limits and session state."
            : "Rehearsal could not sync. Retry or refresh."}
        </p>
      )}
      <h3>Rehearsal history</h3>
      {view.lab.length === 0 && <p>No rehearsals yet.</p>}
      {view.lab.map((run) => (
        <article className="cc-run" key={run.id}>
          <strong>
            {run.quote.placement} · {run.quote.hardware} · {run.status}
          </strong>
          <p>
            {run.quote.workload} · {run.seconds}s / {run.quote.minutes * 60}s ·{" "}
            {run.quote.agents} agent(s)
          </p>
          <p>
            Held {cents(run.reserved)} · Used {cents(run.used)} (simulated) · Checkpoint{" "}
            {run.saved}s
          </p>
          <p>{run.reason}</p>
          {run.artifact && <p>{run.artifact}</p>}
          {(run.status === "running" || run.status === "paused") && (
            <div className="cc-run-actions">
              {(
                [
                  run.status === "running" ? "pause" : "resume",
                  "checkpoint",
                  "finish",
                  "terminate",
                ] as const
              ).map((action) => (
                <button
                  key={action}
                  disabled={mutation.isPending || !!pending}
                  onClick={() => mutation.mutate({ action, id: run.id })}
                >
                  {action}
                </button>
              ))}
            </div>
          )}
          <details>
            <summary>Session activity</summary>
            {run.events.map((event, i) => (
              <p key={i}>
                {new Date(event.at).toLocaleTimeString()} · {event.action}
              </p>
            ))}
          </details>
        </article>
      ))}
      <button
        disabled={mutation.isPending}
        onClick={() => void cache.invalidateQueries({ queryKey: ["compute"] })}
      >
        Refresh rehearsals
      </button>
    </div>
  );
}
