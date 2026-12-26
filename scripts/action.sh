#!/usr/bin/env bash
set -euo pipefail
out=$(mktemp -d "$RUNNER_TEMP/basset.XXXXXXXX")
args=(benchmark --mode "${MODE:-incremental}" --cache-key "${CACHE_KEY:-}" --repo "$GITHUB_WORKSPACE/$REPO" --scope "$SCOPE" --agents "$AGENTS" --out "$out" --max-runs "$MAX_RUNS")
case "$PLAN_ONLY" in
  true) args+=(--dry-run); page=plan.html; json=plan.json ;;
  false)
    [[ "$GITHUB_EVENT_NAME" == workflow_dispatch || ( "$GITHUB_EVENT_NAME" == push && "$MODE" != full ) ]] && [[ "$GITHUB_REF" == refs/heads/main ]] || exit 2
    args+=(--local); page=index.html; json=run.json ;;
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
if [[ -n "${FIXTURE_SCRIPT:-}" ]]; then
  if [[ "$PLAN_ONLY" != true && ( "${GITHUB_EVENT_NAME:-}" != workflow_dispatch || "${GITHUB_REF:-}" != refs/heads/main ) ]]; then
    echo "Live fixture scripts require a manual main run" >&2
    exit 2
  fi
  args+=(--fixture-script "$FIXTURE_SCRIPT")
fi
[[ -z "${GATE:-}" ]] || args+=(--gate "$GATE")
[[ -z "$PRICES" ]] || args+=(--prices "$PRICES")
[[ -z "$HISTORY" ]] || args+=(--history "$HISTORY")
[[ -z "$CASE_ID" ]] || args+=(--case "$CASE_ID")
[[ -z "$REPEATS" ]] || args+=(--repetitions "$REPEATS")
[[ -n "${ANTHROPIC_API_KEY:-}" ]] || unset ANTHROPIC_API_KEY
status=0
node "$GITHUB_ACTION_PATH/dist/cli.js" "${args[@]}" || status=$?
if [[ -s "$out/plan.json" ]]; then page=plan.html; json=plan.json; fi
if [[ -s "$out/$page" && -s "$out/$json" ]]; then
  printf 'report=%s/%s\njson=%s/%s\n' "$out" "$page" "$out" "$json" >> "$GITHUB_OUTPUT"
fi
exit "$status"
