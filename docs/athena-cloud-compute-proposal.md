# Athena Cloud Compute — architecture decision proposal

**Decision requested:** Approve a local, zero-spend engineering prototype of isolated CPU workspaces and budget enforcement. Reserve provider activation, real customer data, live credits and GPU trials for separate decisions. This is a source review and cost model. No cloud benchmark or invoice is implied.

## Product contract

Local is the default. A Pro subscription makes a customer eligible to request compute. A separate opt-in, positive balance, valid quote, execution policy and explicit authorisation are all necessary. No automatic trial, overdraft, auto-reload or implicit paid fallback. Keep Business contract-specific and private owner infrastructure independent. Pro preview status alone never authorises spending.

| Mode | What runs where | When the laptop goes offline |
|---|---|---|
| Local | Use existing device execution. Keep local-only data, inference and tools on the authorised device. Disclose any existing online coordination separately. | Device work waits. |
| Cloud | Hosted API coordinates Agent OS, Workforce, models, scheduled work and tools on remote resources. Mobile is a controller. | Work continues within the grant. A missing local dependency blocks Cloud admission. |
| Hybrid | Place each dependency separately. A local redaction step can release approved extracts to remote analysts, then send results to a local editor. | Independent remote tasks continue. Device-dependent steps checkpoint and wait without holding idle machines. |

Example: on Android, approve a two-hour research objective with a selected brief, web access to approved sources, three parallel specialists and a $1 maximum. Upload the brief before accepting the job. Workers gather evidence concurrently, a reviewer reconciles findings, and Athena returns a report through the existing objective. Sending it to clients requires separate approval. If the user closes Android, the hosted scheduler keeps running. If approval is pending, release the workers.

## Repository assessment and minimum changes

Paths are relative to the repository. Findings describe this working tree and deployment documents, not verified production state.

| Evidence | Reuse | Required change |
|---|---|---|
| apps/api/src/identity/service.ts, commercial/access-boundary.ts, commercial/entitlements.ts, migrations 0120 and 0121 | Sessions, customer markers, account validity and contract grants | Resolve authenticated owner and company on server. Add compute eligibility independent of private owner authority. Recheck on resume and scale. |
| apps/api/src/objectives/service.ts | Atomic creation, activation, idempotency, pause, cancel and replan | Bind an approved placement revision to each objective and scheduled occurrence. |
| apps/api/src/agents/os-service.ts, agent-workforce, workforce-runtime/service.ts, migration 0104 | Agent sessions, specialist selection, lease claim, renewal, abort and lifecycle flags | Keep staffing and dependencies in Workforce. Fence every remote result, artifact and side effect. Distinguish the task lease from the machine lifetime. |
| apps/api/src/durable-execution/service.ts, deploy/durable-execution/README.md | PostgreSQL state and reconciliation concepts | Its deployment notes require an atomic scheduler and idempotent activity adapters. Audit each advance path before parallel use. Workforce fencing alone cannot prove this safe. |
| apps/api/src/ai/router/service.ts and commercial/agent-inference.ts | Existing customer model selection, authorised sharing and reservations | Separate physical location from model name. Customer Ollama currently appears as LOCAL. Tag actual execution region, data boundary, model revision and charge source. No owner fallback. |
| apps/api/src/cloud-engineering/{provider,placement,provisioning,provisioned-worker,workload-routes,telemetry}.ts | Existing provider interface, registered repository routing, worker readiness and signed transport | Existing bootstrap requires repository, commit and branch. Extract common lifecycle fields, retain required repository proof for engineering, add typed non-repository workload manifests. Avoid dummy repositories. |
| deploy/engineering-worker/aws, docs/cloud-engineering.md | Image preparation, registry proxy, firewall, deadline timer, watchdog, reaper and EC2 adapter | Verify actual containment and independent teardown. Railway is documented as blocked by containment checks. Keep preview gates closed. |
| apps/api/src/commercial/{usage,billing-events,checkouts,paddle}.ts | Reservation and settlement patterns, event processing, USAGE_PACK concept | Maintain USD micro-unit ledger separately from product grants and internal agent credits. Verify payment provider terms before offering credits. |
| Dockerfile, deploy/cloud/README.md, apps/web/src/ObjectivesPage.tsx, Android AlexaApp.kt | Portable Node API, documented Neon/PostgreSQL and ephemeral Upstash coordination, existing clients | Separate worker image and scheduler process. Keep privileged provider access out of clients and worker containers. |

### Unified runtime

The Linux provisioned worker already imports NativeEngineeringRuntime and Docker runners from the Mac agent. That is evidence of reusable execution logic. The API Dockerfile also copies Electron source for compilation. Neither establishes that an entire desktop session runs safely in a container. Extract only portable, typed workload handlers behind the current dispatcher. Build local and remote targets from the same reviewed source, pinned dependencies and signed image digest. Test identical fixtures, approvals and output schemas on both. Keep Keychain, Mac desktop interaction, local voice/camera, native applications and owner devices on device. A remote browser uses a separate authorised profile.

## Execution lifecycle

1. Web, desktop or Android submits the objective through the existing API. Resolve tenant, company, device and permission version. Workforce produces the dependency graph. Each task declares resource needs, allowed tools, data classification, checkpoint support and expected duration.
2. Placement filters by consent, region, trust, availability, model licence, remaining allowance and budget before comparing cost or speed. Return a short-lived quote with immutable input manifest, itemised rates, maximum charge, expiry, region, retention and concurrency. A recommendation has no spending authority.
3. Bind explicit recent approval to the quote digest, principal, session, objective revision and allowed actions. Atomically reserve funds and write a provisioning outbox event. A repeated request returns the existing reservation. No provider calls before commit.
4. A controller consumes the event. Reuse the existing provider lifecycle. Add capability discovery, quote, provision, inspect, usage, terminate and reconcile operations. Store server-selected SKU, region, generation and unique request key. Lost creation response means look up the tagged resource before retrying. Never start a second machine while the first is unaccounted for.
5. Launch a fresh tenant boundary with a signed immutable image. Validate instance evidence, limits, nonce, region, outbound policy and expiry before READY. Only then issue short-lived, job-specific download rights. Install approved dependencies from a pinned mirror in a separate build step. No customer-controlled startup scripts.
6. Workers connect outbound via mutually authenticated TLS, claim through the existing API and heartbeat. Bind credentials to tenant, objective, task, generation, capability, lease expiry and input digest. No direct database or cloud control credentials. Revalidate emergency stop, entitlement, revocation and budget before each dispatch, model call, tool action and publication.
7. Stream sequenced status events to clients with authenticated polling as fallback. Record CPU-seconds, RAM peak, GPU utilisation and VRAM, disk high-water mark, files, bytes transferred, inference and billable intervals. Heartbeats establish liveness. Provider records establish cost.
8. Checkpoint at dependency boundaries and periodically during resumable work. Persist versioned manifests, code revision, completed outputs, agent summaries, model version, pending approvals and side-effect receipts. Upload immutable artifacts, verify hashes, then commit a fenced pointer and event in one transaction. PostgreSQL is authoritative. Redis may wake workers but cannot authorise spending.
9. On missed leases, reject stale results and reconcile external effects. Retry pure operations from the last committed checkpoint within the existing reservation. For a send, publish or repository mutation with uncertain outcome, check the provider receipt or require human review. Never replay blindly.
10. Pause stops new dispatch, checkpoints and releases compute. Terminate revokes access and destroys resources. A provider-independent reconciler checks inventory against leases and deadlines even if the API fails. A second provider-side expiry guard must operate without worker cooperation. Persist termination evidence, reconcile the invoice and release unused funds. Resume on new capacity using an eligible checkpoint and remaining approval or a fresh quote.

### Scheduling and capacity

Use fair per-account queues, separate CPU, memory, browser and accelerator pools, and global provider ceilings. Existing plan agent limits still apply. Effective parallelism is the minimum of ready independent tasks, remaining agent slots, memory-safe slots, model admission, provider capacity and affordable slots. Queue excess work without starting billable resources. Prioritise interactive work while reserving a bounded share for scheduled tasks. A five-agent objective can share one tenant VM and one inference allocation. Charge that allocation once. Additional machines multiply cost and require approved capacity.

| Starting profile (estimated) | Example | Placement rule |
|---|---|---|
| 2 vCPU, 4–8 GiB | Research, business operations, orchestration | Use CPU when inference is separately authorised. |
| 4–8 vCPU, 16–32 GiB | Tests, compilation, headless browser | Bound subprocesses, pages and scratch. Separate browser from code jobs. |
| 8–16 vCPU, 64–128 GiB | Large files or analytical joins | Stream or partition first. Benchmark peak working set. |
| 24 or 48 GB accelerator | Inference, embeddings, ML | Estimate weights as parameters × bits / 8 plus runtime, KV cache per concurrent sequence and headroom. A 20B 4-bit model needs about 10 GB for weights alone. Validate actual formats and context. |
| Multiple GPUs | Large models or training | Require compatible interconnect, sharding support and measured benefit. Quote every GPU and host. Defer initial release. |

Use observed p95 memory plus a provisional 25% margin. Rank feasible configurations by startup + queue + transfer + critical path duration and total price. Recommend a GPU only if it is required or improves the chosen cost/deadline trade-off. No escalation outside the approved envelope. Cold starts, serial reviews, database contention and provider throttles limit speedup. Measure rather than promise linear scaling.

## Provider decision

| Provider | Best use and trade-off | Admission decision |
|---|---|---|
| AWS EC2 | Existing adapter, VM per session, regional network controls and external reaper. Greater image, IAM and networking work. | First CPU pilot on dedicated customer account. Quote on-demand instances in selected region. [EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/) |
| RunPod Secure Cloud | Dedicated GPU candidate for longer sessions. Check capacity, host boundary, volumes, egress and actual teardown separately. | First GPU comparison, initially synthetic inference only. [A40 rates](https://www.runpod.io/gpu-models/a40) |
| Modal | Burst inference and short approved functions. CPU and memory add to GPU price. Cold starts and proprietary lifecycle affect portability. | Compare effective cost per successful request before reserving GPUs. [Pricing](https://modal.com/pricing) |
| Vast.ai | Host-specific marketplace, variable supply, storage and transfer rates. | Exclude sensitive customer jobs until individual host assurance is enforceable. [Pricing](https://docs.vast.ai/guides/pricing) |
| Hetzner | Candidate for predictable CPU and memory workloads. Shared CPU can vary under contention. Needs a new lifecycle adapter. | Evaluate dedicated vCPU after baseline utilisation is known. [Server types](https://docs.hetzner.com/cloud/servers/faq/) |
| Railway | Existing provisioning path, valuable for control services. Stock worker fails documented containment. | Retain gate until independently verified. [Local audit](PHASE_28_4A_ISOLATION_AUDIT.md) |
| AWS Fargate | Managed CPU jobs with less fleet maintenance. Different execution boundary from the current nested runner. | Consider fixed trusted jobs only after separate runtime review. [Pricing](https://aws.amazon.com/fargate/pricing/) |

Start with one region, one VM adapter and one CPU profile. Keep a versioned catalogue of region, isolation evidence, device class, compute quantum, minimum time, storage, network, availability, currency and rate expiry. Reject stale or incomplete quotes. A new provider must pass the same containment, fault and billing suite. Provider neutrality does not permit silent geographic migration.

## Financial feasibility — USD estimates

Reference inputs from linked provider pages, subject to change. Modal lists $0.0000131/core-second, $0.00000222/GiB-second and $0.000553/L40S-second. Two cores plus 4 GiB cost $0.126288/hour. Four cores plus 16 GiB and one L40S cost $2.307312/hour. RunPod lists A40 Secure Cloud at $0.59/hour before extras. These are distinct configurations, not performance equivalents. No EC2 regional quote or hardware benchmark was obtained.

Illustrative assumptions: US domestic card benchmark 2.9% + $0.30 per $10 top-up, allocated as 5.9% of spend. This is a sensitivity scenario, not Athena’s Paddle contract. Assume 5% extra provider time for failed starts, idle and retries, plus $0.03/hour for orchestration, storage, traffic and operations. Replace with invoices. Excludes tax, refunds, fraud, support spikes and fixed costs. [Stripe reference](https://stripe.com/payments/pricing?locale=en-US)

Contribution per useful hour = 0.941 × retail − 1.05 × base − 0.03. Break-even retail = (1.05 × base + 0.03) / 0.941. For 20% contribution margin divide by 0.741 instead.

| Base per hour | Retail at +$0.10 | Contribution | Margin | Retail for 20%, rounded up |
|---|---:|---:|---:|---:|
| 0.1263 | 0.2263 | 0.0503 | 22.2% | 0.22 |
| 0.5900 | 0.6900 | -0.0002 | -0.0% | 0.88 |
| 2.3073 | 2.4073 | -0.1874 | -7.8% | 3.31 |
| 5.0000 | 5.1000 | -0.4809 | -9.4% | 7.13 |

At +$0.10, break-even base cost is approximately $0.588/hour in this scenario. A $0.59 A40 produces only $0.10 gross spread, of which $0.04071 goes to payments, $0.0295 to overhead time and $0.03 to other costs. Even with zero extra provider time, margin is only 4.2%. One $1 top-up at the example processing rate loses 32.9% to fees. At $20 the fee share falls to 4.4%.

**Recommended trial pricing:** quote the greater of base + $0.10 and the target-margin formula above. Include predictable variable costs once. Itemise exceptional storage, traffic, inference and licences separately with explicit ceilings. Avoid charging hourly GPU and per-token inference for the same reserved capacity. For a shared endpoint meter attributable tokens or compute time, keeping unused fleet capacity as Athena’s cost. BYOK can still generate external charges, which Athena cannot cap unless the provider exposes an enforceable limit. Block such calls under a total-cost guarantee.

Example at rounded trial rates: 30 CPU minutes at $0.23 plus 12 L40S minutes at $3.31 costs $0.777 before separately quoted extras. Four agents sharing the same machine for those 12 minutes incur one machine interval. At 1,000 customers averaging 10 hours each per month, 80% CPU and 20% A40, the original spread produces about $402 monthly contribution. The $0.23/$0.88 alternative produces about $788. Even $1,000 monthly fixed overhead makes both loss-making. At the second mix break-even is roughly 12,700 hours per month. Treat fixed overhead as incremental, benchmark utilisation and validate pricing before launch. A $0.01/hour idle storage expense over 730 hours costs $7.30 even if compute runs for just one hour.

Collect provider cost, startup seconds, idle seconds, useful seconds, failures, refunds, storage byte-hours, network charges and support by SKU. Cost per successful objective = all attributable costs across all attempts divided by verified successes, including failures in the numerator. Report undefined at zero successes. Compare local energy, device availability and measured completion time separately. No claim of cheaper execution until matched trials exist.

## Metering, limits and failure containment

Add tenant-keyed quote, approval, compute session, resource generation, usage interval, reservation, ledger entry, checkpoint, outbox and reconciliation records. Include company and owner in foreign keys and indexes. Apply tenant row policies under non-bypass roles. Store integer micro-USD and integer durations. Snapshot price versions. Enforce uniqueness for payment events, client request keys, resource generation, interval sequence and final settlement. Post immutable balanced transfers between available, held and consumed funds. Correct by compensating entries.

Use prepaid balances in the pilot simulation. Serialize wallet, daily and monthly cap checks with a consistent lock order across sessions. Available spend is the least remaining balance after all holds. Reject non-positive, stale and unbounded grants. Reserve approved maximum including provider minimum, startup, teardown, bounded traffic and retention before launch. Round at invoice boundary. Display effective per-second or per-minute increments and any minimum. Start customer compute charges at verified readiness, end on requested stop or earlier enforced cutoff. Athena absorbs provisioning failure and teardown delay. Show paid idle grace explicitly, default zero. Persistent storage after shutdown needs a separate expiring opt-in or export and purge.

Issue short renewable slices within the approved ceiling. Reserve enough for worst-case concurrent burn × (meter lag + checkpoint + termination time + clock uncertainty) plus minimum billing increments and pending non-time costs. For two $3.31/hour workers and 90 seconds of headroom, reserve at least $0.1655 plus extras. Stop before entering that buffer. Throttle egress, token generation and disk writes before allocation. Warn at configurable 50%, 80% and 95%. No telemetry means no renewal. If reliable provider termination cannot be bounded, Athena bears overruns and disables new placements. Budget alarms alone cannot ensure a hard provider bill ceiling.

Expose cost in real time as provisional. Settle each interval once, refund unearned charges and correlate provider receipts daily. On a downgrade block new jobs and paid extensions, checkpoint and stop, preserve history and previously authorised deliverables. On emergency stop revoke execution immediately, retain shutdown and accounting access, and require the existing authorised release process.

## Privacy and operational controls

- Explicitly select files, versions, agent context, destination region, subprocessors, model and expiry. Exclude hidden files, credentials, personal records and proprietary research by default. Preserve blocked workspace rules. Reject symlinks, traversal, special files, unsafe archives, oversized inputs and changed hashes. New data or destinations require renewed consent. Local-only content cannot enter telemetry, prompts or cloud checkpoints.
- Use per-session VM isolation for untrusted code with an inner restricted sandbox. No privileged containers, host mounts, Docker socket, metadata endpoint, private LAN or owner network. Enforce CPU, RAM, processes, disk blocks, inodes, time, output and bandwidth limits. Only registered capabilities through existing policy and audit. No generic shell. Separate GPU tenancy until verified partitioning and cache clearing. Disable cross-user prompt caching.
- Use tenant-scoped envelope encryption and per-job keys. Fetch short-lived credentials through an action broker only for approved operations. Keep secrets out of models, checkpoints, URLs and logs. Bind consequential approvals to the actual action digest and recent authentication. Device registration and permissions remain independent. External content cannot grant authority.
- Keep workspace versions immutable. Branch concurrent edits, compare base revisions and show merge conflicts. Never overwrite local changes on reconnect. Serve downloads through authenticated scoped access with expiry. Treat generated code and documents as untrusted.
- Propose scratch destruction on termination and explicit retention choices for checkpoints and outputs, e.g. export immediately or retain for 24 hours or 7 days. Explain backup expiry and necessary accounting retention separately. Revoke keys, verify resource inventory and record deletion evidence under approved retention policy. Preserve original user files. Existing repository rules prohibit permanent deletion; approve a distinct managed ephemeral-resource policy before real provisioning. Without it keep live launch disabled.
- Rate-limit account creation, quotes, starts and retries. Restrict mining, scanning and bulk messaging. Audit approvals, data manifests by digest, provider IDs, usage and termination without raw prompts or credentials. Keep user-facing history scoped. Alert on orphan resources, stale heartbeat, anomalous utilisation, queue age and ledger mismatches.

## Existing client experience

Add a Local / Cloud / Hybrid selector beside objective execution in the existing shell, with an accessible mobile sheet. Free sees a Pro explanation. Pro sees a separate disabled-by-default compute switch in Settings. Show recommended hardware, region, expected range, exact rate, maximum spend, inputs leaving the device, expiry and a confirmation button naming the cap. Declining returns to Local if feasible. Business follows its contract.

During execution show real task ownership, concurrent intervals, dependencies, device availability, current spend, remaining approved time at current burn, utilisation and last heartbeat. Distinguish queued, starting, verifying, running, awaiting permission, checkpointing, paused, interrupted, terminating and terminated. Flag stale data. Surface pause/resume/terminate across clients, with explicit confirmation for lost unsaved state. Show deliverables in the existing workspace and downloadable line items in Settings. State exactly which storage continues to cost money after pause.

## Implementation and evidence gates

1. **Local audit and dry run (estimated 1–2 engineer-weeks).** Trace an objective through existing Workforce and engineering transport. Add placement quotes using synthetic rates and a disabled provider. Verify zero outbound calls, denied Free and forged grants, consent invalidation, concurrency and crash-safe ledger. Run existing owner regressions.
2. **Isolated CPU prototype (2–4 weeks).** Use a separately authorised disposable Linux test environment, synthetic files and reviewed tools. Validate identical local/remote outputs, denial of host/network access, resource ceilings, cross-account rejection, interruption and stale lease fencing. No hosted services yet.
3. **Metered infrastructure pilot (2–4 weeks).** Obtain separate approval for provider, region, maximum loss, lifecycle and data policy. Verify external reaper, network isolation and invoice reconciliation on EC2. Start from mobile, power down laptop, interrupt scheduler, resume and verify the deliverable. Simulate payment events only.
4. **Hybrid and GPU comparison (2–4 weeks).** Benchmark RunPod and Modal with licensed synthetic inputs. Compare cold/warm starts, latency, tokens per second, memory, verified output quality and cost. Test offline device dependencies and privacy-preserving fallback. Defer multi-GPU and sensitive integrations.
5. **Limited Pro release (3–6 weeks plus reviews).** Require billing and tax review, independent isolation review, incident drills, retention controls, tested rollback and explicit launch approval. Start with per-region caps. Expand only after observed margins and support burden justify it.

Timings assume one experienced backend/infrastructure engineer with security and client support, sequential milestones and readily available access. Estimate 10–20 engineer-weeks before broader rollout, excluding approvals. Development can start with existing PostgreSQL and fixtures. Pilot sizing hypothesis: two API replicas, two scheduler processes (start each at 1 vCPU/2 GiB), managed PostgreSQL with backups, encrypted object storage, restricted provisioning service and independent reaper. For 100 simultaneous 2-core/4 GiB allocations budget 200 vCPU and 400 GiB plus overhead. At 10-second heartbeats that is 10 machine heartbeats/second before task events. Scale on queue age, database lock time, resource saturation and available budget. Avoid persistent warm pools until measured savings cover idle costs.

**Release evidence:** run at least 30 repetitions per core profile and cold/warm condition, then multi-tenant bursts and sustained soak. Run concurrent duplicate approvals, expired quotes, replayed callbacks, revoked permissions, storage exhaustion, failed starts, network partitions, API restart, abandoned workers, quota races and cancellation during external actions. Require zero cross-account disclosures, duplicate charges, silent paid transitions or repeated consequential actions. Confirm all resources accounted for after teardown and customer charges within caps. Compare signed receipts, task timelines and independent provider bills. Report failures, p50/p95 latency, recovery time and successful objective cost. Rollback blocks new paid work first, drains and reconciles active jobs, preserves retrieval and local operation.

**Decisions for review:** approve CPU-first EC2 compatibility, explicit per-objective spend caps, margin-adjusted pricing simulation and ephemeral workspace retention principles. Revisit actual rates, initial region, data processors and pilot expenditure only after local evidence.
