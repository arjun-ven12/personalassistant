import { z } from "zod";
import { createAIRuntime, createCanonicalAIServices } from "../ai/bootstrap.js";
import { OllamaLocalRuntime } from "../local-ai/runtime.js";

// Synthetic inputs only. No filesystem, workflow mutations, or external tools.
const cases = [
  {
    domain: "engineering",
    prompt:
      "Review this TypeScript function: function total(xs: number[]) { return xs.reduce((a,b)=>a+b); }. For inputs [], [4], [2,3], provide the expected results after fixing the empty-array bug, in that order, as strings.",
    expected: ["0", "4", "5"],
    manualMinutes: 2,
    assistedMinutes: 1,
  },
  {
    domain: "research",
    prompt:
      "Extract only the IDs of records that support the claim 'revenue increased', in source order. A: revenue grew 12%. B: headcount grew 5%. C: sales revenue fell 4%. D: revenue rose 3%. Return IDs alone.",
    expected: ["A", "D"],
    manualMinutes: 2,
    assistedMinutes: 1,
  },
  {
    domain: "business",
    prompt:
      "A company has three invoices: A $120 unpaid, B $80 paid, C $45 unpaid. Return three strings: total unpaid dollars, count of unpaid invoices, total paid dollars. No currency signs.",
    expected: ["165", "2", "80"],
    manualMinutes: 2,
    assistedMinutes: 1,
  },
  {
    domain: "automation",
    prompt:
      "Order these workflow steps by dependencies: C requires B; D requires C; B requires A; A has no dependencies. Return step IDs in execution order.",
    expected: ["A", "B", "C", "D"],
    manualMinutes: 2,
    assistedMinutes: 1,
  },
] as const;
const schema = z.object({ answers: z.array(z.string().max(80)).max(10) }).strict();
const model = "gemma3:4b";
const ownerId = crypto.randomUUID();
const ollamaRuntime = new OllamaLocalRuntime("http://127.0.0.1:11434");
const runtime = createAIRuntime({
  ollamaRuntime,
  ollamaEnabled: true,
  ollamaModel: model,
  openAIEnabled: false,
  openAIModel: "disabled",
  openAIBaseUrl: "https://api.openai.com/v1",
  roleMappings: [["FAST_INTERPRETER", "ollama", model]],
});
const { aiRouter, aiEconomics, cognitiveContext } = createCanonicalAIServices(runtime);
cognitiveContext.register({
  sourceType: "RECENT_ACTIVITY",
  retrieve: () =>
    Promise.resolve([
      {
        id: "benchmark:recent",
        canonicalKey: "benchmark:recent",
        sourceType: "RECENT_ACTIVITY",
        trustLevel: "TRUSTED",
        title: "Synthetic benchmark",
        content: {
          recentProject: "Athena evaluation",
          recentTask: "Answer bounded synthetic task",
        },
        relevanceScore: 0.8,
        importanceScore: 0.8,
        confidence: 1,
        estimatedTokens: 32,
        cacheability: "DYNAMIC",
        sensitivity: "NORMAL",
        mandatory: false,
      },
    ]),
});
await aiEconomics.initialise();
for (let repeat = 1; repeat <= 2; repeat++) {
  for (const item of cases) {
    const requestId = crypto.randomUUID();
    const start = performance.now();
    try {
      const response = await aiRouter.executeStructured({
        requestId,
        purpose: "INTERPRETATION",
        requestedRole: "FAST_INTERPRETER",
        input: [{ role: "user", content: [{ type: "text", text: item.prompt }] }],
        outputMode: "STRUCTURED",
        schemaName: "PerformanceAnswers",
        schema,
        jsonSchema: {
          type: "object",
          additionalProperties: false,
          properties: { answers: { type: "array", items: { type: "string" } } },
          required: ["answers"],
        },
        privacy: "LOCAL_ONLY",
        locality: "LOCAL_ONLY",
        allowCloud: false,
        allowFallback: false,
        maxAttempts: 1,
        economicContext: {
          ownerId,
          purpose: "INTERPRETATION",
          autonomyMode: "INTERACTIVE",
          priority: "IMPORTANT",
          costCenter: "athena-performance",
        },
      });
      const elapsedMs = Math.round(performance.now() - start);
      const parsed = schema.safeParse(response.structuredOutput);
      const answers = parsed.success ? parsed.data.answers : null;
      const ledger = (await aiEconomics.listLedger(ownerId))
        .filter((entry) => entry.requestId === requestId)
        .map(({ status, usage, actualCostUsd, estimatedCostUsd }) => ({
          status,
          usage,
          actualCostUsd,
          estimatedCostUsd,
        }));
      console.log(
        JSON.stringify({
          domain: item.domain,
          repeat,
          elapsedMs,
          outcome: response.outcome,
          pass:
            response.outcome === "SUCCESS" &&
            JSON.stringify(answers) === JSON.stringify(item.expected),
          answers,
          expected: item.expected,
          provider: response.providerId,
          model: response.modelId,
          attempts: response.attempts.length,
          diagnostics: response.attempts.map(({ status, errorCode, reason }) => ({
            status,
            errorCode,
            reason,
          })),
          usage: response.usage,
          ledger,
          manualMinutesEstimated: item.manualMinutes,
          assistedMinutesEstimated: item.assistedMinutes,
          humanInterventionsDuringRun: 0,
        }),
      );
    } catch {
      console.log(
        JSON.stringify({
          domain: item.domain,
          repeat,
          elapsedMs: Math.round(performance.now() - start),
          outcome: "EXCEPTION",
          pass: false,
          expected: item.expected,
        }),
      );
    }
  }
}
