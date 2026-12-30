import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  initialOnboardingPreferences,
  OnboardingUpdateSchema,
} from "@alexa-control/shared";
import { MemoryOnboardingStore, OnboardingService } from "./onboarding.js";
import {
  evaluateModelEntitlement,
  evaluateProductEntitlement,
} from "./entitlements.js";
import type { PostgresDatabase } from "../persistence/database.js";
import { CommercialEnrollmentService } from "./enrollment.js";
import { CommercialAccessBoundary } from "./access-boundary.js";
import { PaddleSandboxProvider } from "./paddle.js";

const id = () => crypto.randomUUID();
const account = {
  ownerId: id(),
  plan: "FREE",
  state: "ACTIVE",
  validUntil: null,
  configuration: {
    features: ["research"],
    models: ["model-reviewed"],
    integrations: [],
    limits: {
      dailyUnits: 10,
      monthlyUnits: 20,
      agentConcurrency: 1,
      workflowSteps: 2,
      automationRunsPerDay: 1,
      storageBytes: 10,
      projects: 1,
      priority: 0,
    },
  },
};

const plan = {
  plan: "FREE",
  version: 1,
  enabled: true,
  entitlements: account.configuration,
  monthlyPriceId: null,
  annualPriceId: null,
  usagePriceId: null,
};
describe("commercial boundary", () => {
  it("stores the customer identity, Free plan and audit in a single enrollment transaction", async () => {
    const query = vi
      .fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>>()
      .mockResolvedValue({ rows: [] });
    const transaction = vi.fn(async (_key: string, work: () => Promise<void>) =>
      work(),
    );
    const service = new CommercialEnrollmentService({
      pool: { query },
      transaction,
    } as unknown as PostgresDatabase);
    const userId = await service.register(
      {
        email: "new-customer@example.test",
        displayName: "Customer",
        password: "Fixture-Strong-2026!",
      },
      { requestId: "fixture-enroll", ipAddress: "127.0.0.1" },
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[1]?.[0]).toContain("'CUSTOMER'");
    expect(query.mock.calls[1]?.[1]?.[0]).toBe(userId);
    expect(query.mock.calls[2]?.[1]?.[1]).toMatchObject({
      ownerId: userId,
      plan: "FREE",
      configuration: { features: [] },
    });
    expect(query.mock.calls[3]?.[1]?.[4]).toBe("CUSTOMER_REGISTERED");
  });
  it("grants only the configured initial Free allowance", async () => {
    const query = vi
      .fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>>()
      .mockResolvedValue({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ plan: "FREE", version: 1, record: plan }] });
    const transaction = vi.fn((_key: string, work: () => Promise<void>) => work());
    const service = new CommercialEnrollmentService({
      pool: { query },
      transaction,
    } as unknown as PostgresDatabase);
    const userId = await service.register(
      {
        email: "second-customer@example.test",
        displayName: "Customer",
        password: "Fixture-Strong-2026!",
      },
      { requestId: "fixture-enroll", ipAddress: "127.0.0.1" },
    );
    const grant = query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO commercial_usage_grants"),
    );
    expect(grant?.[1]?.[1]).toBe(userId);
    expect(grant?.[1]?.[3]).toBe(20);
  });
  it("enforces durable customer role and denies inconsistent identity state", async () => {
    const query = vi
      .fn()
      .mockResolvedValue({ rows: [{ account_kind: "CUSTOMER", commercial: true }] });
    const boundary = new CommercialAccessBoundary({
      pool: { query },
    } as unknown as PostgresDatabase);
    await expect(
      boundary.assertSessionRoute(id(), "GET", "/api/commercial/status"),
    ).resolves.toBeUndefined();
    await expect(
      boundary.assertSessionRoute(id(), "GET", "/api/commercial/admin/accounts"),
    ).rejects.toThrow();
    await expect(boundary.assertLegacyOwner(id())).rejects.toThrow();
    query.mockResolvedValue({
      rows: [{ account_kind: "CUSTOMER", commercial: false }],
    });
    await expect(
      boundary.assertSessionRoute(id(), "GET", "/api/commercial/status"),
    ).rejects.toThrow();
    query.mockResolvedValue({
      rows: [{ account_kind: "PRIVATE_OWNER", commercial: false }],
    });
    await expect(boundary.assertLegacyOwner(id())).resolves.toBeUndefined();
  });
  it("verifies a sandbox payment customer against the server-owned email", async () => {
    const customerId = `ctm_${"a".repeat(26)}`;
    const transport = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              id: customerId,
              email: "customer@example.test",
              status: "active",
            },
          }),
        ),
      ),
    );
    const provider = new PaddleSandboxProvider(
      "fixture-key",
      "fixture-secret",
      {},
      "https://example.test",
      transport,
    );
    await expect(
      provider.verifyCustomer(customerId, "customer@example.test"),
    ).resolves.toBeUndefined();
    await expect(
      provider.verifyCustomer(customerId, "different@example.test"),
    ).rejects.toThrow();
    expect(transport.mock.calls[0]?.[0]).toBe(
      `https://sandbox-api.paddle.com/customers/${customerId}`,
    );
  });
  it("denies unknown, internal, expired and unconfigured product authority", () => {
    expect(evaluateProductEntitlement(undefined, "research").allowed).toBe(false);
    expect(evaluateProductEntitlement(account, "self_improvement").allowed).toBe(false);
    expect(
      evaluateProductEntitlement({ ...account, state: "SUSPENDED" }, "research")
        .allowed,
    ).toBe(false);
    expect(
      evaluateProductEntitlement(
        { ...account, validUntil: "2020-01-01T00:00:00Z" },
        "research",
      ).allowed,
    ).toBe(false);
    expect(evaluateProductEntitlement(account, "research").allowed).toBe(false);
    expect(evaluateProductEntitlement(account, "research", plan).allowed).toBe(true);
    expect(
      evaluateProductEntitlement(account, "research", { ...plan, enabled: false })
        .allowed,
    ).toBe(false);
    expect(evaluateModelEntitlement(account, "research", "model-reviewed", plan)).toBe(
      true,
    );
    expect(evaluateModelEntitlement(account, "research", "unregistered", plan)).toBe(
      false,
    );
  });
  it("saves Home layout per account and rejects routes, duplicates and plan overrides",async()=>{
    const service=new OnboardingService(new MemoryOnboardingStore());
    const owner=id();
    const home={
      sections:["shortcuts","progress","chats","work","activity","compute"],
      hidden:["activity"],pins:["engineering","conversation"],topics:["goals"],recommendations:false
    };
    const preferences={...initialOnboardingPreferences,home};
    const input=OnboardingUpdateSchema.parse({version:0,preferences});
    await service.save(owner,input);
    expect((await service.get(owner)).preferences.home).toEqual(home);
    expect((await service.get(id())).preferences.home).toBeUndefined();
    const next = {...home, preferredName:"Ari", hiddenPins:["settings"], topics:["engineering","schedules"]};
    await service.save(owner,OnboardingUpdateSchema.parse({version:1, preferences:{...preferences, home:next}}));
    expect((await service.get(owner)).preferences.home).toEqual(next);
    for(const invalid of [{pins:["/lab"]},{pins:["agents","agents"]},{plan:"PRO"},{sections:Array(6).fill("compute")},
      {hiddenPins:["engineering"]},{hiddenPins:["/security"]},{topics:["goals","goals"]},{preferredName:"\u0000"}]) {
      expect(OnboardingUpdateSchema.safeParse({version:1,preferences:{...preferences,home:{...home,...invalid}}}).success).toBe(false);
    }
  });

  it("persists bounded account onboarding with owner isolation and version conflicts", async () => {
    const service = new OnboardingService(new MemoryOnboardingStore());
    const owner = id();
    const other = id();
    const preferences = {
      ...initialOnboardingPreferences,
      stage: 5,
      roles: ["Software developer", "Marketer"] as const,
      objectives: ["Build software"],
      experience: "experienced" as const,
    };
    const input = OnboardingUpdateSchema.parse({ version: 0, preferences });
    const results = await Promise.allSettled([
      service.save(owner, input),
      service.save(owner, input),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(
      (await service.get(owner)).recommendations.map((item) => item.route),
    ).toContain("/engineering");
    expect((await service.get(other)).version).toBe(0);
    expect(
      OnboardingUpdateSchema.safeParse({
        version: 0,
        preferences: { ...initialOnboardingPreferences, completed: true },
      }).success,
    ).toBe(false);
    expect(
      OnboardingUpdateSchema.safeParse({
        version: 0,
        preferences: { ...initialOnboardingPreferences, plan: "PRO" },
      }).success,
    ).toBe(false);
  });
  it("verifies exact raw Paddle sandbox event bytes and rejects stale or changed signatures", () => {
    const secret = "sandbox-fixture-secret";
    const now = new Date("2026-12-19T00:00:00Z");
    const provider = new PaddleSandboxProvider(
      "sandbox-test",
      secret,
      {},
      "https://example.test",
    );
    const raw = Buffer.from(
      JSON.stringify({
        event_id: `evt_${"a".repeat(26)}`,
        event_type: "subscription.updated",
        occurred_at: now.toISOString(),
        data: { id: "sub_test" },
      }),
    );
    const timestamp = now.getTime() / 1000;
    const signature = `ts=${timestamp};h1=${createHmac("sha256", secret).update(`${timestamp}:`).update(raw).digest("hex")}`;
    expect(provider.verifyEvent(raw, signature, now).event_type).toBe(
      "subscription.updated",
    );
    expect(() =>
      provider.verifyEvent(Buffer.concat([raw, Buffer.from(" ")]), signature, now),
    ).toThrow();
    expect(() =>
      provider.verifyEvent(raw, signature, new Date(now.getTime() + 10_000)),
    ).toThrow();
  });
  it("uses only configured sandbox prices and registered customer IDs", async () => {
    const customerId = `ctm_${"b".repeat(26)}`;
    const priceId = `pri_${"c".repeat(26)}`;
    const transport = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: `txn_${"d".repeat(26)}`,
            customer_id: customerId,
            status: "draft",
            checkout: { url: "https://example.test/checkout" },
          },
        }),
        { status: 201 },
      ),
    );
    const provider = new PaddleSandboxProvider(
      "sandbox-test",
      "sandbox-fixture",
      { PRO_MONTHLY: priceId },
      "https://example.test",
      transport,
    );
    await expect(provider.createCheckout("PRO_ANNUAL", customerId)).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    expect((await provider.createCheckout("PRO_MONTHLY", customerId)).checkoutUrl).toBe(
      "https://example.test/checkout",
    );
    expect(transport.mock.calls[0]?.[0]).toBe(
      "https://sandbox-api.paddle.com/transactions",
    );
  });
});
