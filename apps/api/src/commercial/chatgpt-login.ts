import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import { bounded, unavailable } from "./model-connections.js";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const random = () => randomBytes(32).toString("base64url");
const client = z
  .string()
  .regex(/^[\w.-]{4,180}$/)
  .refine((v) => v !== "dynamic_agent_client");
const stateFields = z.object({
  code: z.string().min(1).max(4096),
  client_id: client.optional(),
});
const token = z.object({
  access_token: z.string().min(12).max(16384),
  id_token: z.string().max(30000),
  scope: z.string(),
  expires_in: z.number().positive(),
});
const jwks = z.object({
  keys: z.array(
    z
      .object({ kid: z.string(), kty: z.literal("RSA"), n: z.string(), e: z.string() })
      .passthrough()
      .catch({ kid: "", kty: "RSA", n: "", e: "" }),
  ),
});
const decode = (part: string): unknown =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
export async function verifyAccount(jwt: string, audience: string, nonce: string) {
  const [header, payload, signature, extra] = jwt.split(".");
  if (!header || !payload || !signature || extra !== undefined) unavailable();
  const { kid } = z
    .object({ alg: z.literal("RS256"), kid: z.string().min(1) })
    .parse(decode(header));
  const keys = jwks.parse(JSON.parse(await bounded(issuer + "/.well-known/jwks.json")));
  const key = keys.keys.find((k) => k.kid === kid);
  if (
    !key ||
    !verify(
      "RSA-SHA256",
      Buffer.from(header + "." + payload),
      createPublicKey({ key: { kty: "RSA", n: key.n, e: key.e }, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    )
  )
    unavailable();
  const claims = z
    .object({
      iss: z.literal(issuer),
      aud: z.union([z.literal(audience), z.tuple([z.literal(audience)])]),
      azp: z.literal(audience).optional(),
      nonce: z.literal(nonce),
      sub: z.string().min(1),
      exp: z.number().gt(Date.now() / 1000),
    })
    .parse(decode(payload));
  return claims.sub;
}

// Only the local development host may run this listener. No Fastify request
// logging, access token, account profile or authorization code in browser replies.
export class ChatGPTLogin {
  private readonly attempts = new Map<string, () => void>();
  private readonly registrations = new Map<string, { id: string; subject: string }>();
  constructor(readonly hostId: string) {}
  cancel(scope: string) {
    this.attempts.get(scope)?.();
    this.registrations.delete(scope);
  }
  async begin(scope: string, accept: (access: string, until: number) => Promise<void>) {
    this.attempts.get(scope)?.();
    const known = this.registrations.get(scope);
    const state = random(),
      nonce = random(),
      verifier = random();
    let used = false;
    let redirect = "";
    const server = createServer({ maxHeaderSize: 16384 }, (req, res) => {
      void (async () => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        let failure = "This sign-in link is invalid or expired. Start a new connection in Athena.";
        try {
          if (
            used ||
            req.method !== "GET" ||
            req.headers.host !== new URL(redirect).host ||
            !req.url?.startsWith("/auth/callback?")
          )
            unavailable();
          const params = new URL(req.url, redirect).searchParams;
          if (params.get("state") !== state || params.getAll("state").length !== 1)
            unavailable();
          used = true;
          server.close();
          failure = params.get("error") === "access_denied"
            ? "ChatGPT access was declined."
            : "OpenAI did not return a valid sign-in response.";
          if (params.has("iss") && params.get("iss") !== issuer) unavailable();
          if (
            params.has("error") ||
            params.getAll("code").length !== 1 ||
            params.getAll("client_id").length > 1
          )
            unavailable();
          const callback = stateFields.parse(Object.fromEntries(params));
          const id = client.parse(callback.client_id ?? known?.id);
          if (known && known.id !== id) unavailable();
          const body = new URLSearchParams({
            grant_type: "authorization_code",
            code: callback.code,
            client_id: id,
            code_verifier: verifier,
            redirect_uri: redirect,
            resource,
          });
          failure = "Athena could not exchange the authorization code with OpenAI. Start a new sign-in.";
          const grant = token.parse(
            JSON.parse(
              await bounded(issuer + "/api/accounts/oauth/token", {
                method: "POST",
                body,
              }),
            ),
          );
          failure = "Athena could not verify the ChatGPT identity or registration. Start a new sign-in.";
          const subject = await verifyAccount(grant.id_token, id, nonce);
          if (known && known.subject !== subject) unavailable();
          failure = "OpenAI did not grant ChatGPT plan usage. Check your workspace permissions.";
          if (!["resource.invoke", "chatgpt.tokens.use.direct"].every(permission =>
            grant.scope.split(" ").includes(permission))) unavailable();
          failure = "This connection was cancelled or replaced. Start a new sign-in.";
          if (this.attempts.get(scope) !== cancel) unavailable();
          failure = "ChatGPT authorised the account, but Athena could not load eligible models. Check plan access and your Athena session.";
          await accept(grant.access_token, Date.now() + grant.expires_in * 1000);
          this.registrations.set(scope, { id, subject });
          res.end("Connected to Athena. Return to the original tab to choose a model.");
        } catch {
          res.statusCode = 400;
          res.end(failure + " Return to Athena.");
        } finally {
          if (used) cancel();
        }
      })();
    });
    server.maxConnections = 5;
    server.requestTimeout = 10000;
    server.headersTimeout = 10000;
    const cancel = () => {
      if (this.attempts.get(scope) === cancel) this.attempts.delete(scope);
      clearTimeout(timer);
      if (server.listening) server.close();
    };
    const timer = setTimeout(cancel, 300000);
    timer.unref();
    this.attempts.set(scope, cancel);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") unavailable();
    redirect = "http://127.0.0.1:" + address.port + "/auth/callback";
    const fields = new URLSearchParams({
      client_id: known?.id ?? "dynamic_agent_client",
      ext_agent_host_id: this.hostId,
      ...(!known ? { agent_name_hint: "Athena OS" } : {}),
      response_type: "code",
      redirect_uri: redirect,
      scope:
        "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
      resource,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    return issuer + "/api/accounts/authorize?" + fields.toString();
  }
}
