import type { ApiClient } from "./api.js";
import type { Topic } from "./homePreferences.js";

type Result<K extends keyof ApiClient> = ApiClient[K] extends () => Promise<infer T>
  ? T | undefined
  : never;
export type HomeSources = {
  goals?: Result<"getObjectives">;
  agents?: Result<"getAgentsDashboard">;
  workforce?: Result<"getWorkforceRuntime">;
  workflows?: Result<"getWorkflows">;
  schedules?: Result<"getTaskCenter">;
  campaigns?: Result<"getMarketingCampaigns">;
  engineering?: Result<"getEngineeringDeliveries">;
  integrations?: Result<"getIntegrationsDashboard">;
  devices?: Result<"getDevices">;
};

export type HomeUpdate = {
  title: string;
  detail: string;
  path: string;
  updatedAt: string;
  topic: Topic;
  review?: boolean;
  deliverable?: boolean;
};

export const date = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export const byTime = (a: { updatedAt: string }, b: { updatedAt: string }) =>
  Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const labels: Record<string, string> = {
  AWAITING_CONFIRMATION: "Needs confirmation",
  ACTIVE: "Running",
  AT_RISK: "At risk",
  WAITING_APPROVAL: "Awaiting approval",
  REVIEW_REQUIRED: "Needs review",
  RECOVERY_REVIEW_REQUIRED: "Review recovery",
  DONE_WITH_WARNINGS: "Done with warnings",
  DRAFTED: "Draft created",
  PLAN_CREATED: "Plan created",
  PROGRESS_UPDATED: "Progress updated",
};
export const readable = (status: string) =>
  labels[status] ?? status.replaceAll("_", " ").toLowerCase();
const priority = [
  "BLOCKED",
  "AWAITING_CONFIRMATION",
  "AT_RISK",
  "ACTIVE",
  "PLANNING",
  "PAUSED",
  "DRAFT",
];
const reviewStates = [
  "BLOCKED",
  "FAILED",
  "WAITING_APPROVAL",
  "REVIEW_REQUIRED",
  "RECOVERY_REVIEW_REQUIRED",
];

export function homeActivity({
  goals,
  agents,
  workforce,
  workflows,
  campaigns,
  engineering,
  schedules,
  integrations,
  devices,
}: HomeSources) {
  const events: HomeUpdate[] = [];
  const updates: HomeUpdate[] = [];
  const titles = new Map(goals?.goals.map((goal) => [goal.id, goal.title]));
  const names = new Map(agents?.agents.map((agent) => [agent.id, agent.displayName]));
  const tasks = new Map(workforce?.tasks.map((task) => [task.id, task]));
  const projects = new Map<string, NonNullable<typeof goals>["projects"]>();
  for (const project of goals?.projects ?? []) {
    const linked = projects.get(project.objectiveExecutionId) ?? [];
    linked.push(project);
    projects.set(project.objectiveExecutionId, linked);
  }
  const objectives = (goals?.objectives ?? []).map((objective) => {
    const title = titles.get(objective.executiveGoalId) ?? "Objective";
    const path = "/objectives?selected=" + encodeURIComponent(objective.id);
    const stages = projects.get(objective.id) ?? [];
    const stage =
      stages.find((project) => project.status === "RUNNING") ??
      stages.find((project) =>
        ["BLOCKED", "WAITING", "QUEUED"].includes(project.status),
      );
    const task = stage?.workforceTaskId ? tasks.get(stage.workforceTaskId) : undefined;
    const specialist = task?.assignedAgentId
      ? names.get(task.assignedAgentId)
      : undefined;
    const linkedTasks = stages.flatMap((project) => {
      const match = project.workforceTaskId && tasks.get(project.workforceTaskId);
      return match ? [match] : [];
    });
    const waiting = linkedTasks.some(
      (item) =>
        item.status === "REVIEW_REQUIRED" || item.status === "RECOVERY_REVIEW_REQUIRED",
    );
    const status =
      objective.status === "ACTIVE" && stage?.status === "QUEUED"
        ? "Queued"
        : readable(objective.status);
    const review =
      waiting ||
      ["BLOCKED", "AWAITING_CONFIRMATION", "AT_RISK", "FAILED"].includes(
        objective.status,
      );
    const detail = waiting ? "Needs review" : status;
    const total = linkedTasks.length || stages.length;
    const done = (linkedTasks.length ? linkedTasks : stages).filter(
      (item) => item.status === "COMPLETED",
    ).length;
    const progress =
      objective.activationKey && stages.length
        ? objective.executionProgress
        : undefined;
    updates.push({
      title,
      detail,
      path,
      updatedAt: objective.updatedAt,
      topic: "goals",
      review,
      deliverable: objective.status === "COMPLETED",
    });
    return {
      ...objective,
      title,
      path,
      detail,
      stage: stage?.title,
      specialist,
      total,
      done,
      unit: linkedTasks.length ? "tasks" : "projects",
      progress,
      review,
    };
  });
  const active = objectives
    .filter((item) => priority.includes(item.status))
    .sort(
      (a, b) =>
        Number(b.review) - Number(a.review) ||
        priority.indexOf(a.status) - priority.indexOf(b.status) ||
        byTime(a, b),
    );
  const byId = new Map(objectives.map((item) => [item.id, item]));
  for (const event of goals?.events ?? []) {
    const item = byId.get(event.objectiveExecutionId);
    if (!item || event.type === "MONITORED") continue;
    events.push({
      title: item.title,
      path: item.path,
      topic: "goals",
      updatedAt: event.createdAt,
      detail: readable(event.type),
    });
  }
  for (const task of workforce?.tasks ?? []) {
    if (!reviewStates.includes(task.status) && task.status !== "COMPLETED") continue;
    const item: HomeUpdate = {
      title: task.title,
      detail: "Agent · " + readable(task.status),
      topic: "agents",
      path: "/agents?view=workforce",
      updatedAt: task.completedAt ?? task.updatedAt,
      review: reviewStates.includes(task.status),
      deliverable: task.status === "COMPLETED",
    };
    updates.push(item);
    events.push(item);
  }
  for (const task of agents?.tasks ?? []) {
    if (task.status !== "completed" || !task.completedAt || tasks.has(task.id))
      continue;
    events.push({
      title: task.title,
      detail: (names.get(task.agentId) ?? "Agent") + " · Completed",
      topic: "agents",
      path: "/agents",
      updatedAt: task.completedAt,
    });
  }
  for (const workflow of workflows ?? []) {
    const item: HomeUpdate = {
      title: workflow.goal,
      detail:
        "Workflow · " +
        (workflow.pausedAt && !workflow.completedAt
          ? "Paused"
          : readable(workflow.status)),
      topic: "workflows",
      path: "/workflows?run=" + encodeURIComponent(workflow.id),
      updatedAt: workflow.completedAt ?? workflow.updatedAt,
      review: reviewStates.includes(workflow.status),
      deliverable: workflow.status === "COMPLETED",
    };
    updates.push(item);
    if (workflow.completedAt || item.review) events.push(item);
  }
  for (const campaign of campaigns?.campaigns ?? []) {
    const review =
      campaign.status === "BLOCKED" ||
      campaign.deliverables.some((d) => d.status === "APPROVAL_READY");
    const item: HomeUpdate = {
      title: campaign.title,
      detail: review
        ? "Campaign · Needs review"
        : "Campaign · " + readable(campaign.status),
      topic: "campaigns",
      path: "/marketing?campaign=" + encodeURIComponent(campaign.id),
      updatedAt: campaign.updatedAt,
      review,
      deliverable:
        campaign.status === "PACKAGE_READY" ||
        campaign.deliverables.some((d) => d.status === "COMPLETED" && d.artifactRef),
    };
    updates.push(item);
    if (campaign.packageReadyAt)
      events.push({
        ...item,
        updatedAt: campaign.packageReadyAt,
        detail: "Campaign package ready",
      });
  }
  for (const delivery of engineering?.deliveries ?? []) {
    const item: HomeUpdate = {
      title: delivery.projectName,
      detail: "Engineering · " + readable(delivery.status),
      topic: "engineering",
      path: "/engineering?delivery=" + encodeURIComponent(delivery.id),
      updatedAt: delivery.updatedAt,
      review:
        reviewStates.includes(delivery.status) ||
        delivery.status === "DONE_WITH_WARNINGS",
      deliverable: ["DONE", "DONE_WITH_WARNINGS"].includes(delivery.status),
    };
    updates.push(item);
    if (delivery.completedAt) events.push({ ...item, updatedAt: delivery.completedAt });
  }
  for (const device of devices ?? []) {
    if (device.trustStatus === "TRUSTED" && device.lastSeen)
      events.push({
        title: device.deviceName,
        detail: "Last seen",
        topic: "agents",
        path: "/devices",
        updatedAt: device.lastSeen,
      });
  }
  for (const health of integrations?.health ?? []) {
    const integration = integrations?.integrations.find(
      (item) => item.id === health.integrationId,
    );
    if (
      !integration ||
      !["ready", "unhealthy"].includes(integration.status) ||
      !["degraded", "unhealthy"].includes(health.state)
    )
      continue;
    updates.push({
      title: integration.displayName,
      detail: readable(health.state),
      topic: "integrations",
      path: "/applications?tab=integrations",
      updatedAt: health.checkedAt,
      review: true,
    });
  }
  const now = Date.now();
  const upcoming = [];
  const scheduledTasks = new Map(schedules?.tasks.map((task) => [task.id, task]));
  for (const run of schedules?.runs ?? []) {
    const task = scheduledTasks.get(run.taskId);
    if (!task || !run.completedAt || !["completed", "failed"].includes(run.status))
      continue;
    events.push({
      title: task.name,
      detail: "Automation · " + readable(run.status),
      topic: "schedules",
      path: "/automation?tab=tasks&task=" + encodeURIComponent(task.id),
      updatedAt: run.completedAt,
    });
  }
  for (const task of schedules?.tasks ?? []) {
    const path = "/automation?tab=tasks&task=" + encodeURIComponent(task.id);
    if (task.status === "waiting_approval") {
      updates.push({
        title: task.name,
        detail: "Awaiting approval",
        path,
        topic: "schedules",
        updatedAt: task.updatedAt,
        review: true,
      });
    }
    if (task.status !== "scheduled") continue;
    events.push({
      title: task.name,
      detail: "Scheduled",
      path,
      topic: "schedules",
      updatedAt: task.createdAt,
    });
    const next = [...task.schedule.preview, task.schedule.startAt]
      .filter((value): value is string => !!value && Date.parse(value) > now)
      .sort()[0];
    if (next)
      upcoming.push({
        title: task.name,
        detail: "Scheduled · " + date(next),
        path,
        topic: "schedules" as const,
        updatedAt: next,
      });
  }
  const busy = new Set(
    agents?.agents.filter((agent) => agent.status === "busy").map((agent) => agent.id),
  );
  for (const task of agents?.tasks ?? []) {
    if (task.status === "in_progress") busy.add(task.agentId);
  }
  for (const task of tasks.values()) {
    if (task.status === "RUNNING" && task.assignedAgentId)
      busy.add(task.assignedAgentId);
  }
  const running = [...busy].flatMap((id) => names.get(id) ?? []);
  return {
    active,
    events: events.sort(byTime),
    updates: updates.sort(byTime),
    upcoming: upcoming.sort((a, b) => byTime(b, a)),
    running,
    runningCount: busy.size,
  };
}
