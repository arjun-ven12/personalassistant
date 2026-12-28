import { describe, expect, it } from "vitest";
import { computeDefaults, effectiveCompute } from "@alexa-control/shared";
import { localComputeAdmission, withLocalCompute } from "./compute-runtime.js";

const local = localComputeAdmission(computeDefaults, 0, false);
describe("actual local inference policy boundary", () => {
  it("permits a zero USD local request and rejects real remote inference even with synthetic spending caps", () => {
    expect(local).toMatchObject({ slots: 1, timeoutMs: 3600000 });
    const policy = effectiveCompute(
      {
        account: {
          mode: "Cloud",
          localOnly: false,
          hourly: 100,
          monthly: 100,
          external: true,
        },
      },
      [],
    );
    expect(() => localComputeAdmission(policy, 1, true)).toThrow("External inference");
    expect(() => localComputeAdmission(policy, 1, false)).toThrow("unavailable remote");
  });
  it("narrows execution by inherited scope and inference slot cap", () => {
    const policy = effectiveCompute(
      {
        account: { agents: 5, environments: 4, inferenceSlots: 3, minutes: 20 },
        workspace: { agents: 2, minutes: 1 },
        workforce: { inferenceSlots: 1 },
      },
      ["workspace", "workforce"],
    );
    expect(localComputeAdmission(policy, 6, false)).toMatchObject({
      slots: 1,
      timeoutMs: 60000,
      version: 6,
    });
  });
  it("uses the existing provider callback with the stricter timeout and verifies the latest policy", async () => {
    let checks = 0;
    const value = await withLocalCompute({
      check: async () => {
        await Promise.resolve();
        checks++;
        return local;
      },
      timeoutMs: 500,
      invoke: async (signal, maxMs) => {
        await Promise.resolve();
        expect(signal.aborted).toBe(false);
        expect(maxMs).toBe(500);
        return "verified";
      },
    });
    expect(value).toBe("verified");
    expect(checks).toBeGreaterThanOrEqual(2);
  });
  it("fails closed before a model request and discards results after revocation", async () => {
    let called = false;
    await expect(
      withLocalCompute({
        check: async () => {
          await Promise.resolve();
          throw Error("stopped");
        },
        timeoutMs: 100,
        invoke: async () => {
          await Promise.resolve();
          called = true;
          return "invalid";
        },
      }),
    ).rejects.toThrow("stopped");
    expect(called).toBe(false);
    await expect(
      withLocalCompute({
        check: async () => {
          await Promise.resolve();
          if (called) throw Error("revoked");
          return local;
        },
        timeoutMs: 100,
        invoke: async () => {
          await Promise.resolve();
          called = true;
          return "unverified";
        },
      }),
    ).rejects.toThrow("revoked");
  });
  it("aborts an in-flight compliant provider when the policy changes", async () => {
    let calls = 0;
    await expect(
      withLocalCompute({
        check: async () => {
          await Promise.resolve();
          if (++calls > 1) throw Error("revoked");
          return local;
        },
        timeoutMs: 1000,
        pollMs: 10,
        invoke: (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(Error("cancelled")), {
              once: true,
            });
          }),
      }),
    ).rejects.toThrow("cancelled");
  });
});
