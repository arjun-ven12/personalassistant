import { checkWorkspaceLimit } from "./workspace-limits.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CreatePairingIntentResponseSchema,
  initialOnboardingPreferences,
  ProductEntitlementsSchema,
} from "@alexa-control/shared";
import {
  createIsolatedTestDatabase,
  safeTestDatabaseUrl,
} from "../persistence/test-database.js";
import type { PostgresDatabase } from "../persistence/database.js";
import { OnboardingService, PostgresOnboardingStore } from "./onboarding.js";
import { CommercialUsageService } from "./usage.js";
import { CommercialPlanStore } from "./plans.js";
import { CommercialAccountStore } from "./accounts.js";
import { BillingEventService } from "./billing-events.js";
import { PaddleSandboxProvider } from "./paddle.js";
import { createHmac } from "node:crypto";
import { buildApi } from "../app.js";
import { PostgresIdentityStore } from "../identity/postgres-store.js";
import { CommercialAccessBoundary } from "./access-boundary.js";
const url = safeTestDatabaseUrl();
const owner = crypto.randomUUID();
const other = crypto.randomUUID();
const configuration = ProductEntitlementsSchema.parse({
  features: ["workspace", "automation", "agents", "marketing", "memory", "engineering"],
  models: [],
  integrations: [],
  limits: {
    dailyUnits: 100,
    monthlyUnits: 100,
    agentConcurrency: 1,
    workflowSteps: 4,
    automationRunsPerDay: 1,
    storageBytes: 100,
    projects: 1,
    priority: 0,
  },
});
describe.skipIf(!url)("commercial PostgreSQL authority", () => {
  let database: PostgresDatabase;
  let cleanup: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    ({ database, cleanup } = await createIsolatedTestDatabase(url!, "commercial"));
    await new CommercialPlanStore(database).save({
      plan: "FREE",
      version: 0,
      enabled: true,
      entitlements: configuration,
      monthlyPriceId: null,
      annualPriceId: null,
      usagePriceId: null,
    });
    const bootstrap = await buildApi({
      corsOrigin: "http://localhost:5173", privateNetworkRequired: false, nodeEnvironment: "test",
      logger: false, database, identityStore: new PostgresIdentityStore(database.pool),
    });
    try {
      const response = await bootstrap.inject({method: "POST", url: "/api/auth/register",
        headers: {origin: "http://localhost:5173"}, payload: {
          email: "owner-test@example.test", displayName: "Private Owner", password: crypto.randomUUID()+"Aa!",
        }});
      expect(response.statusCode).toBe(200);
      const raw = response.headers["set-cookie"];
      const cookie = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0] ?? "";
      const status = await bootstrap.inject({url:"/api/commercial/status",headers:{cookie}});
      expect(status.json()).toMatchObject({mode:"PRIVATE_WORKSPACE",account:null});
      for (const url of ["/api/companies", "/api/tasks", "/api/workflows", "/api/agents/dashboard"])
        expect((await bootstrap.inject({url, headers:{cookie}})).statusCode,url).toBe(200);
    } finally { await bootstrap.close(); }
    for (const id of [owner, other]) {
      await database.pool.query(
        "INSERT INTO owners(id,email,password_hash,record,created_at,updated_at,account_kind) VALUES($1,$2,'test-only',$3,now(),now(),'CUSTOMER')",
        [id, `${id}@example.test`, { id }],
      );
      await database.pool.query(
        "INSERT INTO commercial_accounts(owner_id,record) VALUES($1,$2)",
        [
          id,
          {
            ownerId: id,
            plan: "FREE",
            state: "ACTIVE",
            validUntil: null,
            configuration,
          },
        ],
      );
    }
  }, 60_000);
  afterAll(async () => {
    await cleanup?.();
  });
  it("counts Free and Pro resources and preserves campaign retries in the same company", async () => {
    const client = await database.pool.connect();
    const companyId = crypto.randomUUID();
    try {
      await client.query("BEGIN");
      await client.query("CREATE TEMP TABLE workflows(owner_id uuid) ON COMMIT PRESERVE ROWS");
      await client.query("CREATE TEMP TABLE marketing_campaigns(owner_id uuid, company_id uuid, idempotency_key text) ON COMMIT PRESERVE ROWS");
      await client.query("CREATE TEMP TABLE workforce_runtime_tasks(owner_id uuid,id uuid,execution_lease_token uuid,execution_lease_expires_at timestamptz,status text) ON COMMIT PRESERVE ROWS");
      await client.query("INSERT INTO workflows SELECT $1 FROM generate_series(1,3)",[owner]);
      await client.query("INSERT INTO marketing_campaigns SELECT $1,$2,i::text FROM generate_series(1,5) i",[owner,companyId]);
      await client.query("INSERT INTO workforce_runtime_tasks SELECT $1,gen_random_uuid(),gen_random_uuid(),now()+interval '1 hour','RUNNING' FROM generate_series(1,5)",[owner]);
      const claim = () => checkWorkspaceLimit(client,owner,"agents",crypto.randomUUID());
      await expect(claim()).rejects.toMatchObject({code:"WORKSPACE_LIMIT"});
      await expect(checkWorkspaceLimit(client,owner,"workflows")).rejects.toMatchObject({code:"WORKSPACE_LIMIT"});
      await expect(checkWorkspaceLimit(client,owner,"campaigns","6",companyId)).rejects.toMatchObject({code:"WORKSPACE_LIMIT"});
      await expect(checkWorkspaceLimit(client,owner,"campaigns","1",companyId)).resolves.toBeUndefined();
      await expect(checkWorkspaceLimit(client,owner,"campaigns","1",crypto.randomUUID())).rejects.toThrow();
      await expect(checkWorkspaceLimit(client,other,"workflows")).resolves.toBeUndefined();
      await client.query("UPDATE commercial_accounts SET record=jsonb_set(record,'{plan}',to_jsonb('PRO'::text)) WHERE owner_id=$1",[owner]);
      await expect(claim()).resolves.toBeUndefined();
      await expect(checkWorkspaceLimit(client,owner,"workflows")).resolves.toBeUndefined();
      await expect(checkWorkspaceLimit(client,owner,"campaigns","6",companyId)).resolves.toBeUndefined();
      await client.query("INSERT INTO workflows SELECT $1 FROM generate_series(1,7)",[owner]);
      await client.query("INSERT INTO workforce_runtime_tasks SELECT $1,gen_random_uuid(),gen_random_uuid(),now()+interval '1 hour','RUNNING' FROM generate_series(1,10)",[owner]);
      await expect(claim()).rejects.toMatchObject({code:"WORKSPACE_LIMIT"});
      await expect(checkWorkspaceLimit(client,owner,"workflows")).rejects.toMatchObject({code:"WORKSPACE_LIMIT"});
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
  it("registers independent customers after existing accounts and denies private and administrator routes", async () => {
    const origin = "http://localhost:5173";
    const app = await buildApi({
      corsOrigin: origin,
      privateNetworkRequired: false,
      nodeEnvironment: "test",
      logger: false,
      database,
      identityStore: new PostgresIdentityStore(database.pool),
      commercialSignupEnabled: true,
    });
    try {
      expect(
        (await app.inject({ url: "/api/commercial/signup-status" })).json(),
      ).toEqual({ enabled: true });
      const payload = {
        email: "new-commercial@example.test",
        displayName: "Customer",
        password: "Fixture-Secure-2026!",
      };
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/commercial/register",
            headers: { origin },
            payload: { ...payload, role: "PRIVATE_OWNER" },
          })
        ).statusCode,
      ).toBe(400);
      const result = await app.inject({
        method: "POST",
        url: "/api/commercial/register",
        headers: { origin },
        payload,
      });
      expect(result.statusCode).toBe(200);
      const raw = result.headers["set-cookie"];
      const cookie = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0] ?? "";
      expect(
        (
          await app.inject({ url: "/api/commercial/status", headers: { cookie } })
        ).json(),
      ).toMatchObject({
        role: "CUSTOMER",
        availableUnits: 100,
        mode: "COMMERCIAL_ACCOUNT",
        adminAvailable: false,
        account: { plan: "FREE" },
      });
      expect(
        (
          await app.inject({
            url: "/api/commercial/admin/accounts",
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await app.inject({ url: "/api/companies", headers: { cookie } })).statusCode,
      ).toBe(200);
      for (const url of ["/api/tasks", "/api/voice", "/api/commands", "/api/workflows", "/api/agents/dashboard", "/api/marketing-campaigns", "/api/approvals", "/api/memory-studio", "/api/conversations", "/api/workspaces", "/api/engineering-deliveries", "/api/engineering-deliveries/projects", "/api/engineering-project-sessions"]) {
        expect((await app.inject({url, headers: {cookie}})).statusCode, url).toBe(200);
      }
      for (const url of ["/api/devices", "/api/security/sessions", "/api/spatial/status"]) {
        expect([403,404]).toContain((await app.inject({url, headers: {cookie}})).statusCode);
      }
      const token = (await app.inject({url:"/api/security/csrf", headers:{cookie}})).json<{token:string}>().token;
      const headers = {cookie, origin, "x-csrf-token": token};
      const proRequest = {
        requestId: crypto.randomUUID(),
        organisation: "Athena Pro",
        contactEmail: payload.email,
        interest: "Implementation support",
        description: "Please review my request to upgrade from Athena Free to Pro.",
      };
      for (let attempt = 0; attempt < 2; attempt++) {
        const receipt = await app.inject({
          method: "POST", url: "/api/commercial/business-enquiries", headers, payload: proRequest,
        });
        expect(receipt.statusCode).toBe(200);
      }
      const afterRequest = await app.inject({ url: "/api/commercial/status", headers });
      expect(afterRequest.json<{ account: { plan: string } }>().account.plan).toBe("FREE");
      const provider = vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
        if (url !== "https://api.openai.com/v1/models") throw new Error("Unexpected provider");
        return Promise.resolve(Response.json({ data: [{ id: "gpt-example" }] }));
      });
      try {
        const connect = () => app.inject({
          method: "POST", url: "/api/model-connections", headers,
          payload: { action: "connect", source: "openai", credential: crypto.randomUUID() },
        });
        const initialLink = await connect();
        expect(initialLink.statusCode).toBe(409);
        expect(provider).not.toHaveBeenCalled();
        const challenge = await app.inject({
          method: "POST", url: "/api/security/recent-auth/challenge", headers,
          payload: { purpose: "modify_security_settings" },
        });
        expect(challenge.statusCode).toBe(200);
        const { challengeId, challengeToken } = challenge.json<{challengeId: string; challengeToken: string}>();
        const verified = await app.inject({
          method: "POST", url: "/api/security/recent-auth/verify-password", headers,
          payload: { challengeId, challengeToken, password: payload.password },
        });
        expect(verified.statusCode).toBe(200);
        const linked = await connect();
        expect(linked.statusCode).toBe(200);
        const result = await app.inject({ url: "/api/model-connections", headers });
        expect(result.json<{connections: unknown}>().connections).toMatchObject([{ source: "openai", models: ["gpt-example"] }]);
      } finally {
        provider.mockRestore();
      }
      const draft = await app.inject({method:"POST", url:"/api/marketing-campaigns", headers, payload:{
        idempotencyKey: crypto.randomUUID(), title:"Launch", productOrCompany:"Planner",
        objectiveType:"MARKET_RESEARCH", channels:["WEB"], modelBudgetCredits:20,
      }});
      expect(draft.statusCode).toBe(200);
      const campaignUrl = "/api/marketing-campaigns/" + draft.json<{id:string}>().id;
      const detail = await app.inject({url:campaignUrl, headers});
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({campaign:{title:"Launch"}});
      expect((await app.inject({method:"POST", url:campaignUrl + "/start", headers, payload:{}})).statusCode).toBe(403);
      const other = await app.inject({method:"POST", url:"/api/commercial/register", headers:{origin}, remoteAddress:"127.0.0.2",
        payload:{...payload,email:"other-campaign@example.test"}});
      expect(other.statusCode).toBe(200);
      const otherCookie = other.headers["set-cookie"];
      const otherSession = (Array.isArray(otherCookie) ? otherCookie[0] : otherCookie)?.split(";")[0] ?? "";
      expect((await app.inject({url:campaignUrl, headers:{cookie:otherSession}})).statusCode).toBe(404);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/commercial/register",
            headers: { origin },
            payload,
          })
        ).statusCode,
      ).toBe(409);
    } finally {
      await app.close();
    }
  });
  it("reserves concurrently without overspending, refunds unused units and isolates owners", async () => {
    const service = new CommercialUsageService(database);
    await service.grant({
      ownerId: owner,
      sourceKey: "fixture-grant",
      units: 100,
      expiresAt: null,
    });
    await service.grant({
      ownerId: owner,
      sourceKey: "fixture-grant",
      units: 100,
      expiresAt: null,
    });
    const requests = [crypto.randomUUID(), crypto.randomUUID()];
    const results = await Promise.allSettled(
      requests.map((request) => service.reserve(owner, request, 80)),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const winner =
      requests[results.findIndex((result) => result.status === "fulfilled")]!;
    await expect(service.reserve(other, winner, 1)).rejects.toThrow();
    await service.settle(owner, winner, 10);
    await service.settle(owner, winner, 10);
    await expect(service.reserve(owner, crypto.randomUUID(), 91)).rejects.toThrow();
    const next = crypto.randomUUID();
    await service.reserve(owner, next, 90);
    await service.settle(owner, next, 0, true);
    const balance = await database.pool.query<{ remaining: string }>(
      "SELECT remaining FROM commercial_usage_grants WHERE owner_id=$1",
      [owner],
    );
    expect(Number(balance.rows[0]?.remaining)).toBe(90);
  });
  it("persists account profile across store instances and rejects stale version", async () => {
    const first = new OnboardingService(new PostgresOnboardingStore(database));
    const second = new OnboardingService(new PostgresOnboardingStore(database));
    await first.save(owner, {
      version: 0,
      preferences: { ...initialOnboardingPreferences, stage: 2 },
    });
    expect((await second.get(owner)).version).toBe(1);
    expect((await second.get(other)).version).toBe(0);
    await expect(
      second.save(owner, { version: 0, preferences: initialOnboardingPreferences }),
    ).rejects.toThrow();
  });
  it("blocks commercial identities from legacy private routes and device dispatch", async () => {
    const boundary = new CommercialAccessBoundary(database);
    await expect(
      boundary.assertSessionRoute(owner, "GET", "/api/commercial/onboarding"),
    ).resolves.toBeUndefined();
    await expect(
      boundary.assertSessionRoute(owner, "POST", "/api/engineering-deliveries"),
    ).rejects.toThrow();
    await expect(boundary.assertLegacyOwner(owner)).rejects.toThrow();
  });
  it("stores idempotent enquiries and edits only existing explicitly provisioned accounts", async () => {
    const store = new CommercialAccountStore(database);
    const request = {
      organisation: "Fixture",
      contactEmail: "fixture@example.test",
      interest: "Private AI infrastructure" as const,
      description: "Synthetic enquiry",
      requestId: crypto.randomUUID(),
    };
    const first = await store.submitEnquiry(owner, request);
    expect((await store.submitEnquiry(owner, request)).id).toBe(first.id);
    await expect(
      store.submitEnquiry(owner, { ...request, description: "Different" }),
    ).rejects.toThrow();
    const account = (await store.list()).find(
      (item) => item.account.ownerId === other,
    )!;
    expect(
      (
        await store.update({
          version: account.version,
          account: { ...account.account, state: "SUSPENDED" },
        })
      ).version,
    ).toBe(account.version + 1);
    await expect(
      store.update({ version: account.version, account: account.account }),
    ).rejects.toThrow();
  });
  it("deduplicates signed sandbox lifecycle notifications and ignores out-of-order subscription updates", async () => {
    const customerId = `ctm_${"a".repeat(26)}`;
    const subscriptionId = `sub_${"b".repeat(26)}`;
    await database.pool.query(
      "INSERT INTO commercial_paddle_bindings(owner_id,customer_id,subscription_id) VALUES($1,$2,$3)",
      [owner, customerId, subscriptionId],
    );
    const secret = "synthetic-webhook-secret";
    const provider = new PaddleSandboxProvider(
      "synthetic-key",
      secret,
      {},
      "https://example.test",
    );
    const events = new BillingEventService(database, provider);
    const send = async (eventId: string, occurredAt: string, status: string) => {
      const raw = Buffer.from(
        JSON.stringify({
          event_id: eventId,
          event_type: "subscription.updated",
          occurred_at: occurredAt,
          data: { id: subscriptionId, customer_id: customerId, status },
        }),
      );
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = `ts=${timestamp};h1=${createHmac("sha256", secret).update(`${timestamp}:`).update(raw).digest("hex")}`;
      return events.accept(raw, signature);
    };
    const eventId = `evt_${"c".repeat(26)}`;
    expect(await send(eventId, "2026-12-19T12:00:00Z", "canceled")).toEqual({
      duplicate: false,
    });
    expect(await send(eventId, "2026-12-19T12:00:00Z", "canceled")).toEqual({
      duplicate: true,
    });
    await send(`evt_${"d".repeat(26)}`, "2026-12-18T12:00:00Z", "active");
    const row = await database.pool.query<{ subscription_status: string }>(
      "SELECT subscription_status FROM commercial_paddle_bindings WHERE owner_id=$1",
      [owner],
    );
    expect(row.rows[0]?.subscription_status).toBe("canceled");
  });
  it("preserves explicit plan versions without default charges", async () => {
    const plans = new CommercialPlanStore(database);
    const input = {
      plan: "PRO" as const,
      version: 0,
      enabled: false,
      entitlements: { ...configuration, features: ["workspace" as const] },
      monthlyPriceId: null,
      annualPriceId: null,
      usagePriceId: null,
    };
    expect((await plans.save(input)).version).toBe(1);
    await expect(plans.save(input)).rejects.toThrow();
    expect(await plans.list()).toHaveLength(2);
  });
  it("initialises only a blank catalogue and never overwrites operator settings", async () => {
    await database.transaction("commercial-no-charge-catalogue", async () => {
      const plans = new CommercialPlanStore(database);
      const original = await plans.list();
      expect(original.length).toBeGreaterThan(0);
      await plans.initialiseNoChargeCatalogue();
      expect(await plans.list()).toEqual(original);
      // A disposable schema with no catalogue mirrors the hosted installation.
      await database.pool.query("CREATE TEMP TABLE commercial_plan_configurations (LIKE public.commercial_plan_configurations INCLUDING ALL) ON COMMIT DROP");
      await plans.initialiseNoChargeCatalogue();
      const installed = await plans.list();
      expect(installed.map(plan => plan.plan)).toEqual(["FREE", "PRO"]);
      for (const plan of installed) {
        expect(plan).toMatchObject({
          enabled: true, version: 1, monthlyPriceId: null, annualPriceId: null,
          usagePriceId: null, entitlements: { models: [], integrations: [], limits: { monthlyUnits: 0 } },
        });
      }
      await plans.initialiseNoChargeCatalogue();
      expect(await plans.list()).toEqual(installed);
    });
  });
  it("binds Free and Pro selection to the authenticated customer", async () => {
    const origin = "http://localhost:5173";
    const app = await buildApi({ corsOrigin: origin, privateNetworkRequired: false,
      nodeEnvironment: "test", logger: false, database, commercialNoChargePro: true,
      identityStore: new PostgresIdentityStore(database.pool), commercialSignupEnabled: true });
    try {
      await new CommercialPlanStore(database).save({
        plan: "PRO", version: 1, enabled: true, entitlements: configuration,
        monthlyPriceId: null, annualPriceId: null, usagePriceId: null,
      });
      const register = async (name: string) => {
        const result = await app.inject({method:"POST", url:"/api/commercial/register", headers:{origin},
          payload:{email: name+"@example.test",displayName:name,password: crypto.randomUUID()+"Aa!"}});
        expect(result.statusCode).toBe(200);
        const raw = result.headers["set-cookie"];
        const cookie = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0] ?? "";
        const token = (await app.inject({url:"/api/security/csrf",headers:{cookie}})).json<{token:string}>().token;
        return {cookie,origin,"x-csrf-token":token};
      };
      const free = await register("Student");
      const pro = await register("Developer");
      const status = async (headers: typeof free) => (await app.inject({url:"/api/commercial/status",headers})).json<{account:{plan:string}}>().account.plan;
      const off = await buildApi({
        corsOrigin: origin, privateNetworkRequired: false, nodeEnvironment: "test",
        logger: false, database, identityStore: new PostgresIdentityStore(database.pool),
      });
      try {
        expect((await off.inject({ url: "/api/commercial/status", headers: free })).json<{previewPro: boolean}>().previewPro).toBe(false);
        const denied = await off.inject({
          method: "PATCH", url: "/api/commercial/preview-plan", headers: free,
          payload: { current: "FREE", target: "PRO" },
        });
        expect(denied.statusCode).toBe(403);
      } finally { await off.close(); }
      expect((await app.inject({ url: "/api/commercial/status", headers: free })).json<{previewPro: boolean}>().previewPro).toBe(true);
      const preferences = {...initialOnboardingPreferences, stage:7, completed:true, customRole:"Engineer",
        customObjective:"Plan releases",experience:"comfortable",firstObjective:"Review project milestones"};
      const change = (selectedPlan:string,version:number) => app.inject({method:"PATCH",url:"/api/commercial/onboarding",
        headers:pro,payload:{version,preferences,selectedPlan}});
      expect((await change("BUSINESS",0)).statusCode).toBe(400);
      expect((await change("PRO",0)).statusCode).toBe(200);
      expect(await status(free)).toBe("FREE");
      expect(await status(pro)).toBe("PRO");
      for (const [plan, headers] of [["FREE", free], ["PRO", pro]] as const) {
        const availability = await app.inject({
          url: "/api/auth/lab-handoff/availability", headers,
        });
        expect([403, 404]).toContain(availability.statusCode);
        const issue = await app.inject({
          method: "POST", url: "/api/auth/lab-handoff/issue", headers,
          payload: { challenge: "a".repeat(43) },
        });
        expect([403, 404]).toContain(issue.statusCode);
        expect(issue.json()).not.toHaveProperty("proof");
        const draft = await app.inject({method:"POST", url:"/api/marketing-campaigns", headers, payload:{
          idempotencyKey: crypto.randomUUID(), title: plan + " campaign", productOrCompany:"Planner",
          objectiveType:"MARKET_RESEARCH", channels:["WEB"], modelBudgetCredits:20,
        }});
        expect(draft.statusCode).toBe(200);
        const id = draft.json<{id:string}>().id;
        const list = await app.inject({url:"/api/marketing-campaigns", headers});
        expect(list.json()).toMatchObject({campaigns:[{id, title:plan + " campaign"}]});
        const detail = await app.inject({url:"/api/marketing-campaigns/" + id, headers});
        expect(detail.json()).toMatchObject({campaign:{id, status:"DRAFT"}});
      }
      const pairing = (headers: typeof pro) => app.inject({
        method: "POST", url: "/api/devices/pairing-intents", headers,
      });
      expect((await pairing(free)).statusCode).toBe(403);
      expect((await pairing({...pro, "x-csrf-token": ""})).statusCode).toBe(403);
      const intent = await pairing(pro);
      expect(intent.statusCode).toBe(200);
      const {pairingCode} = CreatePairingIntentResponseSchema.parse(intent.json());
      const request = () => app.inject({method: "POST", url: "/api/devices/pairing-requests",
        payload: {pairingCode, deviceType: "MAC_AGENT", deviceName: "Test Mac",
          publicKey: {kty: "OKP", crv: "Ed25519", x: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}}});
      const pending = await request();
      expect(pending.statusCode).toBe(200);
      const {deviceId, trustStatus} = pending.json<{deviceId: string; trustStatus: string}>();
      expect(trustStatus).toBe("PENDING");
      expect((await request()).statusCode).toBe(400);
      for (const headers of [pro, free]) {
        expect((await app.inject({method:"POST", headers, url: `/api/devices/${deviceId}/approve`})).statusCode).toBe(403);
      }
      for (const url of ["/api/spatial","/api/command-studio"]) {
        expect((await app.inject({url, headers: free})).statusCode, url).toBe(403);
        expect((await app.inject({url, headers: pro})).statusCode, url).toBe(200);
      }
      for(const headers of [free,pro]) {
        expect((await app.inject({url:"/api/tasks",headers})).statusCode).toBe(200);
        expect((await app.inject({url:"/api/commercial/admin/accounts",headers})).statusCode).toBe(403);
      }
      expect((await change("FREE",0)).statusCode).toBe(409);
      expect(await status(pro)).toBe("PRO");
      const profile = () => app.inject({url:"/api/commercial/onboarding", headers:pro});
      const before = (await profile()).json<unknown>();
      const switchPlan = (payload: Record<string, string>, headers = pro) =>
        app.inject({method:"PATCH", url:"/api/commercial/preview-plan", headers, payload});
      const downgrade = {current:"PRO", target:"FREE"};
      expect((await switchPlan(downgrade, {cookie:pro.cookie, origin, "x-csrf-token":""})).statusCode).toBe(403);
      expect((await switchPlan({...downgrade, ownerId:owner})).statusCode).toBe(400);
      expect((await switchPlan({current:"FREE",target:"BUSINESS"})).statusCode).toBe(400);
      expect((await switchPlan({current:"FREE",target:"PRO"},free)).statusCode).toBe(403);
      expect((await switchPlan(downgrade)).statusCode).toBe(200);
      expect(await status(pro)).toBe("FREE");
      expect((await pairing(pro)).statusCode).toBe(403);
      expect((await app.inject({url:"/api/spatial", headers:pro})).statusCode).toBe(403);
      expect((await switchPlan(downgrade)).statusCode).toBe(409);
      expect((await switchPlan({current:"FREE", target:"PRO"})).statusCode).toBe(200);
      expect(await status(pro)).toBe("PRO");
      expect((await profile()).json<unknown>()).toEqual(before);
      expect((await change("FREE",1)).statusCode).toBe(200);
      expect(await status(pro)).toBe("FREE");
      expect((await app.inject({url:"/api/spatial",headers:pro})).statusCode).toBe(403);

      const store = new CommercialPlanStore(database);
      const proPlan = (await store.list()).find(item => item.plan === "PRO")!;
      const priced = await store.save({ ...proPlan, monthlyPriceId: "pri_" + "a".repeat(26) });
      expect((await switchPlan({current:"FREE", target:"PRO"})).statusCode).toBe(403);
      expect(await status(pro)).toBe("FREE");
      const disabledPlan = await store.save({ ...priced, monthlyPriceId: null, enabled: false });
      expect((await switchPlan({current:"FREE", target:"PRO"})).statusCode).toBe(403);
      await store.save({ ...disabledPlan, enabled: true });
      const account = (await app.inject({url:"/api/commercial/status",headers:pro})).json<{account:{ownerId:string}}>().account;
      await database.pool.query(
        "INSERT INTO commercial_paddle_bindings(owner_id, customer_id) VALUES($1,$2)",
        [account.ownerId, "ctm_" + "q".repeat(26)],
      );
      expect((await switchPlan({current:"FREE", target:"PRO"})).statusCode).toBe(403);
      expect(await status(pro)).toBe("FREE");
      expect(await status(free)).toBe("FREE");

    } finally { await app.close(); }
  });
});
