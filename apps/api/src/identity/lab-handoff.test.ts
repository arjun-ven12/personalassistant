import { generateKeyPairSync, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { acceptLabHandoff, issueLabHandoff, newLabHandoffChallenge } from "./lab-handoff.js";
import type { AuthenticatedIdentity } from "./types.js";

it("binds the founder proof to an active session and one receiver challenge", async () => {
  const keys = generateKeyPairSync("ed25519");
  const founderId = randomUUID();
  const issuer = {
    founderId,
    issuer: "https://issuer.example.org",
    audience: "https://receiver.example.org",
    key: keys.privateKey,
  };
  const receiver = { ...issuer, key: keys.publicKey };
  const { secret, challenge } = newLabHandoffChallenge();
  const now = Date.now();
  const expiry = new Date(now + 10000).toISOString();
  const identity = {
    user: { id: founderId, accountStatus: "ACTIVE" },
    session: { userId: founderId, revokedAt: null, absoluteExpiresAt: expiry, idleExpiresAt: expiry },
  } as AuthenticatedIdentity;
  const issue = () => issueLabHandoff(issuer, identity, challenge, now);
  const proof = issue();
  const used = new Set<string>();
  const replay = {
    consume(digest: string) {
      if (used.has(digest)) return Promise.resolve(false);
      used.add(digest);
      return Promise.resolve(true);
    },
  };
  await expect(acceptLabHandoff(receiver, proof, newLabHandoffChallenge().secret, replay, now)).rejects.toThrow();
  await expect(acceptLabHandoff(receiver, proof, secret, replay, now)).resolves.toBe(founderId);
  await expect(acceptLabHandoff(receiver, proof, secret, replay, now)).rejects.toThrow();
  identity.session.userId = randomUUID();
  expect(issue).toThrow();
  identity.session.userId = founderId;
  identity.session.idleExpiresAt = "invalid";
  expect(issue).toThrow();
  identity.session.idleExpiresAt = expiry;
  identity.user.id = identity.session.userId = randomUUID();
  expect(issue).toThrow();
});
