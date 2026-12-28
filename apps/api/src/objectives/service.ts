import { createHash } from "node:crypto";

import {
  CreateObjectiveRequestSchema,
  MarketingCampaignSchema,
  type MarketingCampaign,
  ExecutiveGoalSchema,
  ExecutiveKpiSchema,
  ExecutivePlanSchema,
  ModifyObjectiveRequestSchema,
  ObjectiveCapabilityLinkSchema,
  ObjectiveDashboardSchema,
  ObjectiveEventSchema,
  ObjectiveExecutionSchema,
  ObjectiveMetricObservationSchema,
  ObjectiveProjectSchema,
  ObserveObjectiveMetricRequestSchema,
  type ExecutiveGoal,
  type ObjectiveReplanTrigger,
  type ObjectiveExecution,
  type ObjectiveProject,
  type ObjectiveWorkflowScore,
  type WorkforceRuntimeTask,
  requiredIndependentSources,
  independentSourceHosts,
} from "@alexa-control/shared";

import type { CapabilityStudioService } from "../capability-studio/service.js";
import type { CrossApplicationWorkflowService } from "../cross-application-workflows/service.js";
import { ExecutionError } from "../execution/errors.js";
import type { ExecutiveStore } from "../executive/store.js";
import type { GovernanceAuditWriter } from "../governance/approval-service.js";
import type { WorkforceRuntimeService } from "../workforce-runtime/service.js";
import { projectMarketingObjective } from "./marketing-projection.js";
import type { UnitOfWork } from "../persistence/unit-of-work.js";

const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"]);
const STAGNATION_MIN_OBSERVATIONS=3;
const STAGNATION_WINDOW_MS=7*24*60*60*1_000;
const STAGNATION_DELTA_RATIO=0.02;
const MAX_EVIDENCE_GAP_ROUNDS=5;
const isResearchRecordCountMetric=(name:string)=>
  /lead|compan|source|record|result|item/i.test(name)||
  /^(?:(?:verified|researched)\s+)?(?:ai\s+)?(?:coding\s+)?assistants?$/i.test(name.trim());
const stableProjectId=(value:string)=>{
  const hash=createHash("sha256").update(value).digest("hex");
  const variant=((Number.parseInt(hash.slice(16,18),16)&0x3f)|0x80).toString(16).padStart(2,"0");
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-${variant}${hash.slice(18,20)}-${hash.slice(20,32)}`;
};
type ObjectiveNotificationSink={dispatch(input:{ownerId:string;eventId:string;category:"OBJECTIVE_AT_RISK"|"OBJECTIVE_BLOCKED"|"BUDGET_WARNING"|"IMPORTANT_OBJECTIVE_COMPLETED"|"WORKFLOW_FAILED"|"WORKFLOW_BLOCKED";severity:"NORMAL"|"HIGH"|"CRITICAL";objectKind:"OBJECTIVE"|"WORKFLOW";objectId:string;stateVersion:string;title:string}):Promise<void>};

export class ObjectiveEngineService {
  #notificationSink?: ObjectiveNotificationSink;
  #marketingReader?: (ownerId: string, companyId: string, campaignId: string) => Promise<MarketingCampaign | null>;
  setMarketingCampaignReader(reader: (ownerId: string, companyId: string, campaignId: string) => Promise<MarketingCampaign | null>) { this.#marketingReader = reader; }
  #transaction?: UnitOfWork;
  setTransaction(transaction: UnitOfWork) { this.#transaction = transaction; }
  constructor(
    readonly store: ExecutiveStore,
    readonly workforce: WorkforceRuntimeService,
    readonly audit: GovernanceAuditWriter,
    readonly now: () => Date = () => new Date(),
    readonly workflows?: Pick<CrossApplicationWorkflowService,"dashboard"|"compose">,
    readonly capabilityStudio?: Pick<CapabilityStudioService,"createRequest">,
  ) {}

  setNotificationSink(sink: ObjectiveNotificationSink) { this.#notificationSink=sink; }

  async bindMarketingCampaign(raw: MarketingCampaign) {
    const campaign = MarketingCampaignSchema.parse(raw);
    const objective = await this.requireObjective(campaign.ownerId, campaign.objectiveId);
    if (objective.organizationId !== campaign.companyId || (objective.executionSource && objective.executionSource.campaignId !== campaign.id)) throw Error("MARKETING_OBJECTIVE_BINDING_DENIED");
    if (!objective.executionSource && objective.status !== "AWAITING_CONFIRMATION") throw Error("MARKETING_OBJECTIVE_ALREADY_ACTIVATED");
    const projects = (await this.store.listObjectiveProjects(campaign.ownerId)).filter(item => item.objectiveExecutionId === objective.id);
    if (projects.some(item => item.workforceTaskId || item.workflowId)) throw Error("MARKETING_OBJECTIVE_ALREADY_DISPATCHED");
    const at = this.now().toISOString();
    for (const project of projects) if (!campaign.deliverables.some(item => item.id === project.id))
      await this.store.saveObjectiveProject({ ...project, status: "CANCELLED", updatedAt: at });
    const bound = ObjectiveExecutionSchema.parse({ ...objective, executionSource: { kind: "MARKETING_CAMPAIGN", campaignId: campaign.id } });
    const projection = projectMarketingObjective(bound, campaign, projects, [], at);
    await this.store.saveObjectiveExecution(projection.objective);
    for (const project of projection.projects) await this.store.saveObjectiveProject(project);
    for (const plan of (await this.store.listPlans(campaign.ownerId)).filter(item => item.goalId === objective.executiveGoalId && item.status === "ACTIVE"))
      await this.store.savePlan(ExecutivePlanSchema.parse({ ...plan, milestones: projection.projects.map(item => item.title), effortMinutes: 0, assumptions: ["Campaign deliverables execute only through existing Marketing, Workforce, Tool Gateway and Engineering governance."], updatedAt: at }));
    await this.event(campaign.ownerId, objective.id, "PLAN_CREATED", "Canonical campaign deliverables replace the generic objective execution plan; campaign governance remains the sole dispatcher.", `marketing-bind:${campaign.id}`, { campaignId: campaign.id });
  }

  private campaignControls(objective: ObjectiveExecution) {
    if (objective.executionSource) throw new ExecutionError(409, "CAMPAIGN_CONTROL_REQUIRED", "Use Business / Campaigns to control this objective and its existing department work.");
  }

  // Customer reads must never trigger scheduler refresh or load business records.
  async assignmentDashboard(ownerId: string) {
    const objectives = await this.store.listObjectiveExecutions(ownerId);
    const goalIds = new Set(objectives.map(item => item.executiveGoalId));
    const goals = (await this.store.listGoals(ownerId)).filter(goal => goalIds.has(goal.id));
    return ObjectiveDashboardSchema.parse({
      objectives, goals, projects: [], metrics: [], plans: [], events: [],
      capabilityRequests: [], observations: [],
      summary: {
        total: objectives.length,
        active: objectives.filter(item => item.status === "ACTIVE").length,
        atRisk: objectives.filter(item => item.status === "AT_RISK").length,
        blocked: objectives.filter(item => item.status === "BLOCKED").length,
        completed: objectives.filter(item => item.status === "COMPLETED").length,
      },
      invariants: { objectiveGrantsAuthority: false, creditsGrantAuthority: false, executionUsesWorkforceScheduler: true, planningUsesExecutiveBrain: true },
    });
  }

  async dashboard(ownerId: string) {
    await this.refresh(ownerId);
    const [objectives, goals, projects, metrics, plans, events, capabilityRequests, observations] = await Promise.all([
      this.store.listObjectiveExecutions(ownerId), this.store.listGoals(ownerId),
      this.store.listObjectiveProjects(ownerId), this.store.listKpis(ownerId),
      this.store.listPlans(ownerId), this.store.listObjectiveEvents(ownerId),
      this.store.listObjectiveCapabilityLinks(ownerId), this.store.listObjectiveMetricObservations(ownerId),
    ]);
    return ObjectiveDashboardSchema.parse({
      summary: {
        total: objectives.length,
        active: objectives.filter((item) => item.status === "ACTIVE").length,
        atRisk: objectives.filter((item) => item.status === "AT_RISK").length,
        blocked: objectives.filter((item) => item.status === "BLOCKED").length,
        completed: objectives.filter((item) => item.status === "COMPLETED").length,
      },
      objectives: objectives.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)), goals, projects, metrics, plans,
      events: events.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),
      capabilityRequests, observations,
      invariants: { objectiveGrantsAuthority: false, creditsGrantAuthority: false, executionUsesWorkforceScheduler: true, planningUsesExecutiveBrain: true },
    });
  }

  async create(input: { ownerId: string; body: unknown; requestId: string; ipAddress: string }) {
    return this.#transaction
      ? this.#transaction(`portfolio:${input.ownerId}`, () => this.createAtomic(input))
      : this.createAtomic(input);
  }

  private async createAtomic(input: { ownerId: string; body: unknown; requestId: string; ipAddress: string }) {
    const body = CreateObjectiveRequestSchema.parse(input.body);
    const clarificationQuestions = this.clarifications(body.outcome, body.metrics.length, body.deadline);
    if (clarificationQuestions.length) return { objective: null, projects: [], clarificationQuestions };
    const at = this.now().toISOString();
    const goalId = crypto.randomUUID();
    const goal = ExecutiveGoalSchema.parse({
      id: goalId, ownerId: input.ownerId, title: body.title, description: body.outcome,
      status: "DRAFT", priority: body.priority, targetDate: body.deadline, startDate: null,
      successCriteria: body.metrics.map((item)=>`${item.name}: ${item.target} ${item.unit}`),
      linkedTaskIds: [], constraints: body.constraints, createdAt: at, updatedAt: at, completedAt: null,
    });
    const objective = ObjectiveExecutionSchema.parse({
      id: crypto.randomUUID(), ownerId: input.ownerId, executiveGoalId: goal.id,
      organizationId: body.organizationId, status: "AWAITING_CONFIRMATION", budgetCredits: body.budgetCredits,
      committedCredits: 0, spentCredits: 0, executionProgress: 0, outcomeProgress: 0,
      strategyVersion: 1, activationKey: null, blockers: [], createdAt: at, updatedAt: at,
      activatedAt: null, completedAt: null,
    });
    const projectSpecs = this.decompose(body.title, body.outcome, body.budgetCredits);
    const workflowSelections = await this.selectWorkflows(input.ownerId, projectSpecs);
    const capabilityReadiness = await this.capabilityReadiness(input.ownerId, projectSpecs.map((spec)=>spec.requiredCapabilities));
    const projects = projectSpecs.map((spec,index)=>ObjectiveProjectSchema.parse({
      id: crypto.randomUUID(), ownerId: input.ownerId, objectiveExecutionId: objective.id,
      title: spec.title, outcome: spec.outcome, status: "PLANNED", sequence: index,
      departmentId: spec.departmentId, requiredSkills: spec.requiredSkills,
      requiredCapabilities: spec.requiredCapabilities, capabilityReadiness: capabilityReadiness[index] ?? [],
      estimatedAiCostCredits: this.estimateAiCost(spec), memoryScopeRefs: [], budgetCredits: spec.budgetCredits,
      workforceTaskId: null, workflowId: null,
      selectedWorkflowTemplateId: workflowSelections[index]?.find((item)=>item.reuseType!=="NEW_CANDIDATE")?.templateId ?? null,
      workflowSelection: workflowSelections[index] ?? [], createdAt: at, updatedAt: at,
    }));
    const plan = ExecutivePlanSchema.parse({
      id: crypto.randomUUID(), ownerId: input.ownerId, goalId: goal.id, version: 1,
      previousVersionId: null, changeReason: null, changedAssumptions: [], tasksAdded: [], tasksRemoved: [], tasksMoved: [],
      deadlineChange: null, constraintChanges: [], expectedCompletionAt: body.deadline,
      expectedKpis: Object.fromEntries(body.metrics.map((item)=>[item.name,item.target])), horizon: body.deadline ? "CUSTOM" : "LONG_TERM",
      status: "ACTIVE", feasibility: "FEASIBLE", assumptions: ["Execution remains subject to policy, capabilities, approvals, and available economic budget."],
      milestones: projects.map((item)=>item.title), taskIds: [], priorityOrder: [], effortMinutes: projects.length*60,
      scheduleSuggestions: [], unscheduledTaskIds: [], risks: [], feasibilityReasons: [],
      checkpoints: ["Owner confirms strategy before activation", "External effects retain existing approval gates"],
      confidence: 0.7, feasible: true, feasibilityReason: "The bounded strategy fits the declared objective budget.", createdAt: at, updatedAt: at,
    });
    await this.store.saveGoal(goal);
    await this.store.saveObjectiveExecution(objective);
    for (const project of projects) await this.store.saveObjectiveProject(project);
    for (const metric of body.metrics) await this.store.saveKpi(ExecutiveKpiSchema.parse({
      id: crypto.randomUUID(), ownerId: input.ownerId, goalId: goal.id, name: metric.name, unit: metric.unit,
      target: metric.target, currentValue: 0, direction: metric.direction, period: "OBJECTIVE", source: "MANUAL", confidence: 1, updatedAt: at,
    }));
    await this.store.savePlan(plan);
    await this.event(input.ownerId, objective.id, "DRAFTED", "Objective draft and reviewable strategy created.", null, { planId: plan.id });
    await this.audit({ eventType:"OBJECTIVE_DRAFTED", ownerId:input.ownerId, outcome:"SUCCESS", reason:"Objective draft created without execution authority.", requestId:input.requestId, ipAddress:input.ipAddress, metadata:{ objectiveId:objective.id, goalId:goal.id } });
    return { objective, projects, clarificationQuestions: [] };
  }

  async activate(input:{ownerId:string;objectiveId:string;idempotencyKey:string;requestId:string;ipAddress:string}) {
    let objective = await this.requireObjective(input.ownerId,input.objectiveId);
    this.campaignControls(objective);
    if (objective.activationKey === input.idempotencyKey) return this.dashboard(input.ownerId);
    if (!['AWAITING_CONFIRMATION','PAUSED','BLOCKED'].includes(objective.status)) throw new ExecutionError(409,"OBJECTIVE_NOT_ACTIVATABLE","Only confirmed, paused, or blocked objectives can be activated.");
    const projects=(await this.store.listObjectiveProjects(input.ownerId)).filter((item)=>item.objectiveExecutionId===objective.id).sort((a,b)=>a.sequence-b.sequence);
    if(await this.scheduleEvidenceGap(input.ownerId,objective.id,input.requestId,input.ipAddress)) return this.dashboard(input.ownerId);
    const at=this.now().toISOString();
    const taskIds:string[]=[];
    let blocked=false;
    const blockerReasons:string[]=[];
    const goal=(await this.store.listGoals(input.ownerId)).find((item)=>item.id===objective.executiveGoalId);
    const successCriteria=(await this.store.listKpis(input.ownerId)).filter((item)=>item.goalId===objective.executiveGoalId).map(({name,unit,target})=>({name,unit,target}));
    const taskSnapshot=await this.workforce.dashboard(input.ownerId);
    const superseded=this.supersededReviewTasks(projects,new Map(taskSnapshot.tasks.map((task)=>[task.id,task])));
    const activeProjects=projects.filter((project)=>!project.workforceTaskId||!superseded.has(project.workforceTaskId));
    for (const [projectIndex, originalProject] of activeProjects.entries()) {
      let project=originalProject;
      const predecessor=activeProjects[projectIndex-1];
      const readyForScheduling=!predecessor||predecessor.status==="COMPLETED";
      if(!project.workflowId&&project.selectedWorkflowTemplateId&&this.workflows) {
        const prepared=await this.prepareWorkflow(input,objective,project);
        project=prepared.project;
        if(prepared.blocked) { blocked=true; continue; }
      }
      if (project.workforceTaskId) {
        taskIds.push(project.workforceTaskId);
        if(readyForScheduling&&(project.status==="WAITING"||project.status==="QUEUED"||project.status==="FAILED")) {
          try { if(project.status==="FAILED") await this.workforce.retryFailedUnstarted(input.ownerId,project.workforceTaskId,input.requestId,input.ipAddress); else await this.workforce.dispatch(input.ownerId,project.workforceTaskId,input.requestId,input.ipAddress); await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...project,status:"RUNNING",updatedAt:at})); }
          catch (error) { blocked=true; blockerReasons.push(error instanceof Error?error.message:"The workforce task could not start."); }
        }
        continue;
      }
      const created=await this.workforce.createTask({ ownerId:input.ownerId, requestId:input.requestId, ipAddress:input.ipAddress, body:{
        idempotencyKey:`objective:${objective.id}:project:${project.id}`, createdByAgentId:null, assignedAgentId:null,
        type:"WORK", title:project.title, objective:project.outcome,
        inputs:{
          objectiveExecutionId:objective.id,
          executiveGoalId:objective.executiveGoalId,
          projectId:project.id,
          executionKind:this.executionKind(project),
          objectiveOutcome:goal?.description,
          objectiveConstraints:goal?.constraints??[],
          successCriteria,
        },
        evidenceRefs:[`objective:${objective.id}`], memoryScopeRefs:project.memoryScopeRefs,
        requiredSkills:project.requiredSkills, requiredCapabilities:project.requiredCapabilities,
        preferredDepartmentId:project.departmentId, priority:this.taskPriority(goal?.priority), riskLevel:"LOW",
        economicBudget:Math.max(1,project.budgetCredits), maxRetries:1, expiresAt:null,
      }});
      taskIds.push(created.task.id);
      let status:ObjectiveProject["status"]="QUEUED";
      if(readyForScheduling) {
        try { await this.workforce.dispatch(input.ownerId,created.task.id,input.requestId,input.ipAddress); status="RUNNING"; }
        catch (error) { status="WAITING"; blocked=true; blockerReasons.push(error instanceof Error?error.message:"The workforce task could not start."); }
      }
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...project,workforceTaskId:created.task.id,status,updatedAt:at}));
    }
    objective=await this.requireObjective(input.ownerId,input.objectiveId);
    objective=ObjectiveExecutionSchema.parse({...objective,status:blocked?"BLOCKED":"ACTIVE",activationKey:input.idempotencyKey,committedCredits:projects.reduce((sum,item)=>sum+item.budgetCredits,0),activatedAt:objective.activatedAt??at,updatedAt:at,blockers:blocked?[...new Set(blockerReasons)].slice(0,30):[]});
    await this.store.saveObjectiveExecution(objective);
    if(goal) await this.store.saveGoal(ExecutiveGoalSchema.parse({...goal,status:blocked?"AT_RISK":"ACTIVE",startDate:goal.startDate??at,linkedTaskIds:[...new Set([...goal.linkedTaskIds,...taskIds])],updatedAt:at}));
    await this.event(input.ownerId,objective.id,"ACTIVATED",blocked?"Objective activated; projects are waiting for eligible specialists.":"Objective activated through the workforce scheduler.",input.idempotencyKey,{ tasks:taskIds.length });
    await this.audit({eventType:"OBJECTIVE_ACTIVATED",ownerId:input.ownerId,outcome:"SUCCESS",reason:"Confirmed objective dispatched through bounded workforce scheduling; no authority was granted.",requestId:input.requestId,ipAddress:input.ipAddress,metadata:{objectiveId:objective.id,taskCount:taskIds.length,blocked}});
    return this.dashboard(input.ownerId);
  }

  async transition(input:{ownerId:string;objectiveId:string;action:"pause"|"cancel"|"replan";idempotencyKey:string;requestId:string;ipAddress:string}) {
    const current=await this.requireObjective(input.ownerId,input.objectiveId);
    this.campaignControls(current);
    const duplicate=(await this.store.listObjectiveEvents(input.ownerId)).find((item)=>item.objectiveExecutionId===current.id&&item.idempotencyKey===input.idempotencyKey);
    if(duplicate) return this.dashboard(input.ownerId);
    const at=this.now().toISOString();
    let status:ObjectiveExecution["status"]=current.status;
    if(input.action==="pause") status="PAUSED";
    if(input.action==="cancel") status="CANCELLED";
    if(input.action==="pause"||input.action==="cancel") {
      const projects=(await this.store.listObjectiveProjects(input.ownerId)).filter((item)=>item.objectiveExecutionId===current.id);
      for(const project of projects) {
        if(project.workforceTaskId) {
          try { await this.workforce.cancel(input.ownerId,project.workforceTaskId,input.requestId,input.ipAddress); } catch { /* A terminal task needs no further cancellation. */ }
        }
        await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...project,status:input.action==="pause"?"PLANNED":"CANCELLED",workforceTaskId:input.action==="pause"?null:project.workforceTaskId,updatedAt:at}));
      }
    }
    if(input.action==="replan") {
      const plans=(await this.store.listPlans(input.ownerId)).filter((item)=>item.goalId===current.executiveGoalId).sort((a,b)=>b.version-a.version);
      const previous=plans[0];
      if(previous) {
        await this.store.savePlan(ExecutivePlanSchema.parse({...previous,status:"SUPERSEDED",updatedAt:at}));
        await this.store.savePlan(ExecutivePlanSchema.parse({...previous,id:crypto.randomUUID(),version:previous.version+1,previousVersionId:previous.id,changeReason:"Bounded owner-requested replan from current execution evidence.",status:"ACTIVE",createdAt:at,updatedAt:at}));
      }
      status=current.status==="BLOCKED"?"AT_RISK":current.status;
    }
    await this.store.saveObjectiveExecution(ObjectiveExecutionSchema.parse({...current,status,strategyVersion:input.action==="replan"?current.strategyVersion+1:current.strategyVersion,updatedAt:at,completedAt:input.action==="cancel"?at:current.completedAt}));
    await this.event(input.ownerId,current.id,input.action==="pause"?"PAUSED":input.action==="cancel"?"CANCELLED":"REPLANNED",`Objective ${input.action} recorded.`,input.idempotencyKey,{});
    await this.audit({eventType:input.action==="replan"?"OBJECTIVE_REPLANNED":"OBJECTIVE_STATE_CHANGED",ownerId:input.ownerId,outcome:"SUCCESS",reason:`Objective ${input.action} recorded without changing security authority.`,requestId:input.requestId,ipAddress:input.ipAddress,metadata:{objectiveId:current.id}});
    return this.dashboard(input.ownerId);
  }

  async modify(input:{ownerId:string;objectiveId:string;body:unknown;requestId:string;ipAddress:string}) {
    const body=ModifyObjectiveRequestSchema.parse(input.body); const current=await this.requireObjective(input.ownerId,input.objectiveId);
    this.campaignControls(current);
    const prior=(await this.store.listObjectiveEvents(input.ownerId)).find((item)=>item.objectiveExecutionId===current.id&&item.idempotencyKey===body.idempotencyKey);
    if(prior) return {status:"APPLIED" as const,appliedFields:[],rejectedFields:[],reasons:["The idempotent modification was already applied."],dashboard:await this.dashboard(input.ownerId)};
    const goal=(await this.store.listGoals(input.ownerId)).find((item)=>item.id===current.executiveGoalId);
    if(!goal) throw new ExecutionError(409,"OBJECTIVE_GOAL_MISSING","The canonical Executive goal is unavailable.");
    const appliedFields:string[]=[]; const rejectedFields:string[]=[]; const reasons:string[]=[]; const at=this.now().toISOString(); let next=current;
    if(body.budgetCredits!==undefined) {
      if(body.budgetCredits<current.committedCredits) { rejectedFields.push("budgetCredits"); reasons.push(`Budget cannot be reduced below ${current.committedCredits} committed credits.`); }
      else { next=ObjectiveExecutionSchema.parse({...next,budgetCredits:body.budgetCredits,updatedAt:at}); appliedFields.push("budgetCredits"); await this.redistributeDraftBudget(input.ownerId,next); }
    }
    const goalPatch:Partial<ExecutiveGoal>={};
    if(body.deadline!==undefined) { goalPatch.targetDate=body.deadline; appliedFields.push("deadline"); }
    if(body.priority!==undefined) { goalPatch.priority=body.priority; appliedFields.push("priority"); }
    if(body.constraints!==undefined) { goalPatch.constraints=body.constraints; appliedFields.push("constraints"); }
    if(Object.keys(goalPatch).length) await this.store.saveGoal(ExecutiveGoalSchema.parse({...goal,...goalPatch,updatedAt:at}));
    if(body.metrics!==undefined) {
      if(current.status==="COMPLETED") { rejectedFields.push("metrics"); reasons.push("Completed objective success metrics are immutable."); }
      else {
        const existingMetrics=(await this.store.listKpis(input.ownerId)).filter((item)=>item.goalId===goal.id);
        for(const metric of body.metrics) { const existing=existingMetrics.find((item)=>item.name.toLowerCase()===metric.name.toLowerCase()); await this.store.saveKpi(ExecutiveKpiSchema.parse({id:existing?.id??crypto.randomUUID(),ownerId:input.ownerId,goalId:goal.id,name:metric.name,unit:metric.unit,target:metric.target,currentValue:existing?.currentValue??0,direction:metric.direction,period:"OBJECTIVE",source:"MANUAL",confidence:1,updatedAt:at})); }
        await this.store.saveGoal(ExecutiveGoalSchema.parse({...goal,...goalPatch,successCriteria:body.metrics.map((item)=>`${item.name}: ${item.target} ${item.unit}`),updatedAt:at}));
        appliedFields.push("metrics");
      }
    }
    await this.store.saveObjectiveExecution(next);
    if(body.priority!==undefined||body.deadline!==undefined||body.constraints!==undefined) {
      const projects=(await this.store.listObjectiveProjects(input.ownerId)).filter((item)=>item.objectiveExecutionId===current.id&&item.workforceTaskId);
      const taskPatch:{priority?:"low"|"normal"|"high"|"urgent";expiresAt?:string|null;objectiveConstraints?:string[]}={};
      if(body.priority!==undefined) taskPatch.priority=this.taskPriority(body.priority);
      if(body.deadline!==undefined) taskPatch.expiresAt=body.deadline;
      if(body.constraints!==undefined) taskPatch.objectiveConstraints=body.constraints;
      for(const project of projects) await this.workforce.updateObjectiveBounds(input.ownerId,project.workforceTaskId!,taskPatch);
    }
    if(appliedFields.length) await this.event(input.ownerId,current.id,"MODIFIED","Owner-scoped objective constraints were updated.",body.idempotencyKey,{appliedFields,rejectedFields});
    const dashboard=await this.dashboard(input.ownerId);
    const status=rejectedFields.length?(appliedFields.length?"PARTIALLY_APPLIED":"REPLAN_REQUIRED"):"APPLIED";
    await this.audit({eventType:"OBJECTIVE_STATE_CHANGED",ownerId:input.ownerId,outcome:status==="REPLAN_REQUIRED"?"DENIED":"SUCCESS",reason:reasons[0]??"Owner objective modification applied with bounded propagation.",requestId:input.requestId,ipAddress:input.ipAddress,metadata:{objectiveId:current.id,status}});
    return {status,appliedFields,rejectedFields,reasons,dashboard};
  }

  async observeMetric(input:{ownerId:string;objectiveId:string;body:unknown;requestId:string;ipAddress:string}) {
    const body=ObserveObjectiveMetricRequestSchema.parse(input.body); const objective=await this.requireObjective(input.ownerId,input.objectiveId);
    const metric=(await this.store.listKpis(input.ownerId)).find((item)=>item.id===body.kpiId&&item.goalId===objective.executiveGoalId);
    if(!metric) throw new ExecutionError(404,"OBJECTIVE_METRIC_NOT_FOUND","The metric is not linked to this objective.");
    const projects=await this.store.listObjectiveProjects(input.ownerId);
    const evidenceBacked=metric.unit.toLowerCase()==="count"&&isResearchRecordCountMetric(metric.name)&&projects.some((project)=>project.objectiveExecutionId===objective.id&&this.executionKind(project)==="EXTERNAL_RESEARCH");
    const at=this.now().toISOString();
    // Owner observations remain inspectable, but cannot impersonate retrieved evidence.
    if(!evidenceBacked) await this.store.saveKpi(ExecutiveKpiSchema.parse({...metric,currentValue:body.value,source:body.source==="OWNER"?"MANUAL":body.source==="WORKFLOW"?"WORKFLOW":"CALCULATED",updatedAt:at}));
    await this.store.saveObjectiveMetricObservation(ObjectiveMetricObservationSchema.parse({id:crypto.randomUUID(),ownerId:input.ownerId,objectiveExecutionId:objective.id,kpiId:metric.id,value:body.value,observedAt:at,source:evidenceBacked?"OWNER":body.source}));
    await this.refreshObjective(input.ownerId,objective.id);
    return this.dashboard(input.ownerId);
  }

  async handleWorkforceTaskChanged(task:WorkforceRuntimeTask) {
    const project=(await this.store.listObjectiveProjects(task.ownerId)).find((item)=>item.workforceTaskId===task.id||item.id===task.inputs.projectId);
    if(!project) return;
    if ((await this.requireObjective(task.ownerId, project.objectiveExecutionId)).executionSource) { await this.refreshObjective(task.ownerId, project.objectiveExecutionId); return; }
    if(task.status==="FAILED"&&task.failureCode==="OBJECTIVE_VERIFICATION_FAILED"&&task.requiredSkills.includes("review")) {
      if(await this.scheduleEvidenceGap(task.ownerId,project.objectiveExecutionId,`review-gap:${task.id}`,"internal")) return;
    }
    if(task.status==="COMPLETED") {
      if(task.completionProvenance?.completionType!=="EXECUTED") {
        await this.refreshObjective(task.ownerId,project.objectiveExecutionId);
        return;
      }
      await this.recordEvidenceMetric(task,project.objectiveExecutionId);
      await this.scheduleNextProject(task.ownerId,project.objectiveExecutionId,task.id);
      return;
    }
    await this.refreshObjective(task.ownerId,project.objectiveExecutionId);
  }

  async handleWorkflowChanged(ownerId:string,graphId:string,eventType:string) {
    if (["WORKFLOW_FAILED","NODE_FAILED","WORKFLOW_BLOCKED"].includes(eventType)) await this.#notificationSink?.dispatch({ownerId,eventId:`workflow:${graphId}:${eventType}`,category:eventType.includes("FAILED")?"WORKFLOW_FAILED":"WORKFLOW_BLOCKED",severity:"HIGH",objectKind:"WORKFLOW",objectId:graphId,stateVersion:eventType,title:eventType.includes("FAILED")?"Workflow failed":"Workflow blocked"}).catch(()=>undefined);
    const project=(await this.store.listObjectiveProjects(ownerId)).find((item)=>item.workflowId===graphId);
    if(!project) return;
    const failed=eventType==="WORKFLOW_FAILED"||eventType==="NODE_FAILED";
    await this.refreshObjective(ownerId,project.objectiveExecutionId,failed?"WORKFLOW_FAILURE":undefined);
  }

  async proposeExperimentReplan(input:{ownerId:string;objectiveId:string;experimentId:string;winnerVariantId:string;evidence:Record<string,unknown>}) {
    const objective=await this.requireObjective(input.ownerId,input.objectiveId);
    if(["COMPLETED","FAILED","CANCELLED"].includes(objective.status))return;
    await this.event(input.ownerId,objective.id,"REPLAN_PROPOSED","Verified experiment evidence supports a reviewable strategy update.",null,{experimentId:input.experimentId,winnerVariantId:input.winnerVariantId,evidence:input.evidence});
  }

  private async refresh(ownerId:string) {
    const objectives=await this.store.listObjectiveExecutions(ownerId);
    for(const objective of objectives.filter((item)=>item.executionSource || ["ACTIVE","AT_RISK","BLOCKED"].includes(item.status))) await this.refreshObjective(ownerId,objective.id);
  }

  private async scheduleNextProject(ownerId:string,objectiveId:string,completedTaskId:string) {
    const projects=(await this.store.listObjectiveProjects(ownerId)).filter((item)=>item.objectiveExecutionId===objectiveId).sort((left,right)=>left.sequence-right.sequence);
    const completedIndex=projects.findIndex((item)=>item.workforceTaskId===completedTaskId);
    const next=completedIndex>=0?projects[completedIndex+1]:undefined;
    if(!next?.workforceTaskId||!["QUEUED","WAITING"].includes(next.status)) {
      if(await this.scheduleEvidenceGap(ownerId,objectiveId,`objective-gap:${objectiveId}:${completedTaskId}`,"internal")) return;
      await this.refreshObjective(ownerId,objectiveId);
      return;
    }
    try {
      const runtime=await this.workforce.dashboard(ownerId);
      const completedTask=runtime.tasks.find((item)=>item.id===completedTaskId);
      if(completedTask) await this.workforce.attachDependencyEvidence(ownerId,next.workforceTaskId,completedTask);
      await this.workforce.dispatch(ownerId,next.workforceTaskId,`objective-next:${objectiveId}:${next.id}`,"internal");
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...next,status:"RUNNING",updatedAt:this.now().toISOString()}));
    } catch {
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...next,status:"WAITING",updatedAt:this.now().toISOString()}));
    }
    await this.refreshObjective(ownerId,objectiveId);
  }

  private async scheduleEvidenceGap(ownerId:string,objectiveId:string,requestId:string,ipAddress:string) {
    const objective=await this.requireObjective(ownerId,objectiveId);
    const projects=(await this.store.listObjectiveProjects(ownerId)).filter((item)=>item.objectiveExecutionId===objectiveId).sort((a,b)=>a.sequence-b.sequence);
    if(!projects.length||projects.some((item)=>!item.workforceTaskId)) return false;
    const runtime=await this.workforce.dashboard(ownerId);
    const tasks=new Map(runtime.tasks.map((item)=>[item.id,item]));
    const superseded = this.supersededReviewTasks(projects,tasks);
    if(projects.some((item)=>{
      const task=tasks.get(item.workforceTaskId!);
      if(superseded.has(item.workforceTaskId!)) return false;
      const failedReview=task?.status==="FAILED"&&task.failureCode==="OBJECTIVE_VERIFICATION_FAILED"&&task.requiredSkills.includes("review");
      return (!failedReview&&task?.status!=="COMPLETED")||task?.completionProvenance?.completionType!=="EXECUTED";
    })) return false;
    const completedResearch=runtime.tasks.find((task)=>task.inputs.objectiveExecutionId===objectiveId&&task.inputs.executionKind==="EXTERNAL_RESEARCH"&&task.status==="COMPLETED"&&task.completionProvenance?.completionType==="EXECUTED");
    if(completedResearch) await this.recordEvidenceMetric(completedResearch,objectiveId);
    const metrics=(await this.store.listKpis(ownerId)).filter((item)=>item.goalId===objective.executiveGoalId&&item.unit.toLowerCase()==="count"&&isResearchRecordCountMetric(item.name));
    const goal=(await this.store.listGoals(ownerId)).find((item)=>item.id===objective.executiveGoalId);
    const sourceRequirement=requiredIndependentSources(`${projects.map((item)=>item.outcome).join(" ")} ${metrics.map((item)=>item.name).join(" ")}`);
    const shortfall=metrics.reduce((sum,item)=>sum+Math.max(0,item.target-item.currentValue),0);
    if(shortfall===0) return this.scheduleMisScopedVerification(ownerId,objective,projects,tasks,goal?.description??"",metrics,requestId,ipAddress);
    const rounds=projects.filter((item)=>item.title.startsWith("Close evidence gap ")).length;
    const spent=runtime.tasks.filter((item)=>item.inputs.objectiveExecutionId===objectiveId).reduce((sum,item)=>sum+item.actualCost,0);
    const remainingBudget=objective.budgetCredits-spent;
    if(rounds>=MAX_EVIDENCE_GAP_ROUNDS||remainingBudget<2) return false;
    const round=rounds+1;
    const researchId=stableProjectId(`${objectiveId}:evidence-gap:${round}:research`);
    const verifyId=stableProjectId(`${objectiveId}:evidence-gap:${round}:verify`);
    if(projects.some((item)=>item.id===researchId||item.id===verifyId)) return false;
    const priorLeads=runtime.tasks
      .filter((item)=>item.inputs.objectiveExecutionId===objectiveId&&item.status==="COMPLETED"&&item.completionProvenance?.completionType==="EXECUTED")
      .flatMap((item)=>item.verifiedLeads??[]);
    const existingNames=[...new Set(priorLeads
      .filter((lead)=>independentSourceHosts(lead.sourceUrls)>=sourceRequirement)
      .map((lead)=>lead.companyName))].slice(0,20);
    const partialNames=[...new Set(priorLeads
      .filter((lead)=>independentSourceHosts(lead.sourceUrls)<sourceRequirement)
      .map((lead)=>lead.companyName))].filter((name)=>!existingNames.includes(name)).slice(0,20);
    const at=this.now().toISOString();
    const researchBudget=Math.min(20,remainingBudget-1);
    const verifyBudget=Math.min(10,remainingBudget-researchBudget);
    const research=ObjectiveProjectSchema.parse({
      id:researchId,ownerId,objectiveExecutionId:objectiveId,title:`Close evidence gap ${round}: research`,
      outcome:`Close a ${shortfall}-record evidence gap for the ORIGINAL objective supplied in context. Preserve its subject, requested comparison, recommendations, and constraints; do not substitute company prospecting for other research. Produce source-linked structured records for the requested subjects with ${sourceRequirement} independent HTTPS source host(s) each. Already qualifying subjects: ${existingNames.join(", ")||"none"}. Partial subjects: ${partialNames.join(", ")||"none"}. Retain useful prior analysis. Research only; no messages or drafts.`.slice(0,1_000),
      status:"QUEUED",sequence:projects.length,departmentId:"research",requiredSkills:["research","evidence_synthesis"],requiredCapabilities:["web.research"],capabilityReadiness:[{capabilityId:"web.research",status:"AVAILABLE"}],estimatedAiCostCredits:researchBudget,memoryScopeRefs:[],budgetCredits:researchBudget,workforceTaskId:null,workflowId:null,selectedWorkflowTemplateId:null,workflowSelection:[],createdAt:at,updatedAt:at,
    });
    const verify=ObjectiveProjectSchema.parse({
      id:verifyId,ownerId,objectiveExecutionId:objectiveId,title:`Verify evidence gap ${round}`,
      outcome:"Verify the combined source-backed records and deliverable satisfy the ORIGINAL objective, success criteria, and constraints supplied in context. Count alone is insufficient: check each requested field and source. Require comparisons or recommendations only if the owner actually requested them. Fail if the subject drifted or required evidence/context is missing.",
      status:"QUEUED",sequence:projects.length+1,departmentId:"quality-review",requiredSkills:["review"],requiredCapabilities:[],capabilityReadiness:[],estimatedAiCostCredits:verifyBudget,memoryScopeRefs:[],budgetCredits:verifyBudget,workforceTaskId:null,workflowId:null,selectedWorkflowTemplateId:null,workflowSelection:[],createdAt:at,updatedAt:at,
    });
    await this.store.saveObjectiveProject(research);
    await this.store.saveObjectiveProject(verify);
    const createTask=async(project:ObjectiveProject)=>this.workforce.createTask({ownerId,requestId,ipAddress,body:{
      idempotencyKey:`objective:${objectiveId}:project:${project.id}`,createdByAgentId:null,assignedAgentId:null,
      type:"WORK",title:project.title,objective:project.outcome,
      inputs:{objectiveExecutionId:objectiveId,executiveGoalId:objective.executiveGoalId,projectId:project.id,executionKind:this.executionKind(project),objectiveOutcome:goal?.description,objectiveConstraints:goal?.constraints??[],successCriteria:metrics.map(({name,unit,target})=>({name,unit,target})),
        ...(project.id===verify.id?{replacesReviewTaskIds:projects.flatMap((item)=>{
          const task=item.workforceTaskId?tasks.get(item.workforceTaskId):undefined;
          return task?.status==="FAILED"&&task.failureCode==="OBJECTIVE_VERIFICATION_FAILED"&&task.requiredSkills.includes("review")?[task.id]:[];
        })}:{}),
      },
      evidenceRefs:[`objective:${objectiveId}`],memoryScopeRefs:[],requiredSkills:project.requiredSkills,requiredCapabilities:project.requiredCapabilities,
      preferredDepartmentId:project.departmentId,priority:"normal",riskLevel:"LOW",economicBudget:project.budgetCredits,maxRetries:1,expiresAt:null,
    }});
    const researchTask=(await createTask(research)).task;
    const verifyTask=(await createTask(verify)).task;
    await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...research,workforceTaskId:researchTask.id,updatedAt:this.now().toISOString()}));
    await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...verify,workforceTaskId:verifyTask.id,updatedAt:this.now().toISOString()}));
    const priorResearch=runtime.tasks.filter((item)=>item.inputs.objectiveExecutionId===objectiveId&&item.inputs.executionKind==="EXTERNAL_RESEARCH"&&item.status==="COMPLETED"&&item.completionProvenance?.completionType==="EXECUTED").at(-1);
    if(priorResearch) {
      await this.workforce.attachDependencyEvidence(ownerId,researchTask.id,priorResearch);
      await this.workforce.attachDependencyEvidence(ownerId,verifyTask.id,priorResearch);
    }
    await this.event(ownerId,objectiveId,"REPLANNED","A bounded research and verification pair was added to close a measured evidence gap.",`objective-evidence-gap:${objectiveId}:${round}`,{round,shortfall,researchProjectId:research.id,verifyProjectId:verify.id});
    await this.audit({eventType:"OBJECTIVE_STATE_CHANGED",ownerId,outcome:"SUCCESS",reason:"Verified count remained below target; bounded evidence-gap work was scheduled without expanding capability authority.",requestId,ipAddress,metadata:{objectiveId,round,shortfall}});
    try {
      await this.workforce.dispatch(ownerId,researchTask.id,requestId,ipAddress);
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...research,workforceTaskId:researchTask.id,status:"RUNNING",updatedAt:this.now().toISOString()}));
    } catch {
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...research,workforceTaskId:researchTask.id,status:"WAITING",updatedAt:this.now().toISOString()}));
    }
    await this.refreshObjective(ownerId,objectiveId);
    return true;
  }

  private async scheduleMisScopedVerification(
    ownerId:string,objective:ObjectiveExecution,projects:ObjectiveProject[],tasks:Map<string,WorkforceRuntimeTask>,
    originalOutcome:string,metrics:Array<{name:string;unit:string;target:number}>,requestId:string,ipAddress:string,
  ) {
    const last=projects.at(-1);
    const rejected=last?.workforceTaskId?tasks.get(last.workforceTaskId):undefined;
    const oldInstruction="requested comparisons and recommendations must be present";
    const latestResearch=projects.filter((project)=>project.requiredCapabilities.includes("web.research"))
      .map((project)=>project.workforceTaskId?tasks.get(project.workforceTaskId):undefined)
      .filter((task):task is WorkforceRuntimeTask=>task?.status==="COMPLETED"&&task.completionProvenance?.completionType==="EXECUTED").at(-1);
    const previousResults=rejected?.inputs.previousTaskResults;
    const hasLatestResearch=Array.isArray(previousResults)&&previousResults.some((item)=>
      typeof item==="object"&&item!==null&&"taskId" in item&&item.taskId===latestResearch?.id);
    const legacyScope=Boolean(last?.outcome.includes(oldInstruction)&&
      /compar(?:e|ison)|recommend/i.test(rejected?.failureMessage??"")&&
      !/compar(?:e|ison)|recommend/i.test(originalOutcome));
    const staleContext=last?.title==="Verify original requested scope"&&Boolean(latestResearch)&&!hasLatestResearch;
    const missingRetrievalContext=Boolean(latestResearch?.retrievedSourceEvidence?.length)&&hasLatestResearch&&Array.isArray(previousResults)&&!previousResults.some((item)=>
      typeof item==="object"&&item!==null&&"taskId" in item&&item.taskId===latestResearch?.id&&"retrievalProvenance" in item);
    if(!last||!rejected||rejected.status!=="FAILED"||
      rejected.failureCode!=="OBJECTIVE_VERIFICATION_FAILED"||
      rejected.completionProvenance?.completionType!=="EXECUTED"||
      (!legacyScope&&!staleContext&&!missingRetrievalContext)) return false;
    const correctionId=stableProjectId(`${objective.id}:verification-correction:${rejected.id}`);
    if(projects.some((item)=>item.id===correctionId)) return false;
    const spent=[...tasks.values()].filter((task)=>task.inputs.objectiveExecutionId===objective.id)
      .reduce((sum,task)=>sum+task.actualCost,0);
    const budget=Math.min(10,objective.budgetCredits-spent);
    if(budget<1) return false;
    const at=this.now().toISOString();
    const review=ObjectiveProjectSchema.parse({
      id:correctionId,ownerId,objectiveExecutionId:objective.id,title:legacyScope?"Verify original requested scope":"Verify current source-backed deliverable",
      outcome:"Independently review the existing source-backed deliverable against the ORIGINAL owner objective, declared success criteria, and constraints. Verify every requested record field and source. Do not require an unrequested comparison or recommendation. Reject missing evidence or subject drift.",
      status:"QUEUED",sequence:projects.length,departmentId:"quality-review",requiredSkills:["review"],requiredCapabilities:[],capabilityReadiness:[],estimatedAiCostCredits:budget,memoryScopeRefs:[],budgetCredits:budget,workforceTaskId:null,workflowId:null,selectedWorkflowTemplateId:null,workflowSelection:[],createdAt:at,updatedAt:at,
    });
    await this.store.saveObjectiveProject(review);
    const goal=(await this.store.listGoals(ownerId)).find((item)=>item.id===objective.executiveGoalId);
    const created=await this.workforce.createTask({ownerId,requestId,ipAddress,body:{
      idempotencyKey:`objective:${objective.id}:project:${review.id}`,createdByAgentId:null,assignedAgentId:null,
      type:"WORK",title:review.title,objective:review.outcome,
      inputs:{objectiveExecutionId:objective.id,executiveGoalId:objective.executiveGoalId,projectId:review.id,executionKind:this.executionKind(review),objectiveOutcome:goal?.description,objectiveConstraints:goal?.constraints??[],successCriteria:metrics.map(({name,unit,target})=>({name,unit,target})),replacesReviewTaskIds:[rejected.id]},
      evidenceRefs:[`objective:${objective.id}`],memoryScopeRefs:[],requiredSkills:review.requiredSkills,requiredCapabilities:[],preferredDepartmentId:review.departmentId,priority:"normal",riskLevel:"LOW",economicBudget:budget,maxRetries:1,expiresAt:null,
    }});
    await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...review,workforceTaskId:created.task.id,updatedAt:this.now().toISOString()}));
    if(latestResearch) await this.workforce.attachDependencyEvidence(ownerId,created.task.id,latestResearch);
    await this.event(ownerId,objective.id,"REPLANNED",legacyScope?"A bounded review was added because the prior reviewer required work outside the owner's requested scope.":"A bounded review was added with the latest completed research evidence, which the prior review did not receive.",`objective-review-correction:${objective.id}:${rejected.id}`,{reviewProjectId:review.id,replacedTaskId:rejected.id});
    await this.audit({eventType:"OBJECTIVE_STATE_CHANGED",ownerId,outcome:"SUCCESS",reason:legacyScope?"A failed review imposed unrequested comparison or recommendation criteria; a corrected review was scheduled without repeating completed research.":"The reviewer lacked the latest completed research dependency; a corrected review was scheduled without repeating completed research.",requestId,ipAddress,metadata:{objectiveId:objective.id,replacedTaskId:rejected.id}});
    try {
      await this.workforce.dispatch(ownerId,created.task.id,requestId,ipAddress);
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...review,workforceTaskId:created.task.id,status:"RUNNING",updatedAt:this.now().toISOString()}));
    } catch {
      await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...review,workforceTaskId:created.task.id,status:"WAITING",updatedAt:this.now().toISOString()}));
    }
    await this.refreshObjective(ownerId,objective.id);
    return true;
  }

  private async recordEvidenceMetric(task:WorkforceRuntimeTask,objectiveId:string) {
    if(task.inputs.executionKind!=="EXTERNAL_RESEARCH") return;
    const objective=await this.requireObjective(task.ownerId,objectiveId);
    const [metrics,goals]=await Promise.all([this.store.listKpis(task.ownerId),this.store.listGoals(task.ownerId)]);
    const relevantMetrics=metrics.filter((item)=>
      item.goalId===objective.executiveGoalId&&
      item.unit.toLowerCase()==="count"&&
      isResearchRecordCountMetric(item.name),
    );
    const goal=goals.find((item)=>item.id===objective.executiveGoalId);
    const sourceRequirement=requiredIndependentSources(`${goal?.description??""} ${relevantMetrics.map((item)=>item.name).join(" ")}`);
    const runtime=await this.workforce.dashboard(task.ownerId);
    const verifiedCompanies=new Set(runtime.tasks
      .filter((item)=>item.status==="COMPLETED"&&item.completionProvenance?.completionType==="EXECUTED"&&item.inputs.objectiveExecutionId===objectiveId&&item.inputs.executionKind==="EXTERNAL_RESEARCH")
      .flatMap((item)=>item.verifiedLeads??[])
      .filter((lead)=>independentSourceHosts(lead.sourceUrls)>=sourceRequirement)
      .map((lead)=>lead.companyName.trim().toLowerCase()));
    const sourceCount=verifiedCompanies.size;
    const at=this.now().toISOString();
    for(const metric of relevantMetrics) {
      const value=Math.min(metric.target,sourceCount);
      if(value===metric.currentValue&&metric.source==="CALCULATED") continue;
      await this.store.saveKpi(ExecutiveKpiSchema.parse({...metric,currentValue:value,source:"CALCULATED",updatedAt:at}));
      await this.store.saveObjectiveMetricObservation(ObjectiveMetricObservationSchema.parse({id:crypto.randomUUID(),ownerId:task.ownerId,objectiveExecutionId:objectiveId,kpiId:metric.id,value,observedAt:at,source:"TASK"}));
    }
  }

  private async refreshObjective(ownerId:string,objectiveId:string,forcedTrigger?:ObjectiveReplanTrigger) {
      const [objective,allProjects,runtime,metrics,links,observations,goals]=await Promise.all([this.requireObjective(ownerId,objectiveId),this.store.listObjectiveProjects(ownerId),this.workforce.dashboard(ownerId),this.store.listKpis(ownerId),this.store.listObjectiveCapabilityLinks(ownerId),this.store.listObjectiveMetricObservations(ownerId),this.store.listGoals(ownerId)]);
      if (objective.executionSource) {
        if (!objective.organizationId || !this.#marketingReader) throw Error("MARKETING_OBJECTIVE_READER_UNAVAILABLE");
        const campaign = await this.#marketingReader(ownerId, objective.organizationId, objective.executionSource.campaignId);
        if (!campaign) throw Error("MARKETING_OBJECTIVE_SOURCE_UNAVAILABLE");
        const projection = projectMarketingObjective(objective, campaign, allProjects.filter(item => item.objectiveExecutionId === objective.id), runtime.tasks, this.now().toISOString());
        if (JSON.stringify(objective) !== JSON.stringify(projection.objective)) {
          await this.store.saveObjectiveExecution({ ...projection.objective, updatedAt: this.now().toISOString() });
          await this.event(ownerId, objective.id, projection.objective.status === "COMPLETED" ? "COMPLETED" : "PROGRESS_UPDATED", "Campaign state projected from canonical department artifacts and governed execution records.", null, { campaignId: campaign.id, status: projection.objective.status });
        }
        for (const project of projection.projects) if (JSON.stringify(allProjects.find(item => item.id === project.id)) !== JSON.stringify(project)) await this.store.saveObjectiveProject({ ...project, updatedAt: this.now().toISOString() });
        for (const goal of goals.filter(item => item.id === objective.executiveGoalId)) {
          const status = projection.objective.status === "AWAITING_CONFIRMATION" ? "DRAFT" : projection.objective.status === "BLOCKED" ? "AT_RISK" : projection.objective.status;
          if (goal.status !== status) await this.store.saveGoal(ExecutiveGoalSchema.parse({ ...goal, status, completedAt: projection.objective.completedAt, updatedAt: this.now().toISOString() }));
        }
        for (const metric of metrics.filter(item => item.goalId === objective.executiveGoalId && item.unit === "package")) {
          const value = campaign.status === "PACKAGE_READY" ? 1 : 0;
          if (metric.currentValue !== value) await this.store.saveKpi(ExecutiveKpiSchema.parse({ ...metric, currentValue: value, source: "CALCULATED", updatedAt: this.now().toISOString() }));
        }
        return;
      }
      if(!["ACTIVE","AT_RISK","BLOCKED"].includes(objective.status)) return;
      const owned=allProjects.filter((item)=>item.objectiveExecutionId===objective.id); if(!owned.length) return;
      const tasks=new Map(runtime.tasks.map((item)=>[item.id,item])); const at=this.now().toISOString();
      const superseded = this.supersededReviewTasks(owned,tasks);
      const effectiveProjectCount=owned.length-superseded.size;
      let completed=0; let spent=0; let failed=false; let interventionRequired=false;
      let projectedCost=0; let remainingDurationMs=0;
      for(const project of owned) { const task=project.workforceTaskId?tasks.get(project.workforceTaskId):undefined; if(!task) { interventionRequired ||= project.status==="BLOCKED"; continue; }
        if(superseded.has(task.id)) { spent+=task.actualCost; continue; }
        const status:ObjectiveProject["status"]=task.status==="COMPLETED"?(task.completionProvenance?.completionType==="EXECUTED"?"COMPLETED":"BLOCKED"):task.status==="FAILED"?"FAILED":["RUNNING","REVIEW_REQUIRED"].includes(task.status)?"RUNNING":TERMINAL.has(task.status)?"CANCELLED":task.status==="WAITING"?"WAITING":"QUEUED";
        if(status!==project.status) await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...project,status,updatedAt:at}));
        const selected=task.selection.find((item)=>item.agentId===task.assignedAgentId)??task.selection[0];
        completed+=status==="COMPLETED"?1:0; spent+=task.actualCost; failed ||= status==="FAILED";
        interventionRequired ||= status==="WAITING"&&this.waitingTaskRequiresIntervention(task);
        interventionRequired ||= status==="BLOCKED";
        if(status!=="COMPLETED"&&status!=="CANCELLED") { projectedCost+=selected?.estimatedCost??project.budgetCredits; remainingDurationMs+=selected?.estimatedDurationMs??60*60*1_000; }
      }
      projectedCost+=spent;
      const executionProgress=Math.round(completed/Math.max(1,effectiveProjectCount)*100);
      const kpis=metrics.filter((item)=>item.goalId===objective.executiveGoalId);
      const outcomeProgress=kpis.length?Math.round(kpis.reduce((sum,item)=>sum+this.metricProgress(item),0)/kpis.length*100):0;
      const unmetOutcome=completed===effectiveProjectCount&&outcomeProgress<100;
      const goal=goals.find((item)=>item.id===objective.executiveGoalId);
      const deadlineStatus=this.deadlineStatus(goal?.targetDate??null,remainingDurationMs,owned.length-completed);
      const budgetStatus=spent>=objective.budgetCredits?"EXHAUSTED" as const:projectedCost>objective.budgetCredits?"BUDGET_AT_RISK" as const:"ON_TRACK" as const;
      const capabilityBlocked=links.some((item)=>item.objectiveExecutionId===objective.id&&item.status==="OPEN");
      const stagnating=this.metricStagnating(kpis,observations.filter((item)=>item.objectiveExecutionId===objective.id));
      const trigger=forcedTrigger??(capabilityBlocked?"CAPABILITY_BLOCK":budgetStatus==="BUDGET_AT_RISK"?"BUDGET_AT_RISK":deadlineStatus==="AT_RISK"||deadlineStatus==="OVERDUE"?"DEADLINE_AT_RISK":stagnating?"METRIC_STAGNATION":failed?"MAJOR_PROJECT_FAILURE":undefined);
      if(trigger&&objective.lastReplanTrigger!==trigger) await this.automaticReplan(ownerId,objective,trigger,{failedProjects:owned.filter((item)=>item.status==="FAILED").map((item)=>item.id),projectedCost,deadlineStatus,metricObservationCount:observations.length});
      const effectiveObjective=trigger&&objective.lastReplanTrigger!==trigger?await this.requireObjective(ownerId,objective.id):objective;
      const activeExecutionIds=new Set(runtime.activeExecutionTaskIds ?? []);
      const hasActive=owned.some((project)=>project.workforceTaskId&&activeExecutionIds.has(project.workforceTaskId));
      const executionUnavailable=completed<effectiveProjectCount&&!hasActive&&!capabilityBlocked&&!interventionRequired&&!failed;
      const failedTask = owned.map((project)=>project.workforceTaskId?tasks.get(project.workforceTaskId):undefined).find((task)=>task?.status==="FAILED");
      const unverifiedTask=owned.map((project)=>project.workforceTaskId?tasks.get(project.workforceTaskId):undefined).find((task)=>task?.status==="COMPLETED"&&task.completionProvenance?.completionType!=="EXECUTED");
      const blockers=[...(capabilityBlocked?["A required capability request is unresolved."]:[]),...(unverifiedTask?[`Task ${unverifiedTask.title} has no verified execution provenance. Manual or legacy completion cannot satisfy an autonomous objective.`]:[]),...(interventionRequired&&!unverifiedTask?["A project needs a specialist, governed capability, or economic reservation before it can continue."]:[]),...(failed?[failedTask?.failureMessage ?? "A delegated project failed and requires bounded recovery."]:[]),...(executionUnavailable?["No executable workforce session is active. Retry after restoring the worker or model provider."]:[]),...(unmetOutcome?[`All scheduled work finished, but verified outcomes are short: ${kpis.filter((item)=>item.currentValue<item.target).map((item)=>`${item.name} ${item.currentValue}/${item.target}`).join(", ")}. Retry to run bounded evidence-gap research if budget and attempts remain.`]:[])];
      const riskReasons=[...(budgetStatus!=="ON_TRACK"?[`Projected cost ${projectedCost} exceeds or exhausts the ${objective.budgetCredits}-credit budget.`]:[]),...(deadlineStatus!=="ON_TRACK"?[deadlineStatus==="OVERDUE"?"The objective deadline is overdue.":"Current bounded duration estimates put the deadline at risk."]:[]),...(stagnating?["The success metric has not moved meaningfully across the configured observation window."]:[])];
      const status:ObjectiveExecution["status"]=completed===effectiveProjectCount&&outcomeProgress>=100?"COMPLETED":capabilityBlocked||interventionRequired||executionUnavailable||failed||unmetOutcome?"BLOCKED":riskReasons.length?"AT_RISK":"ACTIVE";
      const updated=ObjectiveExecutionSchema.parse({...effectiveObjective,status,executionProgress,outcomeProgress,spentCredits:spent,projectedCost,budgetStatus,deadlineStatus,riskReasons,updatedAt:at,completedAt:status==="COMPLETED"?at:null,blockers,lastReplanTrigger:trigger??effectiveObjective.lastReplanTrigger});
      await this.store.saveObjectiveExecution(updated);
      if(status!==objective.status||executionProgress!==objective.executionProgress||outcomeProgress!==objective.outcomeProgress) await this.event(ownerId,objective.id,"MONITORED","Objective state updated from bounded lifecycle evidence.",null,{status,executionProgress,outcomeProgress,budgetStatus,deadlineStatus});
  }

  private supersededReviewTasks(projects: ObjectiveProject[], tasks: Map<string,WorkforceRuntimeTask>) {
    const owned=new Set(projects.map((project)=>project.workforceTaskId));
    return new Set(projects.flatMap((project)=>{
      const replacement=project.workforceTaskId?tasks.get(project.workforceTaskId):undefined;
      const refs=replacement?.inputs.replacesReviewTaskIds;
      if(!replacement?.requiredSkills.includes("review")||!Array.isArray(refs)) return [];
      return refs.filter((id):id is string=>{
        if(typeof id!=="string"||!owned.has(id)||id===replacement.id) return false;
        const prior=tasks.get(id);
        return prior?.status==="FAILED"&&prior.failureCode==="OBJECTIVE_VERIFICATION_FAILED"&&prior.requiredSkills.includes("review")&&prior.completionProvenance?.completionType==="EXECUTED";
      });
    }));
  }

  private async prepareWorkflow(input:{ownerId:string;requestId:string;ipAddress:string},objective:ObjectiveExecution,project:ObjectiveProject) {
    if(!this.workflows||!project.selectedWorkflowTemplateId) return {project,blocked:false};
    try {
      const detail=await this.workflows.compose({ownerId:input.ownerId,requestId:input.requestId,ipAddress:input.ipAddress,body:{goal:project.outcome,templateId:project.selectedWorkflowTemplateId,variables:{objectiveExecutionId:objective.id,projectId:project.id},origin:"planner"}});
      const graph=detail.graphs[0]; if(!graph) return {project,blocked:false};
      let blocked=false;
      for(const node of detail.nodes.filter((item)=>item.errorCode==="CAPABILITY_NOT_DECLARED"&&item.semanticCapabilityId&&item.applicationId)) {
        blocked=true; await this.createCapabilityLink(input,objective,project,graph.id,node.semanticCapabilityId!,node.applicationId!);
      }
      const updated=ObjectiveProjectSchema.parse({...project,workflowId:graph.id,status:blocked?"BLOCKED":project.status,updatedAt:this.now().toISOString()});
      await this.store.saveObjectiveProject(updated); return {project:updated,blocked};
    } catch {
      await this.automaticReplan(input.ownerId,objective,"WORKFLOW_FAILURE",{projectId:project.id,templateId:project.selectedWorkflowTemplateId});
      // Workflow reuse is optional. Keep the project bounded and let workforce matching
      // determine whether an existing or newly approved specialist can perform it.
      const updated=ObjectiveProjectSchema.parse({...project,status:"QUEUED",updatedAt:this.now().toISOString()}); await this.store.saveObjectiveProject(updated); return {project:updated,blocked:false};
    }
  }

  private waitingTaskRequiresIntervention(task:WorkforceRuntimeTask) {
    if(task.workforceGap?.decision==="CAPABILITY_REQUESTED"||task.workforceGap?.missingCapabilities.length) return true;
    const candidate=task.selection.find((score)=>score.agentId===task.assignedAgentId)??task.selection[0];
    const rejectionReasons=candidate?.rejectionReasons??[];
    return rejectionReasons.length===0||rejectionReasons.some((reason)=>reason!=="agent unavailable");
  }

  private async createCapabilityLink(input:{ownerId:string;requestId:string;ipAddress:string},objective:ObjectiveExecution,project:ObjectiveProject,workflowId:string,requiredCapability:string,applicationId:string) {
    const existing=(await this.store.listObjectiveCapabilityLinks(input.ownerId)).find((item)=>item.objectiveExecutionId===objective.id&&item.projectId===project.id&&item.requiredCapability===requiredCapability&&item.status==="OPEN");
    if(existing||!this.capabilityStudio) return;
    const dashboard=await this.capabilityStudio.createRequest({ownerId:input.ownerId,requestId:input.requestId,ipAddress:input.ipAddress,body:{applicationId,requestedIntent:`Provide ${requiredCapability}`,desiredOutcome:project.outcome,contextSummary:`Objective project: ${project.title}`,requestedBy:"OWNER",requestingAgentId:null}});
    const request=dashboard.requests.find((item)=>item.applicationId===applicationId&&item.requestedIntent===`Provide ${requiredCapability}`);
    if(!request) throw new ExecutionError(409,"CAPABILITY_REQUEST_NOT_CREATED","Capability Studio did not persist the bounded request.");
    await this.store.saveObjectiveCapabilityLink(ObjectiveCapabilityLinkSchema.parse({id:crypto.randomUUID(),ownerId:input.ownerId,objectiveExecutionId:objective.id,projectId:project.id,workflowId,taskId:project.workforceTaskId,requiredCapability,capabilityRequestId:request.id,status:"OPEN",createdAt:this.now().toISOString(),updatedAt:this.now().toISOString()}));
  }

  private async automaticReplan(ownerId:string,objective:ObjectiveExecution,trigger:ObjectiveReplanTrigger,evidence:Record<string,unknown>) {
    const plans=(await this.store.listPlans(ownerId)).filter((item)=>item.goalId===objective.executiveGoalId).sort((a,b)=>b.version-a.version); const previous=plans[0]; if(!previous) return;
    const prior=(await this.store.listObjectiveEvents(ownerId)).find((item)=>item.objectiveExecutionId===objective.id&&item.type==="REPLANNED"&&item.metadata.trigger===trigger);
    if(prior) return;
    const recovery=this.replanRecovery(trigger); const at=this.now().toISOString(); await this.store.savePlan(ExecutivePlanSchema.parse({...previous,status:"SUPERSEDED",updatedAt:at}));
    const next=ExecutivePlanSchema.parse({...previous,id:crypto.randomUUID(),version:previous.version+1,previousVersionId:previous.id,changeReason:`Automatic bounded ${recovery.scope.toLowerCase()} replan: ${trigger}.`,changedAssumptions:[...previous.changedAssumptions,`Evidence trigger: ${trigger}.`,`Recovery options: ${recovery.options.join(", ")}.`].slice(-30),status:"ACTIVE",createdAt:at,updatedAt:at});
    await this.store.savePlan(next); await this.store.saveObjectiveExecution(ObjectiveExecutionSchema.parse({...objective,strategyVersion:next.version,lastReplanTrigger:trigger,updatedAt:at}));
    await this.event(ownerId,objective.id,"REPLANNED",`Strategy version ${next.version} created from bounded evidence.`, `auto-replan:${objective.id}:${trigger}`,{trigger,evidence,recoveryScope:recovery.scope,recoveryOptions:recovery.options,previousPlanId:previous.id,planId:next.id,ownerConstraintsChanged:false,authorityChanged:false});
  }

  private async redistributeDraftBudget(ownerId:string,objective:ObjectiveExecution) {
    if(objective.committedCredits>0) return;
    const projects=(await this.store.listObjectiveProjects(ownerId)).filter((item)=>item.objectiveExecutionId===objective.id).sort((a,b)=>a.sequence-b.sequence); if(!projects.length) return;
    const base=Math.floor(objective.budgetCredits/projects.length); const remainder=objective.budgetCredits-base*projects.length; const at=this.now().toISOString();
    for(const [index,project] of projects.entries()) await this.store.saveObjectiveProject(ObjectiveProjectSchema.parse({...project,budgetCredits:base+(index===projects.length-1?remainder:0),updatedAt:at}));
  }

  private async selectWorkflows(ownerId:string,projects:Array<{title:string;outcome:string;budgetCredits:number}>) {
    if(!this.workflows) return projects.map(()=>[] as ObjectiveWorkflowScore[]);
    const [library,runtime]=await Promise.all([this.workflows.dashboard(ownerId),this.workforce.dashboard(ownerId)]);
    return projects.map((project)=>library.templates.map((template)=>{
      const text=`${template.name} ${template.description}`.toLowerCase(); const query=`${project.title} ${project.outcome}`.toLowerCase();
      const queryTokens=new Set(query.split(/[^a-z0-9]+/).filter((token)=>token.length>3)); const matches=[...queryTokens].filter((token)=>text.includes(token)).length;
      const objectiveFit=Math.min(1,matches/Math.max(1,Math.min(6,queryTokens.size)));
      const graphs=library.graphs.filter((item)=>item.templateId===template.id); const graphIds=new Set(graphs.map((item)=>item.id)); const history=library.metrics.filter((item)=>graphIds.has(item.graphId));
      const historicalSuccess=history.length?history.reduce((sum,item)=>sum+item.successRate,0)/history.length:0.5;
      const capabilityFit=graphs.some((item)=>item.failureCode==="CAPABILITY_GAP")?0.4:graphs.length?1:0.7;
      const workforceFit=runtime.summary.registered>0?1:0; const costScore=Math.max(0,1-template.capabilityIds.length/20);
      const duration=history.length?history.reduce((sum,item)=>sum+item.durationMs,0)/history.length:template.capabilityIds.length*1_500;
      const durationScore=Math.max(0,1-duration/(60*60*1_000)); const totalScore=Math.round((objectiveFit*.35+historicalSuccess*.2+capabilityFit*.2+workforceFit*.1+costScore*.08+durationScore*.07)*1_000)/1_000;
      const reuseType:ObjectiveWorkflowScore["reuseType"]=history.length&&historicalSuccess>=.7?"EXISTING_PROVEN":objectiveFit>=.4?"ADAPTED_EXISTING":objectiveFit>=.15?"COMPOSED_COMPONENTS":"NEW_CANDIDATE";
      return {templateId:template.id,name:template.name,reuseType,objectiveFit,historicalSuccess,capabilityFit,workforceFit,costScore,durationScore,totalScore,reasons:[`${matches} objective terms matched.`,`${history.length} historical executions informed scoring.`,`${template.capabilityIds.length} declared capabilities.`]};
    }).sort((a,b)=>b.totalScore-a.totalScore||a.name.localeCompare(b.name)).slice(0,10));
  }

  private deadlineStatus(deadline:string|null,remainingDurationMs:number,remainingProjects:number):"ON_TRACK"|"AT_RISK"|"OVERDUE" {
    if(!deadline) return "ON_TRACK"; const remaining=Date.parse(deadline)-this.now().getTime(); if(remaining<=0) return "OVERDUE";
    const boundedEstimate=remainingProjects?remainingDurationMs/Math.max(1,Math.min(6,remainingProjects)):0; return boundedEstimate>remaining*.8?"AT_RISK":"ON_TRACK";
  }

  private metricStagnating(metrics:Array<{id:string;target:number}>,observations:Array<{kpiId:string;value:number;observedAt:string}>) {
    const cutoff=this.now().getTime()-STAGNATION_WINDOW_MS;
    return metrics.some((metric)=>{const values=observations.filter((item)=>item.kpiId===metric.id&&Date.parse(item.observedAt)>=cutoff).sort((a,b)=>a.observedAt.localeCompare(b.observedAt)).slice(-STAGNATION_MIN_OBSERVATIONS); if(values.length<STAGNATION_MIN_OBSERVATIONS) return false; const numbers=values.map((item)=>item.value); return Math.max(...numbers)-Math.min(...numbers)<=Math.max(.01,Math.abs(metric.target)*STAGNATION_DELTA_RATIO);});
  }

  private taskPriority(priority:ExecutiveGoal["priority"]|undefined):"low"|"normal"|"high"|"urgent" {
    if(priority==="LOW") return "low"; if(priority==="HIGH") return "high"; if(priority==="URGENT") return "urgent"; return "normal";
  }
  private replanRecovery(trigger:ObjectiveReplanTrigger) {
    if(trigger==="WORKFLOW_FAILURE") return {scope:"WORKFLOW",options:["alternate_workflow","revise_workflow","owner_escalation"]};
    if(trigger==="MAJOR_PROJECT_FAILURE") return {scope:"PROJECT",options:["retry_task","alternate_agent","project_replan"]};
    if(trigger==="CAPABILITY_BLOCK") return {scope:"PROJECT",options:["capability_request","continue_unaffected_branches"]};
    if(trigger==="BUDGET_AT_RISK") return {scope:"OBJECTIVE",options:["cheaper_workflow","cheaper_agent_policy","pause_optional_branch","request_owner_allocation"]};
    if(trigger==="DEADLINE_AT_RISK") return {scope:"OBJECTIVE",options:["safe_parallelism","faster_eligible_agent","workflow_change","owner_escalation"]};
    if(trigger==="METRIC_STAGNATION") return {scope:"OBJECTIVE",options:["revise_strategy","review_success_metric"]};
    return {scope:"OBJECTIVE",options:["recalculate_commitments","owner_review"]};
  }

  private clarifications(outcome:string,metricCount:number,deadline:string|null) {
    const questions:string[]=[]; const normalized=outcome.trim().toLowerCase();
    if(outcome.trim().length<20||["grow business","make money","improve things","do better"].includes(normalized)) questions.push("What specific, observable outcome should Athena optimize for?");
    if(metricCount===0) questions.push("What measurable result will determine whether this objective succeeded?");
    if(!deadline) questions.push("What deadline or review horizon should constrain the plan?");
    return questions;
  }
  private metricProgress(metric:{currentValue:number;target:number;direction:"HIGHER_IS_BETTER"|"LOWER_IS_BETTER"|"TARGET_RANGE"|"BINARY"}) {
    if(metric.direction==="BINARY") return metric.currentValue===metric.target?1:0;
    if(metric.direction==="LOWER_IS_BETTER") {
      if(metric.currentValue<=metric.target) return 1;
      return Math.max(0,Math.min(1,metric.target===0?1/(1+metric.currentValue):metric.target/metric.currentValue));
    }
    if(metric.direction==="TARGET_RANGE") return metric.currentValue===metric.target?1:Math.max(0,1-Math.abs(metric.currentValue-metric.target)/Math.max(1,Math.abs(metric.target)));
    return metric.target===0?(metric.currentValue>=0?1:0):Math.max(0,Math.min(1,metric.currentValue/metric.target));
  }
  private decompose(title:string,outcome:string,budget:number) {
    const count=Math.min(3,budget); const base=Math.floor(budget/count); const remainder=budget-base*count;
    const lower=`${title} ${outcome}`.toLowerCase();
    const externalResearch=/\b(research|find|discover|collect|search|browse|current|compare|source|verify externally)\b/.test(lower);
    const communicationRequested =
      /\b(?:send|email|message|contact)\s+(?:an?\s+)?(?:email|message|them|these|the)\b/.test(lower) ||
      /\b(?:draft|compose|write|prepare)\s+(?:an?\s+)?(?:email|message|outreach message)\b/.test(lower);
    // Negative instructions and references to a contact reason are not authority
    // to create even an unsent email draft.
    const communicationForbidden =
      /\b(?:do not|don't|never|without|no)\s+(?:\w+\s+){0,3}(?:send|email|message|contact|draft)\b/.test(lower) ||
      /\breason\s+(?:they\s+may\s+be\s+relevant\s+)?(?:to\s+)?contact\b/.test(lower);
    const communication = communicationRequested && !communicationForbidden;
    return [
      {title:`Define ${title}`,outcome:`Establish bounded requirements, evidence, and constraints for: ${outcome}`,departmentId:"research",requiredSkills:["analysis"],requiredCapabilities:[]},
      {title:`Deliver ${title}`,outcome:`Produce the reviewed deliverable needed to achieve: ${outcome}`,departmentId:externalResearch?"research":"development",requiredSkills:externalResearch?["research","evidence_synthesis"]:["planning"],requiredCapabilities:[...(externalResearch?["web.research"]:[]),...(communication?["email.create_draft"]:[])]},
      {title:`Verify ${title}`,outcome:`Verify the deliverable against the declared success metric and constraints.`,departmentId:"quality-review",requiredSkills:["review"],requiredCapabilities:[]},
    ].slice(0,count).map((item,index)=>({...item,budgetCredits:base+(index===count-1?remainder:0)}));
  }
  private executionKind(project:ObjectiveProject) {
    if(project.requiredCapabilities.includes("web.research")) return "EXTERNAL_RESEARCH";
    if(project.requiredCapabilities.some((item)=>item.startsWith("email."))) return "COMMUNICATION_ACTION";
    if(project.requiredCapabilities.some((item)=>item.startsWith("crm."))) return "EXTERNAL_RESEARCH";
    if(/deliver|produce|create|build/i.test(`${project.title} ${project.outcome}`)) return "ARTIFACT_CREATION";
    return "INTERNAL_REASONING";
  }
  private async capabilityReadiness(ownerId:string, requirements:string[][]) {
    const agentStore=this.workforce.agentStore;
    const agentFactory=this.workforce.agentFactory;
    const [agents, factoryCapabilities]=await Promise.all([
      agentStore?.listAgents(ownerId)??Promise.resolve([]),
      agentFactory?.capabilities(ownerId)??Promise.resolve([]),
    ]);
    const available=new Set([...agents.flatMap((agent)=>agent.capabilities),...factoryCapabilities.map((capability)=>capability.id)]);
    return requirements.map((capabilities)=>capabilities.map((capability)=>({capabilityId:capability,status:available.has(capability)?"AVAILABLE" as const:"REQUEST_REQUIRED" as const})));
  }
  private estimateAiCost(spec:{requiredSkills:string[];requiredCapabilities:string[];budgetCredits:number}) {
    return Math.max(1,Math.min(spec.budgetCredits,4+spec.requiredSkills.length*2+spec.requiredCapabilities.length*3));
  }
  private async requireObjective(ownerId:string,id:string) { const value=await this.store.findObjectiveExecution(ownerId,id); if(!value) throw new ExecutionError(404,"OBJECTIVE_NOT_FOUND","Objective was not found."); return value; }
  private async event(ownerId:string,objectiveExecutionId:string,type:"DRAFTED"|"PLAN_CREATED"|"ACTIVATED"|"PAUSED"|"RESUMED"|"PROGRESS_UPDATED"|"MONITORED"|"MODIFIED"|"REPLAN_PROPOSED"|"REPLANNED"|"BLOCKED"|"COMPLETED"|"CANCELLED",summary:string,idempotencyKey:string|null,metadata:Record<string,unknown>) { const event=ObjectiveEventSchema.parse({id:crypto.randomUUID(),ownerId,objectiveExecutionId,type,summary,idempotencyKey,metadata,createdAt:this.now().toISOString()}); await this.store.saveObjectiveEvent(event); const status=typeof metadata.status==="string"?metadata.status:type; const budgetStatus=typeof metadata.budgetStatus==="string"?metadata.budgetStatus:null; if(status==="AT_RISK"||status==="BLOCKED"||status==="COMPLETED"||budgetStatus==="BUDGET_AT_RISK") await this.#notificationSink?.dispatch({ownerId,eventId:event.id,category:budgetStatus==="BUDGET_AT_RISK"?"BUDGET_WARNING":status==="BLOCKED"?"OBJECTIVE_BLOCKED":status==="COMPLETED"?"IMPORTANT_OBJECTIVE_COMPLETED":"OBJECTIVE_AT_RISK",severity:status==="BLOCKED"?"CRITICAL":status==="COMPLETED"?"NORMAL":"HIGH",objectKind:"OBJECTIVE",objectId:objectiveExecutionId,stateVersion:`${status}:${budgetStatus??""}`,title:budgetStatus==="BUDGET_AT_RISK"?"Objective budget needs attention":status==="BLOCKED"?"Objective blocked":status==="COMPLETED"?"Objective completed":"Objective at risk"}).catch(()=>undefined); }
}
