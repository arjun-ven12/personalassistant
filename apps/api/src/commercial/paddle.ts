import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const paddleId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[a-z0-9]{26}$`));
const skuSchema = z.enum(["PRO_MONTHLY", "PRO_ANNUAL", "USAGE_PACK"]);
export type BillingSku = z.infer<typeof skuSchema>;
const billingEventSchema = z
  .object({
    event_id: paddleId("evt"),
    event_type: z.string().min(1).max(100),
    occurred_at: z.iso.datetime({ offset: true }),
    data: z.object({ id: z.string().min(1).max(100) }).passthrough(),
  })
  .passthrough();
export type BillingEvent = z.infer<typeof billingEventSchema>;
export interface BillingProvider {
  readonly provider: "PADDLE" | "POLAR";
  verifyCustomer(customerId: string, expectedEmail: string): Promise<void>;
  createCheckout(
    sku: BillingSku,
    customerId: string,
  ): Promise<{ transactionId: string; checkoutUrl: string }>;
  getCheckout(
    transactionId: string,
    customerId: string,
  ): Promise<{ transactionId: string; checkoutUrl: string }>;
  customerPortal(customerId: string): Promise<string>;
  verifyEvent(raw: Buffer, signature: string, now?: Date): BillingEvent;
}
export class PaddleSandboxProvider implements BillingProvider {
  readonly provider = "PADDLE" as const;
  private readonly catalog: Partial<Record<BillingSku, string>>;
  private readonly trustedCheckoutOrigin: string;
  constructor(
    private readonly apiKey: string,
    private readonly signingSecret: string,
    priceIds: Partial<Record<BillingSku, string>>,
    checkoutOrigin: string,
    private readonly transport: typeof fetch = fetch,
  ) {
    if (!apiKey || !signingSecret)
      throw new Error("PADDLE_SANDBOX_CONFIGURATION_REQUIRED");
    this.catalog = z.partialRecord(skuSchema, paddleId("pri")).parse(priceIds);
    const url = new URL(checkoutOrigin);
    if (
      url.protocol !== "https:" ||
      url.origin !== checkoutOrigin ||
      url.username ||
      url.password
    )
      throw new Error("PADDLE_CHECKOUT_ORIGIN_INVALID");
    this.trustedCheckoutOrigin = url.origin;
  }
  private async request(path: string, body?: unknown) {
    const response = await this.transport(`https://sandbox-api.paddle.com${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "Paddle-Version": "1",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error("PADDLE_SANDBOX_REQUEST_FAILED");
    return z.object({ data: z.unknown() }).parse(await response.json()).data;
  }
  async createCheckout(sku: BillingSku, customerId: string) {
    const priceId = this.catalog[skuSchema.parse(sku)];
    if (!priceId) throw new Error("PADDLE_SKU_UNCONFIGURED");
    const id = paddleId("ctm").parse(customerId);
    const data = await this.request("/transactions", {
      items: [{ price_id: priceId, quantity: 1 }],
      customer_id: id,
      collection_mode: "automatic",
    });
    return this.checkout(data, id);
  }
  async getCheckout(transactionId: string, customerId: string) {
    const id = paddleId("txn").parse(transactionId);
    const result = this.checkout(
      await this.request(`/transactions/${id}`),
      paddleId("ctm").parse(customerId),
    );
    if (result.transactionId !== id) throw new Error("PADDLE_TRANSACTION_MISMATCH");
    return result;
  }
  private checkout(raw: unknown, customerId: string) {
    const data = z
      .object({
        id: paddleId("txn"),
        customer_id: paddleId("ctm"),
        checkout: z.object({ url: z.url() }),
        status: z.enum(["draft", "ready"]),
      })
      .parse(raw);
    const checkout = new URL(data.checkout.url);
    if (
      data.customer_id !== customerId ||
      checkout.origin !== this.trustedCheckoutOrigin ||
      checkout.username ||
      checkout.password
    )
      throw new Error("PADDLE_CHECKOUT_ORIGIN_INVALID");
    return { transactionId: data.id, checkoutUrl: checkout.href };
  }
  async verifyCustomer(customerId: string, expectedEmail: string) {
    const id = paddleId("ctm").parse(customerId);
    const data = z
      .object({ id: paddleId("ctm"), email: z.email(), status: z.literal("active") })
      .parse(await this.request(`/customers/${id}`));
    if (data.id !== id || data.email.toLowerCase() !== expectedEmail.toLowerCase())
      throw new Error("BILLING_CUSTOMER_MISMATCH");
  }
  async customerPortal(customerId: string) {
    const id = paddleId("ctm").parse(customerId);
    const data = z
      .object({
        customer_id: paddleId("ctm"),
        urls: z.object({ general: z.object({ overview: z.url() }) }),
      })
      .parse(await this.request(`/customers/${id}/portal-sessions`, {}));
    const portal = new URL(data.urls.general.overview);
    if (
      data.customer_id !== id ||
      portal.protocol !== "https:" ||
      !["sandbox-customer-portal.paddle.com", "customer-portal.paddle.com"].includes(
        portal.hostname,
      ) ||
      portal.username ||
      portal.password
    )
      throw new Error("PADDLE_PORTAL_INVALID");
    return portal.href;
  }
  verifyEvent(raw: Buffer, signature: string, now = new Date()) {
    if (raw.length > 1_000_000 || signature.length > 2048)
      throw new Error("PADDLE_SIGNATURE_INVALID");
    const parts = signature.split(";").map((part) => part.trim());
    const timestamps = parts.filter((part) => /^ts=\d{1,12}$/.test(part));
    const signatures = parts.filter((part) => /^h1=[a-f0-9]{64}$/i.test(part));
    if (timestamps.length !== 1 || signatures.length < 1)
      throw new Error("PADDLE_SIGNATURE_INVALID");
    const timestamp = timestamps[0]!.slice(3);
    if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > 5)
      throw new Error("PADDLE_SIGNATURE_EXPIRED");
    const digest = createHmac("sha256", this.signingSecret)
      .update(`${timestamp}:`)
      .update(raw)
      .digest();
    if (
      !signatures.some((part) =>
        timingSafeEqual(digest, Buffer.from(part.slice(3), "hex")),
      )
    )
      throw new Error("PADDLE_SIGNATURE_INVALID");
    return billingEventSchema.parse(JSON.parse(raw.toString("utf8")));
  }
}
