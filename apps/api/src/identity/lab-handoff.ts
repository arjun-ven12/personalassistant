import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from "node:crypto";
import {
  LabHandoffAcceptSchema,
  LabHandoffChallengeSchema as nonce,
  LabHandoffOriginSchema as origin,
} from "@alexa-control/shared";
import type { Pool } from "pg";
import { z } from "zod";
import { ApiSecurityError } from "./errors.js";
import type { AuthenticatedIdentity } from "./types.js";

const uuid = z.string().uuid();
const Claims = z
  .object({
    purpose: z.literal("athena-lab-session-v1"),
    issuer: origin,
    audience: origin,
    subject: uuid,
    challenge: nonce,
    nonce,
    expiresAt: z.number().int().positive(),
  })
  .strict();

const EncodedProof = LabHandoffAcceptSchema.shape.proof;

export const labProjectionEmail = (id: string) =>
  `athena-lab-${uuid.parse(id)}@handoff.invalid`;

export function newLabHandoffChallenge() {
  const secret = randomBytes(32).toString("base64url");
  return { secret, challenge: hashChallenge(secret) };
}

function hashChallenge(secret: string) {
  return createHash("sha256").update(secret).digest("base64url");
}

const deny = () =>
  new ApiSecurityError(
    403,
    "LAB_HANDOFF_DENIED",
    "The Lab sign-in could not be verified.",
  );

export type LabHandoffBoundary = {
  issuer: string;
  audience: string;
  founderId: string;
  key: KeyObject;
};
const lifetimeMs = 60_000;

export function issueLabHandoff(
  boundary: LabHandoffBoundary,
  identity: AuthenticatedIdentity,
  challenge: string,
  now = Date.now(),
) {
  if (
    boundary.key.type !== "private" ||
    boundary.key.asymmetricKeyType !== "ed25519" ||
    identity.user.id !== boundary.founderId ||
    identity.session.userId !== identity.user.id ||
    !Number.isFinite(Date.parse(identity.session.absoluteExpiresAt)) ||
    !Number.isFinite(Date.parse(identity.session.idleExpiresAt)) ||
    identity.user.accountStatus !== "ACTIVE" ||
    identity.session.revokedAt !== null ||
    Math.min(
      Date.parse(identity.session.absoluteExpiresAt),
      Date.parse(identity.session.idleExpiresAt),
    ) <= now
  )
    throw deny();
  const claims = Claims.parse({
    purpose: "athena-lab-session-v1",
    issuer: boundary.issuer,
    audience: boundary.audience,
    subject: identity.user.id,
    challenge,
    nonce: randomBytes(32).toString("base64url"),
    expiresAt: Math.min(
      now + lifetimeMs,
      Date.parse(identity.session.absoluteExpiresAt),
      Date.parse(identity.session.idleExpiresAt),
    ),
  });
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${sign(null, Buffer.from(body, "ascii"), boundary.key).toString("base64url")}`;
}

export interface LabHandoffReplayStore {
  consume(digest: string, expiresAt: Date, now: Date): Promise<boolean>;
}

/** The unique key is authoritative across processes. Cleanup only removes expired proofs. */
export class PostgresLabHandoffReplayStore implements LabHandoffReplayStore {
  constructor(private readonly pool: Pool) {}

  async consume(digest: string, expiresAt: Date, now: Date) {
    const result = await this.pool.query(
      `WITH expired AS (
         DELETE FROM lab_handoff_consumed WHERE expires_at <= $3
       )
       INSERT INTO lab_handoff_consumed(digest, expires_at)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [digest, expiresAt, now],
    );
    return result.rowCount === 1;
  }
}

export async function acceptLabHandoff(
  boundary: LabHandoffBoundary,
  proof: string,
  challengeCookie: string,
  replay: LabHandoffReplayStore,
  now = Date.now(),
) {
  const encoded = EncodedProof.safeParse(proof);
  if (
    !encoded.success ||
    !nonce.safeParse(challengeCookie).success ||
    boundary.key.type !== "public" ||
    boundary.key.asymmetricKeyType !== "ed25519"
  )
    throw deny();
  const [body, signature] = encoded.data.split(".") as [string, string];
  if (
    !verify(
      null,
      Buffer.from(body, "ascii"),
      boundary.key,
      Buffer.from(signature, "base64url"),
    )
  )
    throw deny();
  let claims: z.infer<typeof Claims>;
  try {
    claims = Claims.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    throw deny();
  }
  if (
    claims.issuer !== boundary.issuer ||
    claims.audience !== boundary.audience ||
    claims.subject !== boundary.founderId ||
    claims.expiresAt <= now ||
    claims.expiresAt > now + lifetimeMs ||
    !timingSafeEqual(
      Buffer.from(claims.challenge),
      Buffer.from(hashChallenge(challengeCookie)),
    )
  )
    throw deny();
  const digest = createHash("sha256").update(claims.nonce).digest("hex");
  if (!(await replay.consume(digest, new Date(claims.expiresAt), new Date(now))))
    throw deny();
  return claims.subject;
}

export function readLabHandoffConfiguration(values: Record<string, unknown>) {
  const settings = z
    .object({
      LAB_HANDOFF_ROLE: z.enum(["off", "issuer", "receiver"]).default("off"),
      LAB_HANDOFF_ISSUER_ORIGIN: origin.optional(),
      LAB_HANDOFF_AUDIENCE_ORIGIN: origin.optional(),
      LAB_HANDOFF_FOUNDER_ID: uuid.optional(),
      LAB_HANDOFF_KEY_B64: z
        .string()
        .min(32)
        .max(512)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/)
        .optional(),
    })
    .parse(values);
  const role = settings.LAB_HANDOFF_ROLE;
  if (role === "off") return null;
  const key = Buffer.from(settings.LAB_HANDOFF_KEY_B64 ?? "", "base64");
  try {
    const parsed =
      role === "issuer"
        ? createPrivateKey({ key, format: "der", type: "pkcs8" })
        : createPublicKey({ key, format: "der", type: "spki" });
    if (parsed.asymmetricKeyType !== "ed25519") throw new Error();
    return {
      role,
      boundary: {
        issuer: origin.parse(settings.LAB_HANDOFF_ISSUER_ORIGIN),
        audience: origin.parse(settings.LAB_HANDOFF_AUDIENCE_ORIGIN),
        founderId: uuid.parse(settings.LAB_HANDOFF_FOUNDER_ID),
        key: parsed,
      },
    } as const;
  } catch {
    throw new Error("LAB_HANDOFF_CONFIGURATION_INVALID");
  } finally {
    key.fill(0);
  }
}
