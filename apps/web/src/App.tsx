import { ComputeShortcut } from "./CloudCompute.js";
import { ApplicationConnections } from "./ApplicationConnections.js";
import { ModelConnections } from "./ModelConnections.js";
import { workspaceLock, type WorkspaceTier } from "@alexa-control/shared";
import { PageTour, WorkspaceTour } from "./WorkspaceTour.js";
import { pageTourSteps } from "./pageTourSteps.js";
import { CommercialSettings } from "./CommercialSettings.js";
import { Onboarding } from "./Onboarding.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bot,
  Building2,
  Boxes,
  BrainCircuit,
  CheckCircle2,
  Cpu,
  Database,
  Gauge,
  Home,
  Layers3,
  MemoryStick,
  Megaphone,
  Mic2,
  MonitorCog,
  Search,
  Shield,
  Sparkles,
  Target,
  UserCircle,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { PhoneAsk } from "./PhoneAsk.js";
import { readPhoneRoute, usePhone } from "./phoneRoute.js";
import { LabHandoffIssuer, LabHandoffReceiver } from "./LabHandoff.js";
import { PhoneNavigation } from "./PhoneNavigation.js";
import { AuditPage } from "./AuditPage.js";
import { ApplicationsPage } from "./ApplicationsPage.js";
import { CapabilityStudioPage } from "./CapabilityStudioPage.js";
import { ApprovalsPage } from "./ApprovalsPage.js";
import { AuthPage } from "./AuthPage.js";
import { DevicesPage } from "./DevicesPage.js";
import { MobileEmergencyStop, MobileHome } from "./MobileHome.js";
import { Dashboard } from "./Dashboard.js";
import { SettingsPage } from "./SettingsPage.js";
import { SecurityPage } from "./SecurityPage.js";
import { SemanticPage } from "./SemanticPage.js";
import { SemanticWorkspacePage } from "./SemanticWorkspacePage.js";
import { PoliciesPage } from "./PoliciesPage.js";
import { WorkspacesPage } from "./WorkspacesPage.js";
import { ReadOnlyToolsPage } from "./ReadOnlyToolsPage.js";
import { RepositoriesPage } from "./RepositoriesPage.js";
import { ValidationsPage } from "./ValidationsPage.js";
import { WorkflowsPage } from "./WorkflowsPage.js";
import { IntegrationsPage } from "./IntegrationsPage.js";
import { AgentsPage } from "./AgentsPage.js";
import { MemoryPage } from "./MemoryPage.js";
import { InfrastructurePage } from "./InfrastructurePage.js";
import { LocalAIPage } from "./LocalAIPage.js";
import { KnowledgeGraphPage } from "./KnowledgeGraphPage.js";
import { AdvisorPage } from "./AdvisorPage.js";
import { CommandsPage } from "./CommandsPage.js";
import { CompaniesPage } from "./CompaniesPage.js";
import { PortfolioPage } from "./PortfolioPage.js";
import { CrossCompanyServicesPage } from "./CrossCompanyServicesPage.js";
import { CommandStudioPage } from "./CommandStudioPage.js";
import { ConversationPage } from "./ConversationPage.js";
import { ExecutivePage } from "./ExecutivePage.js";
import { ObjectivesPage } from "./ObjectivesPage.js";
import { MarketingCampaignsPage } from "./MarketingCampaignsPage.js";
import { PersonalityPage } from "./PersonalityPage.js";
import { PersistentSpatialRuntimeProvider } from "./PersistentSpatialRuntime.js";
import { PersistentVoiceRuntimeProvider } from "./PersistentVoiceRuntime.js";
import { SpatialPage } from "./SpatialPage.js";
import { SpatialCommandSpace } from "./SpatialCommandSpace.js";
import { TasksPage } from "./TasksPage.js";
import { VoicePage } from "./VoicePage.js";
import { TabbedWorkspacePage, type WorkspaceTab } from "./TabbedWorkspacePage.js";
import { OperationalPage } from "./OperationalPage.js";
import { EngineeringControlCenterPage } from "./EngineeringControlCenterPage.js";
import { legacyRoute } from "./appRouting.js";
import { ApiClientError, type ApiClient } from "./api.js";
import { retainQueryAcrossCompanySwitch } from "./companyQueryCache.js";
import { CrossDeviceRuntime } from "./CrossDeviceRuntime.js";
import {
  Spatial,
  SpatialFrameworkProvider,
  type SpatialComponentEvent,
} from "./spatial-ui/SpatialFramework.js";

const navigation: Array<{
  path: string;
  label: string;
  icon: LucideIcon;
  section: "Home" | "Personal" | "Operations" | "Environment" | "System" | "Developer";
}> = [
  { path: "/", label: "Home", icon: Home, section: "Home" },
  { path: "/voice", label: "Voice", icon: Mic2, section: "Personal" },
  {
    path: "/conversation",
    label: "Conversation",
    icon: UserCircle,
    section: "Personal",
  },
  { path: "/memory", label: "Memory", icon: MemoryStick, section: "Personal" },
  { path: "/automation", label: "Automation", icon: Zap, section: "Operations" },
  { path: "/agents", label: "Agents", icon: Bot, section: "Operations" },
  { path: "/workflows", label: "Workflows", icon: Workflow, section: "Operations" },
  { path: "/objectives", label: "Objectives", icon: Target, section: "Operations" },
  { path: "/marketing", label: "Marketing", icon: Megaphone, section: "Operations" },
  {
    path: "/applications",
    label: "Applications",
    icon: Layers3,
    section: "Environment",
  },
  { path: "/workspace", label: "Workspace", icon: Boxes, section: "Environment" },
  { path: "/devices", label: "Devices", icon: Cpu, section: "Environment" },
  { path: "/spatial", label: "Spatial", icon: Sparkles, section: "Environment" },
  { path: "/ai", label: "AI", icon: BrainCircuit, section: "System" },
  { path: "/companies", label: "Companies", icon: Building2, section: "System" },
  { path: "/portfolio", label: "Portfolio", icon: Gauge, section: "System" },
  { path: "/services", label: "Services", icon: Activity, section: "System" },
  { path: "/settings", label: "Settings", icon: Shield, section: "System" },
  { path: "/security", label: "Security", icon: Shield, section: "System" },
  { path: "/approvals", label: "Approvals", icon: CheckCircle2, section: "System" },
  {
    path: "/engineering",
    label: "Engineering",
    icon: MonitorCog,
    section: "Developer",
  },
];

const navigationSections = [
  "Home",
  "Personal",
  "Operations",
  "Environment",
  "System",
  "Developer",
] as const;

export const App = ({ apiClient, native = false, handoffIssuer, handoffAudience }: {
  apiClient: ApiClient; native?: boolean; handoffIssuer?: string; handoffAudience?: string;
}) => {
  const phone = usePhone();
  const mobile = native || phone;
  const queryClient = useQueryClient();
  const [location, setLocation] = useState(() => native ? readPhoneRoute() : ({
    pathname: window.location.pathname,
    search: window.location.search,
  }));
  const [clock, setClock] = useState(() =>
    new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date()),
  );
  useEffect(() => {
    const handlePopState = () =>
      setLocation(native ? readPhoneRoute() : {
        pathname: window.location.pathname,
        search: window.location.search,
      });
    window.addEventListener("popstate", handlePopState);
    if (native) window.addEventListener("hashchange", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("hashchange", handlePopState);
    };
  }, [native]);
  useEffect(() => {
    const interval = window.setInterval(() => {
      setClock(
        new Intl.DateTimeFormat(undefined, {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(new Date()),
      );
    }, 1_000);
    return () => window.clearInterval(interval);
  }, []);
  const auth = useQuery({
    queryKey: ["auth-session"],
    queryFn: apiClient.getAuthState,
    retry: false,
  });
  const authenticated = Boolean(auth.data?.authenticated && auth.data.user);
  const [signupPlan, setSignupPlan] = useState<"FREE" | "PRO">("FREE");
  const [registrationPending, setRegistrationPending] = useState(false);
  const [tourDismissed, setTourDismissed] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [homeHeader, setHomeHeader] = useState<HTMLDivElement | null>(null);
  const commercialStatus = useQuery({ queryKey: ["commercial-status"], queryFn: apiClient.getCommercialStatus, enabled: authenticated, retry: false });
  const privateWorkspace = authenticated && commercialStatus.data?.mode === "PRIVATE_WORKSPACE";
  const labAccess = useQuery({
    queryKey: ["lab-availability", auth.data?.user?.id],
    queryFn: apiClient.getLabAvailability,
    enabled: privateWorkspace && Boolean(handoffAudience),
    retry: false,
  });
  const onboarding = useQuery({ queryKey: ["commercial-onboarding"], queryFn: apiClient.getOnboarding, enabled: authenticated, retry: false });
  const companies = useQuery({
    queryKey: ["companies"],
    queryFn: apiClient.getCompanies,
    enabled: privateWorkspace || commercialStatus.data?.effectiveEntitlements?.features.includes("workspace") === true,
    retry: false,
  });
  const selectCompany = useMutation({
    mutationFn: apiClient.selectCompany,
    onSuccess: async (data) => {
      queryClient.removeQueries({
        predicate: (query) => !retainQueryAcrossCompanySwitch(query.queryKey),
      });
      queryClient.setQueryData(["companies"], data);
      navigate("/");
      await queryClient.invalidateQueries();
    },
  });
  const commandSpace = useQuery({
    queryKey: ["spatial-command-space"],
    queryFn: apiClient.getSpatialCommandSpace,
    refetchInterval: 30_000,
    enabled: privateWorkspace && !mobile,
  });
  const setSpatialMode = useMutation({
    mutationFn: apiClient.setSpatialMode,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["spatial-command-space"] });
    },
  });
  const navigate = useCallback((path: string, replace = false) => {
    const next = new URL(path, window.location.origin);
    if (next.origin !== window.location.origin) return;
    const target = native ? "#" + next.pathname + next.search : next;
    window.history[replace ? "replaceState" : "pushState"]({}, "", target);
    setLocation({ pathname: next.pathname, search: next.search });
  }, [native]);
  useEffect(() => {
    if (!native) return;
    const followLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.download || link.origin !== window.location.origin) return;
      event.preventDefault();
      navigate(link.pathname + link.search);
    };
    document.addEventListener("click", followLink);
    return () => document.removeEventListener("click", followLink);
  }, [native, navigate]);
  const redirected = legacyRoute(location.pathname, location.search);
  const pathname = redirected
    ? new URL(redirected, window.location.origin).pathname
    : location.pathname;
  const search = redirected
    ? new URL(redirected, window.location.origin).search
    : location.search;
  const activeTab = new URLSearchParams(search).get("tab") ?? "";
  const pendingApprovals = useQuery({
    queryKey: ["approvals", "pending-shortcut"],
    queryFn: () => apiClient.getApprovals("PENDING"),
    refetchInterval: 15_000,
    enabled: privateWorkspace || commercialStatus.data?.effectiveEntitlements?.features.includes("workspace") === true,
  });

  useEffect(() => {
    if (redirected) navigate(redirected, true);
  }, [navigate, redirected]);

  if (auth.isPending) {
    return <main className="loading-screen">Checking secure session…</main>;
  }
  if (auth.isError && !(auth.error instanceof ApiClientError && auth.error.status === 401)) {
    return <main className="loading-screen">Connection unavailable. <button onClick={() => void auth.refetch()}>Retry</button></main>;
  }
  if (!auth.data?.authenticated || !auth.data.user) {
    return <AuthPage apiClient={apiClient}
      handoff={handoffIssuer && <LabHandoffReceiver apiClient={apiClient} issuer={handoffIssuer} compact />}
      onRegistered={(plan) => { setSignupPlan(plan); setRegistrationPending(true); setOnboardingOpen(true); }} />;
  }

  if (pathname === "/lab-sign-in" && handoffAudience) {
    return <LabHandoffIssuer apiClient={apiClient} audience={handoffAudience} />;
  }

  const logout = async () => {
    setSignupPlan("FREE");
    setOnboardingOpen(false);
    setRegistrationPending(false);
    setTourDismissed(false);
    await apiClient.logout();
    if (native) navigate("/", true);
    queryClient.clear();
    await queryClient.invalidateQueries({ queryKey: ["auth-session"] });
  };
  if (commercialStatus.isPending) return <main className="loading-screen">Checking account access…</main>;
  if (!commercialStatus.data) return <main className="loading-screen"><p>Account access could not be verified.</p><button type="button" onClick={() => void commercialStatus.refetch()}>Retry</button><button type="button" onClick={() => void logout()}>Log out</button></main>;
  const customer = commercialStatus.data.mode === "COMMERCIAL_ACCOUNT";
  const account = commercialStatus.data.account;
  if (customer && (!account || account.state !== "ACTIVE" ||
      (account.validUntil !== null && Date.parse(account.validUntil) <= Date.now()))) {
    return <main className="commercial-workspace"><CommercialSettings apiClient={apiClient}/>
      <button type="button" onClick={() => void logout()}>Log out</button></main>;
  }
  if (!privateWorkspace && !customer) return <main className="loading-screen">Access could not be verified.</main>;
  const tier: WorkspaceTier = customer && account ? account.plan : "OWNER";
  const visiblePages = navigation.filter(page =>
    !(mobile && ["/voice", "/spatial"].includes(page.path)) && !workspaceLock(tier, page.path));
  const locked = workspaceLock(tier, pathname, activeTab);
  const labHref = privateWorkspace && handoffAudience && labAccess.isSuccess && labAccess.data.available
    ? handoffAudience + "/mobile-lab.html" : undefined;
  const inLab = pathname === "/lab" || pathname.startsWith("/lab/");
  const tourKey = "athena:tour:1:" + auth.data.user.id;
  const skipKey = tourKey + ":skip-all";
  const tourRoute = pathname === "/automation" && activeTab === "demonstrations"
    ? "/automation?tab=demonstrations" : pathname;
  const pageTourKey = tourKey + ":page:" + tourRoute;
  const showWorkspaceTour = customer && pathname === "/" && !tourDismissed &&
    localStorage.getItem(tourKey) !== "done";
  const replayTour = () => {
    localStorage.removeItem(skipKey);
    localStorage.removeItem(tourKey);
    for (const route of Object.keys(pageTourSteps)) localStorage.removeItem(tourKey + ":page:" + route);
    setTourDismissed(false);
    if (pathname !== "/") navigate("/");
  };
  const skipTours = () => {
    localStorage.setItem(skipKey, "done");
    setTourDismissed(true);
  };
  const finishTour = () => {
    localStorage.setItem(tourKey, "done");
    setTourDismissed(true);
  };

  const selectTab = (route: string, tab: string) => navigate(`${route}?tab=${tab}`);
  const spatialModeEnabled =
    !mobile && Boolean(commandSpace.data?.preferences[0]?.spatialModeEnabled);
  const recordSpatialInteraction = (event: SpatialComponentEvent) => {
    void apiClient
      .recordSpatialInteractionMetric({
        componentId: event.targetId,
        eventType: event.type,
        state: event.state,
        confidence: event.confidence,
        latencyMs: Math.max(0, Date.now() - event.at),
      })
      .catch(() => undefined);
  };
  const voiceTabs: WorkspaceTab[] = [
    {
      id: "session",
      label: "Current session",
      content: <VoicePage apiClient={apiClient} />,
    },
    {
      id: "personality",
      label: "Personality",
      content: <PersonalityPage apiClient={apiClient} />,
    },
  ];
  const memoryTabs: WorkspaceTab[] = [
    {
      id: "memories",
      label: "Memories",
      content: <MemoryPage apiClient={apiClient} />,
    },
    {
      id: "knowledge",
      label: "Knowledge",
      content: <KnowledgeGraphPage apiClient={apiClient} />,
    },
    {
      id: "retrieval",
      label: "Retrieval",
      content: <SemanticPage apiClient={apiClient} />,
    },
  ];
  const allAutomationTabs: WorkspaceTab[] = [
    {
      id: "tasks",
      label: "Tasks & schedules",
      content: <TasksPage apiClient={apiClient} selected={new URLSearchParams(search).get("task")} />,
    },
    {
      id: "commands",
      label: "Commands",
      content: <CommandsPage apiClient={apiClient} />,
    },
    {
      id: "demonstrations",
      label: "Demonstrations",
      advanced: true,
      content: <CommandStudioPage apiClient={apiClient} />,
    },
    {
      id: "history",
      label: "History",
      advanced: true,
      content: <CommandsPage apiClient={apiClient} />,
    },
  ];
  const automationTabs = allAutomationTabs.filter(tab => !workspaceLock(tier, "/automation", tab.id));
  const workspaceTabs: WorkspaceTab[] = [
    {
      id: "workspaces",
      label: "Workspaces",
      content: <WorkspacesPage apiClient={apiClient} />,
    },
    {
      id: "context",
      label: "Context",
      advanced: true,
      content: <SemanticWorkspacePage apiClient={apiClient} />,
    },
  ];
  const aiTabs: WorkspaceTab[] = [
    {
      id: "models",
      label: "Models",
      content: <><ModelConnections apiClient={apiClient}/>{privateWorkspace && <LocalAIPage apiClient={apiClient} view="models" />}</>,
    },
    {
      id: "routing",
      label: "Routing",
      content: <LocalAIPage apiClient={apiClient} view="routing" />,
    },
    {
      id: "context",
      label: "Context",
      content: <LocalAIPage apiClient={apiClient} view="context" />,
    },
    {
      id: "usage",
      label: "Usage",
      content: <LocalAIPage apiClient={apiClient} view="usage" />,
    },
    {
      id: "evaluation",
      label: "Evaluation",
      content: <LocalAIPage apiClient={apiClient} view="evaluation" />,
    },
    {
      id: "advanced",
      label: "Advanced",
      advanced: true,
      content: <InfrastructurePage apiClient={apiClient} />,
    },
  ];
  const securityTabs: WorkspaceTab[] = [
    {
      id: "overview",
      label: "Overview",
      content: <SecurityPage apiClient={apiClient} />,
    },
    {
      id: "policies",
      label: "Policies",
      content: <PoliciesPage apiClient={apiClient} />,
    },
    {
      id: "sessions",
      label: "Sessions",
      content: <SettingsPage apiClient={apiClient} {...(onboarding.data ? { onPersonalise: () => setOnboardingOpen(true) } : {})} />,
    },
    {
      id: "audit",
      label: "Audit",
      advanced: true,
      content: <AuditPage apiClient={apiClient} />,
    },
  ];
  const engineeringTabs: WorkspaceTab[] = [
    {
      id: "overview",
      label: "Control Center",
      content: <EngineeringControlCenterPage apiClient={apiClient} privateWorkspace={privateWorkspace}
        key={search} deliveryId={new URLSearchParams(search).get("delivery")}
        engineeringEnabled={commercialStatus.data.engineeringEnabled === true}
        canRead={privateWorkspace || commercialStatus.data.effectiveEntitlements?.features.includes("engineering") === true} />,
    },
    {
      id: "repositories",
      label: "Repositories",
      content: <RepositoriesPage apiClient={apiClient} />,
    },
    {
      id: "validation",
      label: "Validation",
      content: <ValidationsPage apiClient={apiClient} />,
    },
    {
      id: "inspection",
      label: "Inspection",
      content: <ReadOnlyToolsPage apiClient={apiClient} />,
    },
    {
      id: "indexing",
      label: "Indexing",
      content: <SemanticWorkspacePage apiClient={apiClient} />,
    },
    { id: "advisor", label: "Advisor", content: <AdvisorPage apiClient={apiClient} /> },
  ];
  const applicationTabs: WorkspaceTab[] = [
    {
      id: "applications",
      label: "Applications",
      content: privateWorkspace ? <ApplicationsPage apiClient={apiClient} /> : <ApplicationConnections apiClient={apiClient} tab="applications" key="applications"/>,
    },
    {
      id: "capabilities",
      label: "Capabilities",
      content: privateWorkspace ? <CapabilityStudioPage apiClient={apiClient} /> : <ApplicationConnections apiClient={apiClient} tab="capabilities" key="capabilities"/>,
    },
    {
      id: "integrations",
      label: "Integrations",
      content: privateWorkspace ? <IntegrationsPage apiClient={apiClient} /> : <ApplicationConnections apiClient={apiClient} tab="integrations" key="integrations"/>,
    },
  ];

  return (
    <SpatialFrameworkProvider onInteraction={recordSpatialInteraction}>
      <PersistentSpatialRuntimeProvider mobile={mobile} apiClient={apiClient} onNavigate={navigate}>
        <PersistentVoiceRuntimeProvider mobile={mobile} pathname={pathname} apiClient={apiClient} onNavigate={navigate} companyId={companies.data?.currentCompany.id}>
          {(onboardingOpen || (customer && !registrationPending && onboarding.data && !onboarding.data.preferences.completed)) && onboarding.data && <Onboarding preferredPlan={signupPlan} apiClient={apiClient} profile={onboarding.data} onClose={() => { setRegistrationPending(true); setOnboardingOpen(false); }} canPrepareObjective={privateWorkspace} onEnter={() => { setOnboardingOpen(false); setSignupPlan("FREE"); if(customer) { setRegistrationPending(false); return navigate("/"); } navigate("/objectives?onboarding=1"); }} />}
          {spatialModeEnabled ? (
            <SpatialCommandSpace
              apiClient={apiClient}
              onExit={() => {
                setSpatialMode.mutate({ enabled: false, source: "dashboard" });
              }}
            />
          ) : null}
          {!spatialModeEnabled ? (
            <>
              {privateWorkspace && <CrossDeviceRuntime apiClient={apiClient} navigate={navigate} />}
              <div
                className={`app-shell ${pathname === "/" ? "home-shell" : "operational-shell"}`}
              >
                <div className="ambient-grid" aria-hidden="true" />
                <div className="ambient-orb ambient-orb-primary" aria-hidden="true" />
                <div className="ambient-orb ambient-orb-secondary" aria-hidden="true" />
                <header className="topbar">
                  <div className="brand-cluster">
                    <span className="brand-mark">
                      <Sparkles size={17} />
                    </span>
                    <div>
                      <p className="product-kicker">AI command operating system</p>
                      <span className="product-name">{phone ? "Athena" : "Athena Control"}</span>
                    </div>
                  </div>
                  <div className="command-palette" role="search">
                    <Search size={16} />
                    <input
                      id="global-command-search"
                      aria-label="Global command palette"
                      placeholder="Search repositories, agents, workflows, symbols…"
                      type="search"
                    />
                    <kbd>⌘K</kbd>
                  </div>

                  <div className="owner-menu">
                    {customer && <button type="button" className="workspace-plan" aria-label={`Athena ${tier} plan settings`}
                      onClick={() => navigate("/settings")}>{tier}</button>}
                    {onboarding.data && <button type="button" className="text-button" onClick={() => setOnboardingOpen(true)}>{onboarding.data.preferences.completed ? "Personalise" : "Set up Athena"}</button>}
                    {(privateWorkspace || tier === "BUSINESS") && (!phone || pathname !== "/" || (companies.data?.companies.filter(item => item.status === "ACTIVE").length ?? 0) > 1) && <label className="company-switcher">
                      <span>Company</span>
                      <select
                        aria-label="Active company"
                        disabled={companies.isPending || selectCompany.isPending}
                        onChange={(event) => {
                          if (event.target.value === "__portfolio__")
                            navigate("/portfolio");
                          else selectCompany.mutate(event.target.value);
                        }}
                        value={
                          pathname === "/portfolio"
                            ? "__portfolio__"
                            : (companies.data?.currentCompany.id ?? "")
                        }
                      >
                        <option value="__portfolio__">All Companies</option>
                        {companies.data?.companies
                          .filter((company) => company.status === "ACTIVE")
                          .map((company) => (
                            <option key={company.id} value={company.id}>
                              {company.name}
                            </option>
                          ))}
                      </select>
                    </label>}
                    <span className="system-pill">
                      <span className="live-dot" />
                      Online
                    </span>
                    <span className="system-pill">
                      <Database size={14} />
                      Postgres
                    </span>
                    <span className="system-pill">
                      <Gauge size={14} />
                      {clock}
                    </span>
                    {!mobile && privateWorkspace ? (
                    <button
                      className="text-button spatial-mode-button"
                      disabled={setSpatialMode.isPending}
                      onClick={() =>
                        setSpatialMode.mutate({ enabled: true, source: "dashboard" })
                      }
                      type="button"
                    >
                      <Sparkles size={14} /> Spatial Mode
                    </button>
                    ) : !mobile && tier === "FREE" ? <span title="Spatial mode requires Athena Pro and an authorised device.">Spatial · Pro</span> : null}
                    <button
                      className="text-button"
                      onClick={() => void logout()}
                      type="button"
                    >
                      Log out
                    </button>
                    <UserCircle size={18} aria-label={auth.data.user.email} />
                  </div>
                  {phone && pathname === "/" && <div className="mh-header" ref={setHomeHeader}/>}
                  {phone && privateWorkspace && ["/objectives","/agents","/workflows","/engineering","/automation"].includes(pathname) &&
                    <MobileEmergencyStop apiClient={apiClient}/>}
                </header>

                <aside className="sidebar" aria-label="Primary navigation">
                  <nav>
                    {navigationSections.map((section) => (
                      <div className="nav-section" key={section}>
                        <span>{section}</span>
                        {visiblePages
                          .filter((item) => item.section === section)
                          .map(({ path, label, icon: Icon }) => (
                            <Spatial
                              as="a"
                              className={pathname === path ? "active" : undefined}
                              href={path}
                              key={path}
                              onClick={(event) => {
                                event.preventDefault();
                                navigate(path);
                              }}
                              onSpatialEvent={(event) => {
                                if (event.type === "spatial_activate") navigate(path);
                              }}
                              spatialId={`nav:${path}`}
                              spatialLabel={label}
                              spatialType="link"
                            >
                              <Icon size={17} />
                              <span>{label}</span>
                              {path === "/approvals" &&
                              (pendingApprovals.data?.length ?? 0) > 0 ? (
                                <small className="nav-count">
                                  {pendingApprovals.data?.length}
                                </small>
                              ) : null}
                            </Spatial>
                          ))}
                      </div>
                    ))}
                  </nav>
                  <div className="sidebar-boundary">
                    <strong>Identity is not authority</strong>
                    <span>
                      Agents, workflows, and integrations remain approval gated.
                    </span>
                  </div>
                </aside>

                <main className="content">
                  <PhoneNavigation labHref={labHref} pages={visiblePages} pathname={pathname} navigate={navigate}
                    tabs={{ "/voice": voiceTabs, "/memory": memoryTabs, "/automation": automationTabs,
                      "/applications": applicationTabs, "/workspace": workspaceTabs, "/ai": aiTabs,
                      "/security": securityTabs, "/engineering": engineeringTabs }}
                    pending={pendingApprovals.isError ? undefined : pendingApprovals.data?.length}
                    logout={logout} showSpatial={false} spatialBusy={setSpatialMode.isPending}
                    spatial={() => setSpatialMode.mutate({ enabled: true, source: "dashboard" })} />
                  {customer && onboarding.data?.preferences.completed && !onboardingOpen && !locked &&
                    localStorage.getItem(skipKey) !== "done" &&
                    (showWorkspaceTour ? <WorkspaceTour tier={tier} finish={finishTour} skip={skipTours}
                      pathname={pathname} navigate={navigate} canPair={commercialStatus.data.engineeringEnabled === true}/>
                    : pageTourSteps[tourRoute] && <PageTour key={pageTourKey} path={tourRoute} storageKey={pageTourKey} skip={skipTours}
                      canPair={commercialStatus.data.engineeringEnabled === true}
                      canDraft={commercialStatus.data.effectiveEntitlements?.features.includes("marketing") === true}/>)}
                  {labHref && (!phone || inLab)
                    ? <a href={labHref}>Open Athena Lab</a>
                    : inLab && <p role="status">Lab access unavailable.</p>}
                  {locked ? <p>Available with Athena {locked}.</p> : <>
                  {pathname === "/" ? <>
                    {!phone && onboarding.data?.preferences.completed && <section className="workspace-recommendations" aria-label="Recommended workspace shortcuts"><span>Recommended for you</span>{onboarding.data.recommendations.map(item => <button key={item.route} type="button" className="text-button" onClick={() => navigate(item.route)}>{item.label}</button>)}</section>}
                    {phone ? <MobileHome key={auth.data.user.id + ":" + companies.data?.currentCompany.id}
                      apiClient={apiClient} navigate={navigate} name={auth.data.user.displayName}
                      company={companies.data?.currentCompany.name ?? ""} profile={onboarding.data}
                      personalise={() => setOnboardingOpen(true)} status={commercialStatus.data}
                      labHref={labHref} approvals={pendingApprovals} header={homeHeader}
                      /> : <Dashboard privateWorkspace={privateWorkspace} apiClient={apiClient} navigate={navigate} />}
                  </> : null}
                  {!(phone && pathname === "/conversation" && (!search || search.startsWith("?thread="))) && (["/conversation","/automation","/engineering","/agents","/objectives"].includes(pathname)) && <ComputeShortcut key={pathname} apiClient={apiClient} scope={({"/conversation":"conversation","/automation":"schedule","/engineering":"engineering","/agents":"workforce","/objectives":"workspace"} as Record<string,string>)[pathname]!}/>}
                  {pathname === "/devices" ? (
                    <DevicesPage apiClient={apiClient} privateWorkspace={privateWorkspace}
                      engineeringEnabled={commercialStatus.data.engineeringEnabled === true}
                      canRequestPairing={tier === "PRO" && commercialStatus.data.effectiveEntitlements?.features.includes("workspace") === true} />
                  ) : null}
                  {pathname === "/companies" ? (
                    <CompaniesPage
                      apiClient={apiClient}
                      onSelect={(companyId) => selectCompany.mutate(companyId)}
                    />
                  ) : null}
                  {pathname === "/portfolio" ? (
                    <PortfolioPage
                      apiClient={apiClient}
                      onOpenCompany={(companyId) =>
                        selectCompany.mutate(companyId, {
                          onSuccess: () => navigate("/companies"),
                        })
                      }
                    />
                  ) : null}
                  {pathname === "/services" ? (
                    <CrossCompanyServicesPage apiClient={apiClient} />
                  ) : null}
                  {pathname === "/spatial" ? (
                    <SpatialPage privateWorkspace={privateWorkspace} apiClient={apiClient} onNavigate={navigate} />
                  ) : null}
                  {pathname === "/voice" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "session"}
                      description="Manage the live voice session, voice controls, and communication style."
                      onTabChange={(tab) => selectTab("/voice", tab)}
                      tabs={voiceTabs}
                      title="Voice"
                    />
                  ) : null}
                  {pathname === "/conversation" && phone && (!search || search.startsWith("?thread=")) ? <PhoneAsk key={search} apiClient={apiClient} /> : pathname === "/conversation" ? (
                    <OperationalPage
                      description="Review current and recent conversations, feedback, and saved moments."
                      title="Conversation"
                    >
                      <ConversationPage apiClient={apiClient} />
                    </OperationalPage>
                  ) : null}
                  {pathname === "/memory" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "memories"}
                      description="Search what Athena remembers, inspect knowledge, and review retrieval."
                      onTabChange={(tab) => selectTab("/memory", tab)}
                      tabs={memoryTabs}
                      title="Memory"
                    />
                  ) : null}
                  {pathname === "/automation" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "tasks"}
                      description="Manage the work Athena is tracking, scheduling, and routing."
                      onTabChange={(tab) => selectTab("/automation", tab)}
                      tabs={automationTabs}
                      title="Automation"
                    />
                  ) : null}
                  {pathname === "/agents" ? <AgentsPage apiClient={apiClient} tier={tier} key={tier + search} /> : null}
                  {pathname === "/workflows" ? (
                    <OperationalPage
                      description="Coordinate and monitor multi-step autonomous work."
                      title="Workflows"
                    >
                      <WorkflowsPage privateWorkspace={privateWorkspace} apiClient={apiClient} key={companies.data?.currentCompany.id + search} />
                    </OperationalPage>
                  ) : null}
                  {pathname === "/objectives" ? (
                    <ObjectivesPage search={search} privateWorkspace={privateWorkspace} key={search} apiClient={apiClient} />
                  ) : null}
                  {pathname === "/marketing" ? (
                    <MarketingCampaignsPage apiClient={apiClient} privateWorkspace={privateWorkspace}
                      key={search} campaignId={new URLSearchParams(search).get("campaign")}
                      canDraft={privateWorkspace || commercialStatus.data.effectiveEntitlements?.features.includes("marketing") === true} />
                  ) : null}
                  {pathname === "/skills" ? (
                    <OperationalPage
                      description="Review Athena's learned capabilities, health, and evolution."
                      title="Skills"
                    >
                      <ExecutivePage apiClient={apiClient} />
                    </OperationalPage>
                  ) : null}
                  {pathname === "/applications" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "applications"}
                      description="Connect your apps and review the actions you’ve allowed."
                      onTabChange={(tab) => selectTab("/applications", tab)}
                      tabs={applicationTabs}
                      title="Applications"
                    />
                  ) : null}
                  {pathname === "/workspace" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "applications"}
                      description="Manage trusted projects, folders, and the context Athena can use."
                      onTabChange={(tab) => selectTab("/workspace", tab)}
                      tabs={workspaceTabs}
                      title="Workspace"
                    />
                  ) : null}
                  {pathname === "/ai" ? (
                    <TabbedWorkspacePage
                      activeTab={privateWorkspace ? activeTab || "models" : "models"}
                      description="Choose a model for text assignments and manage your provider connections."
                      onTabChange={(tab) => selectTab("/ai", tab)}
                      tabs={privateWorkspace ? aiTabs : aiTabs.slice(0,1)}
                      title="AI"
                    />
                  ) : null}
                  {pathname === "/settings" && <SettingsPage apiClient={apiClient} email={auth.data.user.email}
                    showCompute={new URLSearchParams(search).get("section") === "compute"}
                    onReplay={customer && onboarding.data?.preferences.completed ? replayTour : undefined}
                    onPersonalise={() => setOnboardingOpen(true)} />}
                  {pathname === "/security" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "overview"}
                      description="Review Athena's safety posture, approvals, policies, sessions, and evidence."
                      onTabChange={(tab) => selectTab("/security", tab)}
                      tabs={securityTabs}
                      title="Security"
                    />
                  ) : null}
                  {pathname === "/approvals" ? (
                    <OperationalPage
                      description="Review decisions waiting for your approval and recent outcomes."
                      title="Approvals"
                    >
                      <ApprovalsPage apiClient={apiClient} selected={new URLSearchParams(search).get("request")} />
                    </OperationalPage>
                  ) : null}
                  {pathname === "/engineering" ? (
                    <TabbedWorkspacePage
                      activeTab={activeTab || "overview"}
                      description="Build, validate, review, and preview governed software objectives."
                      onTabChange={(tab) => selectTab("/engineering", tab)}
                      tabs={engineeringTabs}
                      title="Engineering"
                    />
                  ) : null}
                  </>}
                </main>

                <footer className="telemetry-bar" aria-label="System telemetry">
                  <span>
                    <Activity size={14} />
                    API nominal
                  </span>
                  <span>
                    <Bot size={14} />
                    Agent registry online
                  </span>
                  <span>
                    <Workflow size={14} />
                    Workflow queue idle
                  </span>
                  <span>
                    <Shield size={14} />
                    Security controls active
                  </span>
                  <span>
                    <MemoryStick size={14} />
                    UI 60fps target
                  </span>
                </footer>
              </div>
            </>
          ) : null}
        </PersistentVoiceRuntimeProvider>
      </PersistentSpatialRuntimeProvider>
    </SpatialFrameworkProvider>
  );
};
