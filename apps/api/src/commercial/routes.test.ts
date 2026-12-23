import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  CsrfTokenResponseSchema,
  initialOnboardingPreferences,
  OnboardingProfileSchema,
} from "@alexa-control/shared";
import { buildApi } from "../app.js";
const origin = "http://localhost:5173";
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});
describe("authenticated commercial routes", () => {
  it("requires session, CSRF, origin, strict account scope and optimistic version", async () => {
    app = await buildApi({
      corsOrigin: origin,
      privateNetworkRequired: true,
      nodeEnvironment: "test",
      logger: false,
    });
    expect((await app.inject({ url: "/api/commercial/signup-status" })).json()).toEqual(
      { enabled: false },
    );
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/commercial/register",
          headers: { origin },
          payload: {},
        })
      ).statusCode,
    ).toBe(503);
    const path = "/api/commercial/onboarding";
    expect((await app.inject({ url: path })).statusCode).toBe(401);
    const owner = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: { origin },
      payload: {
        email: "commercial@example.test",
        displayName: "Test Owner",
        password: "Benchmark-Fictional-Password-2026!",
      },
    });
    expect(owner.statusCode).toBe(200);
    const raw = owner.headers["set-cookie"];
    const cookie = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0] ?? "";
    const csrf = CsrfTokenResponseSchema.parse(
      (await app.inject({ url: "/api/security/csrf", headers: { cookie } })).json(),
    ).token;
    const headers = { cookie, origin, "x-csrf-token": csrf };
    const update = {
      version: 0,
      preferences: { ...initialOnboardingPreferences, stage: 2 },
    };
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: path,
          headers: { cookie, origin },
          payload: update,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: path,
          headers: { ...headers, origin: "https://untrusted.test" },
          payload: update,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: path,
          headers,
          payload: { ...update, ownerId: crypto.randomUUID() },
        })
      ).statusCode,
    ).toBe(400);
    const saved = await app.inject({
      method: "PATCH",
      url: path,
      headers,
      payload: update,
    });
    expect(saved.statusCode).toBe(200);
    expect(OnboardingProfileSchema.parse(saved.json()).version).toBe(1);
    expect(
      (await app.inject({ method: "PATCH", url: path, headers, payload: update }))
        .statusCode,
    ).toBe(409);
    const status = await app.inject({
      url: "/api/commercial/status",
      headers: { cookie },
    });
    expect(status.json()).toMatchObject({
      mode: "PRIVATE_WORKSPACE",
      adminAvailable: false,
      checkoutAvailable: false,
    });
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/commercial/admin/plans",
          headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/commercial/paddle/webhook",
          payload: {},
        })
      ).statusCode,
    ).toBe(404);
  });
});
