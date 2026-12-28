import { ApiSecurityError } from "../identity/errors.js";
import { ZodError } from "zod";
import { ComputeView, ProductEntitlementsSchema } from "@alexa-control/shared";
import { it, expect } from "vitest";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { PostgresDatabase } from "../persistence/database.js";
import { registerCompute } from "./compute.js";
import type { ApiRouteContext } from "./context.js";
import { safeTestDatabaseUrl } from "../persistence/test-database.js";
const configured = process.env.COMPUTE_TEST_DB ? safeTestDatabaseUrl() : undefined;
const url =
  configured &&
  ["localhost", "127.0.0.1", "[::1]"].includes(new URL(configured).hostname)
    ? configured
    : undefined;
it.skipIf(!url)(
  "stores separate accounts and companies, serializes stale writers and retains stops",
  async () => {
    if (!url) throw Error("Test database required");
    const schema = "compute_" + crypto.randomUUID().replaceAll("-", "");
    const db = new PostgresDatabase(
      url +
        (url.includes("?") ? "&" : "?") +
        "options=" +
        encodeURIComponent("-c search_path=" + schema),
    );
    const app = Fastify();
    const a = crypto.randomUUID(),
      b = crypto.randomUUID(),
      company = crypto.randomUUID(),
      other = crypto.randomUUID();
    let user = a,
      workspace = company;
    try {
      await db.pool.query("CREATE SCHEMA " + schema);
      await db.pool.query(
        "CREATE TABLE owners(id uuid PRIMARY KEY); CREATE TABLE companies(owner_id uuid,id uuid,PRIMARY KEY(owner_id,id)); CREATE TABLE commercial_accounts(owner_id uuid PRIMARY KEY,record jsonb); CREATE TABLE commercial_plan_configurations(plan text PRIMARY KEY,record jsonb); CREATE TABLE commercial_usage_reservations(owner_id uuid,request_id uuid,state text,created_at timestamptz,units bigint,charged_units bigint); CREATE TABLE agents(owner_id uuid,company_id uuid,id text); CREATE TABLE devices(owner_id uuid,id uuid,trust_status text,revoked_at timestamptz); CREATE TABLE executive_records(id uuid,owner_id uuid,company_id uuid,kind text,record jsonb); CREATE TABLE workforce_runtime_tasks(owner_id uuid,company_id uuid,status text,assigned_agent_id text,execution_lease_expires_at timestamptz)",
      );
      await db.pool.query("INSERT INTO owners VALUES($1),($2)", [a, b]);
      await db.pool.query(
        await readFile(
          new URL("../../migrations/0122_compute_preferences.sql", import.meta.url),
          "utf8",
        ),
      );
      await db.pool.query(
        await readFile(
          new URL("../../migrations/0123_compute_rehearsals.sql", import.meta.url),
          "utf8",
        ),
      );
      await db.pool.query("INSERT INTO companies VALUES($1,$2),($1,$3),($4,$2)", [
        a,
        company,
        other,
        b,
      ]);
      await db.pool.query(
        await readFile(
          new URL("../../migrations/0124_local_compute_usage.sql", import.meta.url),
          "utf8",
        ),
      );
      const configuration = ProductEntitlementsSchema.parse({
        features: ["workspace"],
        models: [],
        integrations: [],
        limits: {
          dailyUnits: 10,
          monthlyUnits: 10,
          agentConcurrency: 2,
          workflowSteps: 10,
          automationRunsPerDay: 0,
          storageBytes: 1000,
          projects: 1,
          priority: 0,
        },
      });
      const plan = (plan: "FREE" | "PRO") => ({
        plan,
        version: 1,
        enabled: true,
        entitlements: configuration,
        monthlyPriceId: null,
        annualPriceId: null,
        usagePriceId: null,
      });
      const account = (plan: "FREE" | "PRO") => ({
        ownerId: a,
        plan,
        state: "ACTIVE",
        validUntil: null,
        configuration,
      });
      await db.pool.query("INSERT INTO commercial_accounts VALUES($1,$2)", [
        a,
        account("FREE"),
      ]);
      await db.pool.query(
        "INSERT INTO commercial_plan_configurations VALUES('FREE',$1),('PRO',$2)",
        [plan("FREE"), plan("PRO")],
      );
      const ok = async () => {};
      app.setErrorHandler((error, _, reply) => {
        void reply
          .status(
            error instanceof ZodError
              ? 400
              : error instanceof ApiSecurityError
                ? error.statusCode
                : 500,
          )
          .send({ error: true });
      });
      registerCompute(
        app,
        {
          security: {
            requireAuthentication: ok,
            requireTrustedOrigin: ok,
            requireCsrf: ok,
            getIdentity: () => ({ user: { id: user } }),
          },
          companyContext: {
            requireCompany: ok,
            get: () => ({ ownerId: user, companyId: workspace }),
          },
          commercialBoundary: {
            accountKind: () =>
              Promise.resolve(user === a ? "CUSTOMER" : "PRIVATE_OWNER"),
          },
        } as unknown as ApiRouteContext,
        db,
        true,
        true,
      );
      const path = "/api/commercial/compute";
      const read = async () =>
        ComputeView.parse(
          (await app.inject({ method: "GET", url: path })).json<unknown>(),
        );
      const patch = (payload: Record<string, unknown>) =>
        app.inject({ method: "PATCH", url: path, payload });
      expect(await read()).toMatchObject({ version: 0, available: false, pro: false });
      const input = { version: 0, scope: "account", changes: { monthly: 200 } };
      const results = await Promise.all([patch(input), patch(input)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect((await read()).profiles.account?.monthly).toBe(200);
      expect(
        (await patch({ version: 1, scope: "workspace", changes: { monthly: 120 } }))
          .statusCode,
      ).toBe(200);
      workspace = other;
      expect((await read()).profiles.workspace).toBeUndefined();
      workspace = company;
      expect((await read()).profiles.workspace?.monthly).toBe(120);
      expect(
        (
          await patch({
            version: 2,
            scope: "objective:" + crypto.randomUUID(),
            changes: {},
          })
        ).statusCode,
      ).toBe(404);
      const device = crypto.randomUUID();
      await db.pool.query("INSERT INTO agents VALUES ($1,$2,'design')", [b, company]);
      await db.pool.query("INSERT INTO devices VALUES ($1,$2,'TRUSTED',null)", [
        b,
        device,
      ]);
      for (const scope of ["device:" + device, "agent:design"]) {
        expect(
          (await patch({ version: 2, scope, changes: { files: true } })).statusCode,
        ).toBe(404);
      }
      expect(
        (await patch({ version: 2, scope: "account", changes: { available: true } }))
          .statusCode,
      ).toBe(400);
      expect(
        (await patch({ version: 2, scope: "account", changes: { topUp: true } }))
          .statusCode,
      ).toBe(400);
      const runId = crypto.randomUUID();
      const quote = {
        placement: "Local",
        hardware: "CPU",
        minutes: 1,
        agents: 1,
        workload: "workspace",
      };
      expect(
        (await patch({ action: "start", id: runId, quote, approved: true })).statusCode,
      ).toBe(200);
      expect((await read()).lab[0]).toMatchObject({
        status: "running",
        reserved: 0,
        used: 0,
      });
      expect((await patch({ action: "finish", id: runId })).statusCode).toBe(200);
      const cloudId = crypto.randomUUID();
      const cloudStart = {
        action: "start",
        id: cloudId,
        quote: { ...quote, placement: "Cloud" },
        approved: true,
      };
      expect((await patch(cloudStart)).statusCode).toBe(403);
      await db.pool.query(
        "UPDATE commercial_accounts SET record=$2 WHERE owner_id=$1",
        [a, account("PRO")],
      );
      expect(
        (
          await patch({
            version: 2,
            scope: "account",
            changes: {
              mode: "Cloud",
              localOnly: false,
              monthly: 200,
              daily: 100,
              objective: 100,
              session: 100,
              hourly: 100,
            },
          })
        ).statusCode,
      ).toBe(200);
      expect((await patch(cloudStart)).statusCode).toBe(200);
      expect((await read()).lab.find((r) => r.id === cloudId)).toMatchObject({
        status: "running",
        reserved: 1,
      });
      workspace = other;
      expect((await patch({ action: "terminate", id: cloudId })).statusCode).toBe(404);
      workspace = company;
      expect((await patch({ stop: true })).json<{ stopped: boolean }>().stopped).toBe(
        true,
      );
      expect((await read()).lab.find((r) => r.id === cloudId)).toMatchObject({
        status: "terminated",
        reserved: 0,
      });
      const requestId = crypto.randomUUID();
      await db.pool.query(
        "INSERT INTO commercial_usage_reservations(owner_id,request_id,state,created_at,units,charged_units,compute_company_id,compute_workload,compute_policy_version,compute_finished_at) VALUES($1,$2,'SETTLED',now(),1,1,$3,'workforce',3,now())",
        [a, requestId, company],
      );
      expect((await read()).localRuntime).toMatchObject({
        enabled: true,
        stopped: false,
        activeReservations: 0,
        history: [{ requestId, state: "SETTLED", units: 1 }],
      });
      workspace = other;
      expect((await read()).localRuntime.history).toEqual([]);
      expect((await patch({ localStop: true })).statusCode).toBe(200);
      workspace = company;
      expect((await read()).localRuntime.stopped).toBe(true);
      expect((await read()).localRuntime.history[0]?.requestId).toBe(requestId);
      user = b;
      expect((await read()).localRuntime.history).toEqual([]);
      expect((await read()).lab).toEqual([]);
      expect(await read()).toMatchObject({ version: 0, profiles: {}, stopped: false });
      expect(
        (
          await db.pool.query<{ count: string }>(
            "SELECT count(*) FROM compute_policy_events",
          )
        ).rows[0]?.count,
      ).toBe("5");
    } finally {
      await app.close();
      await db.pool.end();
    }
  },
);
