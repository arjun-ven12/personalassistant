import {
  ProductAccountSchema,
  ProductEntitlementsSchema,
  RegisterRequestSchema,
  UserSchema,
  type RegisterRequest,
} from "@alexa-control/shared";
import { z } from "zod";
import type { PostgresDatabase } from "../persistence/database.js";
import { hashPassword } from "../identity/crypto.js";
import { ApiSecurityError } from "../identity/errors.js";
import { PostgresIdentityStore } from "../identity/postgres-store.js";
import { CommercialPlanStore } from "./plans.js";

const emptyEntitlements = ProductEntitlementsSchema.parse({
  features: [],
  models: [],
  integrations: [],
  limits: {
    dailyUnits: 0,
    monthlyUnits: 0,
    agentConcurrency: 0,
    workflowSteps: 0,
    automationRunsPerDay: 0,
    storageBytes: 0,
    projects: 0,
    priority: 0,
  },
});

/** Customer enrollment never uses the private owner bootstrap. The durable
 * identity marker and account record commit together before login is possible. */
export class CommercialEnrollmentService {
  constructor(private readonly database: PostgresDatabase) {}
  async register(
    input: RegisterRequest,
    audit: { ipAddress: string; requestId: string },
  ) {
    const registration = RegisterRequestSchema.parse(input);
    const passwordHash = await hashPassword(registration.password);
    const timestamp = new Date().toISOString();
    const user = UserSchema.parse({
      id: crypto.randomUUID(),
      email: registration.email,
      displayName: registration.displayName,
      passwordHash,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastLoginAt: null,
      accountStatus: "ACTIVE",
    });
    try {
      await this.database.transaction(
        `commercial-enrollment:${user.email}`,
        async () => {
          const plan = (await new CommercialPlanStore(this.database).list()).find(
            (item) => item.plan === "FREE" && item.enabled,
          );
          const account = ProductAccountSchema.parse({
            ownerId: user.id,
            plan: "FREE",
            state: "ACTIVE",
            validUntil: null,
            configuration: plan?.entitlements ?? emptyEntitlements,
          });
          await this.database.pool.query(
            "INSERT INTO owners(id,email,password_hash,record,created_at,updated_at,account_kind) VALUES($1,$2,$3,$4,$5,$5,'CUSTOMER')",
            [user.id, user.email, user.passwordHash, user, timestamp],
          );
          await this.database.pool.query(
            "INSERT INTO commercial_accounts(owner_id,record) VALUES($1,$2)",
            [user.id, account],
          );
          await new PostgresIdentityStore(this.database.pool).appendAudit({
            eventType: "CUSTOMER_REGISTERED",
            userId: user.id,
            ipAddress: audit.ipAddress,
            requestId: audit.requestId,
            outcome: "SUCCESS",
            reason: "Customer account registered.",
          });
          const allowance = z
            .number()
            .int()
            .min(0)
            .max(1_000_000_000)
            .parse(account.configuration.limits.monthlyUnits);
          if (allowance > 0) {
            const date = new Date(timestamp);
            const month = date.toISOString().slice(0, 7);
            const expiry = new Date(
              Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
            ).toISOString();
            await this.database.pool.query(
              "INSERT INTO commercial_usage_grants(id,owner_id,source_key,units,remaining,expires_at) VALUES($1,$2,$3,$4,$4,$5)",
              [crypto.randomUUID(), user.id, `signup:FREE:${month}`, allowance, expiry],
            );
          }
        },
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      )
        throw new ApiSecurityError(
          409,
          "ACCOUNT_REGISTRATION_UNAVAILABLE",
          "Account could not be created. Try signing in.",
        );
      throw error;
    }
    return user.id;
  }
}
