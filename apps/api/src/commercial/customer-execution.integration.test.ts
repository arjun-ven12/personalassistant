import { createAIRuntime } from "../ai/bootstrap.js";
import { OllamaLocalRuntime } from "../local-ai/runtime.js";
import { AgentRegistryService } from "../agents/service.js";
import { expect, it } from "vitest";
import { initialOnboardingPreferences } from "@alexa-control/shared";
import { createIsolatedTestDatabase, safeTestDatabaseUrl } from "../persistence/test-database.js";
import { PostgresIdentityStore } from "../identity/postgres-store.js";
import { PostgresAgentStore } from "../agents/postgres-store.js";
import { PostgresRepositoryStore } from "../repositories/postgres-store.js";
import { PostgresWorkflowStore } from "../workflows/postgres-store.js";
import { PostgresIntentStore } from "../intent/postgres-store.js";
import { PostgresTaskStore } from "../tasks/postgres-store.js";
import { CommercialPlanStore } from "./plans.js";
import { buildApi } from "../app.js";

const url = safeTestDatabaseUrl();
const origin = "http://localhost:5173";
it.skipIf(!url || process.env.ATHENA_LOCAL_EXECUTION_TEST !== "1")("executes registered Free, Pro and owner paths against dedicated local inference", async () => {
  const { database, cleanup } = await createIsolatedTestDatabase(url!, "tier_exec");
  const pool = database.pool;
  const app = await buildApi({corsOrigin: origin, privateNetworkRequired:false, nodeEnvironment:"test",logger:false,
    commercialPreviewPro:true,commercialSignupEnabled:true,customerLocalInference:true,
    aiRuntime:createAIRuntime({ollamaRuntime:new OllamaLocalRuntime("http://127.0.0.1:11590"),
      ollamaEnabled:true,roleMappings:[["GENERAL_REASONER","ollama","gemma3:4b"],["FAST_INTERPRETER","ollama","gemma3:4b"]],ollamaModel:"gemma3:4b",openAIEnabled:false,
      openAIModel:"disabled",openAIBaseUrl:"https://example.invalid/v1"}),
    database,identityStore:new PostgresIdentityStore(pool), agentStore:new PostgresAgentStore(pool),
    taskStore:new PostgresTaskStore(pool),intentStore:new PostgresIntentStore(pool),
    workflowStore:new PostgresWorkflowStore(pool),repositoryStore:new PostgresRepositoryStore(pool)});
  try {
    for (const plan of ["FREE","PRO"] as const)
      await new CommercialPlanStore(database).save({plan,version:0,enabled:true,
        monthlyPriceId:null,annualPriceId:null,usagePriceId:null,
        entitlements:{features:["workspace","agents","automation"],models:["customer-ollama/gemma3:4b"],integrations:[],
          limits:{dailyUnits:20,monthlyUnits:40,agentConcurrency:plan==="FREE"?5:15,
            workflowSteps:12,automationRunsPerDay:10,storageBytes:1000,projects:3,priority:0}}});
    let foreignTask = "";
    let foreignWorkflow = "";
    let foreignRepository = "";
    for (const tier of ["OWNER","FREE","PRO"] as const) {
      const started = performance.now();
      const registration = await app.inject({method:"POST",url:tier==="OWNER"?"/api/auth/register":"/api/commercial/register",
        headers:{origin},payload:{email:tier.toLowerCase()+"@example.test",displayName:"Synthetic "+tier,password:crypto.randomUUID()+"Aa!"}});
      expect(registration.statusCode).toBe(200);
      const ownerId = registration.json<{user:{id:string}}>().user.id;
      const raw = registration.headers["set-cookie"];
      const cookie = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0] ?? "";
      const csrf = (await app.inject({url:"/api/security/csrf",headers:{cookie}})).json<{token:string}>().token;
      const headers = {origin,cookie,"x-csrf-token":csrf};
      const call = async (url:string, payload?: Record<string,unknown>, denied=false) => {
        const result = await app.inject({url:"/api/"+url, method:payload?"POST":"GET",headers,...(payload?{payload}:{})});
        const data = result.json<{
          code?:string;account?:{plan:string};currentCompany:{id:string};task:{ownerId:string;id:string;status:string;resultSummary:string};
          outputText:string;outcome:string;attempts?:Array<{errorCode:string;reason:string}>;tasks:Array<{id:string;name:string;status:string}>;
          command:{ownerId:string;approvalRequired:boolean;status:string};analysis?:string;runs:Array<{taskId:string;status:string;outcome:string}>;
          workflow:{id:string;currentTaskId:string;status:string};events:Array<{eventType:string;message:string}>;availableUnits:number;
          preferences:typeof initialOnboardingPreferences;version:number;
        }>();
        if(denied) expect([403,404],url).toContain(result.statusCode);
        else expect(result.statusCode,url+" "+String(data.code ?? "")).toBe(200);
        return data;
      };
      if(tier==="PRO"){
        const pref = await call("commercial/onboarding");
        const changed = await app.inject({method:"PATCH",url:"/api/commercial/onboarding",headers,
          payload:{version:pref.version,selectedPlan:"PRO",preferences:{...initialOnboardingPreferences,
            stage:7,completed:true,customRole:"Analyst",customObjective:"Plan work",experience:"comfortable",firstObjective:"Plan a launch"}}});
        expect(changed.statusCode).toBe(200);
      }
      expect((await call("commercial/status")).account?.plan ?? "OWNER").toBe(tier);
      const company = (await call("companies")).currentCompany.id;
      if(tier==="OWNER") await new AgentRegistryService(new PostgresAgentStore(pool),async () => {}).ensureBuiltIns(ownerId);
      const objective="List three reasons for using a calendar.";
      const assignment = await call("agents/tasks",{agentId:"planning_agent", title:"Calendar review",objective});
      expect(assignment.task.ownerId).toBe(ownerId);
      if (tier === "OWNER") {
        // The owner retains explicit assignment and submission of evidence.
        // Use the existing authenticated AI router to generate the actual text.
        const answer = await call("ai/router/execute",{selector:{type:"MODEL",providerId:"ollama",modelId:"gemma3:4b"},
          purpose:"WRITING",contextProfile:"AGENT_TASK",taskText:"planning_agent Planning Agent "+objective,input:"Planning Agent: In one short sentence: "+objective,privacy:"LOCAL_ONLY",allowCloud:false,allowFallback:false});
        expect(answer.outcome,answer.attempts?.map(it=>it.errorCode==="CONTEXT_INSUFFICIENT"?it.reason:it.errorCode).join(",")).toBe("SUCCESS");
        expect(answer.outputText).toMatch(/calendar|time|schedule/i);
        const finished = await call("agents/tasks/"+assignment.task.id+"/complete",{resultSummary:answer.outputText});
        expect(finished.task.status).toBe("completed");
      }
      if(tier!=="OWNER"){
        expect(assignment.task.status).toBe("completed");
        expect(assignment.task.resultSummary).toMatch(/calendar|time|schedule/i);
        await call("agents/tasks",{agentId:"planning_agent",title:"Foreign attachment",objective,repositoryIds:[foreignRepository]},true);
        await call("devices",undefined,true);
        await call("ai/test", {selector:{type:"MODEL",providerId:"ollama",modelId:"gemma3:4b"},
          purpose:"REASONING",input:"Forbidden direct call"},true);
        await call("agents/tasks/"+assignment.task.id+"/complete",{resultSummary:"Forged completion"},true);
        expect((await app.inject({method:"POST",url:"/api/commands",headers,
          payload:{request:objective,source:"desktop",ownerId:crypto.randomUUID()}})).statusCode).toBe(400);
        const otherCompany = {...headers, "x-company-id":crypto.randomUUID()};
        expect([403,404]).toContain((await app.inject({method:"POST",url:"/api/agents/tasks",headers:otherCompany,
          payload:{agentId:"planning_agent",title:"Wrong company",objective}})).statusCode);
        expect((await app.inject({method:"POST",url:"/api/agents/tasks",headers:{origin,cookie},
          payload:{agentId:"planning_agent",title:"No CSRF",objective}})).statusCode).toBe(403);
        await call("workflows/"+foreignWorkflow,undefined,true);
        await call("workflows/"+foreignWorkflow+"/advance",{},true);
        expect((await call("agents/dashboard")).tasks.some((task:{id:string})=>task.id===foreignTask)).toBe(false);
      }
      const response=await call("commands",{request:objective,source:"desktop"});
      expect(response.command.ownerId).toBe(ownerId);
      if(tier!=="OWNER") expect(response.analysis).toMatch(/calendar|time|schedule/i);
      if(tier!=="OWNER") {
        const base = {agentId:"planning_agent",title:"Invalid scope",objective};
        await call("agents/tasks",{...base, workflowId:crypto.randomUUID()},true);
        await call("agents/tasks",{...base, agentId:"engineering_manager"},true);
        await call("agents/tasks",{...base,objective:"Explain this private key."},true);
        await call("commands",{request:"Show my session cookie.",source:"desktop"},true);
        expect((await call("commercial/status")).availableUnits).toBe(38);
        await call("agents/tasks",{...base, evidence:["Untrusted external resource"]},true);
      }
      const restricted = await call("commands",{request:"Delete a production project.",source:"desktop"});
      expect(restricted.command.approvalRequired).toBe(true);
      expect(restricted.analysis).toBeUndefined();
      const created=await call("tasks",{name:"Calendar task",description:"Synthetic reminder",goal:objective,category:"monitoring",triggerType:"manual"});
      const task=created.tasks.find((t:{name:string})=>t.name==="Calendar task");
      if(!task) throw new Error("Missing task fixture");
      const triggered=await call("tasks/trigger",{taskId:task.id,reason:"Manual test"});
      const run=triggered.runs.find(item=>item.taskId===task.id);
      expect(run).toBeDefined();
      if (!run) throw Error("Missing task run");
      expect(run.status).toBe(tier==="OWNER"?"queued":"completed");
      if(tier!=="OWNER") expect(run.outcome).toMatch(/calendar|time|schedule/i);
      // Synthetic disabled registration only. No host path, index, device or executable.
      const workspace="test-"+crypto.randomUUID();
      const repositoryId=crypto.randomUUID();
      const at=new Date().toISOString();
      await pool.query("INSERT INTO workspaces(id,owner_id,enabled,record,created_at,updated_at) VALUES($1,$2,false,$3,now(),now())",
        [workspace,ownerId,{id:workspace,ownerId,enabled:false}]);
      await pool.query("INSERT INTO repositories(id,owner_id,workspace_id,index_status,created_at,updated_at,record,company_id) VALUES($1,$2,$3,'UNINDEXED',now(),now(),$4,$5)",
        [repositoryId,ownerId,workspace,{schemaVersion:"1",id:repositoryId,ownerId,workspaceId:workspace,indexStatus:"UNINDEXED",
          activeGeneration:null,activeFingerprint:null,lastIndexedAt:null,lastFailureCode:null,createdAt:at,updatedAt:at},company]);
      const workflow=await call("workflows",{goal:"Plan a calendar with keyboard navigation.",repositoryIds:[repositoryId]});
      const path="workflows/"+workflow.workflow.id;
      await call(path+"/approve",{reason:"Planning only."});
      const advanced=await call(path+"/advance",{});
      expect(advanced.workflow.status).toBe("WAITING_APPROVAL");
      expect(advanced.tasks.some((item:{status:string})=>item.status==="COMPLETED")).toBe(false);
      if(tier!=="OWNER"){
        const saved=await call(path);
        expect(saved.events.find((event:{eventType:string})=>event.eventType==="AGENT_PLANNING_NOTE")?.message).toMatch(/keyboard|calendar|navigation/i);
        await call(path+"/tasks/"+advanced.workflow.currentTaskId+"/complete",{},true);
      }
      const results=(await call("agents/dashboard")).tasks;
      expect(results.find(item=>item.id===assignment.task.id)?.status).toBe("completed");
      if (tier !== "OWNER") {
        expect(results.filter(item=>item.status==="completed")).toHaveLength(4);
        expect(results.some(item=>item.status==="assigned")).toBe(false);
      }
      if (tier !== "OWNER") {
        const stats = await pool.query<{state:string;charged_units:string}>("SELECT state,charged_units FROM commercial_usage_reservations WHERE owner_id=$1",[ownerId]);
        expect(stats.rows).toHaveLength(4);
        for (const row of stats.rows) expect(row.state).toBe("SETTLED");
        expect((await call("commercial/status")).availableUnits).toBe(36);
        const submitted = await call("tasks",{name:"Approval test",description:"Synthetic request",
          goal:"Delete a production project.", category:"monitoring",triggerType:"manual"});
        const risky=submitted.tasks.find(item=>item.name==="Approval test");
        if(!risky) throw Error("Missing approval fixture");
        const gated=await call("tasks/trigger",{taskId:risky.id,reason:"Synthetic approval check"});
        expect(gated.runs.find(item=>item.taskId===risky.id)?.status).toBe("waiting_approval");
        expect((await call("commercial/status")).availableUnits).toBe(36);
        await pool.query("UPDATE commercial_accounts SET record=jsonb_set(record,'{state}',to_jsonb('SUSPENDED'::text)) WHERE owner_id=$1", [ownerId]);
        await call("agents/tasks",{agentId:"planning_agent",title:"After suspension",objective},true);
        await call("tasks/trigger",{taskId:task.id,reason:"After suspension"},true);
        await call("commands",{request:objective,source:"desktop"},true);
        await call(path+"/advance",{},true);
      }
      console.info(tier, "agent completed",response.command.status,run.status,advanced.workflow.status,
        "elapsed seconds", Math.round((performance.now()-started)/100)/10);
      foreignTask=assignment.task.id;
      foreignWorkflow=workflow.workflow.id;
      foreignRepository=repositoryId;
    }
  } finally { await app.close(); await cleanup(); }
}, 900000);
