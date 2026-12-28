import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { EngineeringTransportRequestSchema, type ReadOnlyExecutionRequest } from "@alexa-control/shared";
import { z } from "zod";
import { CapabilityError } from "../execution/errors.js";

export const customerEngineeringRoot = (home: string, accountId: string) =>
  path.join(home, ".athena-commercial-engineering", z.uuid().parse(accountId));

// The local agent derives the development folder independently. No signed
// request can select a different folder, owner device or a desktop capability.
export const customerEngineeringGuard = (home: string, accountId: string) => {
  const root = customerEngineeringRoot(home, accountId);
  const deny = () => new CapabilityError("ENGINEERING_SCOPE_MISMATCH", "The operation is outside this Mac's registered account folder.");
  return (request: ReadOnlyExecutionRequest) => {
    if (request.ownerId !== accountId || request.toolName !== "engineering.repository_capability") throw deny();
    const transport = EngineeringTransportRequestSchema.parse(request.arguments);
    const slug = path.basename(request.workspaceRootPath);
    const id = "eng-" + createHash("sha256").update(transport.companyId + ":" + slug).digest("hex").slice(0,24);
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) || request.workspaceRootPath !== path.join(root, slug) ||
        request.workspaceId !== id || transport.workspaceLocatorId !== id ||
        transport.operationId !== request.actionId) throw deny();
    for (const folder of [path.dirname(root), root]) {
      const entry = lstatSync(folder);
      if (!entry.isDirectory() || entry.uid !== process.getuid?.() || entry.mode & 0o077 || realpathSync(folder) !== folder)
        throw deny();
    }
    if (transport.capability === "repository.initialize_project") {
      if (transport.input.projectSlug !== slug) throw deny();
    } else if (realpathSync(request.workspaceRootPath) !== request.workspaceRootPath) throw deny();
  };
};
