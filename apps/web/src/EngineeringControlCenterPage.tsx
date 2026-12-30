import { SharingNotice } from "./SharingNotice.js";
import { ModelConnections } from "./ModelConnections.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bot,
  CirclePause,
  CirclePlay,
  ExternalLink,
  Plus,
  RotateCcw,
  Square,
  Timer,
  WalletCards,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { ApiClientError, type ApiClient } from "./api.js";
import {
  engineeringFirstRunMessage,
  formatEngineeringLoadError,
  isEligibleEngineeringRoot,
} from "./engineeringControlCenterState.js";

const duration = (milliseconds: number) => {
  const seconds = Math.floor(milliseconds / 1_000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

export const EngineeringControlCenterPage = ({
  apiClient,
  privateWorkspace = true,
  canRead = true,
  engineeringEnabled = false,
  deliveryId,
}: {
  deliveryId?: string | null;
  privateWorkspace?: boolean;
  canRead?: boolean;
  engineeringEnabled?: boolean;
  apiClient: ApiClient;
}) => {
  const client = useQueryClient();
  const [cloudModel,setCloudModel]=useState("");
  const [review,setReview]=useState(false);
  const [confirming,setConfirming]=useState(false);
  const [sharingError,setSharingError]=useState("");
  const providers=useQuery({queryKey:["model-connections"],queryFn:apiClient.getModelConnections,
    enabled:!privateWorkspace,refetchInterval:30000,retry:false});
  const chat=providers.data?.connections.find(c=>c.source==="chatgpt");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [selfMode, setSelfMode] = useState(false);
  const selfRequestKey = useRef<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [mode, setMode] = useState<"NEW" | "EXISTING">("NEW");
  const [rootId, setRootId] = useState("");
  const [repositoryId, setRepositoryId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [composerMode, setComposerMode] = useState<"DELIVERY" | "PROJECT">("DELIVERY");
  const [projectSearch, setProjectSearch] = useState("");
  const [projectRequest, setProjectRequest] = useState("");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const messageKey = useRef<string | null>(null);
  const lastAutoSelectedRun = useRef<string | null>(null);
  const deliveries = useQuery({
    queryKey: ["engineering-deliveries"],
    enabled: canRead, queryFn: apiClient.getEngineeringDeliveries,
    refetchInterval: 5_000,
  });
  const dataset = useQuery({enabled: privateWorkspace, queryKey: ["engineering-dataset"], queryFn: apiClient.getEngineeringDatasetStats, refetchInterval: 30000});
  const projects = useQuery({
    queryKey: ["engineering-projects"],
    enabled: canRead, queryFn: apiClient.getEngineeringProjects,
  });
  const sessions = useQuery({
    queryKey: ["engineering-project-sessions"],
    enabled: canRead, queryFn: apiClient.getEngineeringProjectSessions,
  });
  const selectedProject = projects.data?.projects.find(
    (project) => project.repositoryId === repositoryId,
  );
  useEffect(() => {
    if (!projects.isSuccess) return;
    const available = projects.data.projects;
    if (repositoryId && !available.some((project) => project.repositoryId === repositoryId)) {
      setRepositoryId("");
      setSelectedSessionId(null);
      setProjectRequest("");
      window.localStorage.removeItem("engineering-last-repository");
      return;
    }
    if (!repositoryId) {
      const previous = window.localStorage.getItem("engineering-last-repository");
      if (previous && available.some((project) => project.repositoryId === previous)) setRepositoryId(previous);
    }
  }, [projects.isSuccess, projects.data, repositoryId]);
  const projectSessions = sessions.data?.sessions.filter(
    (session) => session.repositoryId === repositoryId,
  ) ?? [];
  const activeSessionId = selectedSessionId && projectSessions.some(
    (session) => session.id === selectedSessionId,
  ) ? selectedSessionId : projectSessions[0]?.id ?? null;
  const projectSession = useQuery({
    queryKey: ["engineering-project-session", activeSessionId],
    queryFn: () => apiClient.getEngineeringProjectSession(activeSessionId!),
    enabled: privateWorkspace && composerMode === "PROJECT" && Boolean(activeSessionId),
  });
  useEffect(() => {
    if (composerMode === "PROJECT" && activeSessionId && deliveries.dataUpdatedAt) {
      void client.invalidateQueries({ queryKey: ["engineering-project-session", activeSessionId] });
    }
  }, [activeSessionId, client, composerMode, deliveries.dataUpdatedAt]);
  const currentProjectRun = projectSession.data?.runs.at(-1);
  useEffect(() => {
    if (composerMode === "PROJECT" && currentProjectRun && lastAutoSelectedRun.current !== currentProjectRun.deliveryId) {
      lastAutoSelectedRun.current = currentProjectRun.deliveryId;
      setSelectedId(currentProjectRun.deliveryId);
    }
  }, [composerMode, currentProjectRun, selectedId]);
  const matchingProjects = (projects.data?.projects ?? []).filter((project) => {
    const needle = projectSearch.trim().toLowerCase();
    return !needle || [project.projectName, project.repositoryName, ...project.stack]
      .some((value) => value.toLowerCase().includes(needle));
  });
  const workspaces = useQuery({
    queryKey: ["workspaces"],
    enabled: canRead, queryFn: apiClient.getWorkspaces,
  });
  const eligibleRoots = useMemo(
    () => (workspaces.data ?? []).filter(root => isEligibleEngineeringRoot(root) && (privateWorkspace || root.id.startsWith("customer-root-"))),
    [workspaces.data, privateWorkspace],
  );
  useEffect(() => {
    if (!selectedId && deliveries.data?.deliveries[0])
      setSelectedId(deliveries.data.deliveries.find(item => item.id === deliveryId)?.id ?? deliveries.data.deliveries[0].id);
  }, [deliveries.data, selectedId, deliveryId]);
  useEffect(() => {
    if (!rootId && eligibleRoots[0]) setRootId(eligibleRoots[0].id);
  }, [eligibleRoots, rootId]);
  const center = useQuery({
    queryKey: ["engineering-control-center", selectedId],
    queryFn: () => apiClient.getEngineeringControlCenter(selectedId!),
    enabled: (privateWorkspace || engineeringEnabled) && Boolean(selectedId),
    refetchInterval: (query) => {
      const status = query.state.data?.delivery.status;
      return status &&
        ["DONE", "DONE_WITH_WARNINGS", "FAILED", "CANCELLED"].includes(status)
        ? false
        : 3_000;
    },
  });
  const integrationRunId = center.data?.delivery.integrationRunId;
  const selfImprovement = useQuery({
    queryKey: ["self-improvement", selectedId],
    queryFn: () => apiClient.getSelfImprovement(selectedId!),
    enabled: privateWorkspace && Boolean(selectedId && center.data?.delivery.selfImprovement),
    refetchInterval: 5_000,
  });
  const integration = useQuery({
    queryKey: ["engineering-integration", integrationRunId],
    queryFn: () => apiClient.getEngineeringIntegration(integrationRunId!),
    enabled: privateWorkspace && Boolean(integrationRunId),
  });
  const refresh = async (
    data?: Awaited<ReturnType<ApiClient["getEngineeringControlCenter"]>>,
  ) => {
    if (data) {
      setSelectedId(data.delivery.id);
      client.setQueryData(["engineering-control-center", data.delivery.id], data);
    }
    await client.invalidateQueries({ queryKey: ["engineering-deliveries"] });
    await client.invalidateQueries({ queryKey: ["engineering-control-center"] });
  };
  const create = useMutation({
    mutationFn: async (sharing?: {connectionId:string;model:string}) => {
      if (selfMode) {
        const idempotencyKey = selfRequestKey.current ?? crypto.randomUUID();
        selfRequestKey.current = idempotencyKey;
        return (await apiClient.createSelfImprovement({ request, acceptanceCriteria: [], idempotencyKey })).controlCenter;
      }
      return apiClient.createSoftwareObjective({
        ...(sharing ? {sharing:{...sharing,source:"chatgpt",consent:"engineering-project-v1"}} : {}),
        request,
        projectName: projectName || null,
        repositoryId: mode === "EXISTING" ? repositoryId : null,
        developmentRootWorkspaceId: mode === "NEW" ? rootId : null,
        acceptanceCriteria: [],
        constraints: [],
        deadlineAt: null,
        visibleMode: false,
        idempotencyKey: crypto.randomUUID(),
      });
    },
    onSuccess: async (data) => {
      selfRequestKey.current = null;
      setRequest("");
      setProjectName("");
      setCloudModel("");
      await refresh(data);
    },
  });
  const rejectSelfImprovement = useMutation({
    mutationFn: () => apiClient.rejectSelfImprovement(selectedId!, { reason: null }),
    onSuccess: async (view) => {
      await refresh(view.controlCenter);
      await client.invalidateQueries({ queryKey: ["self-improvement", selectedId] });
      await client.invalidateQueries({ queryKey: ["engineering-integration", integrationRunId] });
    },
  });
  const sendProjectMessage = useMutation({
    mutationFn: async () => {
      const text = projectRequest.trim();
      if (!repositoryId || !text) throw new Error("Choose a project and describe the change.");
      const sessionId = activeSessionId ?? (await apiClient.createEngineeringProjectSession({
        repositoryId,
        idempotencyKey: crypto.randomUUID(),
      })).session.id;
      const idempotencyKey = messageKey.current ?? crypto.randomUUID();
      messageKey.current = idempotencyKey;
      return apiClient.sendEngineeringProjectMessage(sessionId, {
        instruction: text,
        idempotencyKey,
      });
    },
    onSuccess: async (view) => {
      messageKey.current = null;
      setProjectRequest("");
      setSelectedSessionId(view.session.id);
      const latestRun = view.runs.at(-1);
      if (latestRun) setSelectedId(latestRun.deliveryId);
      await client.invalidateQueries({ queryKey: ["engineering-project-sessions"] });
      await client.invalidateQueries({ queryKey: ["engineering-project-session"] });
      await client.invalidateQueries({ queryKey: ["engineering-deliveries"] });
      await client.invalidateQueries({ queryKey: ["engineering-control-center"] });
    },
  });
  const updateProjectQueue = useMutation({
    mutationFn: (input: { requestId: string; action: "CANCEL" | "MOVE_UP" | "MOVE_DOWN" | "START_NEXT" }) =>
      apiClient.updateEngineeringProjectSessionQueue(activeSessionId!, input),
    onSuccess: async (view) => {
      client.setQueryData(["engineering-project-session", view.session.id], view);
      const activeRun = view.runs.at(-1);
      if (activeRun) setSelectedId(activeRun.deliveryId);
      await client.invalidateQueries({ queryKey: ["engineering-project-sessions"] });
      await client.invalidateQueries({ queryKey: ["engineering-deliveries"] });
    },
  });
  const control = useMutation({
    mutationFn: (action: "pause" | "resume" | "recover" | "cancel") =>
      apiClient.controlEngineeringDelivery(selectedId!, action),
    onSuccess: refresh,
  });
  const preview = useMutation({
    mutationFn: (action: "restart" | "stop") =>
      apiClient.controlEngineeringPreview(selectedId!, action),
    onSuccess: refresh,
  });
  const mergeCandidate = useMutation({
    mutationFn: async () => {
      const candidate = integration.data?.candidate;
      if (!integrationRunId || !candidate || candidate.status !== "READY")
        throw new Error("A reviewed READY candidate is required.");
      const storageKey = `engineering-merge-request:${candidate.id}`;
      let idempotencyKey = window.localStorage.getItem(storageKey);
      if (!idempotencyKey) {
        idempotencyKey = crypto.randomUUID();
        window.localStorage.setItem(storageKey, idempotencyKey);
      }
      return apiClient.mergeEngineeringCandidate(integrationRunId, { idempotencyKey });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["engineering-integration", integrationRunId] });
      await client.invalidateQueries({ queryKey: ["engineering-control-center", selectedId] });
    },
  });
  const addInstruction = useMutation({
    mutationFn: () =>
      apiClient.addEngineeringInstruction(selectedId!, {
        instruction,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: async (data) => {
      setInstruction("");
      await refresh(data);
    },
  });
  const canBuild = privateWorkspace || (engineeringEnabled && canRead && mode === "NEW" &&
    eligibleRoots.some(root => root.id === rootId));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canBuild || confirming || create.isPending) return;
    setSharingError("");
    if (cloudModel) setReview(true);
    else create.mutate(undefined);
  };
  const confirmSharing = async (password:string) => {
    if (!chat || !chat.models.includes(cloudModel) || !password || confirming) {
      setSharingError("Check the ChatGPT connection and confirm your Athena password.");
      setReview(false);
      return;
    }
    setReview(false);
    setConfirming(true);
    try {
      const challenge=await apiClient.createRecentAuthChallenge("modify_security_settings");
      await apiClient.verifyRecentPassword({challengeId:challenge.challengeId,challengeToken:challenge.challengeToken,password});
      create.mutate({model:cloudModel,connectionId:chat.connectionId});
    } catch {
      setSharingError("Could not confirm your Athena password. Try again.");
    } finally {
      setConfirming(false);
    }
  };
  const data = composerMode === "PROJECT"
    ? currentProjectRun && center.data?.delivery.id === currentProjectRun.deliveryId
      ? center.data
      : undefined
    : center.data;
  const deliveryCount = deliveries.data?.deliveries.length ?? 0;
  const firstRunMessage =
    workspaces.isSuccess && deliveries.isSuccess
      ? engineeringFirstRunMessage({
          workspaceCount: workspaces.data.length,
          eligibleRootCount: eligibleRoots.length,
          deliveryCount,
        })
      : null;
  const loadErrors = [
    workspaces.error
      ? formatEngineeringLoadError(
          workspaces.error,
          "Unable to load governed workspaces.",
        )
      : null,
    projects.error
      ? formatEngineeringLoadError(
          projects.error,
          "Unable to load engineering projects.",
        )
      : null,
    deliveries.error
      ? formatEngineeringLoadError(deliveries.error, "Unable to load delivery state.")
      : null,
    center.error
      ? formatEngineeringLoadError(center.error, "Unable to load delivery state.")
      : null,
    integration.error
      ? formatEngineeringLoadError(integration.error, "Unable to load the integration candidate.")
      : null,
    sessions.error
      ? formatEngineeringLoadError(sessions.error, "Unable to load project sessions.")
      : null,
    projectSession.error
      ? formatEngineeringLoadError(projectSession.error, "Unable to load the selected project session.")
      : null,
  ].filter((message): message is string => Boolean(message));
  const totalCost =
    data?.delivery.modelUsage.reduce((sum, item) => sum + Number(item.costUsd), 0) ?? 0;

  return (
    <section className="engineering-control-center wide-page">
      {!privateWorkspace && <ModelConnections apiClient={apiClient} mode="engineering"/>}
      {review && <SharingNotice project={projectName.trim() || "New project"} model={cloudModel}
        onClose={()=>setReview(false)} onConfirm={value=>void confirmSharing(value)}/>}
      {!privateWorkspace && <section className="panel">
        <h2>Engineering access</h2>
        <p>{engineeringEnabled ? "Pair and approve your Mac in Devices, then select your local development root." : canRead ? "Your project lists are available. Building and modifying projects require an authorised execution environment for this account." : "Engineering access is disabled for this account."}</p>
        {canRead && workspaces.isSuccess && <p>{eligibleRoots.length} eligible workspaces · {projects.data?.projects.length ?? 0} projects · {deliveryCount} deliveries · {sessions.data?.sessions.length ?? 0} sessions</p>}
      </section>}
      {privateWorkspace && <details className="panel">
        <summary>Engineering dataset</summary>
        {dataset.data ? <>
          <p>{dataset.data.eligibleExamples} eligible · {dataset.data.excludedExamples} excluded · {dataset.data.failedAttempts} failed attempts</p>
          <p>Categories: {Object.entries(dataset.data.categories).map(([key, count]) => `${key}: ${count}`).join(", ") || "No accepted examples"}</p>
          <p>Source models: {Object.entries(dataset.data.models).map(([key, count]) => `${key}: ${count}`).join(", ") || "None"}</p>
          <p>Languages/frameworks: {[...Object.keys(dataset.data.languages), ...Object.keys(dataset.data.frameworks)].join(", ") || "None"}</p>
          <p>Frozen versions: {dataset.data.snapshots.map(value => `${value.key} (${value.members.length})`).join(", ") || "None"}</p>
          <p>Cloud performance comparison pending live baseline.</p>
        </> : <p>{dataset.isError ? "Dataset status unavailable." : "Loading dataset status…"}</p>}
      </details>}
      <div className="engineering-command-row">
        <div className="engineering-composer-stack">
        <div className="engineering-mode-switch" role="tablist" aria-label="Engineering mode">
          <button aria-selected={composerMode === "DELIVERY"} onClick={() => setComposerMode("DELIVERY")} role="tab" type="button">New delivery</button>
          <button disabled={!privateWorkspace} aria-selected={composerMode === "PROJECT"} onClick={() => setComposerMode("PROJECT")} role="tab" type="button">Modify project</button>
        </div>
        {composerMode === "DELIVERY" ? (
        <form className="panel engineering-request-form" onSubmit={submit}>
          {!privateWorkspace && <div className="ath-route">
            <label htmlFor="project-model">Project model</label>
            <select id="project-model" value={cloudModel} disabled={confirming || create.isPending}
              onChange={event=>{setCloudModel(event.target.value);setSharingError("");}}>
              <option value="">Local · {providers.data?.engineering?.model ?? "gemma3:4b"}</option>
              {chat?.models.map(model=><option key={model} value={model}>ChatGPT · {model}</option>)}
              {cloudModel && !chat?.models.includes(cloudModel) && <option value={cloudModel}>ChatGPT · reconnect required</option>}
            </select>
            {!chat && (providers.data?.chatgptConnectedElsewhere && !providers.isError
              ? <small>ChatGPT is connected in another session. Start the project there to use that connection.</small>
              : <a href="/ai">Connect ChatGPT in AI</a>)}
            {cloudModel && <small>Review sharing before this build starts.</small>}
          </div>}
          {sharingError && <p role="alert">{sharingError}</p>}
          {providers.data?.stopped && <p role="alert">Emergency stop is active. Builds are paused.</p>}
          {privateWorkspace && <label><input type="checkbox" checked={selfMode} onChange={(event) => {
            setSelfMode(event.target.checked); selfRequestKey.current = null;
          }} /> Improve Athena itself</label>}
          {selfMode ? <p>Uses this company's registered Athena repository. Work stops at a reviewed update candidate.</p> : null}
          <div className="engineering-terminal-topline" aria-hidden="true">
            <span className="engineering-terminal-dots"><i /><i /><i /></span>
            <span>engineering@governed:~</span>
            <span className="engineering-terminal-command">$ new delivery</span>
          </div>
          <div className="engineering-command-heading">
            <div>
              <p className="eyebrow">Alexa Engineering</p>
              <h2>What should I build?</h2>
            </div>
            <span className="engineering-scope-chip">policy scoped</span>
          </div>
          <label className="engineering-objective-console">
            <span aria-hidden="true">&gt;_</span>
            <textarea
              aria-label="Software objective"
              onChange={(event) => { setRequest(event.target.value); selfRequestKey.current = null; }}
              placeholder="Build me a responsive SaaS landing page with pricing, testimonials, FAQ and a dark design."
              required
              value={request}
            />
          </label>
          <div className="engineering-form-row">
            {!selfMode ? <>
            <input
              aria-label="Project name"
              onChange={(event) => setProjectName(event.target.value)}
              placeholder="Project name (optional)"
              value={projectName}
            />
            <select
              aria-label="Project mode"
              onChange={(event) => setMode(event.target.value as "NEW" | "EXISTING")}
              value={mode}
            >
              <option value="NEW">New project</option>
              <option disabled={!privateWorkspace} value="EXISTING">Existing repository</option>
            </select>
            {mode === "NEW" ? (
              <select
                aria-label="Development root"
                onChange={(event) => setRootId(event.target.value)}
                required
                value={rootId}
              >
                <option value="">Select governed development root</option>
                {eligibleRoots.map((root) => (
                  <option key={root.id} value={root.id}>
                    {root.displayName}
                  </option>
                ))}
              </select>
            ) : (
              <select
                aria-label="Existing engineering project"
                onChange={(event) => setRepositoryId(event.target.value)}
                required
                value={repositoryId}
              >
                <option value="">Select existing project</option>
                {projects.data?.projects.map((project) => (
                  <option key={project.repositoryId} value={project.repositoryId}>
                    {project.projectName} · {(project.status ?? project.repositoryStatus).replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            )}
            </> : null}
            <button
              disabled={
                !canBuild || create.isPending || confirming || (!privateWorkspace && providers.data?.stopped) ||
                !request ||
                (!selfMode && mode === "NEW" && !rootId) ||
                (!selfMode && mode === "EXISTING" && !repositoryId)
              }
              type="submit"
            >
              <Plus size={16} /> {create.isPending || confirming ? "Starting…" : cloudModel ? "Review and build" : "Build"}
            </button>
          </div>
          {create.isPending ? (
            <div
              aria-live="polite"
              className="engineering-build-progress"
              role="status"
            >
              <div
                aria-label="Starting engineering build"
                aria-valuetext="Creating the governed project and delivery"
                className="engineering-build-progress-track"
                role="progressbar"
              >
                <span />
              </div>
              <div>
                <strong>Starting governed build…</strong>
                <small>
                  Creating the project, checking its registered capabilities, and
                  preparing the delivery.
                </small>
              </div>
            </div>
          ) : null}
          {create.error instanceof ApiClientError &&
          create.error.code === "APPROVAL_REQUIRED" ? (
            <p className="form-error" role="alert">
              Project initialization is awaiting approval. Keep this Engineering tab
              open, open{" "}
              <a href="/approvals" rel="noreferrer" target="_blank">
                Approvals in a new tab
              </a>
              , approve the exact request, return here, then click Build again. Your
              build details will remain in this tab.
            </p>
          ) : create.error instanceof Error ? (
            <p className="form-error" role="alert">
              {create.error.message}
            </p>
          ) : null}
          {loadErrors.map((message) => (
            <p className="form-error" key={message} role="alert">
              {message}
            </p>
          ))}
          {privateWorkspace && firstRunMessage ? <p className="notice">{firstRunMessage}</p> : null}
        </form>
        ) : (
          <div className="panel engineering-request-form engineering-project-terminal">
            <div className="engineering-terminal-topline" aria-hidden="true">
              <span className="engineering-terminal-dots"><i /><i /><i /></span>
              <span>engineering@governed:~</span>
              <span className="engineering-terminal-command">$ modify project</span>
            </div>
            <div className="engineering-command-heading">
              <div><p className="eyebrow">Alexa Engineering</p><h2>What should I change?</h2></div>
              <span className="engineering-scope-chip">policy scoped</span>
            </div>
            <label className="engineering-project-picker-label" htmlFor="engineering-project-search">Project</label>
            <input
              aria-label="Search engineering projects"
              id="engineering-project-search"
              onChange={(event) => setProjectSearch(event.target.value)}
              placeholder="Search projects, repositories, or technologies"
              value={projectSearch}
            />
            <select
              aria-label="Project to modify"
              onChange={(event) => {
                setRepositoryId(event.target.value);
                if (event.target.value) window.localStorage.setItem("engineering-last-repository", event.target.value);
                else window.localStorage.removeItem("engineering-last-repository");
                setSelectedSessionId(null);
                setProjectRequest("");
                messageKey.current = null;
              }}
              value={repositoryId}
            >
              <option value="">Select a registered repository</option>
              {matchingProjects.map((project) => (
                <option key={project.repositoryId} value={project.repositoryId}>
                  {project.projectName} · {project.repositoryName}
                </option>
              ))}
            </select>
            {selectedProject ? (
              <div className="engineering-selected-project" role="status">
                <strong>{selectedProject.projectName}</strong>
                <span>{selectedProject.stack.join(" · ") || "Stack not indexed"}</span>
                <small>{selectedProject.defaultBranch} · {selectedProject.repositoryStatus} · Modified {new Date(selectedProject.lastModifiedAt).toLocaleString()}</small>
              </div>
            ) : (
              <p className="engineering-project-hint">Select an active repository in this company. Changes use the governed Engineering Manager and isolated worktrees.</p>
            )}
            {selectedProject ? (
              <>
                <div className="engineering-session-heading">
                  <span>Project session</span>
                  <small>{projectSessions.length ? `${projectSessions.length} available` : "First session will start with your change"}</small>
                </div>
                {projectSessions.length > 1 ? (
                  <select aria-label="Project session" onChange={(event) => setSelectedSessionId(event.target.value)} value={activeSessionId ?? ""}>
                    {projectSessions.map((session) => <option key={session.id} value={session.id}>{new Date(session.createdAt).toLocaleString()} · {session.messages.length} messages</option>)}
                  </select>
                ) : null}
                <div className="engineering-session-transcript" aria-label="Project conversation">
                  {projectSession.data?.session.messages.length ? projectSession.data.session.messages.map((message) => (
                    <article key={message.id}>
                      <span>{message.role === "OWNER" ? "YOU" : "ALEXA"}</span>
                      <p>{message.text}</p>
                      {message.deliveryId ? <button onClick={() => setSelectedId(message.deliveryId)} type="button">{message.state ?? "RUN"} · View full run</button> : null}
                    </article>
                  )) : <p className="engineering-project-hint">No modifications in this session yet.</p>}
                </div>
                {currentProjectRun || projectSession.data?.session.queuedRequests.some((item) => ["QUEUED", "READY", "BLOCKED"].includes(item.status)) ? (
                  <div className="engineering-session-queue">
                    {currentProjectRun && !["DONE", "DONE_WITH_WARNINGS", "FAILED", "CANCELLED", "BLOCKED", "OWNER_INPUT_REQUIRED"].includes(currentProjectRun.status) ? (
                      <div><span>CURRENT</span><strong>{currentProjectRun.request}</strong><small>{currentProjectRun.status.replaceAll("_", " ")}</small></div>
                    ) : null}
                    {projectSession.data?.session.queuedRequests.filter((item) => ["QUEUED", "READY", "BLOCKED"].includes(item.status)).map((item, index, items) => (
                      <div key={item.id}>
                        <span>QUEUED {index + 1}</span><strong>{item.instruction}</strong><small>{item.status}</small>
                        <div className="engineering-queue-actions">
                          <button aria-label="Move queued request up" disabled={index === 0 || updateProjectQueue.isPending} onClick={() => updateProjectQueue.mutate({ requestId: item.id, action: "MOVE_UP" })} type="button">↑</button>
                          <button aria-label="Move queued request down" disabled={index === items.length - 1 || updateProjectQueue.isPending} onClick={() => updateProjectQueue.mutate({ requestId: item.id, action: "MOVE_DOWN" })} type="button">↓</button>
                          <button disabled={updateProjectQueue.isPending} onClick={() => updateProjectQueue.mutate({ requestId: item.id, action: "CANCEL" })} type="button">Remove</button>
                          {index === 0 && (!currentProjectRun || ["DONE", "DONE_WITH_WARNINGS", "FAILED", "CANCELLED", "BLOCKED", "OWNER_INPUT_REQUIRED"].includes(currentProjectRun.status)) ? (
                            <button disabled={updateProjectQueue.isPending} onClick={() => updateProjectQueue.mutate({ requestId: item.id, action: "START_NEXT" })} type="button">Start next</button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
                {projectSession.data?.runs.length ? (
                  <div className="engineering-session-runs">
                    <span>Project history</span>
                    {projectSession.data.runs.slice().reverse().slice(0, 6).map((run) => (
                      <button key={run.deliveryId} onClick={() => setSelectedId(run.deliveryId)} type="button">
                        <span>{run.request}</span><small>{run.status.replaceAll("_", " ")} · {run.filesChanged} files · ${Number(run.costUsd).toFixed(4)} · {duration(run.durationMs)}</small>
                      </button>
                    ))}
                  </div>
                ) : null}
                {currentProjectRun && center.data?.delivery.id === currentProjectRun.deliveryId ? (
                  <div className="engineering-session-live" aria-live="polite">
                    <div><strong>{center.data.delivery.status.replaceAll("_", " ")}</strong><span>{center.data.overallProgress}% · {center.data.activeAgents.length} active engineers</span></div>
                    {center.data.timeline.at(-1) ? <p>{center.data.timeline.at(-1)!.summary}</p> : null}
                    <div className="engineering-session-validation">
                      {Object.entries(center.data.delivery.validation).map(([name, state]) => <span key={name}>{name} {state.replaceAll("_", " ")}</span>)}
                    </div>
                    {center.data.delivery.filesChanged.length ? <small>{center.data.delivery.filesChanged.length} changed files · {center.data.delivery.filesChanged.slice(0, 4).join(", ")}</small> : null}
                    {center.data.delivery.preview?.state === "RUNNING" && center.data.delivery.preview.url ? <a href={center.data.delivery.preview.url} rel="noreferrer" target="_blank">Open preview <ExternalLink size={13} /></a> : null}
                    {center.data.blocker ? <p className="form-error">{center.data.blocker.message} {center.data.blocker.action}</p> : null}
                  </div>
                ) : null}
                <form onSubmit={(event) => { event.preventDefault(); sendProjectMessage.mutate(); }}>
                  <label className="engineering-objective-console">
                    <span aria-hidden="true">&gt;_</span>
                    <textarea aria-label="Project modification instruction" onChange={(event) => { setProjectRequest(event.target.value); messageKey.current = null; }} placeholder="Ask Alexa to modify this project…" required value={projectRequest} />
                  </label>
                  <button disabled={!projectRequest.trim() || sendProjectMessage.isPending} type="submit">{sendProjectMessage.isPending ? "Starting…" : "Send change"}</button>
                </form>
              </>
            ) : null}
            {sendProjectMessage.error instanceof Error ? <p className="form-error" role="alert">{sendProjectMessage.error.message}</p> : null}
            {loadErrors.map((message) => <p className="form-error" key={message} role="alert">{message}</p>)}
          </div>
        )}
        </div>
        <div className="panel engineering-project-list">
          <div className="engineering-project-list-heading">
            <span>Session history</span>
            <small>{deliveryCount} runs</small>
          </div>
          {deliveries.data?.deliveries.slice(0, 8).map((item, index) => (
            <button
              className={item.id === selectedId ? "active" : ""}
              key={item.id}
              onClick={() => setSelectedId(item.id)}
              type="button"
            >
              <span className="engineering-project-run">{String(index + 1).padStart(2, "0")}</span>
              <strong>{item.projectName}</strong>
              <small>{item.status.replaceAll("_", " ")}</small>
            </button>
          ))}
          {deliveries.isSuccess && deliveryCount === 0 ? (
            <p className="engineering-project-list-empty">No prior runs.</p>
          ) : null}
        </div>
      </div>

      {!data ? (
        <div className="panel">
          <p>
            {composerMode === "PROJECT" && !repositoryId
              ? "Choose a registered project to open its engineering session."
              : composerMode === "PROJECT" && !currentProjectRun
                ? "No modifications in this project session yet. Describe the first change above."
                : deliveries.isPending || (Boolean(selectedId) && center.isPending)
              ? "Loading engineering state…"
              : deliveryCount === 0 && deliveries.isSuccess
                ? "No engineering deliveries yet. Choose a governed development root and start your first build."
                : center.error || deliveries.error
                  ? "Delivery state is unavailable. Review the error above and try again."
                  : "Select a recent project to see its delivery state."}
          </p>
        </div>
      ) : (
        <>
          <div className="engineering-mission-heading panel">
            <div className="engineering-terminal-topline engineering-run-topline" aria-hidden="true">
              <span>run://{data.delivery.id.slice(0, 8)}</span>
              <span className="engineering-terminal-command">live delivery state</span>
            </div>
            <div>
              <p className="eyebrow">{data.delivery.intent.replaceAll("_", " ")}</p>
              <h2>{data.delivery.projectName}</h2>
              <p>{data.delivery.sourceRequest}</p>
              {data.delivery.selfImprovement ? <p>
                {selfImprovement.data?.riskLevel ?? data.delivery.selfImprovement.riskLevel} risk ·
                {selfImprovement.data?.engineeringMode ?? data.delivery.selfImprovement.engineeringMode} path ·
                {selfImprovement.data?.requiresOwnerApproval ? "Owner approval required" : "Candidate creation only"}
              </p> : null}
              {data.delivery.selfImprovement && selfImprovement.data?.integration?.candidate?.status === "READY"
                ? <button type="button" disabled={rejectSelfImprovement.isPending}
                  onClick={() => rejectSelfImprovement.mutate()}>Reject update candidate</button> : null}
              {rejectSelfImprovement.error instanceof Error ? <p role="alert">{rejectSelfImprovement.error.message}</p> : null}
            </div>
            <div className={`engineering-status ${data.delivery.status.toLowerCase()}`}>
              {data.delivery.status.replaceAll("_", " ")}
            </div>
          </div>
          {control.error instanceof Error ? <p className="form-error" role="alert">{formatEngineeringLoadError(control.error, "Unable to update this engineering run.")}</p> : null}
          {data.blocker && ["BLOCKED", "FAILED", "DONE_WITH_WARNINGS", "OWNER_INPUT_REQUIRED"].includes(data.delivery.status) ? (
            <div className="panel engineering-blocker" role="alert">
              <div><p className="eyebrow">Blocked · {data.blocker.category.replaceAll("_", " ")}</p><h2>{data.blocker.message}</h2><p>{data.blocker.action}</p>{data.blocker.category === "BUDGET_EXCEEDED" ? <a href="/ai?tab=usage">Open AI Usage</a> : null}</div>
              {data.blocker.category !== "REVIEW_CHANGES_REQUIRED" ? <button disabled={control.isPending || (data.delivery.status !== "BLOCKED" && !(["FAILED", "DONE_WITH_WARNINGS"].includes(data.delivery.status) && ["INTEGRATION_EVIDENCE_MISMATCH", "INTEGRATION_SCOPE_MISMATCH", "INTEGRATION_REPAIR_PENDING", "REVIEWER_UNAVAILABLE", "MODEL_PROVIDER_UNAVAILABLE", "BUDGET_EXCEEDED", "DEPENDENCY_PREPARATION_FAILED", "PREVIEW_FAILED", "MERGE_CONFLICT", "DEVICE_OFFLINE"].includes(data.blocker.category)))} onClick={() => control.mutate("resume")} type="button"><RotateCcw size={15} /> Retry</button> : null}
            </div>
          ) : null}
          <div className="metric-grid engineering-metrics">
            <article>
              <span>Task progress</span>
              <strong>{data.overallProgress}%</strong>
            </article>
            <article>
              <span>Elapsed</span>
              <strong>{duration(data.elapsedMs)}</strong>
            </article>
            <article>
              <span>Agents</span>
              <strong>{data.activeAgents.length} active</strong>
            </article>
            <article>
              <span>Cost</span>
              <strong>${totalCost.toFixed(4)}</strong>
            </article>
            <article>
              <span>Tasks</span>
              <strong>
                {data.completedTasks}/{data.totalTasks}
              </strong>
            </article>
            <article>
              <span>Preview</span>
              <strong>{data.delivery.preview?.state ?? "WAITING"}</strong>
            </article>
          </div>
          <div className="engineering-progress-track">
            <span style={{ width: `${data.overallProgress}%` }} />
          </div>
          <div className="engineering-grid">
            <section className="panel">
              <div className="panel-heading">
                <h2><span className="engineering-panel-index">01</span> Features</h2>
                <small>Derived from real task state</small>
              </div>
              <div className="engineering-feature-list">
                {data.delivery.features.map((feature) => (
                  <article key={feature.id}>
                    <span className={`feature-dot ${feature.status.toLowerCase()}`} />{" "}
                    <strong>{feature.name}</strong>
                    <small>{feature.status.replaceAll("_", " ")}</small>
                  </article>
                ))}
              </div>
            </section>
            <section className="panel">
              <div className="panel-heading">
                <h2><span className="engineering-panel-index">02</span> Validation</h2>
                <small>Configured project checks</small>
              </div>
              <div className="engineering-validation-list">
                {Object.entries(data.delivery.validation).map(([name, state]) => (
                  <article key={name}>
                    <span>{name}</span>
                    <strong
                      className={
                        state === "PASS" || state === "PASS_WITH_WARNINGS"
                          ? "pass"
                          : state === "FAIL"
                            ? "fail"
                            : ""
                      }
                    >
                      {state.replaceAll("_", " ")}
                    </strong>
                  </article>
                ))}
              </div>
            </section>
            <section className="panel">
              <div className="panel-heading">
                <h2><span className="engineering-panel-index">03</span> Active work</h2>
                <small>{data.activeAgents.length} bounded workers</small>
              </div>
              {data.activeAgents.length ? (
                <div className="engineering-agent-list">
                  {data.activeAgents.map((agent) => (
                    <article key={agent.taskId}>
                      <Bot size={17} />
                      <div>
                        <strong>{agent.role.replaceAll("_", " ")}</strong>
                        <span>{agent.taskTitle}</span>
                      </div>
                      <small>
                        {agent.modelTier} · {duration(agent.elapsedMs)} · attempt{" "}
                        {agent.attempt}
                      </small>
                    </article>
                  ))}
                </div>
              ) : (
                <p>No agents currently active.</p>
              )}
            </section>
            <section className="panel">
              <div className="panel-heading">
                <h2><span className="engineering-panel-index">04</span> Model economics</h2>
                <small>Actual completed task usage</small>
              </div>
              <div className="engineering-validation-list">
                {data.delivery.modelUsage.map((usage) => (
                  <article key={usage.tier}>
                    <span>{usage.tier}</span>
                    <strong>
                      {usage.calls} calls · ${Number(usage.costUsd).toFixed(4)}
                    </strong>
                  </article>
                ))}
              </div>
            </section>
          </div>
          <section className="panel engineering-preview-panel">
            <div>
              <p className="eyebrow">Preview endpoint</p>
              <h2>Local preview</h2>
              <p>
                {data.delivery.preview?.state === "RUNNING"
                  ? `Healthy at ${data.delivery.preview.url}`
                  : data.delivery.preview?.state === "STOPPED"
                    ? "Preview is stopped. Restart it to run the registered development server."
                    : "Preview will appear only after integration, validation, and review pass."}
              </p>
              {preview.error instanceof Error ? (
                <p className="form-error" role="alert">
                  {formatEngineeringLoadError(preview.error, "Unable to update the local preview.")}
                </p>
              ) : null}
            </div>
            <div className="engineering-actions">
              {data.delivery.preview?.url &&
              data.delivery.preview.state === "RUNNING" ? (
                <a href={data.delivery.preview.url} rel="noreferrer" target="_blank">
                  <ExternalLink size={15} /> Open preview
                </a>
              ) : null}
              <button
                disabled={!data.delivery.preview || preview.isPending}
                onClick={() => preview.mutate("restart")}
                type="button"
              >
                <RotateCcw size={15} /> Restart
              </button>
              <button
                disabled={!data.delivery.preview || preview.isPending}
                onClick={() => preview.mutate("stop")}
                type="button"
              >
                <Square size={15} /> Stop
              </button>
            </div>
          </section>
          <section className="panel engineering-controls">
            <div className="engineering-controls-label">
              <p className="eyebrow">Run controls</p>
              <span>Owner actions</span>
            </div>
            <div className="engineering-actions">
              {data.recoveryAvailable ? (
                <button disabled={control.isPending} onClick={() => control.mutate("recover")} type="button">
                  <RotateCcw size={15} /> Recover stalled task
                </button>
              ) : null}
              <button
                disabled={
                  control.isPending ||
                  data.delivery.status === "PAUSED" ||
                  ["DONE", "DONE_WITH_WARNINGS", "FAILED", "CANCELLED"].includes(
                    data.delivery.status,
                  )
                }
                onClick={() => control.mutate("pause")}
                type="button"
              >
                <CirclePause size={15} /> Pause
              </button>
              <button
                disabled={control.isPending || data.delivery.status !== "PAUSED"}
                onClick={() => control.mutate("resume")}
                type="button"
              >
                <CirclePlay size={15} /> Resume
              </button>
              <button
                className="danger-button"
                disabled={
                  control.isPending ||
                  ["CANCELLED", "DONE", "DONE_WITH_WARNINGS"].includes(
                    data.delivery.status,
                  )
                }
                onClick={() => control.mutate("cancel")}
                type="button"
              >
                <Square size={15} /> Cancel
              </button>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                addInstruction.mutate();
              }}
            >
              <input
                aria-label="Additional engineering instruction"
                disabled={[
                  "DONE",
                  "DONE_WITH_WARNINGS",
                  "FAILED",
                  "CANCELLED",
                ].includes(data.delivery.status)}
                onChange={(event) => setInstruction(event.target.value)}
                placeholder="Also add an FAQ…"
                value={instruction}
              />
              <button
                disabled={
                  !instruction ||
                  addInstruction.isPending ||
                  ["DONE", "DONE_WITH_WARNINGS", "FAILED", "CANCELLED"].includes(
                    data.delivery.status,
                  )
                }
                type="submit"
              >
                Add instruction
              </button>
            </form>
          </section>
          <div className="engineering-grid">
            <section className="panel">
              <div className="panel-heading">
                <h2><span className="engineering-panel-index">05</span> Activity</h2>
                <Activity size={17} />
              </div>
              <div className="engineering-timeline">
                {data.timeline
                  .slice()
                  .reverse()
                  .slice(0, 20)
                  .map((event) => (
                    <article key={event.id}>
                      <Timer size={14} />
                      <div>
                        <strong>{event.summary}</strong>
                        <small>
                          {new Date(event.at).toLocaleTimeString()} ·{" "}
                          {event.type.replaceAll("_", " ")}
                        </small>
                      </div>
                    </article>
                  ))}
              </div>
            </section>
            <section className="panel">
              <div className="panel-heading">
                <h2><span className="engineering-panel-index">06</span> Changed files</h2>
                <WalletCards size={17} />
              </div>
              {data.codingModels.filter(value => value.model).map(value => <p key={value.taskId}>
                Model: {value.provider === "athena_coder" ? "AthenaCoder" : value.model}
                {value.localAttempt === "UNKNOWN" ? "" : ` · Local attempt: ${value.localAttempt}`}
              </p>)}
              <div className="engineering-files">
                {data.delivery.filesChanged.length ? (
                  data.delivery.filesChanged.map((file) => (
                    <code key={file}>{file}</code>
                  ))
                ) : (
                  <p>Integrated file evidence will appear here.</p>
                )}
              </div>
              {data.delivery.warnings.filter((warning) =>
                !(["DONE", "DONE_WITH_WARNINGS"].includes(data.delivery.status) &&
                  warning === "Source workspace changes differ from the completed task result.")
              ).map((warning) => (
                <p className="form-error" key={warning}>
                  {warning}
                </p>
              ))}
            </section>
          </div>
          {integration.data?.candidate ? (
            <section className="panel" aria-label="Governed integration candidate">
              <div className="panel-heading"><h2>Reviewed project update</h2></div>
              <p>Candidate {integration.data.candidate.id} · {integration.data.candidate.status}</p>
              <p>{integration.data.candidate.diffSummary}</p>
              <p>{integration.data.candidate.filesChanged.length} changed files. Review and validation evidence remain attached to this candidate.</p>
              {integration.data.candidate.risks.map((risk) => <p key={risk}>Risk: {risk}</p>)}
              {integration.data.candidate.warnings.map((warning) => <p key={warning}>Review warning: {warning}</p>)}
              {integration.data.candidate.status === "READY" ? (
                <>
                  <p>This update is not yet applied to the registered project. Applying it requires an exact, recent-authenticated approval; the first attempt may create that request.</p>
                  <button disabled={mergeCandidate.isPending} onClick={() => mergeCandidate.mutate()} type="button">
                    Apply reviewed candidate
                  </button>
                </>
              ) : null}
              {integration.data.candidate.status === "MERGED" ? <p>Applied to the registered project.</p> : null}
              {mergeCandidate.error instanceof ApiClientError && mergeCandidate.error.code === "MERGE_APPROVAL_REQUIRED" ? (
                <p role="alert">An exact merge approval is required. <a href="/approvals">Open Approvals</a>, approve this candidate with recent authentication, then return and apply it again.</p>
              ) : mergeCandidate.error ? (
                <p className="form-error" role="alert">{formatEngineeringLoadError(mergeCandidate.error, "Unable to apply this candidate.")}</p>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </section>
  );
};
