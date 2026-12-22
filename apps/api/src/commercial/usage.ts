import { ProductAccountSchema } from "@alexa-control/shared";
import { z } from "zod";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";
import { CommercialPlanStore } from "./plans.js";
import { resolveProductEntitlements } from "./entitlements.js";

const safeUnits = z.number().int().min(1).max(1_000_000_000);
const allocationSchema = z
  .array(z.object({ grantId: z.uuid(), units: safeUnits }).strict())
  .max(1000);
const reservationSchema = z
  .object({
    ownerId: z.uuid(),
    requestId: z.uuid(),
    units: safeUnits,
    state: z.enum(["RESERVED", "SETTLED", "CANCELLED"]),
    chargedUnits: z.number().int().nonnegative().nullable(),
    allocations: allocationSchema,
  })
  .strict();
const grantSchema = z
  .object({
    ownerId: z.uuid(),
    sourceKey: z.string().min(1).max(200),
    units: safeUnits,
    expiresAt: z.iso.datetime().nullable(),
  })
  .strict();
const denial = (message: string) =>
  new ApiSecurityError(409, "COMMERCIAL_USAGE_DENIED", message);

/** Server-owned accounting. All balance-changing operations serialize per account.
 * Credits are product units; callers must calculate operation units at a reviewed boundary. */
export class CommercialUsageService {
  constructor(private readonly database: PostgresDatabase) {}
  private async account(ownerId: string) {
    const result = await this.database.pool.query<{ record: unknown }>(
      "SELECT record FROM commercial_accounts WHERE owner_id=$1 FOR UPDATE",
      [ownerId],
    );
    const record = ProductAccountSchema.safeParse(result.rows[0]?.record);
    if (!record.success || record.data.ownerId !== ownerId)
      throw denial("Commercial account is unavailable.");
    return record.data;
  }
  async grant(input: z.infer<typeof grantSchema>) {
    const grant = grantSchema.parse(input);
    return this.database.transaction(`commercial:${grant.ownerId}`, async () => {
      await this.account(grant.ownerId);
      const inserted = await this.database.pool.query(
        "INSERT INTO commercial_usage_grants(id,owner_id,source_key,units,remaining,expires_at) VALUES($1,$2,$3,$4,$4,$5) ON CONFLICT(owner_id,source_key) DO NOTHING RETURNING id",
        [
          crypto.randomUUID(),
          grant.ownerId,
          grant.sourceKey,
          grant.units,
          grant.expiresAt,
        ],
      );
      if (inserted.rowCount === 1) return;
      const prior = await this.database.pool.query<{
        units: string;
        expires_at: Date | null;
      }>(
        "SELECT units,expires_at FROM commercial_usage_grants WHERE owner_id=$1 AND source_key=$2",
        [grant.ownerId, grant.sourceKey],
      );
      const row = prior.rows[0];
      if (
        !row ||
        Number(row.units) !== grant.units ||
        (row.expires_at?.toISOString() ?? null) !==
          (grant.expiresAt ? new Date(grant.expiresAt).toISOString() : null)
      )
        throw denial("Grant identity was already used with different values.");
    });
  }
  private async reservation(ownerId: string, requestId: string) {
    const result = await this.database.pool.query<{
      owner_id: string;
      request_id: string;
      units: string;
      charged_units: string | null;
      state: string;
      allocations: unknown;
    }>(
      "SELECT owner_id,request_id,units,charged_units,state,allocations FROM commercial_usage_reservations WHERE owner_id=$1 AND request_id=$2",
      [ownerId, requestId],
    );
    const row = result.rows[0];
    return row
      ? reservationSchema.parse({
          ownerId: row.owner_id,
          requestId: row.request_id,
          units: Number(row.units),
          chargedUnits: row.charged_units === null ? null : Number(row.charged_units),
          state: row.state,
          allocations: row.allocations,
        })
      : undefined;
  }
  async reserve(ownerId: string, requestId: string, units: number) {
    z.uuid().parse(ownerId);
    z.uuid().parse(requestId);
    safeUnits.parse(units);
    return this.database.transaction(`commercial:${ownerId}`, async () => {
      const account = await this.account(ownerId);
      const plan = (await new CommercialPlanStore(this.database).list()).find(
        (item) => item.plan === account.plan,
      );
      const entitlements = resolveProductEntitlements(account, plan);
      if (!entitlements) throw denial("Commercial entitlement is unavailable.");
      if (
        account.state !== "ACTIVE" ||
        (account.validUntil && Date.parse(account.validUntil) <= Date.now())
      )
        throw denial("Commercial account is inactive.");
      const existing = await this.reservation(ownerId, requestId);
      if (existing) {
        if (existing.units !== units || existing.state !== "RESERVED")
          throw denial("Reservation identity is unavailable.");
        return existing;
      }
      const usage = await this.database.pool.query<{ daily: string; monthly: string }>(
        `SELECT coalesce(sum(CASE WHEN created_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN coalesce(charged_units,units) ELSE 0 END),0)::text daily, coalesce(sum(coalesce(charged_units,units)),0)::text monthly FROM commercial_usage_reservations WHERE owner_id=$1 AND state != 'CANCELLED' AND created_at >= date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
        [ownerId],
      );
      const row = usage.rows[0];
      if (
        !row ||
        Number(row.daily) + units > entitlements.limits.dailyUnits ||
        Number(row.monthly) + units > entitlements.limits.monthlyUnits
      )
        throw denial("Configured usage allowance reached.");
      const grants = await this.database.pool.query<{ id: string; remaining: string }>(
        "SELECT id,remaining FROM commercial_usage_grants WHERE owner_id=$1 AND remaining>0 AND (expires_at IS NULL OR expires_at>now()) ORDER BY expires_at NULLS LAST,created_at,id LIMIT 1000 FOR UPDATE",
        [ownerId],
      );
      let outstanding = units;
      const allocations = [];
      for (const grant of grants.rows) {
        const take = Math.min(outstanding, safeUnits.parse(Number(grant.remaining)));
        if (!take) break;
        allocations.push({ grantId: grant.id, units: take });
        outstanding -= take;
      }
      if (outstanding > 0) throw denial("Insufficient available credits.");
      for (const grant of allocations)
        await this.database.pool.query(
          "UPDATE commercial_usage_grants SET remaining=remaining-$3 WHERE owner_id=$1 AND id=$2",
          [ownerId, grant.grantId, grant.units],
        );
      await this.database.pool.query(
        "INSERT INTO commercial_usage_reservations(owner_id,request_id,units,state,allocations) VALUES($1,$2,$3,'RESERVED',$4)",
        [ownerId, requestId, units, JSON.stringify(allocations)],
      );
      return reservationSchema.parse({
        ownerId,
        requestId,
        units,
        state: "RESERVED",
        chargedUnits: null,
        allocations,
      });
    });
  }
  async settle(ownerId: string, requestId: string, charge: number, cancel = false) {
    z.uuid().parse(ownerId);
    z.uuid().parse(requestId);
    z.number().int().nonnegative().max(1_000_000_000).parse(charge);
    if (cancel && charge !== 0) throw denial("Cancellation cannot charge credits.");
    const state = cancel ? "CANCELLED" : "SETTLED";
    return this.database.transaction(`commercial:${ownerId}`, async () => {
      await this.account(ownerId);
      const reservation = await this.reservation(ownerId, requestId);
      if (
        !reservation ||
        charge > reservation.units ||
        reservation.allocations.reduce((sum, item) => sum + item.units, 0) !==
          reservation.units
      )
        throw denial("Invalid reservation settlement.");
      if (reservation.state !== "RESERVED") {
        if (reservation.state === state && reservation.chargedUnits === charge)
          return reservation;
        throw denial("Reservation already finalized.");
      }
      let consumed = charge;
      for (const allocation of reservation.allocations) {
        const used = Math.min(consumed, allocation.units);
        consumed -= used;
        const result = await this.database.pool.query(
          "UPDATE commercial_usage_grants SET remaining=remaining+$3 WHERE owner_id=$1 AND id=$2",
          [ownerId, allocation.grantId, allocation.units - used],
        );
        if (result.rowCount !== 1) throw denial("Reservation grant is unavailable.");
      }
      await this.database.pool.query(
        "UPDATE commercial_usage_reservations SET state=$3,charged_units=$4 WHERE owner_id=$1 AND request_id=$2",
        [ownerId, requestId, state, charge],
      );
      return reservationSchema.parse({ ...reservation, state, chargedUnits: charge });
    });
  }
}
