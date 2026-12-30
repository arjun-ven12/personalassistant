import {
  CommercialStatusSchema,
  CommercialSignupStatusSchema,
  SandboxBillingBindingRequestSchema,
  PaymentCustomerBindingSchema,
  RegisterRequestSchema,
  AuthSuccessResponseSchema,
  type ProductAccount,
  type ProductPlanConfiguration,
  ProductAccountSchema,
  ProductPlanConfigurationSchema,
  OnboardingUpdateSchema,
  PreviewPlanChangeSchema,
  CommercialAccountConfigurationSchema,
  BusinessEnquiryRequestSchema,
  SandboxCheckoutRequestSchema,
  SandboxCheckoutResponseSchema,
} from "@alexa-control/shared";
import type { FastifyInstance } from "fastify";
import type { ApiRouteContext } from "./context.js";
import {
  MemoryOnboardingStore,
  OnboardingService,
  PostgresOnboardingStore,
} from "../commercial/onboarding.js";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";
import { CommercialPlanStore } from "../commercial/plans.js";
import { BillingEventService } from "../commercial/billing-events.js";
import { PaddleSandboxProvider } from "../commercial/paddle.js";
import { z } from "zod";
import { SandboxCheckoutService } from "../commercial/checkouts.js";
import { CommercialAccountStore } from "../commercial/accounts.js";
import { PostgresIdentityStore } from "../identity/postgres-store.js";
import { CommercialEnrollmentService } from "../commercial/enrollment.js";
import { CommercialAccessBoundary } from "../commercial/access-boundary.js";
import { resolveProductEntitlements } from "../commercial/entitlements.js";

export const registerCommercialRoutes = (
  app: FastifyInstance,
  context: ApiRouteContext,
  database: PostgresDatabase | undefined,
  production: boolean,
  adminOwnerId?: string,
  sandbox?: { apiKey: string; signingSecret: string; checkoutOrigin: string },
  signupEnabled = false,
  previewPro = false,
  fixtureAccountsOnly = false,
  noChargePro = false,
) => {
  // Hosted self-service never enables local engineering, compute or sandbox billing.
  const allowSwitch = !sandbox && (noChargePro || (previewPro && !production));
  const service = database
    ? new OnboardingService(new PostgresOnboardingStore(database))
    : production
      ? null
      : new OnboardingService(new MemoryOnboardingStore());
  const available = () => {
    if (!service)
      throw new ApiSecurityError(
        503,
        "ONBOARDING_STORAGE_UNAVAILABLE",
        "Onboarding storage is unavailable.",
      );
    return service;
  };
  const enrollment =
    signupEnabled &&
    database &&
    context.identity.store instanceof PostgresIdentityStore &&
    context.identity.store.usesPool(database.pool)
      ? new CommercialEnrollmentService(database)
      : undefined;
  app.get("/api/commercial/signup-status", () =>
    CommercialSignupStatusSchema.parse({ enabled: Boolean(enrollment) }),
  );
  app.post(
    "/api/commercial/register",
    {
      preHandler: [context.security.requireTrustedOrigin],
      config: { rateLimit: { max: 3, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      if (!enrollment)
        throw new ApiSecurityError(
          503,
          "CUSTOMER_SIGNUP_DISABLED",
          "Customer signup is currently unavailable.",
        );
      const input = RegisterRequestSchema.parse(request.body);
      if (fixtureAccountsOnly && !input.email.toLowerCase().endsWith("@example.test"))
        throw new ApiSecurityError(
          400,
          "PREVIEW_ACCOUNT_REQUIRED",
          "Use a synthetic @example.test account in the isolated preview.",
        );
      const ownerId = await enrollment.register(input, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      const metadata = {
        ipAddress: request.ip,
        userAgent: request.headers["user-agent"]?.slice(0, 500) ?? "unknown",
      };
      const result = await context.identity.login(
        { email: input.email, password: input.password },
        metadata,
      );
      if (result.user.id !== ownerId)
        throw new ApiSecurityError(
          403,
          "ACCOUNT_AUTHORITY_UNKNOWN",
          "Account authority is unavailable.",
        );
      reply.setCookie(context.cookieName, result.token, {
        path: "/",
        httpOnly: true,
        sameSite: "strict",
        secure: context.secureCookies,
        maxAge: context.sessionTtlSeconds,
      });
      return AuthSuccessResponseSchema.parse({
        success: true,
        user: result.user,
        session: result.session,
      });
    },
  );
  const plans = database ? new CommercialPlanStore(database) : undefined;
  const accounts = database ? new CommercialAccountStore(database) : undefined;
  const canChangePlan = async (
    account: ProductAccount,
    catalog: ProductPlanConfiguration[],
  ) => {
    if (!database || !allowSwitch || account.state !== "ACTIVE" || account.validUntil ||
        account.plan === "BUSINESS" || account.featureOverrides.length ||
        (account.plan === "PRO" && account.source !== "PROMOTION") ||
        (account.plan === "FREE" && !["SUBSCRIPTION", "PROMOTION"].includes(account.source))) return false;
    const target = account.plan === "FREE" ? "PRO" : "FREE";
    if (!catalog.some(plan => plan.plan === target && plan.enabled)) return false;
    if (catalog.some(plan => plan.plan !== "BUSINESS" &&
        (plan.monthlyPriceId || plan.annualPriceId || plan.usagePriceId))) return false;
    const binding = await database.pool.query(
      "SELECT 1 FROM commercial_paddle_bindings WHERE owner_id=$1", [account.ownerId],
    );
    return binding.rowCount === 0;
  };
  const checkout =
    database && sandbox && !production
      ? new SandboxCheckoutService(database, sandbox)
      : undefined;
  if (database && sandbox && !production) {
    const provider = new PaddleSandboxProvider(
      sandbox.apiKey,
      sandbox.signingSecret,
      {},
      sandbox.checkoutOrigin,
    );
    const events = new BillingEventService(database, provider);
    void app.register((scope, _options, done) => {
      scope.removeContentTypeParser("application/json");
      scope.addContentTypeParser(
        "application/json",
        { parseAs: "buffer", bodyLimit: 1_000_000 },
        (_request, body, done) => done(null, body),
      );
      scope.post("/api/commercial/paddle/webhook", async (request) => {
        const signature = z
          .string()
          .max(2048)
          .safeParse(request.headers["paddle-signature"]);
        if (!signature.success || !Buffer.isBuffer(request.body))
          throw new ApiSecurityError(
            401,
            "PADDLE_SIGNATURE_INVALID",
            "Webhook authentication failed.",
          );
        try {
          provider.verifyEvent(request.body, signature.data);
        } catch {
          throw new ApiSecurityError(
            401,
            "PADDLE_SIGNATURE_INVALID",
            "Webhook authentication failed.",
          );
        }
        return events.accept(request.body, signature.data);
      });
      done();
    });
  }
  app.get(
    "/api/commercial/status",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const ownerId = context.security.getIdentity(request).user.id;
      const kind = database
        ? await new CommercialAccessBoundary(database).accountKind(ownerId)
        : "PRIVATE_OWNER";
      const adminAvailable = Boolean(
        database && kind === "PRIVATE_OWNER" && adminOwnerId === ownerId,
      );
      if (!database)
        return CommercialStatusSchema.parse({
          mode: "PRIVATE_WORKSPACE",
          role: "PRIVATE_OWNER",
          account: null,
          adminAvailable: false,
          checkoutAvailable: false,
          availableUnits: null,
          plans: [],
        });
      const result = await database.pool.query<{ record: unknown }>(
        "SELECT record FROM commercial_accounts WHERE owner_id=$1",
        [ownerId],
      );
      const account = result.rows[0]
        ? ProductAccountSchema.parse(result.rows[0].record)
        : null;
      if (
        (kind === "CUSTOMER") !== Boolean(account) ||
        (account && account.ownerId !== ownerId)
      )
        throw new ApiSecurityError(
          403,
          "COMMERCIAL_ACCOUNT_INVALID",
          "Commercial account unavailable.",
        );
      const balance = account
        ? await database.pool.query<{ balance: string }>(
            "SELECT coalesce(sum(remaining),0)::text balance FROM commercial_usage_grants WHERE owner_id=$1 AND (expires_at IS NULL OR expires_at>now())",
            [ownerId],
          )
        : null;
      const planRecords = account || adminAvailable ? await plans!.list() : [];
      const effectiveEntitlements = account
        ? resolveProductEntitlements(
            account,
            planRecords.find((item) => item.plan === account.plan),
          )
        : null;
      const sandboxSkus = checkout ? await checkout.options(ownerId) : [];
      return CommercialStatusSchema.parse({
        mode: account ? "COMMERCIAL_ACCOUNT" : "PRIVATE_WORKSPACE",
        previewPro: account ? await canChangePlan(account, planRecords) : false,
        engineeringEnabled: Boolean(
          context.commercialEngineering &&
          account?.plan === "PRO" &&
          effectiveEntitlements?.features.includes("engineering") &&
          effectiveEntitlements.features.includes("agents") &&
          effectiveEntitlements.features.includes("workspace") &&
          effectiveEntitlements.models.includes("customer-ollama/gemma3:4b"),
        ),
        role: account
          ? "CUSTOMER"
          : adminAvailable
            ? "COMMERCIAL_ADMIN"
            : "PRIVATE_OWNER",
        account,
        effectiveEntitlements,
        adminAvailable,
        checkoutAvailable: sandboxSkus.length > 0,
        sandboxProviderConfigured: Boolean(checkout),
        businessEnquiryAvailable: true,
        sandboxSkus,
        availableUnits: balance ? Number(balance.rows[0]?.balance) : null,
        plans: adminAvailable ? planRecords : [],
      });
    },
  );
  if (checkout) {
    const guards = [
      context.security.requireAuthentication,
      context.security.requireTrustedOrigin,
      context.security.requireCsrf,
      context.security.verifyTransportNetwork,
    ];
    app.post(
      "/api/commercial/sandbox/checkout",
      { preHandler: guards },
      async (request) => {
        const identity = context.security.getIdentity(request);
        const input = SandboxCheckoutRequestSchema.parse(request.body);
        await context.securityState.consumeGrant(identity, "commercial_checkout");
        const result = await checkout.start(
          identity.user.id,
          input.sku,
          input.requestId,
        );
        await context.identity.store.appendAudit({
          eventType: "COMMERCIAL_SANDBOX_CHECKOUT_CREATED",
          userId: identity.user.id,
          requestId: request.id,
          ipAddress: request.ip,
          outcome: "SUCCESS",
          reason: "Sandbox checkout prepared.",
        });
        return SandboxCheckoutResponseSchema.parse(result);
      },
    );
    app.post(
      "/api/commercial/sandbox/portal",
      { preHandler: guards },
      async (request) => {
        const identity = context.security.getIdentity(request);
        await context.securityState.consumeGrant(identity, "commercial_checkout");
        return { url: await checkout.portal(identity.user.id) };
      },
    );
  }
  const accountMutations = [
    context.security.requireAuthentication,
    context.security.requireTrustedOrigin,
    context.security.requireCsrf,
  ];
  const requireAdmin = (ownerId: string) => {
    if (!database || !accounts || ownerId !== adminOwnerId)
      throw new ApiSecurityError(
        403,
        "COMMERCIAL_ADMIN_REQUIRED",
        "Commercial administrator access is required.",
      );
    return accounts;
  };
  app.post(
    "/api/commercial/admin/billing-binding",
    { preHandler: [...accountMutations, context.security.verifyTransportNetwork] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      requireAdmin(identity.user.id);
      if (!database || !checkout || !sandbox || production)
        throw new ApiSecurityError(
          503,
          "SANDBOX_BILLING_UNAVAILABLE",
          "Configure a sandbox payment provider first.",
        );
      const input = SandboxBillingBindingRequestSchema.parse(request.body);
      const user = await context.identity.store.findUserById(input.ownerId);
      if (
        !user ||
        (await new CommercialAccessBoundary(database).accountKind(user.id)) !==
          "CUSTOMER"
      )
        throw new ApiSecurityError(
          404,
          "COMMERCIAL_ACCOUNT_UNAVAILABLE",
          "Registered customer account unavailable.",
        );
      await context.securityState.consumeGrant(identity, "commercial_configuration");
      const provider = new PaddleSandboxProvider(
        sandbox.apiKey,
        sandbox.signingSecret,
        {},
        sandbox.checkoutOrigin,
      );
      try {
        await provider.verifyCustomer(input.customerId, user.email);
      } catch {
        throw new ApiSecurityError(
          409,
          "BILLING_CUSTOMER_UNVERIFIED",
          "The sandbox customer could not be verified against the account.",
        );
      }
      return database.transaction(`commercial:${input.ownerId}`, async () => {
        const existing = await database.pool.query<{ customer_id: string }>(
          "SELECT customer_id FROM commercial_paddle_bindings WHERE owner_id=$1 FOR UPDATE",
          [input.ownerId],
        );
        if (
          existing.rows[0]?.customer_id &&
          existing.rows[0].customer_id !== input.customerId
        )
          throw new ApiSecurityError(
            409,
            "BILLING_BINDING_EXISTS",
            "Account already has a different billing customer.",
          );
        if (!existing.rows[0]) {
          const created = await database.pool.query(
            "INSERT INTO commercial_paddle_bindings(owner_id,customer_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [input.ownerId, input.customerId],
          );
          if (created.rowCount !== 1)
            throw new ApiSecurityError(
              409,
              "BILLING_BINDING_EXISTS",
              "The requested billing binding is unavailable.",
            );
        }
        await context.identity.store.appendAudit({
          eventType: "COMMERCIAL_CONFIGURATION_UPDATED",
          userId: identity.user.id,
          ipAddress: request.ip,
          requestId: request.id,
          outcome: "SUCCESS",
          reason: "Sandbox payment customer binding verified.",
        });
        return PaymentCustomerBindingSchema.parse(input);
      });
    },
  );
  app.get(
    "/api/commercial/admin/accounts",
    { preHandler: [context.security.requireAuthentication] },
    async (request) =>
      requireAdmin(context.security.getIdentity(request).user.id).list(),
  );
  app.patch(
    "/api/commercial/admin/accounts",
    { preHandler: [...accountMutations, context.security.verifyTransportNetwork] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      const store = requireAdmin(identity.user.id);
      const input = CommercialAccountConfigurationSchema.parse(request.body);
      return database!.transaction(`commercial:${input.account.ownerId}`, async () => {
        await context.securityState.consumeGrant(identity, "commercial_configuration");
        const result = await store.update(input);
        await context.identity.store.appendAudit({
          eventType: "COMMERCIAL_CONFIGURATION_UPDATED",
          userId: identity.user.id,
          ipAddress: request.ip,
          requestId: request.id,
          outcome: "SUCCESS",
          reason: "Registered commercial account configuration updated.",
        });
        return result;
      });
    },
  );
  app.get(
    "/api/commercial/admin/enquiries",
    { preHandler: [context.security.requireAuthentication] },
    async (request) =>
      requireAdmin(context.security.getIdentity(request).user.id).listEnquiries(),
  );
  app.post(
    "/api/commercial/business-enquiries",
    {
      preHandler: accountMutations,
      config: { rateLimit: { max: 5, timeWindow: "1 hour" } },
    },
    async (request) => {
      if (!database || !accounts)
        throw new ApiSecurityError(
          503,
          "BUSINESS_ENQUIRY_UNAVAILABLE",
          "Business enquiry storage is unavailable.",
        );
      const ownerId = context.security.getIdentity(request).user.id;
      const input = BusinessEnquiryRequestSchema.parse(request.body);
      return database.transaction(`commercial-enquiry:${ownerId}`, async () => {
        const receipt = await accounts.submitEnquiry(ownerId, input);
        await context.identity.store.appendAudit({
          eventType: "COMMERCIAL_BUSINESS_ENQUIRY_CREATED",
          userId: ownerId,
          ipAddress: request.ip,
          requestId: request.id,
          outcome: "SUCCESS",
          reason: "Business enquiry stored for administrative review.",
        });
        return receipt;
      });
    },
  );
  app.patch(
    "/api/commercial/admin/plans",
    {
      preHandler: [
        context.security.requireAuthentication,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
        context.security.verifyTransportNetwork,
      ],
    },
    async (request) => {
      const identity = context.security.getIdentity(request);
      if (!database || !plans || identity.user.id !== adminOwnerId)
        throw new ApiSecurityError(
          403,
          "COMMERCIAL_ADMIN_REQUIRED",
          "Commercial administrator access is required.",
        );
      const input = ProductPlanConfigurationSchema.parse(request.body);
      return database.transaction(`commercial-plan:${input.plan}`, async () => {
        await context.securityState.consumeGrant(identity, "commercial_configuration");
        const updated = await plans.save(input);
        await context.identity.store.appendAudit({
          eventType: "COMMERCIAL_CONFIGURATION_UPDATED",
          userId: identity.user.id,
          ipAddress: request.ip,
          requestId: request.id,
          outcome: "SUCCESS",
          reason: "Commercial plan configuration updated.",
        });
        return updated;
      });
    },
  );
  const selectPlan = async (
    ownerId: string,
    target: "FREE" | "PRO",
    current?: string,
  ) => {
    if (!database || !allowSwitch)
      throw new ApiSecurityError(
        403,
        "PLAN_SELECTION_DISABLED",
        "Plan changes are unavailable.",
      );
    const locked = await database.pool.query<{ record: unknown }>(
      `SELECT a.record FROM commercial_accounts a
       JOIN owners o ON a.owner_id=o.id
       WHERE a.owner_id=$1 AND o.account_kind='CUSTOMER'
       FOR UPDATE OF a`,
      [ownerId],
    );
    const account = ProductAccountSchema.safeParse(locked.rows[0]?.record);
    // Hold plan prices stable until the customer change and its audit commit.
    await database.pool.query("SELECT plan FROM commercial_plan_configurations WHERE plan IN ('FREE','PRO') ORDER BY plan FOR SHARE");
    const catalog = await new CommercialPlanStore(database).list();
    if (!account.success || account.data.ownerId !== ownerId || !(await canChangePlan(account.data, catalog)))
      throw new ApiSecurityError(
        403,
        "PLAN_CHANGE_DENIED",
        "Plan changes are unavailable for this account.",
      );
    if (current && current !== account.data.plan)
      throw new ApiSecurityError(
        409,
        "PLAN_CHANGED",
        "Your plan changed. Review the current plan.",
      );
    if (target === account.data.plan) return;
    const plan = catalog.find(
      (item) => item.plan === target && item.enabled,
    );
    if (!plan) throw new ApiSecurityError(403, "PLAN_INACTIVE", "Plan is unavailable.");
    const updated = ProductAccountSchema.parse({
      ...account.data,
      plan: plan.plan,
      configuration: plan.entitlements,
      source: "PROMOTION",
    });
    await database.pool.query(
      "UPDATE commercial_accounts SET record=$2, version=version+1, updated_at=now() WHERE owner_id=$1",
      [ownerId, updated],
    );
  };

  app.patch(
    "/api/commercial/preview-plan",
    {
      preHandler: [
        context.security.requireAuthentication,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
      ],
    },
    async (request) => {
      const ownerId = context.security.getIdentity(request).user.id;
      const input = PreviewPlanChangeSchema.parse(request.body);
      if (!database || !allowSwitch)
        throw new ApiSecurityError(
          403,
          "PLAN_SELECTION_DISABLED",
          "Plan changes are unavailable.",
        );
      return database.transaction(`commercial-onboarding:${ownerId}`, async () => {
        if (!(await available().get(ownerId)).preferences.completed)
          throw new ApiSecurityError(
            403,
            "PLAN_SELECTION_DISABLED",
            "Complete onboarding first.",
          );
        await selectPlan(ownerId, input.target, input.current);
        await context.identity.store.appendAudit({
          eventType: "COMMERCIAL_CONFIGURATION_UPDATED",
          userId: ownerId,
          ipAddress: request.ip,
          requestId: request.id,
          outcome: "SUCCESS",
          reason: "Customer changed their no-charge plan.",
        });
        return { plan: input.target };
      });
    },
  );

  app.get(
    "/api/commercial/onboarding",
    { preHandler: [context.security.requireAuthentication] },
    (request) => available().get(context.security.getIdentity(request).user.id),
  );
  app.patch(
    "/api/commercial/onboarding",
    {
      preHandler: [
        context.security.requireAuthentication,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
      ],
    },
    async (request) => {
      const ownerId = context.security.getIdentity(request).user.id;
      const input = OnboardingUpdateSchema.parse(request.body);
      const save = async () => {
        if (input.selectedPlan) {
          if (!input.preferences.completed)
            throw new ApiSecurityError(
              403,
              "PLAN_SELECTION_DISABLED",
              "Complete onboarding first.",
            );
          await selectPlan(ownerId, input.selectedPlan);
          await context.identity.store.appendAudit({
            eventType: "COMMERCIAL_CONFIGURATION_UPDATED",
            userId: ownerId,
            ipAddress: request.ip,
            requestId: request.id,
            outcome: "SUCCESS",
            reason: "Customer selected a no-charge plan during onboarding.",
          });
        }
        const result = await available().save(ownerId, {
          version: input.version,
          preferences: input.preferences,
        });
        await context.identity.store.appendAudit({
          eventType: "ONBOARDING_PREFERENCES_UPDATED",
          userId: ownerId,
          ipAddress: request.ip,
          requestId: request.id,
          outcome: "SUCCESS",
          reason: "Account onboarding preferences updated.",
        });
        return result;
      };
      return database
        ? database.transaction(`commercial-onboarding:${ownerId}`, save)
        : save();
    },
  );
};
