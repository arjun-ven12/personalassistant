import {
  ProductPlanConfigurationSchema,
  type ProductPlanConfiguration,
} from "@alexa-control/shared";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";

export class CommercialPlanStore {
  constructor(private readonly database: PostgresDatabase) {}
  // Explicit opt-in for the public launch. Initialise an empty catalogue once.
  // Never replace an administrator's configuration or re-enable a disabled plan.
  async initialiseNoChargeCatalogue() {
    await this.database.transaction("commercial-no-charge-catalogue", async () => {
      if ((await this.list()).length !== 0) return;
      for (const plan of ["FREE", "PRO"] as const) {
        const pro = plan === "PRO";
        await this.save({
          plan,
          version: 0,
          enabled: true,
          monthlyPriceId: null,
          annualPriceId: null,
          usagePriceId: null,
          entitlements: {
            features: ["workspace", "agents", "automation"],
            models: [],
            integrations: [],
            limits: {
              dailyUnits: 0,
              monthlyUnits: 0,
              agentConcurrency: pro ? 2 : 1,
              workflowSteps: pro ? 16 : 8,
              automationRunsPerDay: pro ? 10 : 3,
              storageBytes: 1048576,
              projects: pro ? 3 : 1,
              priority: 0,
            },
          },
        });
      }
    });
  }

  async list() {
    const result = await this.database.pool.query<{
      plan: string;
      version: number;
      record: unknown;
    }>("SELECT plan,version,record FROM commercial_plan_configurations ORDER BY plan");
    return result.rows.map((row) => {
      const parsed = ProductPlanConfigurationSchema.parse(row.record);
      if (parsed.plan !== row.plan || parsed.version !== row.version)
        throw new Error("COMMERCIAL_PLAN_STATE_INCONSISTENT");
      return parsed;
    });
  }
  async save(input: ProductPlanConfiguration) {
    const record = ProductPlanConfigurationSchema.parse({
      ...input,
      version: input.version + 1,
    });
    const result =
      input.version === 0
        ? await this.database.pool.query(
            "INSERT INTO commercial_plan_configurations(plan,version,record) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            [record.plan, record.version, record],
          )
        : await this.database.pool.query(
            "UPDATE commercial_plan_configurations SET version=$3,record=$4,updated_at=now() WHERE plan=$1 AND version=$2",
            [input.plan, input.version, record.version, record],
          );
    if (result.rowCount !== 1)
      throw new ApiSecurityError(
        409,
        "COMMERCIAL_PLAN_VERSION_CONFLICT",
        "Plan changed; reload before saving.",
      );
    return record;
  }
}
