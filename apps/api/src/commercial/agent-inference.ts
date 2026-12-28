import type { AIInferenceResponse, EngineeringSharing } from "@alexa-control/shared";
import type { ModelConnections } from "./model-connections.js";
import type {
  AIStructuredInferenceRequest,
  AIStructuredInferenceResponse,
} from "../ai/provider.js";
import type { AgentOsService } from "../agents/os-service.js";
import { hasSensitiveMemoryContent } from "../memory/sensitive-content.js";
import { OllamaProvider } from "../ai/providers/ollama.js";
import { OllamaLocalRuntime } from "../local-ai/runtime.js";
import { ApiSecurityError } from "../identity/errors.js";
import type { PostgresDatabase } from "../persistence/database.js";
import { CommercialUsageService } from "./usage.js";
import type { CommercialAccessBoundary } from "./access-boundary.js";
import { companyScope } from "../companies/scope.js";
import {
  withLocalCompute,
  readLocalComputeAdmission,
  type LocalComputeContext,
} from "./compute-runtime.js";

// Customer inference uses the dedicated local runtime or a specifically authorised connection.
export class CustomerAgentInference {
  private readonly usage: CommercialUsageService;
  private readonly provider?: OllamaProvider;
  constructor(
    private readonly database: PostgresDatabase,
    private readonly boundary: CommercialAccessBoundary,
    enabled: boolean,
    private readonly os: () => AgentOsService,
    private readonly connections?: ModelConnections,
    private readonly stopped?: () => Promise<boolean>,
  ) {
    this.usage = new CommercialUsageService(database);
    if (enabled)
      this.provider = new OllamaProvider(
        new OllamaLocalRuntime("http://127.0.0.1:11589", (url, init) =>
          fetch(url, { ...init, redirect: "error" }),
        ),
        "gemma3:4b",
        true,
        1,
      );
  }
  async authoriseProject(
    ownerId: string,
    companyId: string,
    sessionId: string,
    sharing: EngineeringSharing,
  ) {
    if (
      !this.connections ||
      !this.provider ||
      companyScope.companyId(ownerId) !== companyId
    )
      throw new ApiSecurityError(
        403,
        "PROJECT_SHARING_DENIED",
        "ChatGPT is unavailable for this workspace.",
      );
    await readLocalComputeAdmission(
      this.database,
      ownerId,
      { companyId, workload: "engineering" },
      true,
    );
    await this.connections.projectConnection(
      ownerId + ":" + companyId,
      sharing,
      sessionId,
    );
  }

  async engineeringProvider(
    ownerId: string,
    companyId: string,
    sharing?: EngineeringSharing,
    objectiveId?: string,
  ) {
    if (!(await this.boundary.engineeringAccess(ownerId))) return;
    if (!this.provider || companyScope.companyId(ownerId) !== companyId)
      throw new ApiSecurityError(
        403,
        "CUSTOMER_SCOPE_REQUIRED",
        "An active engineering company is required.",
      );
    const compute: LocalComputeContext = {
      companyId,
      workload: "engineering",
      ...(objectiveId ? { objectiveId } : {}),
    };
    await readLocalComputeAdmission(this.database, ownerId, compute, Boolean(sharing));
    const scope = ownerId + ":" + companyId;
    const connections = this.connections;
    if (sharing) {
      if (!connections)
        throw new ApiSecurityError(
          403,
          "PROJECT_SHARING_DENIED",
          "ChatGPT is unavailable.",
        );
      await connections.projectConnection(scope, sharing);
    }
    const selected = connections?.workspace(scope).engineering;
    const provider =
      selected && connections ? connections.local(selected.model) : this.provider;
    return {
      provider,
      sharing,
      invoke: async (
        request: AIStructuredInferenceRequest<unknown>,
        signal: AbortSignal,
      ) => {
        const id = crypto.randomUUID();
        this.checkText(
          JSON.stringify(request.input),
          JSON.stringify(request.context ?? []),
        );
        await this.usage.reserve(ownerId, id, 1, true, compute);
        let success = false;
        try {
          await this.boundary.engineeringAccess(ownerId);
          signal.throwIfAborted();
          if (await this.stopped?.())
            throw new ApiSecurityError(
              403,
              "EMERGENCY_STOP",
              "Emergency stop is active.",
            );
          const result = await withLocalCompute<AIStructuredInferenceResponse<unknown>>(
            {
              signal,
              timeoutMs: request.timeoutMs ?? 120000,
              check: async () => {
                await this.boundary.engineeringAccess(ownerId);
                if (await this.stopped?.())
                  throw new ApiSecurityError(
                    403,
                    "EMERGENCY_STOP",
                    "Emergency stop is active.",
                  );
                return this.usage.checkLocal(ownerId, id, compute);
              },
              invoke: (boundedSignal, timeoutMs) =>
                sharing && connections
                  ? this.projectInference(
                      connections,
                      scope,
                      sharing,
                      { ...request, timeoutMs },
                      boundedSignal,
                    )
                  : provider.generateStructured(
                      { ...request, timeoutMs },
                      { signal: boundedSignal },
                    ),
            },
          );
          signal.throwIfAborted();
          await this.boundary.engineeringAccess(ownerId);
          success = true;
          return result;
        } finally {
          await this.usage.settle(ownerId, id, success ? 1 : 0, !success);
        }
      },
    };
  }

  private async projectInference(
    connections: ModelConnections,
    scope: string,
    sharing: EngineeringSharing,
    request: AIStructuredInferenceRequest<unknown>,
    signal: AbortSignal,
  ): Promise<AIStructuredInferenceResponse<unknown>> {
    const prompt = JSON.stringify({
      input: request.input,
      context: request.context ?? [],
    });
    if (
      prompt.length > 120000 ||
      /(?:AIza[\w-]{30,}|Bearer [\w.-]{12,}|-----BEGIN [A-Z ]+PRIVATE KEY|\b(?:credentials?|tokens?)\s*[:=])/i.test(
        prompt,
      )
    )
      throw new ApiSecurityError(
        403,
        "PRIVATE_MODEL_INPUT",
        "Project context is too large or may contain sensitive data.",
      );
    const system = [
      ...(request.systemInstructions ?? []),
      "Return one JSON object only. Match this schema: " +
        JSON.stringify(request.jsonSchema ?? {}),
    ].join("\n");
    const result = await connections.generate(scope, system, prompt, undefined, {
      sharing,
      signal,
    });
    const parsed = request.schema.safeParse(JSON.parse(result.outputText));
    if (!parsed.success || hasSensitiveMemoryContent(result.outputText))
      throw new ApiSecurityError(
        422,
        "MODEL_RESPONSE_INVALID",
        "ChatGPT did not return a valid engineering result.",
      );
    return { ...result, structuredOutput: parsed.data };
  }

  async applies(ownerId: string) {
    if ((await this.boundary.accountKind(ownerId)) !== "CUSTOMER") return false;
    if (!this.provider || !companyScope.companyId(ownerId))
      throw new ApiSecurityError(
        503,
        "CUSTOMER_MODEL_OFFLINE",
        "Customer inference needs an active company and a dedicated local model.",
      );
    return true;
  }
  checkText(...values: string[]) {
    if (hasSensitiveMemoryContent(...values))
      throw new ApiSecurityError(
        403,
        "CUSTOMER_INPUT_PRIVATE",
        "Remove sensitive information from the assignment.",
      );
  }

  async run(
    ownerId: string,
    agentId: string,
    role: string,
    objective: string,
    assignmentId: string,
    requestId: string,
    _authSessionId?: string,
    workload: "conversation" | "workforce" = "workforce",
  ) {
    this.checkText(objective);
    const company = companyScope.companyId(ownerId);
    if (!company || (await this.boundary.accountKind(ownerId)) !== "CUSTOMER")
      throw new ApiSecurityError(
        403,
        "CUSTOMER_SCOPE_REQUIRED",
        "Customer company required.",
      );
    if (!this.provider)
      throw new ApiSecurityError(
        503,
        "CUSTOMER_MODEL_OFFLINE",
        "Dedicated customer inference is unavailable.",
      );
    if (await this.stopped?.())
      throw new ApiSecurityError(403, "EMERGENCY_STOP", "Emergency stop is active.");
    const id = crypto.randomUUID();
    const scope = ownerId + ":" + company;
    const connections = this.connections;
    const choice = connections?.workspace(scope).specialist;
    const compute: LocalComputeContext = {
      companyId: company,
      workload,
      agentId,
    };
    await readLocalComputeAdmission(
      this.database,
      ownerId,
      compute,
      Boolean(choice && choice.source !== "local"),
    );
    await this.usage.reserve(ownerId, id, 1, true, compute);
    let delivered = false;
    let openSession: string | undefined;
    try {
      if (companyScope.companyId(ownerId) !== company)
        throw new ApiSecurityError(403, "COMPANY_CHANGED", "Company changed.");
      const runtime = await this.os().startIsolatedDelegation({
        ownerId,
        managerAgentId: "engineering_manager",
        specialistAgentId: agentId,
        delegationId: assignmentId,
        task: objective,
        contextSummary:
          "User-supplied text only. No tools, memory or repository context.",
        memoryRefs: [],
        memoryScopes: [],
        capabilityRefs: [],
        skillRefs: [],
        knowledgeSourceRefs: [],
        contextTokenBudget: 2048,
        sandboxProfileId: "local_bounded",
        requestId,
      });
      openSession = runtime.session.id;
      await this.boundary.assertSessionRoute(ownerId, "POST", "/api/agents/tasks");
      if (await this.stopped?.())
        throw new ApiSecurityError(403, "EMERGENCY_STOP", "Emergency stop is active.");

      const provider =
        choice?.source === "local" && connections
          ? connections.local(choice.model)
          : this.provider;
      const result = await this.os().trackInference(runtime.session.id, () =>
        withLocalCompute<AIInferenceResponse>({
          timeoutMs: 120000,
          check: async () => {
            await this.boundary.assertSessionRoute(
              ownerId,
              "POST",
              "/api/agents/tasks",
            );
            if (await this.stopped?.())
              throw new ApiSecurityError(
                403,
                "EMERGENCY_STOP",
                "Emergency stop is active.",
              );
            return this.usage.checkLocal(ownerId, id, compute);
          },
          invoke: (signal, timeoutMs) =>
            provider.generate(
              {
                requestId: id,
                purpose: "REASONING",
                input: [{ role: "user", content: [{ type: "text", text: objective }] }],
                systemInstructions: [
                  `Act as Athena's ${role}. Answer the supplied request in plain text in under 100 words.`,
                  "Use only the supplied text. You cannot use tools, access files, contact people or execute actions. Do not claim any external action occurred.",
                ],
                outputMode: "TEXT",
                maxOutputTokens: 192,
                temperature: 0,
                timeoutMs,
              },
              { signal },
            ),
        }),
      );
      const answer = result.outputText?.trim();
      if (
        result.status !== "SUCCESS" ||
        !answer ||
        answer.length > 2000 ||
        hasSensitiveMemoryContent(answer)
      )
        throw new Error("Unusable model response");
      await this.boundary.assertSessionRoute(ownerId, "POST", "/api/agents/tasks");
      if (await this.stopped?.())
        throw new ApiSecurityError(403, "EMERGENCY_STOP", "Emergency stop is active.");
      const sessionId = openSession;
      openSession = undefined;
      await this.os().completeIsolatedDelegation({
        ownerId,
        sessionId,
        outputSummary: answer,
        confidence: 0,
        aiRequestId: result.requestId,
        providerId: "customer-ollama",
        modelId: result.modelId,
        artifactCount: 0,
        sandboxStatus: "UNAVAILABLE",
        errorCode: null,
        requestId,
      });
      delivered = true;
      return answer;
    } catch {
      if (openSession)
        await this.os().completeIsolatedDelegation({
          ownerId,
          sessionId: openSession,
          outputSummary: "No verified result.",
          confidence: 0,
          aiRequestId: id,
          providerId:
            choice && choice.source !== "local"
              ? "customer-" + choice.source
              : "customer-ollama",
          modelId: choice?.model ?? "gemma3:4b",
          artifactCount: 0,
          sandboxStatus: "UNAVAILABLE",
          errorCode: "CUSTOMER_INFERENCE_FAILED",
          requestId,
        });
      throw new ApiSecurityError(
        503,
        "CUSTOMER_INFERENCE_FAILED",
        "The selected model could not finish the assignment.",
      );
    } finally {
      await this.usage.settle(ownerId, id, delivered ? 1 : 0, !delivered);
    }
  }
}
