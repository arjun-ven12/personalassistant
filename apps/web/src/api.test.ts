import { afterEach, describe, expect, it, vi } from "vitest";

import { createApiClient } from "./api.js";

describe("web API client", () => {
  it("shares session CSRF issuance across simultaneous authenticated mutations", async () => {
    let complete!: (response: Response) => void;
    const issued = new Promise<Response>((resolve) => { complete = resolve; });
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith("/api/security/csrf")) return issued;
      expect(new Headers(init?.headers).get("x-csrf-token")).toBe("x".repeat(48));
      return Promise.resolve(new Response(JSON.stringify({ proof: "x".repeat(40) + "." + "x".repeat(86) }), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    const first = client.issueLabHandoff("x".repeat(43));
    const second = client.issueLabHandoff("y".repeat(43));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    complete(new Response(JSON.stringify({ token: "x".repeat(48), expiresAt: new Date(Date.now() + 60000).toISOString() }), { status: 200 }));
    await Promise.all([first, second]); expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("keeps campaign controls finite and submits start through authenticated CSRF transport", async () => {
    const campaignId = "40000000-0000-4000-8000-000000000004";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: "x".repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString() })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "QUEUED", campaignId })));
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    expect(() => client.createMarketingCampaign({ idempotencyKey: "audit-test", title: "Audit", productOrCompany: "Athena", objectiveType: "ARBITRARY_EXECUTION" })).toThrow();
    expect(() => client.startMarketingCampaign("../../other-company")).toThrow();
    expect(() => client.recoverMarketingDeliverable(campaignId, "../../other-company")).toThrow();
    expect(() => client.promoteMarketingBrand(campaignId, "unreviewed-digest")).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(client.startMarketingCampaign(campaignId)).resolves.toEqual({ status: "QUEUED", campaignId });
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`http://localhost:3001/api/marketing-campaigns/${campaignId}/start`);
    const sent = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(sent).toMatchObject({ method: "POST", credentials: "include" });
    expect(new Headers(sent.headers).get("x-csrf-token")).toBe("x".repeat(43));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates telemetry and rejects malformed or unknown accounting rather than displaying zero", async () => {
    const campaignId = "40000000-0000-4000-8000-000000000004";
    const projection = { campaignId, objectiveId: campaignId, knownUsd: "0.07570300", modelKnownUsd: "0.07570300", engineeringKnownUsd: "0.00000000", toolCostMinorByCurrency: {}, modelCalls: 3, inputTokens: 30753, outputTokens: 4495, linkedCreativeInvocations: 1, knownToolCalls: 1, unknownToolCostCount: 1, unknownModelCostCount: 1, unknownEngineeringCostCount: 0, completeCostAttribution: false, analyticsReceiptsAttributable: false, engineeringChildCreatedAt: null, engineeringBenchmark: null };
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(projection)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...projection, modelKnownUsd: "UNKNOWN" })));
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    expect(() => client.getMarketingTelemetry("../other-company")).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(client.getMarketingTelemetry(campaignId)).resolves.toMatchObject({ completeCostAttribution: false, unknownModelCostCount: 1 });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://localhost:3001/api/marketing-campaigns/${campaignId}/telemetry`);
    await expect(client.getMarketingTelemetry(campaignId)).rejects.toThrow();
  });

  it("validates a health response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "ok",
          service: "alexa-api",
          version: "0.1.0",
          timestamp: new Date().toISOString(),
          uptimeSeconds: 2,
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      createApiClient("http://localhost:3001").getHealth(),
    ).resolves.toMatchObject({ status: "ok" });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3001/health",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("adds the selected company header to subsequent scoped requests", async () => {
    const companyId = "20000000-0000-4000-8000-000000000001";
    const company = {
      id: companyId,
      slug: "default-company",
      name: "Default Company",
      status: "ACTIVE",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ companies: [company], currentCompany: company }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "ok", service: "alexa-api", version: "0.1.0", timestamp: new Date().toISOString(), uptimeSeconds: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    await client.getCompanies();
    await client.getHealth();
    const request = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
    expect(new Headers(request?.headers).get("x-company-id")).toBe(companyId);
  });

  it("rejects an invalid response instead of trusting it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: "pretend-online" }), {
          status: 200,
        }),
      ),
    );

    await expect(
      createApiClient("http://localhost:3001").getSystemStatus(),
    ).rejects.toThrow();
  });

  it("reports contract mismatch without exposing rejected response contents", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ privateField: "private-response-value" }), { status: 200 }),
    ));
    await expect(createApiClient("http://localhost:3001").getHealth()).rejects.toMatchObject({
      code: "API_CONTRACT_MISMATCH",
      message: "The API response does not match this app version. Refresh the page to load the latest app; if this continues, check the deployment versions.",
    });
  });

  it("validates application registry responses and rejects unsafe shapes", async () => {
    const validApplication = {
      id: "example.editor",
      ownerId: "00000000-0000-4000-8000-000000000001",
      displayName: "Editor",
      macBundleId: "com.example.editor",
      enabled: false,
      permissions: {
        open: false,
        focus: false,
        inspectWindow: false,
        captureWindow: false,
        automate: false,
        sendKeyboardShortcuts: false,
        readSemanticStructure: false,
        navigate: false,
        interact: false,
        editText: false,
        openFiles: false,
        createDocuments: false,
        deleteContent: false,
        executeCommands: false,
        clipboardAccess: false,
      },
      riskOverrides: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify([validApplication]), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ ...validApplication, executablePath: "/unsafe" }]),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    await expect(client.getApplications()).resolves.toHaveLength(1);
    await expect(client.getApplications()).rejects.toThrow();
  });

  it("validates policy results and literal execution denial", async () => {
    const evaluation = {
      id: "00000000-0000-4000-8000-000000000010",
      actionId: "00000000-0000-4000-8000-000000000011",
      ownerId: "00000000-0000-4000-8000-000000000001",
      decision: "deny",
      reasonCode: "NETWORK_NOT_VERIFIED",
      humanReadableReason: "Network verification returned UNKNOWN.",
      matchedRules: ["network.unknown.denied"],
      riskLevel: "read_only",
      approvalRequirement: "none",
      executionAllowed: false,
      evaluatedAt: new Date().toISOString(),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "x".repeat(43),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            evaluation,
            networkVerification: "UNKNOWN",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            evaluation: { ...evaluation, executionAllowed: true },
            networkVerification: "UNKNOWN",
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    await expect(
      client.evaluatePolicy({
        action: {
          actionId: evaluation.actionId,
          toolName: "security.view",
          arguments: {},
        },
      }),
    ).resolves.toMatchObject({ evaluation: { executionAllowed: false } });
    await expect(
      client.evaluatePolicy({
        action: {
          actionId: crypto.randomUUID(),
          toolName: "security.view",
          arguments: {},
        },
      }),
    ).rejects.toThrow();
  });

  it("propagates approval and authentication failures with stable codes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "x".repeat(43),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "RECENT_AUTHENTICATION_REQUIRED",
              message: "Recent authentication is required.",
            },
          }),
          { status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "AUTHENTICATION_REQUIRED",
              message: "A valid session is required.",
            },
          }),
          { status: 401 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient("http://localhost:3001");
    await expect(client.approveApproval(crypto.randomUUID())).rejects.toMatchObject({
      status: 409,
      code: "RECENT_AUTHENTICATION_REQUIRED",
    });
    await expect(client.getApplications()).rejects.toMatchObject({
      status: 401,
      code: "AUTHENTICATION_REQUIRED",
    });
  });

  it("refreshes a stale CSRF token and retries one mutation", async () => {
    const session = {
      id: crypto.randomUUID(),
      ownerId: crypto.randomUUID(),
      status: "listening",
      runtimeState: "listening",
      microphoneDeviceId: null,
      wakeWordEnabled: true,
      localAudioOnly: true,
      rawAudioPersisted: false,
      transcriptCount: 0,
      interruptionCount: 0,
      startedAt: new Date().toISOString(),
      endedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const dashboard = {
      sessions: [session],
      profiles: [],
      shortcuts: [],
      conversationHistory: [],
      metrics: [],
      microphonePreferences: [],
      wakeWordSettings: [],
      ttsProfiles: [],
      sttProviderMetrics: [],
      conversationSessions: [],
      conversationTopics: [],
      conversationGoals: [],
      conversationSummaries: [],
      conversationPersonas: [],
      clarificationHistory: [],
      conversationContext: [],
      conversationAnalytics: [],
      conversationBookmarks: [],
      runtime: {
        persistent: true,
        state: "idle",
        browserSupported: true,
        electronSupported: true,
        routesThroughIntentEngine: true,
        voiceCanApproveHighRisk: false,
        rawAudioPersisted: false,
        localAudioOnlyByDefault: true,
      },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "x".repeat(43),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "CSRF_TOKEN_INVALID",
              message: "The CSRF token is invalid.",
            },
          }),
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "y".repeat(43),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(dashboard), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      createApiClient("http://localhost:3001").createVoiceSession({
        wakeWordEnabled: true,
        reuseActiveSession: false,
      }),
    ).resolves.toMatchObject({ sessions: [{ id: session.id }] });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const firstMutation = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
    const retriedMutation = fetchMock.mock.calls[3]?.[1] as RequestInit | undefined;
    expect(firstMutation?.headers).toMatchObject({
      "x-csrf-token": "x".repeat(43),
    });
    expect(retriedMutation?.headers).toMatchObject({
      "x-csrf-token": "y".repeat(43),
    });
  });

  it("validates the global experiment dashboard with real decision states", async () => {
    const now = new Date().toISOString();
    const ownerId = "00000000-0000-4000-8000-000000000001";
    const objectiveId = "00000000-0000-4000-8000-000000000002";
    const experimentId = "00000000-0000-4000-8000-000000000003";
    const variantId = "00000000-0000-4000-8000-000000000004";
    const dashboard = {
      experiments: [
        {
          id: experimentId,
          ownerId,
          organizationId: "alexa",
          objectiveId,
          projectId: null,
          title: "Outreach strategy",
          hypothesis:
            "A problem-focused message will improve qualified replies over the concise baseline.",
          expectedDirection: "INCREASE",
          status: "COMPLETED",
          trigger: "OWNER_REQUEST",
          primaryMetric: {
            id: "qualified_reply",
            name: "Qualified reply rate",
            direction: "HIGHER_IS_BETTER",
            minimumMeaningfulImprovement: 0.1,
            aggregation: "RATE",
          },
          guardrails: [],
          explorationBudget: 20,
          spentCredits: 10,
          explorationLevel: "BALANCED",
          minimumSampleSize: 5,
          maxDurationHours: 168,
          minimumReallocationIntervalMinutes: 60,
          context: {},
          configurationKeys: ["messageStyle"],
          priorExperimentIds: [],
          activationKey: "activate-experiment",
          startedAt: now,
          endedAt: now,
          createdAt: now,
          updatedAt: now,
          invariants: {
            authorityMayVary: false,
            approvalsMayVary: false,
            permissionsMayVary: false,
            schedulerReused: true,
          },
        },
      ],
      variants: [
        {
          id: variantId,
          ownerId,
          experimentId,
          name: "Problem focused",
          role: "VARIANT",
          strategyVersion: 1,
          configuration: { messageStyle: "PROBLEM_FOCUSED" },
          budgetCredits: 10,
          spentCredits: 10,
          allocationPercent: 100,
          predictedSuccess: 0.7,
          predictedCost: 10,
          predictedMetricImpact: 0.2,
          predictedDurationMs: 1000,
          sampleSize: 5,
          completedOutcomes: 5,
          actualMetric: 1,
          actualSuccessRate: 1,
          actualCost: 10,
          actualDurationMs: 5000,
          status: "COMPLETED",
          verdict: "WINNER",
          calibration: 0.7,
          createdAt: now,
          updatedAt: now,
        },
      ],
      assignments: [],
      observations: [],
      allocations: [],
      results: [
        {
          id: "00000000-0000-4000-8000-000000000005",
          ownerId,
          experimentId,
          variantId: null,
          verdict: "INCONCLUSIVE",
          metricResults: {},
          totalCost: 10,
          durationMs: 5000,
          sampleSize: 5,
          confidence: 0.5,
          evidenceRefs: [],
          possibleProxyOptimization: false,
          explanation: "Observed difference is below the threshold.",
          createdAt: now,
        },
      ],
      timeline: [],
      summary: {
        running: 0,
        paused: 0,
        completed: 1,
        budgetAllocated: 20,
        budgetSpent: 10,
      },
      invariants: {
        experimentsGrantAuthority: false,
        verifiedEvidenceOnly: true,
        objectiveBudgetConserved: true,
        existingSchedulerUsed: true,
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(dashboard), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(createApiClient("http://localhost:3001").getExperiments()).resolves.toMatchObject({
      summary: { completed: 1 },
      results: [{ verdict: "INCONCLUSIVE" }],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3001/api/experiments",
      expect.objectContaining({ credentials: "include" }),
    );
  });
});
