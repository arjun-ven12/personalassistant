import { z } from "zod";

const limit = (max: number) => z.number().int().min(1).max(max);
const cents = z.number().int().min(0).max(10000000);
export const ComputePolicy = z.strictObject({
  mode: z.enum(["Local", "Cloud", "Hybrid", "Automatic"]),
  hardware: z.enum(["Automatic", "CPU", "High memory", "GPU", "Advanced"]),
  inference: z.enum([
    "Existing router",
    "Device only",
    "Hosted",
    "External",
    "Automatic",
  ]),
  preferLocal: z.boolean(),
  fallback: z.boolean(),
  offline: z.boolean(),
  background: z.boolean(),
  scheduled: z.boolean(),
  recovery: z.boolean(),
  scaling: z.boolean(),
  checkpoint: z.boolean(),
  stopOnSuccess: z.boolean(),
  stopOnFailure: z.boolean(),
  cleanScratch: z.boolean(),
  approvals: z.literal(true),
  stopAtLimit: z.literal(true),
  topUp: z.literal(false),
  minutes: limit(1440),
  idle: limit(120),
  lifetime: limit(1440),
  retries: z.number().int().min(0).max(5),
  checkpointMinutes: limit(120),
  retentionDays: z.number().int().min(0).max(30),
  agents: limit(100),
  objectives: limit(50),
  environments: limit(20),
  inferenceSlots: limit(32),
  monthly: cents,
  daily: cents,
  objective: cents,
  session: cents,
  hourly: cents,
  warning: limit(100),
  lowBalance: cents,
  alerts: z.boolean(),
  localOnly: z.boolean(),
  files: z.boolean(),
  conversations: z.boolean(),
  memory: z.boolean(),
  credentials: z.boolean(),
  external: z.boolean(),
  apps: z.boolean(),
  history: z.boolean(),
  delegation: z.boolean(),
  localFiles: z.boolean(),
  quotaGiB: limit(1024),
});
export type ComputePolicy = z.infer<typeof ComputePolicy>;
export const computeDefaults: ComputePolicy = {
  mode: "Local",
  hardware: "Automatic",
  inference: "Existing router",
  preferLocal: true,
  fallback: false,
  offline: false,
  background: false,
  scheduled: false,
  recovery: false,
  scaling: false,
  checkpoint: false,
  stopOnSuccess: true,
  stopOnFailure: true,
  cleanScratch: true,
  approvals: true,
  stopAtLimit: true,
  topUp: false,
  minutes: 60,
  idle: 5,
  lifetime: 120,
  retries: 0,
  checkpointMinutes: 10,
  retentionDays: 0,
  agents: 1,
  objectives: 1,
  environments: 1,
  inferenceSlots: 1,
  monthly: 0,
  daily: 0,
  objective: 0,
  session: 0,
  hourly: 0,
  warning: 80,
  lowBalance: 0,
  alerts: true,
  localOnly: true,
  files: false,
  conversations: false,
  memory: false,
  credentials: false,
  external: false,
  apps: false,
  history: false,
  delegation: false,
  localFiles: false,
  quotaGiB: 1,
};
export const ComputeScope = z.union([
  z.string().regex(/^agent:[A-Za-z0-9_.:-]{1,120}$/),
  z
    .string()
    .regex(/^device:[0-9a-f-]{36}$/)
    .refine((id) => z.uuid().safeParse(id.slice(7)).success),
  z.enum([
    "account",
    "workspace",
    "workforce",
    "engineering",
    "conversation",
    "schedule",
    "team",
  ]),
  z
    .string()
    .regex(/^objective:[0-9a-f-]{36}$/)
    .refine((s) => z.uuid().safeParse(s.slice(10)).success),
]);
export const ComputeChange = z.strictObject({
  version: z.number().int().nonnegative(),
  scope: ComputeScope,
  changes: ComputePolicy.partial().strict(),
});
export type ComputeChange = z.infer<typeof ComputeChange>;
export const ComputeProfiles = z.record(ComputeScope, ComputePolicy.partial().strict());
export type Profiles = z.infer<typeof ComputeProfiles>;
export function effectiveCompute(profiles: Profiles, scopes: string[]) {
  const policy = { ...computeDefaults, ...profiles.account };
  for (const key of scopes) {
    if (key === "account") continue;
    const next = profiles[ComputeScope.parse(key)];
    if (!next) continue;
    for (const field of Object.keys(next) as (keyof ComputePolicy)[]) {
      const value = next[field];
      if (typeof value === "number")
        Object.assign(policy, { [field]: Math.min(Number(policy[field]), value) });
      else if (typeof value === "boolean")
        Object.assign(policy, {
          [field]: [
            "localOnly",
            "preferLocal",
            "stopOnSuccess",
            "stopOnFailure",
            "cleanScratch",
            "approvals",
          ].includes(field)
            ? policy[field] || value
            : policy[field] && value,
        });
    }
    if (next.mode && policy.mode !== "Local") policy.mode = next.mode;
    if (next.hardware) policy.hardware = next.hardware;
    if (next.inference && policy.inference !== "Device only")
      policy.inference = next.inference;
  }
  if (policy.localOnly) {
    policy.mode = "Local";
    policy.inference = "Device only";
    policy.files =
      policy.conversations =
      policy.memory =
      policy.credentials =
      policy.external =
      policy.apps =
        false;
  }
  if (!policy.external && policy.inference === "External")
    policy.inference = "Device only";
  if (policy.mode === "Local")
    policy.fallback = policy.offline = policy.scaling = policy.scheduled = false;
  return ComputePolicy.parse(policy);
}
// Synthetic rates in US cents. No provider requests or currency settlement.
export const labRates = { CPU: 12, Memory: 30, GPU: 90 } as const;
export const LabQuote = z.strictObject({
  placement: z.enum(["Local", "Cloud"]).default("Cloud"),
  hardware: z.enum(["CPU", "Memory", "GPU"]),
  minutes: z.number().int().min(1).max(120),
  agents: z.number().int().min(1).max(15),
  workload: z.enum([
    "conversation",
    "engineering",
    "workforce",
    "schedule",
    "workspace",
  ]),
});
export type LabQuote = z.infer<typeof LabQuote>;
export const LabCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("start"),
    id: z.uuid(),
    quote: LabQuote,
    approved: z.literal(true),
  }),
  z.strictObject({
    action: z.enum(["pause", "resume", "checkpoint", "finish", "terminate"]),
    id: z.uuid(),
  }),
]);
export type LabCommand = z.infer<typeof LabCommand>;
export const LabRun = z.strictObject({
  id: z.uuid(),
  quote: LabQuote,
  status: z.enum(["running", "paused", "finished", "terminated"]),
  created: z.iso.datetime(),
  changed: z.iso.datetime(),
  seconds: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  used: z.number().int().nonnegative(),
  saved: z.number().int().nonnegative(),
  reason: z.string().max(90),
  artifact: z.string().max(256).nullable(),
  events: z
    .array(z.strictObject({ at: z.iso.datetime(), action: z.string().max(90) }))
    .max(100)
    .default([]),
});
export type LabRun = z.infer<typeof LabRun>;
export function labEstimate(quote: LabQuote) {
  return quote.placement === "Local"
    ? 0
    : Math.ceil((labRates[quote.hardware] * quote.minutes) / 60);
}

export const ComputeView = z.strictObject({
  version: z.number().int().nonnegative(),
  profiles: ComputeProfiles,
  pro: z.boolean(),
  available: z.literal(false),
  lab: z.array(LabRun).max(50).default([]),
  rehearsal: z.boolean().default(false),
  localRehearsal: z.boolean().default(false),
  localRuntime: z
    .strictObject({
      enabled: z.boolean(),
      stopped: z.boolean(),
      activeReservations: z.number().int().nonnegative(),
      history: z
        .array(
          z.strictObject({
            requestId: z.uuid(),
            workload: z.enum(["conversation", "workforce", "engineering"]),
            state: z.enum(["RESERVED", "SETTLED", "CANCELLED"]),
            created: z.iso.datetime(),
            finished: z.iso.datetime().nullable(),
            units: z.number().int().nonnegative(),
            policyVersion: z.number().int().nonnegative(),
          }),
        )
        .max(30),
    })
    .default({ enabled: false, stopped: false, activeReservations: 0, history: [] }),
  stopped: z.boolean(),
  running: z.number().int().nonnegative(),
  agents: z.number().int().nonnegative(),
  recent: z
    .array(
      z.strictObject({
        version: z.number().int().positive(),
        scope: z.string().max(32),
        at: z.iso.datetime(),
      }),
    )
    .max(5),
  updated: z.string().nullable(),
});
export type ComputeView = z.infer<typeof ComputeView>;
