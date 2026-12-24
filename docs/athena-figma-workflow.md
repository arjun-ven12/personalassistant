# Athena Figma launch acceptance test

The command `Open Figma on Acceptance Mac` uses Athena’s existing Web
cross-device command API to launch the registered Figma desktop application on
a trusted Mac. The local Skydive installation was identifiable as
`com.openai.sky.dive` (build `1002633`). No source checkout or workflow catalog
was available to establish whether Skydive supports this Figma workflow.

The final opt-in run passed both tests, one using the provider fixture and one
using installed Figma. An earlier fixture run exposed an HTTP 400 on execution
detail after successful dispatch. The API now projects stored requests onto the
public response schema, and the rerun verified detail, list, and export.

| Check                 | Acceptance criterion                                                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization         | A missing application registration, a missing `navigate` grant, or an active emergency stop rejects the command before an execution is created.                                                                                                                     |
| Dispatch and identity | The registered Web client targets the trusted Mac. The Mac execution client verifies the server-signed envelope. The server verifies device-signed lifecycle messages and results.                                                                                  |
| Execution             | The reviewed provider requests launch of bundle `com.figma.Desktop` and verifies a running `Figma` process. The same idempotency key returns the same command and invokes the provider once.                                                                        |
| Receipt               | The command reports `SUCCEEDED` with a verified native provider result. Execution list, detail, and export return the owner-facing view, excluding transport-only workspace paths and blocked-path patterns. The owner audit contains the execution creation event. |

Run the fixture from the repository root. It injects only the provider’s macOS
command runner and checks the exact launch and verification invocations.

```sh
pnpm exec vitest run apps/api/src/figma-workflow.integration.test.ts
```

Run the opt-in acceptance test on an interactive macOS session with Figma
installed. The test can open or foreground the app.

```sh
ATHENA_LIVE_FIGMA_WORKFLOW=1 pnpm exec vitest run apps/api/src/figma-workflow.integration.test.ts
```

Both modes start Athena’s API on loopback, seed a test device and app trust
record, and use ephemeral signing keys. The live mode uses the real macOS
provider. Verification checks process presence, so it also succeeds if Figma
was already running. The test does not exercise production device pairing,
Postgres, private-network routing, browser UI rendering, explicit window focus
verification, Figma file access, or plugins. Command routing is deterministic
and uses no model inference. The test is functional evidence with no manual
baseline or productivity claim.
