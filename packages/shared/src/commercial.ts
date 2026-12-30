import { z } from "zod";

export const AccountRoleSchema = z.enum([
  "PRIVATE_OWNER",
  "COMMERCIAL_ADMIN",
  "CUSTOMER",
]);
export const CommercialSignupStatusSchema = z.object({ enabled: z.boolean() }).strict();
export const ProductPlanSchema = z.enum(["FREE", "PRO", "BUSINESS"]);
export const ProductFeatureSchema = z.enum([
  "workspace",
  "agents",
  "engineering",
  "research",
  "marketing",
  "creative",
  "documents",
  "memory",
  "automation",
  "integrations",
  "devices",
  "parallel_agents",
  "scheduled_automation",
]);
export const ProductLimitsSchema = z
  .object({
    dailyUnits: z.number().int().nonnegative(),
    monthlyUnits: z.number().int().nonnegative(),
    agentConcurrency: z.number().int().nonnegative(),
    workflowSteps: z.number().int().nonnegative(),
    automationRunsPerDay: z.number().int().nonnegative(),
    storageBytes: z.number().int().nonnegative(),
    projects: z.number().int().nonnegative(),
    priority: z.number().int().min(0).max(100),
  })
  .strict();
export const ProductEntitlementsSchema = z
  .object({
    features: z.array(ProductFeatureSchema).max(40),
    models: z.array(z.string().min(1).max(160)).max(100),
    integrations: z.array(z.string().min(1).max(160)).max(100),
    limits: ProductLimitsSchema,
  })
  .strict();
export const ProductAccountSchema = z
  .object({
    ownerId: z.uuid(),
    plan: ProductPlanSchema,
    state: z.enum(["ACTIVE", "SUSPENDED", "EXPIRED"]),
    validUntil: z.iso.datetime().nullable(),
    configuration: ProductEntitlementsSchema,
    source: z
      .enum(["SUBSCRIPTION", "PROMOTION", "GRANDFATHERED", "BUSINESS_CONTRACT"])
      .default("SUBSCRIPTION"),
    featureOverrides: z
      .array(
        z
          .object({
            feature: ProductFeatureSchema,
            enabled: z.boolean(),
            expiresAt: z.iso.datetime().nullable(),
          })
          .strict(),
      )
      .max(40)
      .refine(
        (items) => new Set(items.map((item) => item.feature)).size === items.length,
      )
      .default([]),
  })
  .strict();
export type ProductAccount = z.infer<typeof ProductAccountSchema>;
export type ProductFeature = z.infer<typeof ProductFeatureSchema>;

export const OnboardingRoleSchema = z.enum([
  "Student",
  "Software developer",
  "Engineer",
  "Researcher",
  "Founder or entrepreneur",
  "Business owner",
  "Marketer",
  "Advertising professional",
  "Designer",
  "Content creator",
  "Data analyst",
  "Business professional",
  "Educator",
  "Independent professional",
  "Financial analyst",
  "Other",
]);
export const OnboardingExperienceSchema = z.enum([
  "exploring",
  "comfortable",
  "experienced",
  "autonomous",
]);
const uniqueStrings = z
  .array(z.string().trim().min(1).max(100))
  .max(20)
  .refine((values) => new Set(values).size === values.length, "Duplicate selections");
const homeShortcuts = z.enum([
  "agents", "engineering", "marketing", "conversation", "workflows", "automation",
  "memory", "devices", "settings", "companies", "lab", "workspace", "applications",
  "ai", "objectives", "skills", "repositories", "research", "design", "integrations",
]);
const homeTopics = z.enum([
  "goals", "agents", "workflows", "conversations", "documents", "engineering",
  "campaigns", "integrations", "schedules",
]);
const distinct = (items: string[]) => new Set(items).size === items.length;

export const OnboardingPreferencesSchema = z
  .object({
    home: z.object({
      sections: z.array(z.enum(["progress","shortcuts","chats","work","activity","compute"])).length(6)
        .refine(items => new Set(items).size === items.length),
      hidden: z.array(z.enum(["progress","shortcuts","chats","work","activity","compute"])).max(6),
      pins: z.array(homeShortcuts).max(8).refine(distinct),
      hiddenPins: z.array(homeShortcuts).max(homeShortcuts.options.length).refine(distinct).optional(),
      preferredName: z.string().trim().max(48).regex(/^[^\p{C}]*$/u).optional(),
      topics: z.array(homeTopics).max(homeTopics.options.length).refine(distinct),
      recommendations: z.boolean()
    }).strict().refine(value => !value.pins.some(pin => value.hiddenPins?.includes(pin))).optional(),
    stage: z.number().int().min(1).max(7),
    roles: z
      .array(OnboardingRoleSchema)
      .max(15)
      .refine((items) => new Set(items).size === items.length),
    customRole: z.string().trim().max(160),
    objectives: uniqueStrings,
    customObjective: z.string().trim().max(300),
    experience: OnboardingExperienceSchema.nullable().default(null),
    hasApiAccess: z.boolean().optional(),
    hasChatGPTPlus: z.boolean().optional(),
    firstObjective: z.string().trim().max(500),
    completed: z.boolean(),
  })
  .strict()
  .refine(
    (value) =>
      !value.completed ||
      (value.stage === 7 &&
        (value.roles.length > 0 || value.customRole.length > 0) &&
        (value.objectives.length > 0 || value.customObjective.length > 0) &&
        value.experience !== null &&
        value.firstObjective.length > 0),
    "Complete each onboarding stage first",
  );
export type OnboardingPreferences = z.infer<typeof OnboardingPreferencesSchema>;
export const PreviewPlanChangeSchema = z.object({
  current: z.enum(["FREE", "PRO"]),
  target: z.enum(["FREE", "PRO"]),
}).strict().refine(value => value.current !== value.target);

export const OnboardingUpdateSchema = z
  .object({
    version: z.number().int().nonnegative(),
    preferences: OnboardingPreferencesSchema,
    selectedPlan: z.enum(["FREE", "PRO"]).optional(),
  })
  .strict();
export const OnboardingRecommendationSchema = z
  .object({
    label: z.string(),
    description: z.string(),
    route: z.enum([
      "/engineering",
      "/objectives",
      "/marketing",
      "/conversation",
      "/workflows",
      "/memory",
      "/agents",
    ]),
  })
  .strict();
export const OnboardingProfileSchema = z
  .object({
    version: z.number().int().nonnegative(),
    preferences: OnboardingPreferencesSchema,
    recommendations: z.array(OnboardingRecommendationSchema).max(7),
    updatedAt: z.iso.datetime().nullable(),
  })
  .strict();
export type OnboardingProfile = z.infer<typeof OnboardingProfileSchema>;
export const initialOnboardingPreferences: OnboardingPreferences = {
  stage: 1,
  roles: [],
  customRole: "",
  objectives: [],
  customObjective: "",
  experience: null,
  firstObjective: "",
  completed: false,
};

export const ProductPlanConfigurationSchema = z
  .object({
    plan: ProductPlanSchema,
    version: z.number().int().nonnegative(),
    enabled: z.boolean(),
    entitlements: ProductEntitlementsSchema,
    monthlyPriceId: z
      .string()
      .regex(/^pri_[a-z0-9]{26}$/)
      .nullable(),
    usagePriceId: z
      .string()
      .regex(/^pri_[a-z0-9]{26}$/)
      .nullable()
      .default(null),
    annualPriceId: z
      .string()
      .regex(/^pri_[a-z0-9]{26}$/)
      .nullable(),
  })
  .strict()
  .refine(
    (value) =>
      value.plan === "PRO" ||
      (value.monthlyPriceId === null &&
        value.annualPriceId === null &&
        value.usagePriceId === null),
    "Only Pro has self-service subscription prices",
  );
export type ProductPlanConfiguration = z.infer<typeof ProductPlanConfigurationSchema>;
export const CommercialStatusSchema = z
  .object({
    mode: z.enum(["PRIVATE_WORKSPACE", "COMMERCIAL_ACCOUNT"]),
    role: AccountRoleSchema,
    account: ProductAccountSchema.nullable(),
    effectiveEntitlements: ProductEntitlementsSchema.nullable().default(null),
    previewPro: z.boolean().optional(),
    engineeringEnabled: z.boolean().optional(),
    adminAvailable: z.boolean(),
    checkoutAvailable: z.boolean(),
    sandboxProviderConfigured: z.boolean().default(false),
    businessEnquiryAvailable: z.boolean().default(false),
    sandboxSkus: z
      .array(z.enum(["PRO_MONTHLY", "PRO_ANNUAL", "USAGE_PACK"]))
      .max(3)
      .default([]),
    availableUnits: z.number().int().nonnegative().nullable(),
    plans: z.array(ProductPlanConfigurationSchema).max(3),
  })
  .strict();

export const SandboxCheckoutRequestSchema = z
  .object({
    sku: z.enum(["PRO_MONTHLY", "PRO_ANNUAL", "USAGE_PACK"]),
    requestId: z.uuid(),
  })
  .strict();
export const SandboxCheckoutResponseSchema = z
  .object({
    transactionId: z.string().regex(/^txn_[a-z0-9]{26}$/),
    checkoutUrl: z.url(),
  })
  .strict();

export const CommercialAccountConfigurationSchema = z
  .object({ version: z.number().int().positive(), account: ProductAccountSchema })
  .strict();
export const CommercialAccountAdminViewSchema =
  CommercialAccountConfigurationSchema.extend({
    role: z.literal("CUSTOMER"),
    email: z.email(),
    displayName: z.string().min(1).max(254),
  }).strict();
export type CommercialAccountConfiguration = z.infer<
  typeof CommercialAccountConfigurationSchema
>;
export const BusinessEnquiryRequestSchema = z
  .object({
    organisation: z.string().trim().min(1).max(160),
    contactEmail: z.email().max(254),
    interest: z.enum([
      "Bespoke AI solutions",
      "Private AI infrastructure",
      "Custom software",
      "Enterprise automation",
      "Custom integrations",
      "Deployment and governance",
      "Implementation support",
    ]),
    description: z.string().trim().min(1).max(1000),
    requestId: z.uuid(),
  })
  .strict();
export const BusinessEnquiryReceiptSchema = z
  .object({
    id: z.uuid(),
    organisation: z.string().max(160),
    contactEmail: z.email().max(254),
    interest: BusinessEnquiryRequestSchema.shape.interest,
    description: z.string().max(1000),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type BusinessEnquiryRequest = z.infer<typeof BusinessEnquiryRequestSchema>;

export const PaymentProviderSchema = z.enum(["PADDLE", "POLAR"]);
export const PaymentCustomerBindingSchema = z
  .object({
    ownerId: z.uuid(),
    provider: PaymentProviderSchema,
    environment: z.literal("SANDBOX"),
    customerId: z.string().min(1).max(160),
  })
  .strict();
export const SandboxBillingBindingRequestSchema = PaymentCustomerBindingSchema.extend({
  provider: z.literal("PADDLE"),
  customerId: z.string().regex(/^ctm_[a-z0-9]{26}$/),
}).strict();
export type SandboxBillingBindingRequest = z.infer<
  typeof SandboxBillingBindingRequestSchema
>;
