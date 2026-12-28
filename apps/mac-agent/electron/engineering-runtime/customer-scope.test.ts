import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReadOnlyExecutionRequest } from "@alexa-control/shared";
import { expect, it } from "vitest";
import { customerEngineeringGuard, customerEngineeringRoot } from "./customer-scope.js";

it("binds a signed engineering request to the paired account, operation and real project directory", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "athena-scope-")));
  const ownerId = randomUUID();
  const root = customerEngineeringRoot(home, ownerId);
  const workspaceRootPath = join(root, "project");
  mkdirSync(workspaceRootPath, { recursive: true, mode: 0o700 });
  const companyId = randomUUID();
  const actionId = randomUUID();
  const workspaceId = "eng-" + createHash("sha256").update(companyId + ":project").digest("hex").slice(0, 24);
  const request = {
    ownerId, actionId, workspaceRootPath, workspaceId, toolName: "engineering.repository_capability",
    arguments: {
      schemaVersion: "1", companyId, repositoryId: randomUUID(), engineeringWorkspaceId: null,
      workspaceLocatorId: workspaceId, worktreeLocator: null, taskId: null, agentId: null,
      operationId: actionId, idempotencyKey: actionId, requestId: randomUUID(),
      capability: "repository.inspect", input: {},
    },
  } as unknown as ReadOnlyExecutionRequest;
  const guard = customerEngineeringGuard(home, ownerId);
  expect(() => guard(request)).not.toThrow();
  for (const override of [{ ownerId: randomUUID() }, { actionId: randomUUID() },
    { workspaceId: "other" }, { toolName: "native.provider_capability" }]) {
    expect(() => guard({ ...request, ...override } as ReadOnlyExecutionRequest)).toThrow();
  }
  const linked = join(root, "linked");
  symlinkSync(workspaceRootPath, linked);
  const linkedId = "eng-" + createHash("sha256").update(companyId + ":linked").digest("hex").slice(0, 24);
  expect(() => guard({ ...request, workspaceRootPath: linked, workspaceId: linkedId,
    arguments: { ...request.arguments, workspaceLocatorId: linkedId } })).toThrow();
});
