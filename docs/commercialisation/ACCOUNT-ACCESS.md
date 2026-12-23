# Customer account access and payment preparation

## Independent registration

Athena now has a customer registration endpoint (`POST /api/commercial/register`) separate from the initial owner bootstrap. The sign-in screen offers Create a free account and keeps private workspace setup in a separate section. Enable customer registration on a PostgreSQL-backed server with `COMMERCIAL_SIGNUP_ENABLED=true` after applying migrations 0120 and 0121. Registration works independently of the owner bootstrap and never accepts a customer-supplied role or plan. It writes the customer identity marker, Free account and audit record atomically, then uses the existing password/session service. If no enabled Free plan configuration exists, the account starts with an empty entitlement ceiling. Administration can configure the account later. An enabled Free plan’s configured monthly allowance is granted at signup and expires at the next UTC month boundary. No paid balance is invented; subsequent monthly replenishment still requires the recurring allowance service.

| Role | Authority |
| --- | --- |
| `PRIVATE_OWNER` | Existing private operator workspace and its independent device, policy, approval and execution controls |
| `COMMERCIAL_ADMIN` | A private owner whose UUID is explicitly configured as `COMMERCIAL_ADMIN_OWNER_ID`, with audited recent-authenticated commercial controls |
| `CUSTOMER` | Own commercial account, onboarding, permitted billing and Business enquiry operations. Legacy private APIs and signed device/AI execution paths remain denied. |

Account role and product plan are independent. A customer upgrade changes a subscription/entitlement record; it cannot grant private owner or administrator authority. A missing or inconsistent durable role marker or commercial account row denies access. Existing commercial records are migrated to the customer marker. No existing private owner is converted by the signup route.

## Payment-provider readiness

The `PaymentProviderSchema`, `PaymentCustomerBindingSchema` and `BillingProvider` interface separate application account identity from gateway customer identity. Paddle sandbox is the implemented adapter. Once sandbox credentials and an approved checkout origin are configured, a commercial administrator can select an existing customer in Account settings and verify a Paddle sandbox customer ID. The adapter retrieves the actual sandbox customer and checks the ID, active status and matching server-owned account email. An existing different binding cannot be overwritten. Only sandbox sessions are exposed; the authenticated customer can use the configured Pro or usage-pack checkout or billing portal. Production payment activation and automatic entitlement fulfillment remain disabled.

Polar can use Athena's stable customer UUID as its external customer ID and implement the same provider interface with its own product catalog, checkout and verified lifecycle events. It has no live adapter in this change. [Paddle customer API](https://developer.paddle.com/api-reference/customers/get-customer/), [Polar external IDs](https://polar.sh/docs/integrate/external-ids), [Polar sandbox](https://polar.sh/docs/integrate/sandbox).

Customer registration requires explicit server enablement and PostgreSQL; a missing database does not create an in-memory production account. Self-service email ownership verification, capability-by-capability commercial execution, recurring-credit fulfillment, live sandbox checkout reconciliation and merchant approval remain release gates. Use controlled test accounts while those gates are open. No production configuration or payment-provider account was changed by this implementation.

## Verification

- A disposable local PostgreSQL 16 smoke test exercised the real registration and session routes with an existing private owner. It verified the persisted Customer role and Free plan, an initial allowance of 20 configured units, a registration audit record, denied private and commercial administrator routes, and rejected duplicate registration. The test applied the commercial migrations and the identity schema they need. The full migration chain requires pgvector and was outside this smoke test.
- The focused commercial suite passed nine checks. Seven full-schema PostgreSQL tests were skipped in the default test run. Sandbox customer matching was fixture-tested, and no live payment was attempted.
