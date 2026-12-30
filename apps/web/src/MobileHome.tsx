import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowUpRight,
  Bell,
  Bot,
  Boxes,
  Brain,
  Building2,
  ChevronRight,
  Code2,
  Cpu,
  FlaskConical,
  FolderGit2,
  Layers,
  Megaphone,
  MessageCircle,
  Palette,
  Plug,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Sparkles,
  Target,
  Workflow,
  Zap,
} from "lucide-react";
import type { OnboardingProfile, ProductFeature } from "@alexa-control/shared";
import type { ApiClient } from "./api.js";
import { LayoutEditor } from "./HomeLayout.js";
import {
  defaults,
  headings,
  options,
  type Pin,
  type Section,
  type Topic,
} from "./homePreferences.js";
import { GeneratedPdfDownload } from "./GeneratedDocument.js";
import { byTime, date, homeActivity } from "./homeActivity.js";
import "./mobile-home.css";

const tools = {
  agents: ["Agents", Bot],
  engineering: ["Athena Coder", Code2],
  marketing: ["Campaigns", Megaphone],
  conversation: ["Ask", MessageCircle],
  workflows: ["Workflows", Workflow],
  automation: ["Automation", Zap],
  memory: ["Memory", Brain],
  devices: ["Devices", Cpu],
  settings: ["Compute", Cpu],
  companies: ["Companies", Building2],
  lab: ["Athena Lab", FlaskConical],
  workspace: ["Workspace", Boxes],
  applications: ["Apps", Layers],
  ai: ["AI models", Sparkles],
  objectives: ["Goals", Target],
  skills: ["Skills", Sparkles],
  repositories: ["Repositories", FolderGit2],
  research: ["Research", Search],
  design: ["Design", Palette],
  integrations: ["Integrations", Plug],
} as const;
const paths: Partial<Record<Pin, string>> = {
  repositories: "/engineering?tab=repositories",
  research: "/marketing",
  design: "/marketing",
  integrations: "/applications?tab=integrations",
  settings: "/settings?section=compute",
};
const gates: Partial<Record<Pin, ProductFeature>> = {
  agents: "agents",
  objectives: "agents",
  engineering: "engineering",
  repositories: "engineering",
  marketing: "marketing",
  design: "marketing",
  research: "marketing",
  workflows: "automation",
  automation: "automation",
  conversation: "workspace",
  memory: "memory",
  devices: "workspace",
  applications: "workspace",
  workspace: "workspace",
  ai: "workspace",
  integrations: "workspace",
};
const cache = { staleTime: 60_000, retry: false, refetchOnWindowFocus: true } as const;
const feedback = () => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ios = window as Window & {
    webkit?: {
      messageHandlers?: {
        athenaHomeSelection?: { postMessage: (value: string) => void };
      };
    };
  };
  const selection = ios.webkit?.messageHandlers?.athenaHomeSelection;
  if (selection) selection.postMessage("selection");
  else navigator.vibrate?.(8);
};
type Props = {
  apiClient: ApiClient;
  navigate: (path: string) => void;
  name: string;
  company: string;
  profile: OnboardingProfile | undefined;
  personalise: () => void;
  status: Awaited<ReturnType<ApiClient["getCommercialStatus"]>>;
  labHref: string | undefined;
  header: HTMLElement | null;
  approvals: UseQueryResult<Awaited<ReturnType<ApiClient["getApprovals"]>>>;
};

function current<T>(query: UseQueryResult<T>) {
  return query.isEnabled && !query.isError ? query.data : undefined;
}

export function MobileEmergencyStop({ apiClient }: { apiClient: ApiClient }) {
  const client = useQueryClient();
  const safety = useQuery({
    ...cache,
    queryKey: ["security-status"],
    queryFn: apiClient.getSecurityStatus,
    refetchInterval: 15_000,
  });
  const stop = useMutation({
    mutationFn: apiClient.emergencyStop,
    onSuccess: async () => {
      await Promise.all(
        ["security-status", "security-readiness", "system-status"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
  const active =
    safety.data?.emergencyStopActive ||
    (stop.isSuccess && stop.submittedAt >= safety.dataUpdatedAt);
  return (
    <button
      className="mh-stop"
      disabled={stop.isPending || active || !navigator.onLine}
      onClick={() => stop.mutate()}
      aria-live="polite"
    >
      <ShieldAlert size={16} />
      {active ? "Stop active" : stop.isError ? "Stop failed · Retry" : "Emergency stop"}
    </button>
  );
}

export function MobileHome({
  apiClient,
  navigate,
  name,
  company,
  profile,
  personalise,
  status,
  labHref,
  approvals,
  header,
}: Props) {
  const lab = Boolean(labHref);
  const owner = status.mode === "PRIVATE_WORKSPACE";
  const can = (feature: ProductFeature) =>
    owner || status.effectiveEntitlements?.features.includes(feature) === true;
  const client = useQueryClient();
  const layout = profile?.preferences.home ?? defaults;
  const shown = (section: Section) => !layout.hidden.includes(section);
  const topic = (id: Topic) => layout.topics.includes(id);
  const [edit, setEdit] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [more, setMore] = useState(false);
  const [moreActivity, setMoreActivity] = useState(false);
  const root = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const inbox = useRef<HTMLDialogElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const preferences = profile?.preferences;
  const interests = [
    ...(preferences?.roles ?? []),
    ...(preferences?.objectives ?? []),
    preferences?.customRole,
    preferences?.customObjective,
  ].join(" ");
  const engineeringInterest =
    /software|developer|engineer|build|code|repository|founder/i.test(interests);
  const marketingInterest =
    /campaign|advertis|market|design|content|business|founder/i.test(interests);
  const computerInterest =
    engineeringInterest ||
    layout.pins.includes("devices") ||
    layout.pins.includes("settings");
  const work = shown("work") || shown("activity");
  const canEngineer =
    can("engineering") && (owner || status.engineeringEnabled === true);
  const goals = useQuery({
    ...cache,
    queryKey: ["objectives"],
    queryFn: apiClient.getObjectives,
    enabled: can("agents"),
    refetchInterval: 30_000,
  });
  const agents = useQuery({
    ...cache,
    queryKey: ["agents-dashboard"],
    queryFn: apiClient.getAgentsDashboard,
    enabled: can("agents"),
    refetchInterval: 30_000,
  });
  const workforce = useQuery({
    ...cache,
    queryKey: ["workforce-runtime"],
    queryFn: apiClient.getWorkforceRuntime,
    enabled: owner && (topic("agents") || shown("progress") || work),
    refetchInterval: 30_000,
  });
  const conversations = useQuery({
    ...cache,
    queryKey: ["conversation-center"],
    queryFn: apiClient.getConversationCenter,
    enabled: can("workspace") && (shown("chats") || topic("conversations")),
  });
  const workflows = useQuery({
    ...cache,
    queryKey: ["workflows"],
    queryFn: apiClient.getWorkflows,
    enabled: can("automation") && (work || topic("workflows")),
  });
  const schedules = useQuery({
    ...cache,
    queryKey: ["task-center"],
    queryFn: apiClient.getTaskCenter,
    enabled: can("automation") && (shown("activity") || topic("schedules")),
  });
  const docs = useQuery({
    ...cache,
    queryKey: ["generated-documents"],
    queryFn: apiClient.getGeneratedDocuments,
    enabled: owner && (shown("work") || topic("documents")),
  });
  const campaigns = useQuery({
    ...cache,
    queryKey: ["marketing-campaigns"],
    queryFn: apiClient.getMarketingCampaigns,
    enabled:
      can("marketing") &&
      (work || topic("campaigns")) &&
      (owner || marketingInterest || layout.pins.includes("marketing")),
  });
  const engineering = useQuery({
    ...cache,
    queryKey: ["engineering-deliveries"],
    queryFn: apiClient.getEngineeringDeliveries,
    enabled:
      canEngineer &&
      (work || topic("engineering")) &&
      (owner || engineeringInterest || layout.pins.includes("engineering")),
  });
  const integrations = useQuery({
    ...cache,
    queryKey: ["integrations-dashboard"],
    queryFn: apiClient.getIntegrationsDashboard,
    enabled: owner && topic("integrations"),
  });
  const devices = useQuery({
    ...cache,
    queryKey: ["devices"],
    queryFn: apiClient.getDevices,
    enabled: owner && (shown("compute") || shown("activity")),
  });
  const compute = useQuery({
    ...cache,
    queryKey: [
      "compute",
      client.getQueryData<{ user: { id: string } }>(["auth-session"])?.user.id,
      apiClient.computeCompany(),
    ],
    queryFn: apiClient.getCompute,
    enabled:
      shown("compute") && (owner || computerInterest || status.account?.plan === "PRO"),
  });
  const sources = [
    goals,
    agents,
    workforce,
    approvals,
    conversations,
    workflows,
    schedules,
    docs,
    campaigns,
    engineering,
    integrations,
    devices,
    compute,
  ].filter((q) => q.isEnabled);
  const failures = sources.filter((q) => q.isError);
  const pending = sources.some((q) => q.isPending);
  const latest = Math.max(0, ...sources.map((source) => source.dataUpdatedAt));
  const stale = sources.some((q) => q.isStale && !q.isFetching && !q.isPending);
  const checking = sources.some((q) => q.isFetching);
  const connection = !online
    ? "Offline"
    : failures.length
      ? "Partial"
      : pending
        ? "Checking"
        : stale
          ? "Cached"
          : checking
            ? "Syncing"
            : "Connected";
  const goalsData = current(goals);
  const agentsData = current(agents);
  const workforceData = current(workforce);
  const workflowsData = current(workflows);
  const schedulesData = current(schedules);
  const campaignsData = current(campaigns);
  const engineeringData = current(engineering);
  const integrationsData = current(integrations);
  const devicesData = current(devices);
  const { active, events, updates, upcoming, running, runningCount } = useMemo(
    () =>
      homeActivity({
        goals: goalsData,
        agents: agentsData,
        workforce: workforceData,
        workflows: workflowsData,
        schedules: schedulesData,
        campaigns: campaignsData,
        engineering: engineeringData,
        integrations: integrationsData,
        devices: devicesData,
      }),
    [
      goalsData,
      agentsData,
      workforceData,
      workflowsData,
      schedulesData,
      campaignsData,
      engineeringData,
      integrationsData,
      devicesData,
    ],
  );
  const history = current(conversations);
  const chats =
    history?.sessions
      .filter(
        (session) =>
          !session.archivedAt &&
          (session.lastUserMessageAt || session.lastAssistantMessageAt),
      )
      .sort(byTime)
      .slice(0, 3) ?? [];
  const resume = (id: string) => "/conversation?thread=" + encodeURIComponent(id);
  const requests = online ? current(approvals) : undefined;
  const count = requests?.length;
  const documents = current(docs) ?? [];
  const workItems = updates.filter((item) => item.deliverable).slice(0, 3);
  const brief: { title: string; path: string; detail?: string }[] = [];
  if (requests?.length)
    brief.push({
      title:
        requests.length === 1
          ? "One approval needs your review"
          : requests.length + " approvals need review",
      path: "/approvals?request=" + encodeURIComponent(requests[0]!.id),
      detail: requests[0]!.toolName.replace(/[._]/g, " "),
    });
  const attention = updates.filter(
    (item) => item.review && (item.topic === "goals" || topic(item.topic)),
  );
  brief.push(...attention.slice(0, 2));
  if (topic("goals")) {
    const currentGoal = active.find((goal) => !goal.review && goal.status === "ACTIVE");
    if (currentGoal)
      brief.push({
        title: currentGoal.title,
        path: currentGoal.path,
        detail:
          currentGoal.stage ??
          (currentGoal.progress !== undefined
            ? currentGoal.progress + "% executed"
            : currentGoal.detail),
      });
  }
  if (topic("agents") && runningCount)
    brief.push({
      title: runningCount + (runningCount === 1 ? " agent working" : " agents working"),
      detail: running.slice(0, 2).join(", "),
      path: "/agents",
    });
  if (topic("schedules") && upcoming[0]) brief.push(upcoming[0]);
  for (const kind of [
    "goals",
    "engineering",
    "campaigns",
    "workflows",
    "agents",
  ] as const) {
    if (!topic(kind)) continue;
    const item = updates.find(
      (update) =>
        update.topic === kind &&
        !update.review &&
        (update.deliverable || (kind !== "goals" && kind !== "agents")),
    );
    if (item) brief.push(item);
  }
  if (topic("documents") && documents[0])
    brief.push({ title: documents[0].title, detail: "Download PDF", path: "#pdf" });
  if (topic("conversations") && chats[0])
    brief.push({
      title: chats[0].title,
      detail: "Resume conversation",
      path: resume(chats[0].id),
    });
  const available: Partial<Record<Pin, string>> = {};
  for (const id of Object.keys(tools) as Pin[]) {
    const gate = gates[id];
    if (
      (gate && !can(gate)) ||
      (id === "lab" && (!owner || !lab)) ||
      (id === "companies" && !owner && status.account?.plan !== "BUSINESS") ||
      (["skills", "devices", "repositories", "workspace"].includes(id) && !owner) ||
      (id === "engineering" && !canEngineer)
    )
      continue;
    available[id] =
      id === "settings" && !owner && status.account?.plan === "FREE"
        ? "Account"
        : tools[id][0];
  }
  const topics = (Object.keys(options) as Topic[]).filter(
    (id) =>
      ({
        goals: can("agents"),
        agents: can("agents"),
        workflows: can("automation"),
        conversations: can("workspace"),
        documents: owner,
        engineering: canEngineer,
        campaigns: can("marketing"),
        integrations: owner,
        schedules: can("automation"),
      })[id],
  );
  const suggested: Pin[] = [];
  if (/founder|business owner/i.test(interests))
    suggested.push("agents", "companies", "marketing", "engineering");
  if (engineeringInterest)
    suggested.push("engineering", "repositories", "objectives", "settings");
  if (/design|creative|illustrat/i.test(interests))
    suggested.push("design", "marketing", "conversation");
  if (marketingInterest)
    suggested.push("marketing", "research", "workflows", "conversation");
  if (/student|research|analys|study/i.test(interests))
    suggested.push("conversation", "memory", "objectives", "workflows");
  if (/research/i.test(interests) && lab) suggested.unshift("lab");
  if (/financial|finance/i.test(interests))
    suggested.push("conversation", "workflows", "agents");
  if (active.length) suggested.push("objectives");
  if (chats.length) suggested.push("conversation");
  if (events.filter((item) => item.topic === "workflows").length > 1)
    suggested.push("workflows");
  const recommended = [
    ...new Set([
      ...suggested,
      ...(profile?.recommendations.map((r) => r.route.slice(1) as Pin) ?? []),
      "agents",
      "workflows",
      "memory",
      "automation",
      "conversation",
      "ai",
      "settings",
    ] as Pin[]),
  ].filter((id) => available[id] && available[id] !== "Account");
  const pins = [
    ...new Set([...layout.pins, ...(layout.recommendations ? recommended : [])]),
  ]
    .filter((id) => available[id] && !layout.hiddenPins?.includes(id))
    .slice(0, Math.max(4, layout.pins.length));
  function go(path: string) {
    dialog.current?.close();
    inbox.current?.close();
    feedback();
    navigate(path);
    root.current?.parentElement?.scrollTo(0, 0);
  }
  async function refresh() {
    if (refreshing || !online) return;
    setRefreshing(true);
    try {
      await Promise.all(
        sources.map((query) => query.refetch({ cancelRefetch: false })),
      );
    } finally {
      setRefreshing(false);
    }
  }
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const displayName =
    layout.preferredName?.trim() || name.trim().split(/\s+/)[0] || "there";
  const workspace = company && !/^default company$/i.test(company) ? company : "";
  const summary = [
    workspace,
    count ? count + (count === 1 ? " approval pending" : " approvals pending") : "",
    active.length
      ? active.length + (active.length === 1 ? " open objective" : " open objectives")
      : "",
    runningCount
      ? runningCount + (runningCount === 1 ? " agent working" : " agents working")
      : "",
  ].filter(Boolean);
  const limitedAccount = !can("workspace") && status.account;
  const accountSummary = limitedAccount
    ? [
        "Athena " + limitedAccount.plan.toLowerCase(),
        status.availableUnits != null &&
          status.availableUnits.toLocaleString() + " units available",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const summaryText =
    summary.join(" · ") ||
    accountSummary ||
    (chats[0] ? "Last conversation · " + chats[0].title : "") ||
    (pending
      ? "Checking your workspace…"
      : preferences?.firstObjective ||
        upcoming[0]?.title ||
        "Plan your first objective with Athena.");
  const openNextStep = () => {
    if (can("workspace")) go("/conversation");
    else if (profile) personalise();
    else go("/settings");
  };
  const limits = status.effectiveEntitlements?.limits;
  const view = current(compute);
  const local = view?.localRuntime;
  const trusted = devicesData?.filter((d) => d.trustStatus === "TRUSTED") ?? [];
  const formatCount = (value: number | undefined) => (online ? (value ?? "—") : "—");
  const feature = (section: Section, content: React.ReactNode, path?: string) => (
    <section key={section} id={"home-" + section}>
      <header>
        <h2>{headings[section]}</h2>
        {path && (
          <button
            aria-label={"View all " + headings[section].toLowerCase()}
            onClick={() => go(path)}
          >
            View all
          </button>
        )}
      </header>
      {content}
    </section>
  );
  const row = (
    title: string,
    detail: string,
    path: string,
    key = path + title + detail,
  ) => (
    <button className="mh-row" key={key} onClick={() => go(path)}>
      <span>
        {title}
        <small>{detail}</small>
      </span>
      <ChevronRight size={17} />
    </button>
  );
  function section(id: Section) {
    switch (id) {
      case "progress":
        return (
          can("agents") &&
          feature(
            id,
            <>
              {active.slice(0, 3).map((goal) => (
                <button className="mh-goal" key={goal.id} onClick={() => go(goal.path)}>
                  <strong>{goal.title}</strong>
                  <small>
                    {[goal.detail, goal.specialist, goal.stage]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {goal.total > 0 && (
                    <small>
                      {goal.progress === undefined
                        ? goal.total + " planned " + goal.unit
                        : goal.done +
                          "/" +
                          goal.total +
                          " " +
                          goal.unit +
                          " · " +
                          goal.progress +
                          "% executed"}
                    </small>
                  )}
                  {goal.progress !== undefined && (
                    <progress
                      aria-label={goal.title + " execution"}
                      max={100}
                      value={goal.progress}
                    />
                  )}
                </button>
              ))}
              {!active.length && (
                <p>
                  {goals.isError
                    ? "Goals unavailable"
                    : goals.isPending
                      ? "Loading goals…"
                      : "No open objectives"}
                </p>
              )}
            </>,
            "/objectives",
          )
        );
      case "shortcuts":
        return (
          pins.length > 0 &&
          feature(
            id,
            <div className="mh-pins">
              {pins.map((pin) => {
                const Icon = tools[pin][1];
                if (pin === "lab" && labHref) {
                  return <a key={pin} href={labHref}><Icon size={20} />{available[pin]}</a>;
                }
                return (
                  <button
                    key={pin}
                    onClick={() =>
                      go(
                        available[pin] === "Account"
                          ? "/settings"
                          : (paths[pin] ?? "/" + pin),
                      )
                    }
                  >
                    <Icon size={20} />
                    {available[pin]}
                  </button>
                );
              })}
            </div>,
          )
        );
      case "chats":
        return (
          can("workspace") &&
          feature(
            id,
            chats.length ? (
              chats.map((chat) => {
                const context = history?.topics.find(
                  (item) => item.id === chat.currentTopicId,
                )?.title;
                return row(
                  chat.title,
                  [date(chat.updatedAt), context, "Resume"].filter(Boolean).join(" · "),
                  resume(chat.id),
                );
              })
            ) : (
              <p>
                {conversations.isError
                  ? "History unavailable"
                  : conversations.isPending
                    ? "Loading…"
                    : "Start a conversation in Ask"}
              </p>
            ),
            "/conversation",
          )
        );
      case "work":
        return (
          (workItems.length > 0 || documents.length > 0) &&
          feature(
            id,
            <>
              {documents.slice(0, 3).map((document) => (
                <GeneratedPdfDownload
                  key={document.documentId}
                  document={document}
                  apiClient={apiClient}
                />
              ))}
              {workItems.map((item) => row(item.title, item.detail, item.path))}
            </>,
          )
        );
      case "activity":
        return (
          events.length > 0 &&
          feature(
            id,
            <>
              {events
                .slice(0, moreActivity ? 12 : 3)
                .map((item, index) =>
                  row(
                    item.title,
                    date(item.updatedAt) + " · " + item.detail,
                    item.path,
                    item.path + item.updatedAt + index,
                  ),
                )}
              {events.length > 3 && (
                <button
                  aria-expanded={moreActivity}
                  onClick={() => setMoreActivity(!moreActivity)}
                >
                  {moreActivity ? "Show less" : "See more updates"}
                </button>
              )}
            </>,
            owner ? "/security?tab=audit" : undefined,
          )
        );
      case "compute":
        return (
          (!!trusted.length ||
            local?.enabled ||
            !!view?.lab.length ||
            !!view?.running ||
            computerInterest) &&
          feature(
            id,
            <>
              {trusted
                .slice(0, 2)
                .map((device) =>
                  row(
                    device.deviceName,
                    device.lastSeen
                      ? "Last seen " + date(device.lastSeen)
                      : "Trusted · connectivity unverified",
                    "/devices",
                  ),
                )}
              {local?.enabled &&
                row(
                  "Local runtime",
                  local.stopped
                    ? "Stopped"
                    : local.activeReservations + " active reservations",
                  paths.settings!,
                )}
              {view &&
                row(
                  "Cloud compute",
                  view.stopped
                    ? "Stopped"
                    : view.pro
                      ? "Provider offline"
                      : "Requires Pro",
                  paths.settings!,
                )}
              {!!view?.running &&
                row(
                  "Workspace usage",
                  view.running +
                    " running objectives · " +
                    view.agents +
                    " agents on lease",
                  paths.settings!,
                )}
              {view?.rehearsal &&
                !!view.lab.length &&
                row(
                  "Cloud rehearsals",
                  view.lab.filter((r) => r.status === "running").length +
                    " running · $" +
                    (view.lab.reduce((sum, r) => sum + r.reserved, 0) / 100).toFixed(
                      2,
                    ) +
                    " reserved in simulation",
                  paths.settings!,
                )}
              {compute.isError && <p>Compute unavailable</p>}
            </>,
            paths.settings,
          )
        );
    }
  }

  return (
    <article
      className="mobile-home"
      ref={root}
      aria-label="Athena Home"
      onTouchStart={(event) => {
        const touch = event.touches[0];
        start.current =
          event.touches.length === 1 &&
          touch &&
          root.current?.parentElement?.scrollTop === 0 &&
          !(event.target as Element).closest("dialog")
            ? { x: touch.clientX, y: touch.clientY }
            : null;
      }}
      onTouchMove={(event) => {
        const touch = event.touches[0];
        if (!start.current || !touch) return;
        const delta = touch.clientY - start.current.y;
        if (
          event.touches.length !== 1 ||
          Math.abs(touch.clientX - start.current.x) > Math.abs(delta)
        ) {
          start.current = null;
          setPull(0);
          return;
        }
        setPull(Math.min(96, Math.max(0, delta)));
      }}
      onTouchCancel={() => {
        start.current = null;
        setPull(0);
      }}
      onTouchEnd={() => {
        if (pull >= 80) {
          feedback();
          void refresh();
        }
        setPull(0);
        start.current = null;
      }}
    >
      {pull > 0 && (
        <small>{pull >= 80 ? "Release to refresh" : "Pull to refresh"}</small>
      )}
      {header &&
        createPortal(
          <div className="mh-tools">
            <button
              aria-label={"Home data · " + connection}
              onClick={() => go(owner ? "/security" : "/settings")}
            >
              <Activity size={17} />
              <span>{connection}</span>
            </button>
            <button
              aria-haspopup="dialog"
              aria-label={
                "Notifications and approvals" +
                (count === undefined ? "" : ", " + count + " pending")
              }
              onClick={() => inbox.current?.showModal()}
            >
              <Bell size={19} />
              {count ? <b>{count}</b> : null}
            </button>
            <button
              className="mh-avatar"
              aria-label="Profile menu"
              aria-haspopup="dialog"
              onClick={() => dialog.current?.showModal()}
            >
              {displayName.slice(0, 1).toUpperCase()}
            </button>
          </div>,
          header,
        )}
      <dialog ref={inbox} className="home-editor" aria-label="Notifications">
        <header>
          <h2>Notifications</h2>
          <button onClick={() => inbox.current?.close()}>Close</button>
        </header>
        {requests
          ?.slice(0, 5)
          .map((request) =>
            row(
              request.toolName.replace(/[._]/g, " "),
              "Approval · " + date(request.requestedAt),
              "/approvals?request=" + request.id,
            ),
          )}
        {attention.slice(0, 3).map((item) => row(item.title, item.detail, item.path))}
        {upcoming.slice(0, 2).map((item) => row(item.title, item.detail, item.path))}
        {!count && !attention.length && !upcoming.length && (
          <p>
            {!online || failures.length
              ? "Updates unavailable"
              : pending
                ? "Checking for updates…"
                : "Nothing needs your attention."}
          </p>
        )}
        {approvals.isEnabled ? (
          <button onClick={() => go("/approvals")}>View approvals</button>
        ) : (
          <button onClick={() => go("/settings")}>Review plan access</button>
        )}
      </dialog>
      <dialog ref={dialog} className="home-editor" aria-label="Profile">
        <header>
          <h2>{name}</h2>
          <button onClick={() => dialog.current?.close()}>Close</button>
        </header>
        <button onClick={() => go("/settings")}>
          Account settings · {owner ? "Owner" : status.account?.plan}
        </button>
        {profile && (
          <button
            onClick={() => {
              dialog.current?.close();
              personalise();
            }}
          >
            Personalise Athena
          </button>
        )}
        {profile && (
          <button
            onClick={() => {
              dialog.current?.close();
              setEdit(true);
            }}
          >
            Edit Home
          </button>
        )}
      </dialog>
      {edit && profile && (
        <LayoutEditor
          apiClient={apiClient}
          profile={profile}
          initial={layout}
          available={available}
          topics={topics}
          recommended={recommended}
          close={() => setEdit(false)}
        />
      )}
      <h1>
        {greeting}, {displayName}
      </h1>
      <div className="mh-summary">
        <p>{summaryText}</p>
        {owner && <MobileEmergencyStop apiClient={apiClient} />}
      </div>
      {(!online || failures.length > 0 || stale) && (
        <button
          className="mh-notice"
          onClick={() => void refresh()}
          disabled={!online}
          role="status"
        >
          {!online
            ? latest
              ? "Offline · last update " + date(new Date(latest).toISOString())
              : "Offline · no cached updates"
            : failures.length
              ? "Some updates unavailable · Retry"
              : "Cached updates · Refresh"}
        </button>
      )}
      <div className="mh-brief" aria-busy={refreshing}>
        <header>
          <h2>
            <Sparkles size={17} />
            Athena Intelligence Briefing
          </h2>
          <button
            aria-label="Refresh Home"
            disabled={!online || refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw size={17} />
          </button>
        </header>
        <div aria-live="polite">
          {brief.slice(0, more ? brief.length : 3).map((item) =>
            item.path === "#pdf" && documents[0] ? (
              <GeneratedPdfDownload
                key="#pdf"
                document={documents[0]}
                apiClient={apiClient}
              />
            ) : (
              <button key={item.path} onClick={() => go(item.path)}>
                <span>
                  {item.title}
                  {item.detail && <small>{item.detail}</small>}
                </span>
                <ArrowUpRight size={17} />
              </button>
            ),
          )}
          {!brief.length &&
            (pending ? (
              <div
                className="mh-loading"
                role="status"
                aria-label="Preparing your briefing"
              />
            ) : (
              <button onClick={openNextStep}>
                {can("workspace") ? (
                  "Ask Athena to help plan your next goal"
                ) : preferences?.firstObjective ? (
                  <span>
                    Review your first objective
                    <small>{preferences.firstObjective}</small>
                  </span>
                ) : (
                  "Choose the kinds of work you want to do"
                )}{" "}
                <ArrowUpRight size={16} />
              </button>
            ))}
        </div>
        {brief.length > 3 && (
          <button aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? "Show less" : "Show " + (brief.length - 3) + " more"}
          </button>
        )}
      </div>
      <div className="mh-stats">
        {can("agents") && (
          <>
            <button onClick={() => go("/objectives")}>
              <b>{formatCount(goalsData?.summary.active)}</b>Active goals
            </button>
            <button onClick={() => go("/agents")}>
              <b>{formatCount(agentsData ? runningCount : undefined)}</b>Running agents
            </button>
          </>
        )}
        {approvals.isEnabled && (
          <button
            className={count ? "needs-review" : ""}
            onClick={() => go("/approvals")}
          >
            <b>{formatCount(count)}</b>Approvals
          </button>
        )}
      </div>
      {owner ? (
        <button className="mh-primary" onClick={() => go("/objectives?create=1")}>
          <Target size={19} />
          Give Athena an objective
        </button>
      ) : can("agents") ? (
        <button className="mh-primary" onClick={() => go("/agents?assign=1")}>
          <Target size={19} />
          Give Athena a task
        </button>
      ) : can("workspace") ? (
        <button className="mh-primary" onClick={() => go("/conversation")}>
          <MessageCircle size={19} />
          Ask Athena
        </button>
      ) : (
        <button className="mh-primary" onClick={() => go("/settings")}>
          <Settings2 size={19} />
          Review account access
        </button>
      )}
      {layout.sections.filter(shown).map(section)}
      {limits && (
        <details>
          <summary>{status.account?.plan} · Account limits</summary>
          {status.availableUnits !== null && (
            <p>{status.availableUnits.toLocaleString()} units available</p>
          )}
          {Object.entries(limits).map(([key, value]) => (
            <p key={key}>
              {key.replace(/[A-Z]/g, (c) => " " + c.toLowerCase())} ·{" "}
              {value.toLocaleString()}
            </p>
          ))}
        </details>
      )}
      <footer>
        {profile && (
          <button onClick={() => setEdit(true)}>
            <Settings2 size={16} />
            Edit Home
          </button>
        )}
      </footer>
    </article>
  );
}
