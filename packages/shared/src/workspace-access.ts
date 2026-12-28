import type { ProductPlanSchema } from "./commercial.js";

export type WorkspaceTier = typeof ProductPlanSchema._output | "OWNER";
export const workspaceLimits = {
  FREE: { agents: 5, workflows: 3, campaigns: 5 },
  PRO: { agents: 15, workflows: 10, campaigns: null },
  BUSINESS: { agents: null, workflows: null, campaigns: null },
  OWNER: { agents: null, workflows: null, campaigns: null },
} as const;

export function workspaceLock(tier: WorkspaceTier, path: string, tab = "") {
  if (tier === "OWNER" || tier === "BUSINESS") return null;
  if (path === "/companies" || path === "/services" ||
      (path === "/agents" && ["economy", "experiments"].includes(tab))) return "Business";
  if (tier === "FREE" && (path === "/spatial" ||
      (path === "/automation" && tab === "demonstrations") ||
      (path === "/agents" && tab === "activity"))) return "Pro";
  return null;
}
