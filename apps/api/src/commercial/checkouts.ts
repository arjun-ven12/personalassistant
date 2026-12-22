import { ProductAccountSchema } from "@alexa-control/shared";
import { z } from "zod";
import type { PostgresDatabase } from "../persistence/database.js";
import { CommercialPlanStore } from "./plans.js";
import { PaddleSandboxProvider, type BillingSku } from "./paddle.js";
import { ApiSecurityError } from "../identity/errors.js";

const deny = (message: string) =>
  new ApiSecurityError(409, "SANDBOX_BILLING_UNAVAILABLE", message);
export class SandboxCheckoutService {
  constructor(
    private readonly database: PostgresDatabase,
    private readonly config: {
      apiKey: string;
      signingSecret: string;
      checkoutOrigin: string;
    },
  ) {}
  private async binding(ownerId: string) {
    const result = await this.database.pool.query<{
      record: unknown;
      customer_id: string;
    }>(
      "SELECT a.record,b.customer_id FROM commercial_accounts a JOIN commercial_paddle_bindings b USING(owner_id) WHERE a.owner_id=$1",
      [ownerId],
    );
    const row = result.rows[0];
    const account = ProductAccountSchema.safeParse(row?.record);
    if (
      !row ||
      !account.success ||
      account.data.ownerId !== ownerId ||
      account.data.plan === "BUSINESS" ||
      account.data.state !== "ACTIVE" ||
      (account.data.validUntil && Date.parse(account.data.validUntil) <= Date.now())
    )
      return undefined;
    return z
      .string()
      .regex(/^ctm_[a-z0-9]{26}$/)
      .parse(row.customer_id);
  }
  private async catalog() {
    const plan = (await new CommercialPlanStore(this.database).list()).find(
      (item) => item.plan === "PRO" && item.enabled,
    );
    const catalog: Partial<Record<BillingSku, string>> = {};
    if (plan?.monthlyPriceId) catalog.PRO_MONTHLY = plan.monthlyPriceId;
    if (plan?.annualPriceId) catalog.PRO_ANNUAL = plan.annualPriceId;
    if (plan?.usagePriceId) catalog.USAGE_PACK = plan.usagePriceId;
    return catalog;
  }
  async options(ownerId: string) {
    return (await this.binding(ownerId)) ? Object.keys(await this.catalog()) : [];
  }
  private provider(catalog: Partial<Record<BillingSku, string>>) {
    return new PaddleSandboxProvider(
      this.config.apiKey,
      this.config.signingSecret,
      catalog,
      this.config.checkoutOrigin,
    );
  }
  async portal(ownerId: string) {
    const customerId = await this.binding(ownerId);
    if (!customerId) throw deny("Sandbox customer is not bound to this account.");
    return this.provider({}).customerPortal(customerId);
  }
  async start(ownerId: string, sku: BillingSku, requestId: string) {
    const customerId = await this.binding(ownerId);
    const catalog = await this.catalog();
    if (!customerId || !catalog[sku])
      throw deny("Sandbox checkout is unavailable for this account or selection.");
    const provider = this.provider(catalog);
    const claim = await this.database.transaction(
      `commercial-checkout:${ownerId}`,
      async () => {
        const current = await this.database.pool.query<{
          sku: string;
          state: string;
          transaction_id: string | null;
        }>(
          "SELECT sku,state,transaction_id FROM commercial_paddle_checkouts WHERE owner_id=$1 AND request_id=$2",
          [ownerId, requestId],
        );
        const row = current.rows[0];
        if (row) {
          if (row.sku !== sku || row.state !== "CREATED" || !row.transaction_id)
            throw deny(
              "Checkout is already pending, finalized, or requires reconciliation.",
            );
          return row.transaction_id;
        }
        const unresolved = await this.database.pool.query<{
          state: string;
          transaction_id: string | null;
        }>(
          "SELECT state,transaction_id FROM commercial_paddle_checkouts WHERE owner_id=$1 AND sku=$2 AND state IN ('PENDING','UNKNOWN','CREATED') ORDER BY created_at DESC LIMIT 1",
          [ownerId, sku],
        );
        const prior = unresolved.rows[0];
        if (prior) {
          if (prior.state === "CREATED" && prior.transaction_id)
            return prior.transaction_id;
          throw deny(
            "An unresolved sandbox checkout already exists. Reconcile it before creating another.",
          );
        }
        await this.database.pool.query(
          "INSERT INTO commercial_paddle_checkouts(owner_id,request_id,sku,state) VALUES($1,$2,$3,'PENDING')",
          [ownerId, requestId, sku],
        );
        return null;
      },
    );
    if (claim) return provider.getCheckout(claim, customerId);
    try {
      const checkout = await provider.createCheckout(sku, customerId);
      const updated = await this.database.pool.query(
        "UPDATE commercial_paddle_checkouts SET state='CREATED',transaction_id=$3 WHERE owner_id=$1 AND request_id=$2 AND state='PENDING'",
        [ownerId, requestId, checkout.transactionId],
      );
      if (updated.rowCount !== 1) throw deny("Checkout reconciliation is required.");
      return checkout;
    } catch {
      await this.database.pool.query(
        "UPDATE commercial_paddle_checkouts SET state='UNKNOWN' WHERE owner_id=$1 AND request_id=$2 AND state='PENDING'",
        [ownerId, requestId],
      );
      throw deny(
        "Sandbox checkout outcome is uncertain. Reconcile the existing request before retrying.",
      );
    }
  }
}
