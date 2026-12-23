import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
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
  features: ["workspace"],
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
      ).toBe(403);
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
      boundary.assertSessionRoute(owner, "GET", "/api/engineering-deliveries"),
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
});
