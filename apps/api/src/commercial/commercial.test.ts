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
