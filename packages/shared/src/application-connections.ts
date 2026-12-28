import { z } from "zod";

export const connectionProviders = ["figma", "instagram", "mailchimp", "ads", "gmail"] as const;
export const ConnectionProviderSchema = z.enum(connectionProviders);
export type ConnectionProvider = z.infer<typeof ConnectionProviderSchema>;
const token = z.string().trim().min(20).max(8192).regex(/^[!-~]+$/);
const title = z.string().trim().min(1).max(150).regex(/^[^\r\n]+$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{3,100}$/);
export const ConnectionRequestSchema = z.discriminatedUnion("operation", [
  z.object({operation:z.literal("signin"),provider:ConnectionProviderSchema,customerId:z.string().regex(/^\d{6,20}$/).optional()}).strict(),
  z.object({operation:z.literal("connect"), provider:ConnectionProviderSchema, token,
    developerToken:token.optional(), customerId:z.string().regex(/^\d{6,20}$/).optional()}).strict(),
  z.object({operation:z.literal("disconnect"),provider:ConnectionProviderSchema}).strict(),
  z.object({operation:z.literal("figma.file"),fileKey:id}).strict(),
  z.object({operation:z.literal("instagram.profile")}).strict(),
  z.object({operation:z.literal("ads.list")}).strict(),
  z.object({operation:z.literal("gmail.draft"),to:z.email().max(254),subject:title,body:z.string().trim().min(1).max(4000),requestId:z.uuid()}).strict(),
  z.object({operation:z.literal("mailchimp.draft"),audienceId:id,subject:title,fromName:title,replyTo:z.email().max(254),requestId:z.uuid()}).strict(),
]);
export type ConnectionRequest = z.infer<typeof ConnectionRequestSchema>;
export const ConnectionListSchema = z.object({
  stopped:z.boolean(),
  connections:z.array(z.object({
    provider:ConnectionProviderSchema, name:z.string(), capability:z.string(), description:z.string(),
    connected:z.boolean(), browserSignIn:z.boolean().default(false), expiresAt:z.iso.datetime().nullable(),
  }).strict()),
}).strict();
export const ConnectionResultSchema = z.object({message:z.string().max(500),url:z.url().optional()}).strict();
