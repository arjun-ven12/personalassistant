import { z } from "zod";
import type { PostgresDatabase } from "../persistence/database.js";
import type { BillingProvider } from "./paddle.js";

const customer = z.string().regex(/^ctm_[a-z0-9]{26}$/);
const subscriptionPayload = z.object({
  id: z.string().regex(/^sub_[a-z0-9]{26}$/),
  customer_id: customer,
  status: z.enum(["active", "trialing", "past_due", "paused", "canceled"]),
});
const transactionPayload = z.object({
  id: z.string().regex(/^txn_[a-z0-9]{26}$/),
  customer_id: customer,
  status: z.literal("completed"),
});
const adjustmentPayload = z.object({
  id: z.string().regex(/^adj_[a-z0-9]{26}$/),
  transaction_id: z.string().regex(/^txn_[a-z0-9]{26}$/),
  action: z.enum([
    "refund",
    "credit",
    "chargeback",
    "chargeback_warning",
    "chargeback_reverse",
  ]),
  status: z.string(),
  type: z.enum(["full", "partial"]),
});

/** Sandbox lifecycle observer. Only server-bound entities can be updated. A receipt
 * alone does not grant credits or product access; fulfillment requires reconciliation. */
export class BillingEventService {
  constructor(
    private readonly database: PostgresDatabase,
    private readonly provider: BillingProvider,
  ) {}
  async accept(raw: Buffer, signature: string) {
    const event = this.provider.verifyEvent(raw, signature);
    return this.database.transaction(`commercial-event:${event.event_id}`, async () => {
      const inserted = await this.database.pool.query(
        "INSERT INTO commercial_billing_events(provider,event_id,occurred_at) VALUES('paddle_sandbox',$1,$2) ON CONFLICT DO NOTHING",
        [event.event_id, event.occurred_at],
      );
      if (inserted.rowCount !== 1) return { duplicate: true };
      if (
        [
          "subscription.created",
          "subscription.updated",
          "subscription.activated",
          "subscription.canceled",
          "subscription.past_due",
          "subscription.paused",
          "subscription.resumed",
          "subscription.trialing",
        ].includes(event.event_type)
      ) {
        const data = subscriptionPayload.parse(event.data);
        // Never bind a new subscription from caller-controlled custom_data. An explicit
        // server-owned subscription binding must exist before lifecycle updates.
        await this.database.pool.query(
          "UPDATE commercial_paddle_bindings SET subscription_status=$3,subscription_event_at=$4 WHERE customer_id=$1 AND subscription_id=$2 AND (subscription_event_at IS NULL OR subscription_event_at<$4)",
          [data.customer_id, data.id, data.status, event.occurred_at],
        );
      }
      if (event.event_type === "transaction.completed") {
        const data = transactionPayload.parse(event.data);
        await this.database.pool.query(
          "UPDATE commercial_paddle_checkouts AS c SET state='PAID',event_at=$3 FROM commercial_paddle_bindings AS b WHERE c.owner_id=b.owner_id AND b.customer_id=$1 AND c.transaction_id=$2 AND c.state IN ('CREATED','PAID') AND (c.event_at IS NULL OR c.event_at<$3)",
          [data.customer_id, data.id, event.occurred_at],
        );
      }
      if (
        event.event_type === "adjustment.updated" ||
        event.event_type === "adjustment.created"
      ) {
        const data = adjustmentPayload.parse(event.data);
        if (
          data.action === "refund" &&
          data.status === "approved" &&
          data.type === "full"
        )
          await this.database.pool.query(
            "UPDATE commercial_paddle_checkouts SET state='REFUNDED',event_at=$2 WHERE transaction_id=$1 AND state IN ('CREATED','PAID') AND (event_at IS NULL OR event_at<$2)",
            [data.transaction_id, event.occurred_at],
          );
      }
      return { duplicate: false };
    });
  }
}
