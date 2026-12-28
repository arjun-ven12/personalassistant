import type { FastifyInstance } from "fastify";

import type { ApiRouteContext } from "./context.js";
import {
  action,
  catalog,
  localModels,
  type ModelConnections,
  unavailable,
} from "../commercial/model-connections.js";
import { ChatGPTLogin } from "../commercial/chatgpt-login.js";
import { ApiSecurityError } from "../identity/errors.js";
import { hasSensitiveMemoryContent } from "../memory/sensitive-content.js";
import {
  withLocalCompute,
  type LocalComputeContext,
} from "../commercial/compute-runtime.js";

export function registerModelConnections(
  app: FastifyInstance,
  context: ApiRouteContext,
  models: ModelConnections,
  local: boolean,
  zeroSpendPreview = false,
) {
  const read = [
    context.security.requireAuthentication,
    context.companyContext.requireCompany,
  ];
  const write = [
    ...read,
    context.security.requireTrustedOrigin,
    context.security.requireCsrf,
  ];
  const login =
    local && !zeroSpendPreview
      ? new ChatGPTLogin("urn:uuid:" + crypto.randomUUID())
      : undefined;
  const resolve = (request: Parameters<typeof context.companyContext.get>[0]) => {
    const company = context.companyContext.get(request);
    const identity = context.security.getIdentity(request);
    if (!company.companyId || company.ownerId !== identity.user.id) unavailable();
    return { identity, scope: company.ownerId + ":" + company.companyId };
  };
  const localCatalog = async () =>
    models.enabled
      ? (await catalog("local", "").catch(() => [])).filter((id) =>
          localModels.includes(id),
        )
      : [];
  app.get("/api/model-connections", { preHandler: read }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { scope, identity } = resolve(request);
    const workspace = models.workspace(scope);
    const connections = [...workspace.links]
      .filter(
        ([, link]) => link.expires > Date.now() && link.session === identity.session.id,
      )
      .map(([source, link]) => ({
        source,
        connectionId: link.id,
        models: link.models,
        expiresAt: new Date(link.expires).toISOString(),
      }));
    return {
      stopped: await context.emergencyStopActive(),
      downloads:
        models.enabled && request.ip === "127.0.0.1" && login ? localModels : [],
      connections,
      local: await localCatalog(),
      specialist: workspace.specialist ?? null,
      engineering: workspace.engineering ?? null,
      signIn: !!login && request.ip === "127.0.0.1",
      customer:
        (await context.commercialBoundary?.accountKind(identity.user.id)) ===
        "CUSTOMER",
    };
  });
  app.post(
    "/api/model-connections",
    {
      preHandler: write,
      bodyLimit: 4096,
      config: { rateLimit: { max: 15, timeWindow: 60000 } },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const { scope, identity } = resolve(request);
      const parsed = action.safeParse(request.body);
      if (!parsed.success) unavailable();
      const data = parsed.data;
      if (
        zeroSpendPreview &&
        (data.action === "connect" ||
          data.action === "signin" ||
          data.action === "download" ||
          (data.action === "choose" && data.source !== "local"))
      )
        throw new ApiSecurityError(
          403,
          "LOCAL_COMPUTE_DENIED",
          "The isolated compute preview allows installed local models only.",
        );
      const workspace = models.workspace(scope);
      if (data.action !== "test") {
        await context.securityState.consumeGrant(identity, "modify_security_settings");
        await context.governanceAudit({
          eventType: "COMMERCIAL_CONFIGURATION_UPDATED",
          ownerId: identity.user.id,
          requestId: request.id,
          ipAddress: request.ip,
          outcome: "SUCCESS",
          reason: "Authorised model connection operation.",
          metadata: { operation: data.action },
        });
      }
      if (data.action === "disconnect") {
        if (data.source === "local") unavailable();
        if (data.source === "chatgpt") login?.cancel(scope);
        workspace.links.delete(data.source);
        // Retain the choice so a revoked connection cannot redirect a queued job.
        return {};
      }

      try {
        if (data.action === "download") {
          if (await context.emergencyStopActive())
            throw new ApiSecurityError(
              403,
              "EMERGENCY_STOP",
              "Emergency stop is active.",
            );
          if (!login || request.ip !== "127.0.0.1") unavailable();
          await models.download(data.model);
          return {};
        }
        if (data.action === "signin") {
          if (!login || request.ip !== "127.0.0.1") unavailable();
          const url = await login.begin(scope, (access, expires) =>
            models.connect(scope, identity.session.id, "chatgpt", access, expires),
          );
          return { url };
        }
        if (data.action === "connect") {
          await models.connect(
            scope,
            identity.session.id,
            data.source,
            data.credential,
          );
          return {};
        }
        if (data.action === "choose") {
          if (
            data.target === "engineering" &&
            !(await context.commercialBoundary?.engineeringAccess(identity.user.id))
          )
            unavailable();
          if (data.source === "local") {
            if (!(await localCatalog()).includes(data.model)) unavailable();
          } else {
            const record = workspace.links.get(data.source);
            if (
              data.target === "engineering" ||
              !record ||
              record.session !== identity.session.id ||
              record.expires <= Date.now() ||
              !record.models.includes(data.model)
            )
              unavailable();
          }
          workspace[data.target] = { source: data.source, model: data.model };
          return {};
        }
        if (data.action === "test") {
          if (!models.usage || !context.commercialBoundary)
            throw new ApiSecurityError(
              503,
              "METER_OFFLINE",
              "Account metering unavailable.",
            );
          if (await context.emergencyStopActive())
            throw new ApiSecurityError(
              403,
              "EMERGENCY_STOP",
              "Emergency stop is active.",
            );
          if (hasSensitiveMemoryContent(data.prompt))
            throw new ApiSecurityError(
              403,
              "PRIVATE_MODEL_INPUT",
              "Remove private content before testing.",
            );
          const selected = workspace.specialist;
          if (!selected)
            throw new ApiSecurityError(409, "MODEL_REQUIRED", "Choose a model first.");
          if (
            selected.source !== "local" &&
            workspace.links.get(selected.source)?.session !== identity.session.id
          )
            unavailable();
          const metered =
            (await context.commercialBoundary?.accountKind(identity.user.id)) ===
            "CUSTOMER";
          const usageId = crypto.randomUUID();
          const compute: LocalComputeContext = {
            companyId: context.companyContext.get(request).companyId,
            workload: "conversation",
          };
          if (metered) {
            if (selected.source !== "local")
              throw new ApiSecurityError(
                409,
                "LOCAL_COMPUTE_DENIED",
                "External inference is disabled in the zero-spend compute runtime.",
              );
            await context.commercialBoundary?.assertSessionRoute(
              identity.user.id,
              "POST",
              "/api/agents/tasks",
            );
            await models.usage.reserve(identity.user.id, usageId, 1, true, compute);
          }
          let delivered = false;
          try {
            const invokeLocal = (signal?: AbortSignal, timeoutMs = 60000) =>
              models.local(selected.model).generate(
                {
                  requestId: crypto.randomUUID(),
                  purpose: "REASONING",
                  input: [
                    { role: "user", content: [{ type: "text", text: data.prompt }] },
                  ],
                  outputMode: "TEXT",
                  maxOutputTokens: 128,
                  timeoutMs,
                },
                signal ? { signal } : {},
              );
            const result =
              selected.source === "local"
                ? metered
                  ? await withLocalCompute({
                      timeoutMs: 60000,
                      check: async () => {
                        if (await context.emergencyStopActive())
                          throw new ApiSecurityError(
                            403,
                            "EMERGENCY_STOP",
                            "Emergency stop is active.",
                          );
                        return models.usage!.checkLocal(
                          identity.user.id,
                          usageId,
                          compute,
                        );
                      },
                      invoke: invokeLocal,
                    })
                  : await invokeLocal()
                : await models.generate(
                    scope,
                    "Answer in plain text under 80 words. No tools or actions.",
                    data.prompt,
                    identity.session.id,
                  );
            if (await context.emergencyStopActive())
              throw new ApiSecurityError(
                403,
                "EMERGENCY_STOP",
                "Emergency stop is active.",
              );
            const answer = result.outputText?.trim();
            if (!answer || answer.length > 3000 || hasSensitiveMemoryContent(answer))
              throw new ApiSecurityError(
                422,
                "MODEL_RESPONSE_INVALID",
                "Invalid model reply.",
              );
            delivered = true;
            return { answer };
          } finally {
            if (metered)
              await models.usage.settle(
                identity.user.id,
                usageId,
                delivered ? 1 : 0,
                !delivered,
              );
          }
        }
        unavailable();
      } catch (error) {
        if (error instanceof ApiSecurityError) throw error;
        throw new ApiSecurityError(
          422,
          "MODEL_UNAVAILABLE",
          "Unable to complete the model request. Check the provider, credential or selected model.",
        );
      }
    },
  );
}
