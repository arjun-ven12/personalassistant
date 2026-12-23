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
  async accountKind(ownerId: string) {
    const result = await this.database.pool.query<{
      account_kind: string;
      commercial: boolean;
    }>(
      "SELECT o.account_kind, (c.owner_id IS NOT NULL) AS commercial FROM owners o LEFT JOIN commercial_accounts c ON c.owner_id=o.id WHERE o.id=$1",
      [ownerId],
    );
    const row = result.rows[0];
    if (
      !row ||
      !["PRIVATE_OWNER", "CUSTOMER"].includes(row.account_kind) ||
      (row.account_kind === "CUSTOMER") !== row.commercial
    )
      throw new ApiSecurityError(
        403,
        "ACCOUNT_AUTHORITY_UNKNOWN",
        "Account authority is unavailable.",
      );
    return row.account_kind === "CUSTOMER"
      ? ("CUSTOMER" as const)
      : ("PRIVATE_OWNER" as const);
  }
  async assertSessionRoute(
    ownerId: string,
    method: string,
    registeredRoute: string | undefined,
  ) {
    const kind = await this.accountKind(ownerId);
    if (
      kind === "PRIVATE_OWNER" ||
      customerAccountRoutes.has(`${method} ${registeredRoute ?? ""}`)
    )
      return;
    throw new ApiSecurityError(
      403,
      "CUSTOMER_ROUTE_DENIED",
      "This account lacks access to the requested operation.",
    );
  }
  async assertLegacyOwner(ownerId: string) {
    if ((await this.accountKind(ownerId)) !== "PRIVATE_OWNER")
      throw new ApiSecurityError(
        403,
        "COMMERCIAL_EXECUTION_NOT_AVAILABLE",
        "This account requires a reviewed commercial capability route.",
      );
  }
}
