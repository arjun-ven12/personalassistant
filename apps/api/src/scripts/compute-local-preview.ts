/** Operator-only isolated compute preview. No .env loading, provider credentials,
 * billing client, native transport, public listener, or production database. */
import { z } from "zod";
import { buildApi } from "../app.js";
import { PostgresDatabase } from "../persistence/database.js";
import { PostgresIdentityStore } from "../identity/postgres-store.js";
import { PostgresAgentStore } from "../agents/postgres-store.js";
import { PostgresAgentOsStore } from "../agents/os-postgres-store.js";
import { PostgresTaskStore } from "../tasks/postgres-store.js";
import { PostgresIntentStore } from "../intent/postgres-store.js";
import { PostgresWorkflowStore } from "../workflows/postgres-store.js";
import { PostgresRepositoryStore } from "../repositories/postgres-store.js";
import { PostgresExecutiveStore } from "../executive/postgres-store.js";
import { PostgresGovernanceStore } from "../governance/postgres-store.js";
import { PostgresSecurityStateStore } from "../security-state/store.js";
import { BUILT_IN_TOOLS } from "../governance/defaults.js";
import { CommercialPlanStore } from "../commercial/plans.js";
import { DevelopmentLoopbackNetworkVerifier } from "../identity/network.js";

const settings = z
  .object({
    ATHENA_COMPUTE_DATABASE_URL: z.string().url(),
    ATHENA_COMPUTE_API_PORT: z.coerce
      .number()
      .int()
      .min(1024)
      .max(65535)
      .default(48962),
    ATHENA_COMPUTE_WEB_PORT: z.coerce.number().int().min(1024).max(65535).default(5173),
  })
  .safeParse(process.env);
if (!settings.success || process.env.NODE_ENV === "production")
  throw Error("Explicit local test database configuration required.");
const env = settings.data;
const url = new URL(env.ATHENA_COMPUTE_DATABASE_URL);
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/athena_compute_test" ||
  [...url.searchParams.keys()].some((key) => key !== "sslmode") ||
  (url.searchParams.has("sslmode") && url.searchParams.get("sslmode") !== "disable")
)
  throw Error("Only dedicated loopback athena_compute_test database is permitted.");
const db = new PostgresDatabase(url.toString(), { sslMode: "disable" });
let app: Awaited<ReturnType<typeof buildApi>> | undefined;
try {
  await db.ping();
  if (process.argv.includes("--migrate")) await db.migrate();
  if ((await db.status()).state !== "current")
    throw Error("Apply migrations to the isolated compute test database first.");
  const users = await db.pool.query<{ safe: boolean }>(
    "SELECT COALESCE(bool_and(account_kind='CUSTOMER' AND email LIKE '%@example.test'),true) AS safe FROM owners",
  );
  if (!users.rows[0]?.safe)
    throw Error("Preview refuses existing non-fixture accounts.");
  const plans = new CommercialPlanStore(db);
  const existing = await plans.list();
  for (const plan of ["FREE", "PRO"] as const) {
    if (existing.some((row) => row.plan === plan)) continue;
    await plans.save({
      plan,
      version: 0,
      enabled: true,
      monthlyPriceId: null,
      annualPriceId: null,
      usagePriceId: null,
      entitlements: {
        features: ["workspace", "agents", "automation"],
        models: ["customer-ollama/gemma3:4b"],
        integrations: [],
        limits: {
          dailyUnits: 20,
          monthlyUnits: 60,
          agentConcurrency: plan === "FREE" ? 1 : 2,
          workflowSteps: 8,
          automationRunsPerDay: 10,
          storageBytes: 1024 * 1024,
          projects: 1,
          priority: 0,
        },
      },
    });
  }
  const governance = new PostgresGovernanceStore(db.pool, BUILT_IN_TOOLS);
  await governance.initialise();
  app = await buildApi({
    corsOrigin: `http://127.0.0.1:${env.ATHENA_COMPUTE_WEB_PORT}`,
    privateNetworkRequired: true,
    networkVerifier: new DevelopmentLoopbackNetworkVerifier(),
    allowedHosts: ["127.0.0.1"],
    nodeEnvironment: "development",
    logger: false,
    allowOwnerBootstrap: false,
    database: db,
    commercialPreviewPro: true,
    commercialSignupEnabled: true,
    customerLocalInference: true,
    computeLocalPreviewOnly: true,
    durableSchedulerEnabled: false,
    readOnlyExecutionEnabled: false,
    identityStore: new PostgresIdentityStore(db.pool),
    governanceStore: governance,
    securityStateStore: new PostgresSecurityStateStore(db.pool),
    agentStore: new PostgresAgentStore(db.pool),
    agentOsStore: new PostgresAgentOsStore(db.pool),
    taskStore: new PostgresTaskStore(db.pool),
    intentStore: new PostgresIntentStore(db.pool),
    workflowStore: new PostgresWorkflowStore(db.pool),
    repositoryStore: new PostgresRepositoryStore(db.pool),
    executiveStore: new PostgresExecutiveStore(db.pool),
  });
  await app.listen({ host: "127.0.0.1", port: env.ATHENA_COMPUTE_API_PORT });
  console.log(
    `Isolated compute preview: http://127.0.0.1:${env.ATHENA_COMPUTE_API_PORT}`,
  );
  const close = async () => {
    await app?.close();
    await db.close();
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
} catch {
  await app?.close().catch(() => undefined);
  await db.close().catch(() => undefined);
  console.error(
    "Compute preview unavailable. Check isolated database, migrations, and loopback listener permissions.",
  );
  process.exitCode = 1;
}
