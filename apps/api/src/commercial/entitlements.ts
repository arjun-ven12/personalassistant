import {
  ProductAccountSchema,
  ProductEntitlementsSchema,
  ProductFeatureSchema,
  ProductPlanConfigurationSchema,
  type ProductFeature,
} from "@alexa-control/shared";
import { z } from "zod";

// Product permission is one prerequisite. Existing execution authority remains separate.
export const resolveProductEntitlements = (
  record: unknown,
  planRecord: unknown,
  at = new Date(),
) => {
  const parsed = ProductAccountSchema.safeParse(record);
  if (!parsed.success) return null;
  const account = parsed.data;
  if (
    account.state !== "ACTIVE" ||
    (account.validUntil !== null && Date.parse(account.validUntil) <= at.getTime())
  )
    return null;
  if (account.plan === "BUSINESS")
    return account.source === "BUSINESS_CONTRACT" ? account.configuration : null;
  const plan = ProductPlanConfigurationSchema.safeParse(planRecord);
  if (
    !plan.success ||
    !plan.data.enabled ||
    plan.data.plan !== account.plan ||
    account.source === "BUSINESS_CONTRACT"
  )
    return null;
  const configured = plan.data.entitlements;
  const ceiling = account.configuration;
  const retained = ["PROMOTION", "GRANDFATHERED"].includes(account.source);
  const features = ceiling.features.filter((feature) => {
    const override = account.featureOverrides.find(
      (item) =>
        item.feature === feature &&
        (item.expiresAt === null || Date.parse(item.expiresAt) > at.getTime()),
    );
    return override?.enabled ?? (retained || configured.features.includes(feature));
  });
  return ProductEntitlementsSchema.parse({
    features,
    models: ceiling.models.filter(
      (model) => retained || configured.models.includes(model),
    ),
    integrations: ceiling.integrations.filter(
      (integration) => retained || configured.integrations.includes(integration),
    ),
    limits: retained
      ? ceiling.limits
      : Object.fromEntries(
          Object.entries(ceiling.limits).map(([key, value]) => [
            key,
            Math.min(value, configured.limits[key as keyof typeof configured.limits]),
          ]),
        ),
  });
};
export const evaluateProductEntitlement = (
  record: unknown,
  feature: unknown,
  planRecord: unknown = undefined,
  at = new Date(),
) => {
  const requested = ProductFeatureSchema.safeParse(feature);
  const configuration = resolveProductEntitlements(record, planRecord, at);
  if (!requested.success || !configuration)
    return {
      allowed: false,
      reason: "UNREGISTERED_OR_INACTIVE_PRODUCT_CONTEXT",
    } as const;
  if (!configuration.features.includes(requested.data))
    return { allowed: false, reason: "FEATURE_NOT_ENTITLED" } as const;
  return { allowed: true, reason: "PRODUCT_FEATURE_ENTITLED", configuration } as const;
};
export const evaluateModelEntitlement = (
  record: unknown,
  feature: ProductFeature,
  model: unknown,
  planRecord: unknown = undefined,
  at = new Date(),
) => {
  const entitlement = evaluateProductEntitlement(record, feature, planRecord, at);
  const modelId = z.string().min(1).max(160).safeParse(model);
  return (
    entitlement.allowed &&
    modelId.success &&
    entitlement.configuration.models.includes(modelId.data)
  );
};
