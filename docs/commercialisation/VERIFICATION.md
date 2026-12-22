# Commercial foundation verification

## Local acceptance evidence

- Web onboarding with a disposable in-memory API and headless Chrome: all seven stages, multi-role and objective selection, server persistence, combined recommendations, and first-objective form prefill passed. A second independent signed-in browser in a 390×844 viewport displayed the same completed account profile and selected roles. The initial browser attempt timed out after successfully saving stage two; a resumed run completed the flow. The initial second-session probe read before sign-in completed; the corrected run waited for successful authentication and passed.
- Working-tree full TypeScript regression suite: 1,539 passed, zero failed, 105 skipped (1,644 assertions). The isolated environment excluded live provider and PostgreSQL suites. This includes five new commercial fixture and API checks; the six conditional commercial PostgreSQL checks were skipped.
- Typecheck, Android JVM unit tests and isolated workspace build passed. The initial lint detected four issues in the new code; those were corrected before the outgoing branch checks.
- Outgoing source branch excludes unrelated pre-existing workspace changes. Strict TypeScript typecheck, lint (one existing Fast Refresh warning), Android unit tests, and isolated workspace build passed after applying the commercial changes to the original repository base. The branch-wide suite ran 273 test files with **1,522 passed, zero failed and 105 skipped**, 1,627 assertions total. The final onboarding accessibility adjustments add focus handling and a scrollable mobile body with a fixed action area.

## Tests and prerequisites

From the repository root run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. The commercial focused suite can be run with `pnpm exec vitest run apps/api/src/commercial`. Android: `cd apps/android && ./gradlew :app:testDebugUnitTest --offline` using an installed compatible Android SDK. PostgreSQL tests need an explicitly isolated test-named database configured according to `safeTestDatabaseUrl`; they create disposable test databases through the repository harness. No production or personal database was used. Live Paddle checkout and portal require sandbox account credentials, approved origin, registered sandbox customer binding and configured sandbox prices. The HMAC verifier and provider request contract are fixture-tested.

The implementation requires migration `0120_commercial_foundation.sql` before a deployed API can use commercial status and admission checks. Deployment, production billing, and live customer enrollment remain outside this verified checkpoint.
