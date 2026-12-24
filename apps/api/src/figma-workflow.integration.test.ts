import {
  AuthSuccessResponseSchema,
  canonicalizeExecutionPayload,
  CrossDeviceCommandSchema,
  CrossDeviceUtteranceResponseSchema,
  CsrfTokenResponseSchema,
  Ed25519PublicKeySchema,
  ExecutionDetailResponseSchema,
  ExecutionExportResponseSchema,
  ExecutionListResponseSchema,
  NativeCapabilityDispatchRequestSchema,
  NativeProviderDashboardResponseSchema,
  NativeProviderExecutionTransportResultSchema,
  TrustedApplicationRecordSchema,
} from "@alexa-control/shared";
import { expect, it, vi } from "vitest";

import { ReadOnlyExecutionClient } from "../../mac-agent/electron/execution/execution-client.js";
import { MacNativeProviderHost } from "../../mac-agent/electron/native-providers.js";
import { buildApi } from "./app.js";
import { InMemoryApplicationAdapterStore } from "./application-adapters/store.js";
import type { ServerExecutionSigner } from "./execution/server-key-store.js";
import { BUILT_IN_TOOLS } from "./governance/defaults.js";
import { InMemoryGovernanceStore } from "./governance/store.js";
import { DevelopmentLoopbackNetworkVerifier } from "./identity/network.js";
import { InMemoryIdentityStore } from "./identity/store.js";

const origin = "http://localhost:5173";
const request = {
  providerId: "provider.figma",
  applicationId: "figma",
  capability: "launch",
  arguments: {},
};

async function ephemeralIdentity() {
  const keys = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  return {
    privateKey: keys.privateKey,
    publicKey: Ed25519PublicKeySchema.parse({ kty: "OKP", crv: "Ed25519", x: jwk.x }),
    fingerprint: "SHA256:figma-acceptance-fixture",
  };
}

async function runWorkflow(live: boolean) {
  const server = await ephemeralIdentity();
  const device = await ephemeralIdentity();
  const signer: ServerExecutionSigner = {
    privateKey: server.privateKey,
    publicKeyX: server.publicKey.x,
    fingerprint: server.fingerprint,
    async sign(envelope) {
      const signature = await crypto.subtle.sign(
        "Ed25519",
        server.privateKey,
        new TextEncoder().encode(canonicalizeExecutionPayload(envelope)),
      );
      return {
        ...envelope,
        signatureAlgorithm: "Ed25519",
        signature: Buffer.from(signature).toString("base64url"),
      };
    },
  };
  const identityStore = new InMemoryIdentityStore();
  const applicationAdapterStore = new InMemoryApplicationAdapterStore();
  const governanceStore = new InMemoryGovernanceStore(BUILT_IN_TOOLS, false);
  const app = await buildApi({
    corsOrigin: origin,
    privateNetworkRequired: true,
    nodeEnvironment: "test",
    logger: false,
    networkVerifier: new DevelopmentLoopbackNetworkVerifier(),
    identityStore,
    applicationAdapterStore,
    governanceStore,
    readOnlyExecutionEnabled: true,
    serverExecutionSigner: signer,
  });
  const calls: string[] = [];
  const host = live
    ? new MacNativeProviderHost()
    : new MacNativeProviderHost((executable, args) => {
        calls.push([executable, ...args].join(" "));
        return Promise.resolve();
      });
  let invoked = 0;
  let client: ReadOnlyExecutionClient | undefined;
  try {
    const apiBaseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const auth = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: { origin },
      payload: {
        email: "workflow@example.test",
        displayName: "Acceptance owner",
        password: "Fictional-Celestial-2026!",
      },
    });
    expect(auth.statusCode).toBe(200);
    const ownerId = AuthSuccessResponseSchema.parse(auth.json()).user.id;
    const cookie = auth.cookies.find((item) => item.name === "alexa_session");
    expect(cookie).toBeDefined();
    const headers = { origin, cookie: `${cookie!.name}=${cookie!.value}` };
    const csrf = await app.inject({ url: "/api/security/csrf", headers });
    const mutationHeaders = {
      ...headers,
      "x-csrf-token": CsrfTokenResponseSchema.parse(csrf.json()).token,
    };
    const deviceId = crypto.randomUUID();
    const now = new Date().toISOString();
    identityStore.createDevice({
      id: deviceId,
      ownerId,
      deviceName: "Acceptance Mac",
      deviceType: "MAC_AGENT",
      trustStatus: "TRUSTED",
      publicKey: device.publicKey,
      fingerprint: device.fingerprint,
      pairingRequestTokenHash: "a".repeat(64),
      pairedAt: now,
      createdAt: now,
      lastSeen: now,
      revokedAt: null,
      capabilities: [],
      metadata: {},
    });

    client = new ReadOnlyExecutionClient(
      apiBaseUrl,
      deviceId,
      device,
      signer.publicKeyX,
      750,
      { maxFileReadBytes: 1024, maxGitOutputBytes: 1024, maxGitEntries: 10 },
      {
        status: () => ({
          ...host.status(false),
          available: live ? process.platform === "darwin" : true,
        }),
        execute: (input) => {
          invoked += 1;
          return host.execute(input);
        },
      },
      fetch,
      undefined,
      undefined,
      undefined,
      (execution) => {
        if (
          execution.toolName !== "native.provider_capability" ||
          execution.ownerId !== ownerId ||
          !isFixtureLaunch(execution.arguments)
        )
          throw new Error("Unexpected execution in the Figma acceptance fixture.");
      },
    );
    client.start();
    await vi.waitFor(
      async () => {
        const dashboard = await app.inject({ url: "/api/native-providers", headers });
        expect(
          NativeProviderDashboardResponseSchema.parse(dashboard.json()).nativeProviders,
        ).toContainEqual(
          expect.objectContaining({ id: "provider.figma", status: "healthy" }),
        );
      },
      { timeout: 10_000 },
    );

    const clientInstanceId = crypto.randomUUID();
    const registered = await app.inject({
      method: "POST",
      url: "/api/cross-device/clients",
      headers: mutationHeaders,
      payload: {
        clientInstanceId,
        clientType: "WEB",
        displayName: "Acceptance Web",
        platform: "test",
        capabilities: ["NAVIGATE_TO_ROUTE"],
        currentRoute: "/",
      },
    });
    expect(registered.statusCode).toBe(200);

    const command = {
      utterance: "Open Figma on Acceptance Mac",
      clientInstanceId,
      clientType: "WEB",
      conversationId: null,
      currentRoute: "/",
      idempotencyKey: crypto.randomUUID(),
    };
    const submit = (payload: typeof command) =>
      app.inject({
        method: "POST",
        url: "/api/cross-device/commands",
        headers: mutationHeaders,
        payload,
      });
    const denied = CrossDeviceUtteranceResponseSchema.parse(
      (await submit(command)).json(),
    ).command;
    expect(denied).toMatchObject({ status: "REJECTED", executionRequestId: null });
    expect(invoked).toBe(0);

    const trustedFigma = TrustedApplicationRecordSchema.parse({
      id: "figma",
      ownerId,
      applicationName: "Figma",
      bundleIdentifier: "com.figma.Desktop",
      stableIdentifier: "figma",
      applicationVersion: "fixture",
      executablePath: null,
      executablePathUserSupplied: false,
      codeSignature: "not_verified",
      permissionsGranted: [],
      capabilities: ["navigation"],
      status: "trusted",
      lastSeenAt: now,
      trustLevel: "semantic_read",
      securityProfile: "strict",
      createdAt: now,
      updatedAt: now,
    });
    applicationAdapterStore.saveTrustedApplication(trustedFigma);
    const missingPermission = CrossDeviceUtteranceResponseSchema.parse(
      (await submit({ ...command, idempotencyKey: crypto.randomUUID() })).json(),
    ).command;
    expect(missingPermission).toMatchObject({
      status: "REJECTED",
      executionRequestId: null,
    });
    applicationAdapterStore.saveTrustedApplication({
      ...trustedFigma,
      permissionsGranted: ["navigate"],
    });
    governanceStore.activateEmergencyStop(new Date().toISOString());
    const stopped = CrossDeviceUtteranceResponseSchema.parse(
      (await submit({ ...command, idempotencyKey: crypto.randomUUID() })).json(),
    ).command;
    expect(stopped).toMatchObject({ status: "REJECTED", executionRequestId: null });
    expect(invoked).toBe(0);
    governanceStore.releaseEmergencyStop(new Date().toISOString());

    const launchCommand = { ...command, idempotencyKey: crypto.randomUUID() };
    const dispatched = CrossDeviceUtteranceResponseSchema.parse(
      (await submit(launchCommand)).json(),
    ).command;
    expect(dispatched).toMatchObject({ status: "DISPATCHED", targetId: deviceId });
    const replay = CrossDeviceUtteranceResponseSchema.parse(
      (await submit(launchCommand)).json(),
    ).command;
    expect(replay?.id).toBe(dispatched?.id);

    // Wait for the real client to sign and submit its result, then verify both
    // the user-facing cross-device receipt and the authenticated result detail.
    await vi.waitFor(
      async () => {
        const result = await app.inject({
          url: `/api/cross-device/commands/${dispatched!.id}`,
          headers,
        });
        expect(CrossDeviceCommandSchema.parse(result.json()).status).toBe("SUCCEEDED");
      },
      { timeout: 20_000, interval: 200 },
    );
    const detail = await app.inject({
      url: `/api/executions/${dispatched!.executionRequestId}`,
      headers,
    });
    expect(detail.statusCode, detail.body).toBe(200);
    const view = ExecutionDetailResponseSchema.parse(detail.json());
    const result = view.result;
    expect(view.request).not.toHaveProperty("workspaceRootPath");
    expect(view.request).not.toHaveProperty("blockedPatterns");
    const list = await app.inject({ url: "/api/executions", headers });
    expect(ExecutionListResponseSchema.parse(list.json())).toContainEqual(view.request);
    const exported = await app.inject({
      url: `/api/executions/${dispatched!.executionRequestId}/export`,
      headers,
    });
    expect(ExecutionExportResponseSchema.parse(exported.json()).request).toEqual(
      view.request,
    );
    expect(result).toMatchObject({
      status: "SUCCEEDED",
      deviceId,
      toolName: "native.provider_capability",
    });
    expect(
      NativeProviderExecutionTransportResultSchema.parse(result?.result),
    ).toMatchObject({
      providerId: "provider.figma",
      applicationId: "figma",
      capability: "launch",
      status: "verified",
      verified: true,
    });
    expect(invoked).toBe(1);
    expect(identityStore.listAudit(ownerId, 100)).toContainEqual(
      expect.objectContaining({
        eventType: "EXECUTION_REQUEST_CREATED",
        deviceId,
      }),
    );
    if (!live)
      expect(calls).toEqual([
        "/usr/bin/open -b com.figma.Desktop",
        "/usr/bin/pgrep -x Figma",
      ]);
  } finally {
    client?.stop();
    await app.close();
  }
}

function isFixtureLaunch(input: unknown) {
  const parsed = NativeCapabilityDispatchRequestSchema.safeParse(input);
  return (
    parsed.success &&
    parsed.data.providerId === request.providerId &&
    parsed.data.applicationId === request.applicationId &&
    parsed.data.capability === request.capability &&
    Object.keys(parsed.data.arguments).length === 0
  );
}

it("routes Figma launch through signed Athena execution and an injected macOS fixture", () =>
  runWorkflow(false));
it.skipIf(
  process.platform !== "darwin" || process.env.ATHENA_LIVE_FIGMA_WORKFLOW !== "1",
)(
  "launches installed Figma through the signed Athena workflow",
  () => runWorkflow(true),
  40_000,
);
