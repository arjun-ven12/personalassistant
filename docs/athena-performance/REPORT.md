# Athena OS performance evaluation

**Evaluation date:** December 19, 2026 | **Scope:** local working tree at `ecdfb88d5b27651483b59e80b178019f88e9b271`, with pre-existing uncommitted changes. **Status:** internal evidence review and publication-ready qualified claims. No independent human timing study or production-wide task census was available.

## Executive findings

Three of five distinct historical marketing campaigns reached their internal package-ready state. Two remained blocked at their research retry limits. The recorded model charges across all five were $0.476635, or $0.158878 per ready package, before unknown provider fees, human labor, infrastructure and unreported failed-request billing. A research draft with 58 recorded sources was stored 36.539 seconds after a successful recovery click, at $0.066276 in recorded model charges. This timing excludes earlier denial and human recovery, and the individual claims have not been independently fact-checked.

Fresh experiments exercised Athena's actual local inference router and its existing workflow services. The selected service acceptance suite passed 96/96 automated assertions. The local-model task acceptance rate was 4/8 (50%) after supplying explicit synthetic context; including eight failed initial routing attempts, it was 4/16 (25%). The contrast between schema-valid outputs and correct answers is a major qualification for productivity claims.

No measured human-hours, end-to-end throughput or fully loaded cost savings can be defensibly claimed yet. The scenario below provides a conservative _conditional estimate_ and shows how failures and manual fallback affect the economics.

## Strongest defensible results

| Result                                                  | Evidence                                            | Qualification                                                                       |
| ------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 58 source references in one draft                       | Historical research receipt                         | Provenance checked by provider; synthesis unverified                                |
| 36.539 seconds to store research package after recovery | Client resume and persisted package timestamps, n=1 | Excludes first denial and operator recovery                                         |
| $0.066276 recorded model cost for research              | Settled provider-reported ledger, 37,071 tokens     | Search fees and labor unknown                                                       |
| 3/5 internal packages ready (60%)                       | Five distinct campaigns, final recorded states      | Includes two blocked campaigns; no general customer success rate                    |
| $0.158878 known model charge per ready package          | $0.476635 divided by 3, including blocked cases     | Lower bound on inference/provider expenses; no total cost comparison                |
| 1,534/1,534 executed regression assertions passed       | Fresh isolated full workspace suite, 270 files      | 99 skipped (including database/live integration); focused checks are a subset       |
| 96/96 focused service checks passed                     | Seven test files rerun locally                      | Synthetic fixtures and mocked providers; no live deliverable claim                  |
| 4/8 accepted local reasoning answers (50%)              | Two repetitions of four bounded tasks               | Local Gemma 3 4B; initial configuration failures separately counted, 4/16 overall   |
| 1,619/1,620 executed assertions passed (99.94%)         | Retained December full-suite log                    | One failure and 13 skipped; software regression suite, different workspace snapshot |

## Evidence inventory and interpretation

Repository-wide discovery fingerprinted 1,706 present tracked files and identified three already-missing generated files across 1,709 tracked paths. See [source fingerprint](source-fingerprint.json). The inventory counted 1,133 tracked files in apps, 110 in packages, 319 in docs, 91 in deploy, 31 in personality, plus root infrastructure. The examination included the README, architecture/security/phase documentation, source domain and test inventories, existing institutional audit (source, route, migration, capability, agent and validation inventories), engineering delivery, workflow, workforce, company/marketing, research tool, AI runtime benchmarking and economics. Relevant execution paths include `apps/api/src/engineering-delivery`, `engineering-orchestration`, `workforce-runtime`, `marketing`, `business-os`, `cross-application-workflows`, `workflows`, `ai/benchmark`, `ai/economics`, `ai/router`, and shared schemas. The institutional audit structurally inventories 1,206 eligible text files on its October snapshot. This review is structural across the repository and detailed for benchmark-relevant paths; it does not certify every line or capability.

The private local API logs were inspected via aggregation of JSON status codes only (no request payloads or owner identifiers exported). October 24 log: 27,318 JSON records, 13,237 response records including 12 HTTP 500 responses; earlier local log: 8,023 JSON records, 3,838 responses including 261 HTTP 500 responses. HTTP success, dashboard polling and intentional denials cannot be equated to task completion. Local acceptance, engineering-worker and business audit artifact inventories were examined, alongside checked-in final receipts. No production account or customer data was accessed, no private credentials were loaded, no paid provider was invoked anew. Existing evidence covers draft packages, internal workflow state and regression validation. No comparable accepted live engineering project with all manual and agent timings was established; `engineering-dataset/benchmark.ts` explicitly carries a pending live baseline. The November system verification documents remaining real-device/cloud/engineering work.

### Existing runtime benchmarks

The August Phase 20R-D real Gemma 3 4B local-only benchmark reported 26/30 accepted (86.67%), 12/12 non-execution cases and 8/8 clarification cases, mean 5.766 s, p95 8.069 s, first cold call 15.077 s, and $0 recorded cloud spend. All four failures were in voice interpretation. Per-case durable details were unavailable in that snapshot. This is a different corpus and implementation revision, so a comparison with this evaluation's four task types would be misleading. The Phase 20R-E closure added a PostgreSQL benchmark store and fake-provider concurrent load tiers with outstanding live database verification at that time. The current benchmark corpus defines 13 suites including coding and business analysis and grades subjective responses as needs-review when deterministic criteria are absent. [August live results](../phase-20r-d-final-production-validation.md), [persistence closure](../phase-20r-e-production-persistence-closure.md), [benchmark documentation](../phase-20f-runtime-benchmarking.md).

## Historical live workflow cohort

Unit of analysis is one distinct campaign objective. Research and brand are separate campaigns. October 30 and November 1 social are the same objective, as are both growth snapshots. Use cumulative final ledgers and do not add earlier snapshots. A package-ready status is the acceptance criterion for _internal draft readiness_; owner approval is a separate quality gate. There is no comprehensive independent acceptance suite for the content. Blocked projects remain in the denominator.

| Campaign                | Final state   | Duration evidence                                                                                        | Known model cost | Human / failures / quality                                                                                                                                                                           |
| ----------------------- | ------------- | -------------------------------------------------------------------------------------------------------- | ---------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Market research, Oct 24 | Package ready | 36.539 s recovery-to-package; model 34.643 s                                                             |        $0.066276 | One denied invocation, one explicit recovery, two recorded human interventions (tool activation, sign-in); 58 sources, 3 reported web searches, one research artifact and two artifacts total; draft |
| Brand, Oct 24           | Package ready | 18.358 s retry-to-stored brand; 0.216 s final packaging; first model start to final package about 61m51s |        $0.075703 | One failed model request (billing unknown), earlier research reused on retry; exact owner approval and one scoped memory; 35,248 known tokens; draft package                                         |
| Social, Oct 30–Nov 1    | Package ready | 9.712 s calendar call, 30.004 s final approval-to-package                                                |        $0.029223 | Earlier expired approval required renewal, owner approved exact drafts and calendar, 19,782 tokens; no publication                                                                                   |
| Growth, Oct 24–Nov 1    | Blocked       | Total elapsed unavailable                                                                                |        $0.171009 | Three exhausted research attempts, 110,430 reported tokens; strategy/package not completed                                                                                                           |
| Launch, Oct 24          | Blocked       | Total elapsed unavailable                                                                                |        $0.134424 | Retry cap preserved, grounding repair, failed-request billing unknown; downstream launch deliverables not completed                                                                                  |

Evidence files: [research](../evidence/PHASE_28_LIVE_RESEARCH_20261024.json), [brand](../evidence/PHASE_28_LIVE_BRAND_20261024.json), [social first state](../evidence/PHASE_28_LIVE_SOCIAL_20261030.json), [social final state](../evidence/PHASE_28_LIVE_SOCIAL_20261101.json), [growth first state](../evidence/PHASE_28_LIVE_GROWTH_20261024.json), [growth final state](../evidence/PHASE_28_LIVE_GROWTH_20261101.json), [launch](../evidence/PHASE_28_LIVE_LAUNCH_20261024.json). The known costs are retained ledger amounts, not independent invoice reconciliation. Failed billing/search fees are unknown. Under package-readiness acceptance, 3/5 = 60%. At least two packages contained exact owner-approved content; research was draft-only. No inference about downstream market results or published content is warranted.

### Retained December browser acceptance evidence

The ignored `.local/acceptance-1214/` logs contain additional acceptance attempts. The initial `results.log` recorded 23 PASS and 3 FAIL (objective response timeout, campaign click timeout, isolation/CSRF assertion). `retest.log` recorded 5 PASS and 1 FAIL (objective timeout). Both `extended.log` and `final.log` recorded six PASS statements, including objectives, campaign reload, isolation/CSRF, portfolio and persisted cancellation. `setup.log` recorded two PASS and one FAIL (research registration/review in a disposable company). `stopped.log` recorded three PASS statements, including emergency-stop denial; the later `last.log` recorded one registration/business pass. Counts are log-level acceptance statements and repeated scenarios, not distinct projects. These failures and successful reruns are retained explicitly; no pooled task-completion percentage is inferred from them. The engineering-worker checkpoint and deployment artifact inventories document worker image preparation rather than an accepted engineering deliverable.

## Fresh experiments

### 1. Local inference across four domains

Run date December 19, 2026. Node 24.18.0, pnpm 11.17.0; local Ollama `gemma3:4b`. Synthetic scenario inputs, canonical runtime/context/economics/router, structured Zod response, exact ordered answer comparison. All requests are LOCAL_ONLY, cloud disabled, no fallback, maximum one attempt per request. No model output was executed. The task prompts and gold answers are defined in the [TypeScript script](../../apps/api/src/scripts/athena-performance.ts). Gold answers are withheld from inference. The tests measure small reasoning/extraction units rather than completed engineering projects or end-to-end automation. Domain names describe task content; all requests use the FAST_INTERPRETER route.

Initial context-free configuration: 8/8 routing failures, no model ledger entry, zero accepted. Corrected configuration supplied trusted synthetic recent-activity context using the existing benchmark pattern. The initial batch recorded routing failure outcomes without detailed error codes, so the context explanation is inferred from the successful configuration change. No policies were relaxed. Two sequential repetitions of the same four tasks yielded:

| Domain               | Task acceptance criterion                              |       Repeat 1 |       Repeat 2 | Accepted |
| -------------------- | ------------------------------------------------------ | -------------: | -------------: | -------: |
| Software engineering | Exact expected outputs after empty-array reduction fix | 20.862 s, fail |  3.382 s, fail |      0/2 |
| Research             | Extract the two supporting source IDs                  |  1.308 s, fail |  1.606 s, fail |      0/2 |
| Business operations  | Correct unpaid amount/count and paid amount            |  3.998 s, pass | 20.807 s, pass |      2/2 |
| Workflow automation  | Exact dependency order                                 |  3.885 s, pass |  5.022 s, pass |      2/2 |

Configured runs: 60.870 seconds cumulative router elapsed time, 4/8 accepted, no retries or human intervention within a request. Model calls yielded schema-valid responses, but four failed the content oracle. Local ledger recorded $0 provider charges with estimated/absent token counts; electricity, equipment and human task preparation/review were unmetered. Initial eight failed runs are preserved and counted: 4/16 total. These are repeated identical prompts, not eight independent task types; first-call model loading and machine contention were not controlled. Automated answer comparison cannot guarantee general work quality. The two-minute manual and one-minute assisted fields in the raw experiment are provisional illustrative values; for these trivial tasks manual completion may be seconds, so they are excluded from productivity claims. A real human baseline remains unmeasured.

Raw evidence: [initial runs](local-initial-runs.jsonl), [configured runs](local-runs.jsonl). Repetition is reproducible using the script and same installed model, though model sampling and runtime environment may differ.

### 2. Existing service acceptance paths

Run the following predefined files with private environment loading disabled and no live integration flags. These are real Athena service implementations under the test fixtures, with synthetic users and simulated external/native/provider effects. Tests are acceptance assertions over behavior including successful completion, denial, retries, idempotency and governance. They do not represent 96 completed projects.

| Domain              | Test coverage                                  | Passed |
| ------------------- | ---------------------------------------------- | -----: |
| Engineering         | Delivery lifecycle and AI worker orchestration |  58/58 |
| Research            | Grounded retrieval and recovery                |  29/29 |
| Business            | Supervision and linked finite capabilities     |    4/4 |
| Workflow automation | Cross-application DAG and engineering workflow |    5/5 |
| Total               | Seven files                                    |  96/96 |

No failed/skipped focused assertions. Vitest reported about 5.03 seconds from run start to the last test-file end, including fixture setup and collection. Tests exercising deliberate rejection or failure pass when the implementation correctly rejects or recovers. No human operator timed; fixture model charges and latency cannot support real-world speed or cost claims. A fresh isolated whole-workspace run completed 270 test files in 155.32 seconds with **1,534 passed, 0 failed, and 99 skipped** (1,633 total, 36 files entirely skipped). Database and explicitly gated live provider cases were excluded by the clean environment, so the earlier December run has more executed assertions. The 96 focused checks are a subset. See [fresh validation counts](validation-results.json). Existing December full run `.local/acceptance-1214/full-suite.log` had 1,619 passed, 1 failed (ExternalHarvestService brain summary) and 13 skipped, 757.86 seconds. Historical November verification recorded 1,612 passed and four skipped. These are distinct snapshots; do not pool them. [Focused counts](focused-results.json), [November verification](../ATHENA_SYSTEM_VERIFICATION_20261101.md).

### Microtask sensitivity calculation (estimated)

A more realistic manual baseline for these tiny tasks is 30 seconds for engineering output reasoning, 20 seconds for source-ID extraction, 45 seconds for invoice arithmetic and 20 seconds for dependency ordering. These are assumed active working times for an experienced operator with the task already available. Assume 30 seconds of operator setup and checking per configured request, full manual fallback for every incorrect answer, and two minutes total for diagnosing and relaunching the initial eight failed requests (allocated equally by domain). No fallback was actually executed and no human was timed. This deliberately retains the failed configuration overhead rather than treating the successful configuration as the only evaluation.

| Domain (two configured requests) | Manual seconds | Assisted seconds including fallback and allocated configuration overhead | Estimated labor saving |
| -------------------------------- | -------------: | -----------------------------------------------------------------------: | ---------------------: |
| Engineering                      |             60 |                                                                      150 |                  -150% |
| Research                         |             40 |                                                                      130 |                  -225% |
| Business                         |             90 |                                                                       90 |                     0% |
| Workflow automation              |             40 |                                                                       90 |                  -125% |
| Total                            |            230 |                                                                      460 |                  -100% |

Under these assumptions the assisted path consumes an additional 0.064 human hours for the eight tasks, and hypothetical completed outputs per human hour decline by 50% (125.2 → 62.6). At $50/hour, labor alone rises from $0.399 to $0.799 per hypothetical accepted output (100% increase) with no provider charges, before unmeasured local compute. These estimates assume successful manual fallback for four incorrect answers. The actual acceptance result remains 4/16 across all submitted runs. This negative example demonstrates why inexpensive inference and valid schemas alone do not establish productivity improvement.

## Four requested performance metrics

### Conditional human-labor and cost scenario (estimated, not measured)

Use a deliberately simple manual baseline for the five historical campaign objectives. Assume an experienced operator creates similarly scoped internal drafts from supplied briefs, without external publication. For each successful workflow, reserve time for task setup, reading and checking evidence, approvals, correction and packaging. For blocked workflows, assume full manual fallback plus ten minutes of diagnosis each. These are analyst-selected assumptions, with no observed manual timings and no verified intervention durations. The manual tasks cover the same draft scope, not a comprehensive professional research engagement. The blocked launch/growth manual times are particularly uncertain. Keep the estimate internal until matched human trials are conducted.

| Campaign        | Manual minutes (assumed) | Athena + human minutes (assumed) | Estimated minutes saved |
| --------------- | -----------------------: | -------------------------------: | ----------------------: |
| Research        |                       30 |                               15 |                      15 |
| Brand           |                       45 |                               30 |                      15 |
| Social          |                       30 |                               20 |                      10 |
| Growth, blocked |                       45 |            55 including fallback |                     -10 |
| Launch, blocked |                       45 |            55 including fallback |                     -10 |
| Total           |                      195 |                              175 |                      20 |

Assumed labor cost $50/hour, identical pay for manual and assisted work, plus $5 aggregate allowance for otherwise unknown AI/search/infrastructure expenditure in the assisted scenario. This allowance is hypothetical, not an upper bound. Manual tools and infrastructure assumed equal or zero incremental cost. Actual historical brand elapsed time exceeded an hour, and social approval spanned days, so the estimated labor minutes cannot be used as elapsed-time estimates.

| Metric                                | Formula                                                    | Conditional result                                                                                                               | Evidence quality                                                                      |
| ------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Human hours saved                     | (195 − 175)/60                                             | 0.333 h across five objectives; 10.26%                                                                                           | Estimated; no time study                                                              |
| Completed work per human hour         | (5/(175/60))/(5/(195/60)) − 1                              | +11.43%; 1.54 → 1.71 hypothetical completed packages/human-hour                                                                  | Estimated; assumes two manual fallbacks succeed; no daily or wall-clock extrapolation |
| Total cost per successful deliverable | Manual $162.50/5 vs assisted ($145.833 + $0.476635 + $5)/5 | $32.50 → $30.26; 6.89% reduction                                                                                                 | Conditional estimate; failure overhead counted, actual fees unknown                   |
| Acceptance pass rate                  | Accepted / attempted                                       | Historical internal package readiness 3/5 (60%); configured local 4/8 (50%); all local attempts 4/16 (25%); service checks 96/96 | Observed on separate samples, no pooling                                              |

No completed-work-per-day claim is supported: end-to-end elapsed times and waiting/approval overlap are unknown. No actual total-cost reduction can be derived from inference charges alone. At $50/h, the 20-minute assumed labor saving is worth $16.67; any incremental nonlabor expense above that reverses the cost advantage. If assisted human time rises by four minutes per objective, the assumed labor advantage disappears. The scenario assumes equivalent draft quality after human review and successful fallback, neither measured. It is a sensitivity calculation, not an observed effect or a product guarantee. For engineering and the four local reasoning microtasks, a credible matched human baseline and full delivery time are unavailable; productivity reductions cannot be estimated from correctness checks alone.

## Website-ready statistics

Use the following in a performance evidence section with visible footnotes. These are internal evaluation results and narrowly describe the actual measured unit.

- **58 source references in 36.5 seconds** — One recorded market-research draft, measured from a successful resume click to package readiness. Earlier denial/recovery excluded; source provenance recorded, individual claims not independently verified.
- **$0.0663 in recorded model charges** — Same research draft, based on the provider-reported settled model ledger. Search fees, infrastructure, labor and unreported charges excluded.
- **1,534 automated regression assertions passed** — Fresh full workspace suite, 270 test files, zero failures and 99 skips. The skips include database and live-provider integration tests.
- **96/96 focused automated service checks passed** — Local regression/acceptance fixtures across engineering, research, business supervision and workflow orchestration, December 19, 2026. External providers simulated where applicable.
- **3 of 5 internal draft packages ready** — Historical marketing campaign cohort. Two campaigns remained blocked at retry limits. Internal package readiness is the endpoint; publication and independent content acceptance were outside scope.

If publishing the local inference evaluation, disclose that 4/8 configured answers passed and 4/16 passed including initial routing failures. Do not market the 96/96 service checks as an end-to-end deliverable acceptance rate or use the scenario estimates as measured savings. All claims require the adjacent qualification. No claim of broad product performance, guaranteed savings, or representative customer outcomes is supported by this sample.

## Reproduction and limitations

From repository root with supported Node/pnpm and dependencies installed, run `sh docs/athena-performance/reproduce.sh`. Local Ollama must already host `gemma3:4b`. The script uses a clean environment and a preload that prevents implicit private environment-file loading. It writes results to a new temporary directory and does not enable external provider calls or production writes. `python3 docs/athena-performance/summarize.py` reproduces historical cost, acceptance and conditional estimate arithmetic from the retained files. The initial failed local batch was run before the synthetic recent-activity context was added; the final script reproduces the configured batch. Neither batch alters registered production permissions. All synthetic outputs are bounded; no model-generated command or file content is executed.

Sampling is convenience-based and small. Historical campaigns have heterogeneous scope, nonrandom selection, human review and implementation pauses. Fresh local tasks are narrow and repeated, with no human comparator or independent evaluator beyond deterministic gold answers. Fixture-based workflow tests omit real provider latency and fees. Token counts for local inference are unavailable in the returned ledger. No source-controlled evidence established production-wide completed work, actual human time spent, fully loaded cost, or comprehensive independent quality acceptance. No inference from benchmark latency to an entire delivery cycle is warranted. Raw private logs and identifiers are excluded from public copy. Live integration, customer records, external publication and privileged execution were outside the newly executed experiments.

The next scientifically valid publication milestone is a matched prospective study with representative tasks, independent human participants, same input and acceptance rubric, randomized condition order, complete elapsed and hands-on time logs, fully loaded cost and all failed attempts. Until then the website statistics above are the defensible measured evidence.

## Repository validation and security scope

Strict workspace typecheck passed across five workspaces, lint passed with one existing `react-refresh/only-export-components` warning, and the fresh full workspace suite completed as recorded above. A full workspace build passed in a temporary source copy with existing dependency links, including Mac native helper compilation and ad-hoc signing. The first build invocation stopped at pnpm's dependency-reinstall prompt because the isolated dependency directory was linked; the second used the existing installed dependencies with automatic reinstall disabled. Build outputs stayed in the temporary copy to preserve the developer's pre-existing generated-file deletions. The benchmark uses existing registered runtime/provider abstractions only, with synthetic input and local inference. It adds no API endpoints, OS execution effects or changes to governance. No real credentials, sensors, external mutations or private data were used. Test skips and historical failures remain visible.
