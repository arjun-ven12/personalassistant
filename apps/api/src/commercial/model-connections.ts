import type { EngineeringSharing } from "@alexa-control/shared";
import type { CommercialUsageService } from "./usage.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { ApiSecurityError } from "../identity/errors.js";
import { OllamaProvider } from "../ai/providers/ollama.js";
import { OllamaLocalRuntime } from "../local-ai/runtime.js";

export const source = z.enum(["local", "openai", "anthropic", "gemini", "chatgpt"]);
export type Source = z.infer<typeof source>;
const model = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/);
const credential = z
  .string()
  .min(12)
  .max(16384)
  .regex(/^[!-~]+$/);
export const action = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("connect"),
      source: z.enum(["openai", "anthropic", "gemini"]),
      credential: credential.max(512),
    })
    .strict(),
  z
    .object({
      action: z.literal("choose"),
      source,
      model,
      target: z.enum(["specialist", "engineering"]),
    })
    .strict(),
  z.object({ action: z.literal("disconnect"), source }).strict(),
  z.object({ action: z.literal("signin") }).strict(),

  z.object({ action: z.literal("download"), model }).strict(),
  z
    .object({ action: z.literal("test"), prompt: z.string().trim().min(1).max(800) })
    .strict(),
]);
const wire = z.object({
  data: z.array(z.object({ id: z.string() })).optional(),
  models: z
    .array(
      z.object({
        name: z.string().optional(),
        slug: z.string().optional(),
        visibility: z.string().optional(),
        supportedGenerationMethods: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});
const origin = {
  openai: "https://api.openai.com/v1",
  chatgpt: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  local: "http://127.0.0.1:11589/api",
};
export function unavailable(): never {
  throw new ApiSecurityError(
    422,
    "MODEL_CONNECTION_FAILED",
    "Connection unavailable. Check the credential, model permissions and provider availability.",
  );
}
export async function bounded(url: string, init: RequestInit = {}, max = 1_500_000) {
  const res = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(init.signal ? [init.signal] : [])]),
  });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    unavailable();
  }
  const reader = res.body.getReader();
  let size = 0;
  const parts: Buffer[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) unavailable();
      parts.push(Buffer.from(part.value));
    }
    return Buffer.concat(parts).toString("utf8");
  } finally {
    await reader.cancel();
  }
}
const headers = (id: Source, key: string): Record<string, string> => {
  if (id === "local") return {};
  if (id === "anthropic")
    return { "x-api-key": key, "anthropic-version": "2023-06-01" };
  if (id === "gemini") return { "x-goog-api-key": key };
  return { authorization: "Bearer " + key };
};
export async function catalog(id: Source, key: string) {
  const response = wire.parse(
    JSON.parse(
      await bounded(origin[id] + (id === "local" ? "/tags" : "/models"), {
        headers: headers(id, key),
      }),
    ),
  );
  const ids =
    id === "local" || id === "chatgpt" || id === "gemini"
      ? (response.models ?? []).map((item) =>
          id === "chatgpt"
            ? item.visibility === "list" && item.slug
            : id === "gemini"
              ? item.supportedGenerationMethods?.includes("generateContent") &&
                item.name?.replace(/^models\//, "")
              : item.name,
        )
      : (response.data ?? []).map((item) => item.id);
  const models = ids
    .filter((v): v is string => model.safeParse(v).success)
    .filter((v) =>
      id === "openai"
        ? /^(gpt-|o[134])/.test(v) && !/audio|image|realtime|transcribe|tts/.test(v)
        : id === "gemini"
          ? v.startsWith("gemini-")
          : true,
    );
  if (!models.length) unavailable();
  return [...new Set(models)].slice(0, 150);
}

export async function inferText(
  id: Exclude<Source, "local">,
  key: string,
  selected: string,
  system: string,
  prompt: string,
  signal?: AbortSignal,
) {
  const messages = [{ role: "user", content: prompt }];
  const path =
    id === "gemini"
      ? "/models/" + model.parse(selected) + ":generateContent"
      : id === "anthropic"
        ? "/messages"
        : "/responses";
  const body =
    id === "gemini"
      ? {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 512 },
        }
      : id === "anthropic"
        ? { model: selected, system, messages, max_tokens: 512 }
        : {
            model: selected,
            instructions: system,
            input: messages,
            store: false,
            ...(id === "chatgpt" ? { stream: true } : { max_output_tokens: 512 }),
          };
  const raw = await bounded(origin[id] + path, {
    method: "POST",
    headers: { ...headers(id, key), "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? {signal} : {}),
  });
  if (id === "chatgpt") {
    const event = z.object({ type: z.string(), delta: z.string().optional() });
    let answer = "";
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith("data:") || line.trim() === "data: [DONE]") continue;
      const item = event.parse(JSON.parse(line.slice(5)));
      if (item.type === "response.output_text.delta") answer += item.delta ?? "";
      if (item.type === "response.completed" && answer.trim()) return answer.trim();
      if (["error", "response.failed", "response.incomplete"].includes(item.type))
        unavailable();
    }
    unavailable();
  }
  const data: unknown = JSON.parse(raw);
  const block = z.object({
    type: z.literal("text").or(z.literal("output_text")),
    text: z.string(),
  });
  if (id === "anthropic")
    return z
      .object({ content: z.array(block) })
      .parse(data)
      .content.map((b) => b.text)
      .join("");
  if (id === "gemini")
    return (
      z
        .object({
          candidates: z.array(
            z.object({
              content: z.object({
                parts: z.array(
                  z.object({ text: z.string(), thought: z.boolean().optional() }),
                ),
              }),
            }),
          ),
        })
        .parse(data)
        .candidates[0]?.content.parts.filter((p) => !p.thought)
        .map((p) => p.text)
        .join("") ?? ""
    );
  return z
    .object({
      output: z.array(
        z.object({ type: z.string(), content: z.array(block).optional() }),
      ),
    })
    .parse(data)
    .output.flatMap((o) =>
      o.type === "message" ? (o.content?.map((b) => b.text) ?? []) : [],
    )
    .join("");
}

type Connection = {
  id: string;
  sealed: Buffer;
  models: string[];
  expires: number;
  session: string;
};
type Choice = { source: Source; model: string };
type Workspace = {
  links: Map<Source, Connection>;
  specialist?: Choice;
  engineering?: Choice;
};

// Session-only envelope. Restarting the API discards the key and every connection.
export class ModelConnections {
  private readonly master = randomBytes(32);
  private readonly accounts = new Map<string, Workspace>();
  constructor(
    readonly enabled: boolean,
    private readonly valid: (session: string, owner: string) => Promise<boolean>,
    readonly usage?: CommercialUsageService,
  ) {}
  workspace(scope: string) {
    let entry = this.accounts.get(scope);
    if (!entry) {
      entry = { links: new Map() };
      this.accounts.set(scope, entry);
    }
    return entry;
  }
  async sessionView(scope: string, sessionId: string) {
    const workspace = this.workspace(scope);
    const chat = workspace.links.get("chatgpt");
    // Only the link's existence crosses sessions. Recheck after the asynchronous
    // session lookup in case it expired, disconnected or was replaced.
    const chatgptConnectedElsewhere = Boolean(
      chat && chat.session !== sessionId && chat.expires > Date.now() &&
      await this.valid(chat.session, scope.split(":")[0]!) &&
      workspace.links.get("chatgpt") === chat && chat.expires > Date.now(),
    );
    const connections = [...workspace.links]
      .filter(([, link]) => link.session === sessionId && link.expires > Date.now())
      .map(([source, link]) => ({
        source,
        connectionId: link.id,
        models: link.models,
        expiresAt: new Date(link.expires).toISOString(),
      }));
    const visible = (choice?: Choice) =>
      choice?.source === "chatgpt" && !connections.some(item => item.source === "chatgpt")
        ? null : choice ?? null;
    return {
      chatgptConnectedElsewhere,
      connections,
      specialist: visible(workspace.specialist),
      engineering: visible(workspace.engineering),
    };
  }
  async connect(
    scope: string,
    session: string,
    id: Source,
    value: string,
    expiry = Date.now() + 3600000,
  ) {
    if (id === "local") unavailable();
    const parsed = credential.safeParse(value);
    if(!parsed.success)unavailable();
    const key = parsed.data;
    if (!await this.valid(session, scope.split(":")[0]!)) unavailable();
    const models = await catalog(id, key);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.master, iv);
    cipher.setAAD(Buffer.from(scope + ":" + id));
    const data = Buffer.concat([cipher.update(key), cipher.final()]);
    const record = {
      id: crypto.randomUUID(),
      sealed: Buffer.concat([iv, cipher.getAuthTag(), data]),
      models,
      expires: Math.min(expiry, Date.now() + 3600000),
      session,
    };
    const workspace = this.workspace(scope);
    // A new connection must never inherit permission granted to another key.
    if (workspace.specialist?.source === id) {
      // A replacement key requires a new explicit model selection.
      workspace.specialist = {source:id, model:""};
    }
    workspace.links.set(id, record);
    const timer = setTimeout(
      () => {
        if (workspace.links.get(id) === record) workspace.links.delete(id);
      },
      Math.max(0, record.expires - Date.now()),
    );
    timer.unref();
  }
  async projectConnection(scope: string, sharing: EngineeringSharing, sessionId?: string) {
    const link = this.workspace(scope).links.get("chatgpt");
    if (!link || link.id !== sharing.connectionId || !link.models.includes(sharing.model) ||
        (sessionId && link.session !== sessionId) || link.expires <= Date.now() ||
        !await this.valid(link.session, scope.split(":")[0]!)) unavailable();
    return link;
  }

  async generate(scope: string, system: string, prompt: string, sessionId?: string,
    project?: {sharing: EngineeringSharing; signal: AbortSignal}) {
    const workspace = this.workspace(scope);
    const choice = project?.sharing ?? workspace.specialist;
    if (!choice || choice.source === "local") unavailable();
    const { source: id, model: selected } = choice;
    const record = project ? await this.projectConnection(scope, project.sharing) : workspace.links.get(id);
    if (
      !record ||
      (!project && record.session !== sessionId) ||
      record.expires <= Date.now() ||
      !record.models.includes(selected) ||
      !(await this.valid(record.session, scope.split(":")[0]!))
    )
      unavailable();
    if(workspace.links.get(id)!==record || (!project && workspace.specialist!==choice)) unavailable();
    const data = record.sealed;
    const decipher = createDecipheriv("aes-256-gcm", this.master, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(scope + ":" + id));
    decipher.setAuthTag(data.subarray(12, 28));
    const key = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
    try {
      const started = performance.now();
      if (prompt.includes(key.toString()) || system.includes(key.toString())) unavailable();
      const outputText = await inferText(id, key.toString(), selected, system, prompt, project?.signal);
      if (
        workspace.links.get(id) !== record ||
        (!project && workspace.specialist !== choice) ||
        !outputText.trim() ||
        outputText.includes(key.toString())
      )
        unavailable();
      return {
        requestId: crypto.randomUUID(),
        latencyMs: Math.round(performance.now() - started),
        modelId: selected,
        providerId: "customer-" + id,
        outputText,
        status: "SUCCESS" as const,
      };
    } finally {
      key.fill(0);
    }
  }
  private downloading = false;
  async download(id: string) {
    if (!this.enabled || this.downloading || !localModels.includes(id)) unavailable();
    this.downloading = true;
    try {
      const res = await fetch(origin.local + "/pull", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(900000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: id, stream: false }),
      });
      if (
        !res.ok ||
        !z.object({ status: z.literal("success") }).safeParse(await res.json()).success
      )
        unavailable();
    } finally {
      this.downloading = false;
    }
  }
  local(modelId: string) {
    if (!this.enabled || !localModels.includes(modelId)) unavailable();
    return new OllamaProvider(
      new OllamaLocalRuntime(origin.local.slice(0, -4), (url, init) =>
        fetch(url, { ...init, redirect: "error" }),
      ),
      modelId,
      true,
      1,
    );
  }
}
export const localModels = [
  "gemma3:4b",
  "qwen2.5-coder:3b",
  "qwen3:4b",
  "llama3.2:3b",
  "deepseek-r1:1.5b",
];
