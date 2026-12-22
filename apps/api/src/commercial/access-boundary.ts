import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";

// A short explicit allowlist while customer-facing execution paths are reviewed.
// Commercial enrollment must not confer the private owner's existing authority.
const customerAccountRoutes = new Set([
  "GET /api/auth/session",
  "POST /api/auth/logout",
  "GET /api/security/csrf",
  "POST /api/security/recent-auth/challenge",
  "POST /api/security/recent-auth/verify-password",
  "GET /api/security/recent-auth/status",
  "GET /api/commercial/status",
  "GET /api/commercial/onboarding",
  "PATCH /api/commercial/onboarding",
  "POST /api/commercial/sandbox/checkout",
  "POST /api/commercial/sandbox/portal",
  "POST /api/commercial/business-enquiries",
]);
export class CommercialAccessBoundary {
  constructor(private readonly database: PostgresDatabase) {}
  private async isCommercial(ownerId: string) {
    const result = await this.database.pool.query(
      "SELECT 1 FROM commercial_accounts WHERE owner_id=$1",
      [ownerId],
    );
    if (result.rowCount !== 0 && result.rowCount !== 1)
      throw new Error("COMMERCIAL_ACCOUNT_STATE_UNKNOWN");
    return result.rowCount === 1;
  }
  async assertSessionRoute(
    ownerId: string,
    method: string,
    registeredRoute: string | undefined,
  ) {
    if (customerAccountRoutes.has(`${method} ${registeredRoute ?? ""}`)) return;
    await this.assertLegacyOwner(ownerId);
  }
  async assertLegacyOwner(ownerId: string) {
    if (await this.isCommercial(ownerId))
      throw new ApiSecurityError(
        403,
        "COMMERCIAL_EXECUTION_NOT_AVAILABLE",
        "This account requires a reviewed commercial capability route.",
      );
  }
}
