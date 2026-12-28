// Opt-in visual QA only. Not part of the application build. All state is synthetic.
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ComputeView,
  computeDefaults,
  type ComputeChange,
  type LabCommand,
  type Profiles,
} from "@alexa-control/shared";
import { CloudCompute } from "../src/CloudCompute.js";
import { createApiClient } from "../src/api.js";
import { advanceLab, type LabRow } from "../../api/src/commercial/compute-lab.js";
import "../src/cloud-compute.css";
const pro = new URLSearchParams(location.search).get("plan") === "pro";
let profiles: Profiles = pro
  ? {
      account: {
        ...computeDefaults,
        localOnly: false,
        mode: "Cloud",
        hourly: 90,
        daily: 500,
        monthly: 1000,
        session: 100,
        objective: 100,
        agents: 2,
        objectives: 2,
        environments: 2,
      },
    }
  : {};
let rows: LabRow[] = [],
  version = 0,
  stopped = false;
const read = async () =>
  ComputeView.parse({
    version,
    profiles,
    pro,
    available: false,
    localRehearsal: true,
    rehearsal: true,
    stopped,
    running: 0,
    agents: 0,
    recent: [],
    updated: null,
    lab: (rows = advanceLab(
      rows,
      "fixture",
      () => profiles,
      pro,
      true,
      stopped,
      pro ? 2 : 1,
    )).map((r) => r.run),
  });
const apiClient = {
  ...createApiClient("http://127.0.0.1"),
  getCompute: read,
  saveCompute: async (input: ComputeChange | { stop: true } | { localStop: true }) => {
    if ("stop" in input) stopped = true;
    else if ("localStop" in input) throw Error("No actual local runtime in fixture");
    else {
      if (input.version !== version) throw Error("Stale");
      profiles = { ...profiles, [input.scope]: input.changes };
    }
    version++;
    return read();
  },
  rehearseCompute: async (input: LabCommand) => {
    rows = advanceLab(
      rows,
      "fixture",
      () => profiles,
      pro,
      true,
      stopped,
      pro ? 2 : 1,
      input,
    );
    return read();
  },
};
const root = document.getElementById("root")!;
createRoot(root).render(
  <QueryClientProvider client={new QueryClient()}>
    <header className="fixture-header">
      <div>
        <small>OFFLINE UI FIXTURE · NO NETWORK</small>
        <h1>Athena · Account settings</h1>
      </div>
      <nav>
        <a href="?plan=free">Free</a>
        <a href="?plan=pro">Pro</a>
      </nav>
    </header>
    <CloudCompute apiClient={apiClient} />
  </QueryClientProvider>,
);
