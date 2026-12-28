# Athena Cloud Compute — local execution and zero-spend rehearsal

## What is available

Cloud Compute is in Web Settings → Cloud Compute (desktop opens the fixed Web settings link from the Mac Agent). Android exposes a native settings panel through its account/shell menu. The paid provider endpoint remains unavailable for every tier. The UI distinguishes actual local inference product units, synthetic USD quotes, and general workspace activity. No provider is rented, no money is charged and no actual remote transfer takes place.

| Capability | Free | Pro preview |
|---|---|---|
| Saved account/workspace/workload/team/agent/objective/device policy | Yes, subject to registered resource access | Same |
| Registered customer local inference | Existing plan entitlement and saved slot/time caps; at most one Free agent reservation | Same, up to two Pro agent reservations when the account limits are increased |
| Local rehearsal (synthetic lifecycle, zero USD) | Yes | Yes |
| Cloud rehearsal (synthetic USD budget, holds, lifecycle and stop) | Denied | Yes, active Pro, policy and budget permitting |
| Real cloud provisioning, charging or remote execution | Disabled | Disabled |

## Local runtime versus simulation

Migrations 0122–0124 persist settings, rehearsal records and actual local inference reservation metadata. Actual registered customer specialist, conversation-analysis, task/workflow specialist, local model test and authorised Engineering inference calls consume the effective account/workspace/workload and applicable team/agent/objective policy. The existing product usage transaction reuses commercial credits and limits; it also checks the account-local inference stop and the most restrictive slot cap. The provider wrapper bounds each inference request and checks policy/entitlements before, during (every two seconds), and after inference. Aborting a request is not evidence that the model host physically terminated. Actual local inference history shows reserved, settled or cancelled product units, scoped to the current workspace. Crashes may leave reservations held until a reviewed reconciliation is available. The time cap covers an inference invocation, not the lifetime of an entire objective. Physical Ollama concurrency is independent of tier slots. External model inference is deliberately denied on these registered local execution paths even if a previously saved connection exists. Existing private-owner execution, device policy, native operations and other schedulers are not covered by this new enforcement.

Privacy-first defaults keep input local, require approvals and disable automatic top-up. Scope limits can narrow account limits; raise the account caps first to allow Pro's second slot. A separate one-way local inference emergency stop denies new registered requests and requests cancellation of active requests on their next policy check. Paid stop only terminates simulated cloud jobs. Neither stop has a self-service reset in this preview. Settings updates use version checks, authenticated company identity, exact trusted origin, CSRF and audit events. Do not submit secrets or arbitrary files to the compute API.

Rehearsal models lifecycle, quotas, expiry, idle timeout, retry, failure, downgrade, stop and synthetic cost holds. It performs no job execution or provider calls. Background worker recovery, actual checkpoints, hardware selection/provisioning, live scaling/telemetry, genuine usage billing, remote file transfer, notification delivery and retention/deletion are not implemented by rehearsal. Per-device policies are saved records only; Android presents fewer controls than Web. No real paid use may be enabled from these screens.

## Launch the isolated local preview

The launch is intended for an operator's local terminal. It does not read `.env`, open a public listener, configure paid providers or enable native execution. Use only a dedicated **empty or previous synthetic** PostgreSQL database named `athena_compute_test` on 127.0.0.1, with a local database role authorised to apply migrations. Do not use your production database or existing personal accounts. An existing local Ollama runtime with the Gemma 3 4B model on the reviewed customer port 11589 is required for actual model calls; no model download is triggered. Rehearsal doesn't require a model. The launcher seeds Free/Pro test plan configurations only if absent. Real email signup is disabled; use two synthetic `@example.test` accounts with separate passwords and select Free or the no-payment Pro preview through the existing onboarding flow.

Terminal 1 (replace the placeholder local database role and port if needed; do not paste credentials into chat):

    export ATHENA_COMPUTE_DATABASE_URL='postgresql://LOCAL_USER@127.0.0.1:5432/athena_compute_test?sslmode=disable'
    pnpm --filter @alexa-control/api exec tsx src/scripts/compute-local-preview.ts --migrate

Terminal 2:

    VITE_API_BASE_URL=http://127.0.0.1:48962 pnpm --filter @alexa-control/web dev --host 127.0.0.1 --port 5173 --strictPort

Open http://127.0.0.1:5173 only after both terminals report successful listeners. Existing app processes and databases are not modified by this launcher. The dedicated launcher intentionally disables native/customer Engineering execution requiring trusted-device transport. It is not a production deployment or an Android remote-access service. Do not expose it with a tunnel. The current restricted coding session cannot bind localhost listeners or reach the existing local services; launch has not been verified end to end.

## Verification

Run the focused unit/render tests:

    pnpm exec vitest run apps/api/src/commercial/compute-preview.test.ts apps/api/src/commercial/compute-lab.test.ts apps/api/src/commercial/compute-runtime.test.ts apps/web/src/CloudCompute.test.tsx apps/api/src/routes/compute.integration.test.ts

The database test is disabled by default. For a dedicated local test-named PostgreSQL database, set `COMPUTE_TEST_DB=1` and `TEST_DATABASE_URL` to that loopback database explicitly. The route fixture checks persisted scopes, concurrent stale saves, resource/owner isolation, rehearsal and stop, and actual reservation history using synthetic rows; it does not prove real provider termination. Do not point it at a remote database. Android tests use synthetic views; run `./gradlew --offline :app:testDebugUnitTest --tests '*ComputePanelTest'` from apps/android with a locally configured Android SDK/Gradle cache. Desktop is a Web settings shortcut, not a separately implemented native compute panel. Historical Android images in this directory are synthetic screenshots from earlier work, not verification of the latest local runtime. Live browser, Electron and native Android end-to-end evidence is still required.

## Before a paid pilot

Require reviewed explicit add-on grants and recent authentication, durable monetary wallet/holds, verified metering, scoped transfer manifests and provider credentials, independent termination watchdog, provider reconciliation across processes, actual hardware/worker health and verified lifecycle, reversible storage controls, and production security validation. Recheck plan, policy, approvals, emergency stop and resource identity for every dispatch, retry and scaling decision. Do not enable payments or provision infrastructure from this preview.
