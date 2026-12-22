#!/bin/sh
# Run from repository root. Uses only synthetic fixtures and local Ollama.
set -eu
export NODE_OPTIONS="--require=$PWD/docs/athena-performance/no-env.cjs"
# Avoid inheriting credentials or live integration flags. Preserve outputs per run.
result_dir=$(mktemp -d)
env -i PATH="$PATH" HOME="$HOME" NODE_OPTIONS="$NODE_OPTIONS" pnpm --filter @alexa-control/api exec tsx src/scripts/athena-performance.ts > "$result_dir/local.jsonl"
env -i PATH="$PATH" HOME="$HOME" NODE_OPTIONS="$NODE_OPTIONS" pnpm exec vitest run apps/api/src/engineering-delivery/service.test.ts apps/api/src/engineering-orchestration/ai-worker.test.ts apps/api/src/marketing/research-tool.test.ts apps/api/src/marketing/recovery.test.ts apps/api/src/business-os/service.test.ts apps/api/src/cross-application-workflows/service.test.ts apps/api/src/workflows/service.test.ts --reporter=json --outputFile="$result_dir/focused.json"
printf 'Results: %s\n' "$result_dir"
