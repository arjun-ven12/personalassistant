import {
  ObjectiveDashboardSchema,
  type ObjectiveExecution,
} from "@alexa-control/shared";
import { describe, expect, it } from "vitest";
import { homeActivity } from "./homeActivity.js";

describe("Home activity", () => {
  it("keeps decisions first, distinguishes planned work from execution, and uses only recorded events", () => {
    const at = "2026-03-01T10:00:00.000Z";
    const ownerId = crypto.randomUUID();
    const statuses: ObjectiveExecution["status"][] = [
      "ACTIVE",
      "PAUSED",
      "COMPLETED",
      "AWAITING_CONFIRMATION",
      "FAILED",
      "CANCELLED",
    ];
    const objectives = statuses.map((status) => ({
      id: crypto.randomUUID(),
      ownerId,
      executiveGoalId: crypto.randomUUID(),
      organizationId: null,
      status,
      budgetCredits: 10,
      committedCredits: 0,
      spentCredits: 0,
      executionProgress: status === "ACTIVE" ? 25 : 0,
      outcomeProgress: 0,
      strategyVersion: 1,
      activationKey: status === "ACTIVE" ? "activation" : null,
      blockers: [],
      createdAt: at,
      updatedAt: at,
      activatedAt: status === "ACTIVE" ? at : null,
      completedAt: null,
    }));
    const goals = ObjectiveDashboardSchema.parse({
      objectives,
      summary: { total: 6, active: 1, atRisk: 0, blocked: 0, completed: 1 },
      goals: objectives.map((item) => ({
        id: item.executiveGoalId,
        title: item.status,
        description: "Test",
        status: item.status,
        priority: "NORMAL",
        targetDate: null,
        successCriteria: [],
        constraints: [],
      })),
      projects: objectives.slice(0, 4).map((item) => ({
        id: crypto.randomUUID(),
        ownerId,
        objectiveExecutionId: item.id,
        title: "Review",
        outcome: "Review",
        status: item.status === "ACTIVE" ? "RUNNING" : "PLANNED",
        sequence: 0,
        departmentId: null,
        requiredSkills: [],
        requiredCapabilities: [],
        memoryScopeRefs: [],
        budgetCredits: 10,
        workforceTaskId: null,
        workflowId: null,
        createdAt: at,
        updatedAt: at,
      })),
      events: [
        {
          id: crypto.randomUUID(),
          ownerId,
          objectiveExecutionId: objectives[3]!.id,
          type: "DRAFTED",
          summary: "Review",
          createdAt: at,
          idempotencyKey: null,
          metadata: {},
        },
      ],
      metrics: [],
      plans: [],
      capabilityRequests: [],
      observations: [],
      invariants: {
        objectiveGrantsAuthority: false,
        creditsGrantAuthority: false,
        executionUsesWorkforceScheduler: true,
        planningUsesExecutiveBrain: true,
      },
    });
    const result = homeActivity({ goals });
    expect(result.active.map((item) => item.status)).toEqual([
      "AWAITING_CONFIRMATION",
      "ACTIVE",
      "PAUSED",
    ]);
    expect(result.active[0]?.progress).toBeUndefined();
    expect(result.active[1]?.progress).toBe(25);
    expect(result.events.map((item) => item.detail)).toEqual(["Draft created"]);
    expect(
      result.updates.filter((item) => item.deliverable).map((item) => item.title),
    ).toEqual(["COMPLETED"]);
    expect(result.updates.find((item) => item.title === "FAILED")?.review).toBe(true);
  });

  it("does not infer current availability from an old device heartbeat", () => {
    const id = crypto.randomUUID();
    const device = {
      id,
      deviceName: "Mac",
      trustStatus: "TRUSTED" as const,
      deviceType: "MAC_AGENT" as const,
      fingerprint: "test",
      lastSeen: "2025-01-01T00:00:00.000Z",
      createdAt: "2025-01-01T00:00:00.000Z",
      pairedAt: null,
      revokedAt: null,
      ownerId: crypto.randomUUID(),
      capabilities: [],
      metadata: {},
    };
    const result = homeActivity({ devices: [device] });
    expect(result.events.map((item) => item.detail)).toEqual(["Last seen"]);
    expect(result.active).toHaveLength(0);
    expect(result.updates).toHaveLength(0);
  });
});
