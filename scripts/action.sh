#!/usr/bin/env bash
set -euo pipefail
out=$(mktemp -d "$RUNNER_TEMP/basset.XXXXXXXX")
args=(benchmark --repo "$GITHUB_WORKSPACE/$REPO" --scope "$SCOPE" --agents "$AGENTS" --out "$out" --max-runs "$MAX_RUNS")
case "$PLAN_ONLY" in
  true) args+=(--dry-run); page=plan.html; json=plan.json ;;
  false) args+=(--local); page=index.html; json=run.json ;;
  *) echo "Invalid dry-run input" >&2; exit 2 ;;
esac
case "$REVIEW" in
  true) args+=(--review) ;;
  false) ;;
  *) exit 2 ;;
esac
[[ -z "${ADAPTERS:-}" ]] || args+=(--adapters "$ADAPTERS")
[[ -z "$BASE" ]] || args+=(--base "$BASE")
[[ -z "$BASELINE" ]] || args+=(--baseline "$BASELINE")
[[ -z "$PRICES" ]] || args+=(--prices "$PRICES")
[[ -z "$HISTORY" ]] || args+=(--history "$HISTORY")
[[ -z "$CASE_ID" ]] || args+=(--case "$CASE_ID")
[[ -z "$REPEATS" ]] || args+=(--repetitions "$REPEATS")
[[ -n "${ANTHROPIC_API_KEY:-}" ]] || unset ANTHROPIC_API_KEY
printf 'report=%s/%s\njson=%s/%s\n' "$out" "$page" "$out" "$json" >> "$GITHUB_OUTPUT"
node "$GITHUB_ACTION_PATH/src/cli.ts" "${args[@]}"
