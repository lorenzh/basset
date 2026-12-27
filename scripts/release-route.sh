#!/usr/bin/env bash
set -euo pipefail
# Stable publication requires a release PR. RC2 uses a separate, explicit main dispatch.
route=${MODE:-prepare}
bump=${BUMP:-auto}
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
case "$route" in
  preview-rc|publish-rc)
    [[ "$version" == 0.8.0 && "$bump" == auto ]]
    [[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_REPOSITORY" == lorenzh/basset ]]
    [[ "$GITHUB_REF" == refs/heads/main && "$GITHUB_REF_PROTECTED" == true ]]
    if [[ "$route" == publish-rc ]]; then
      [[ "$EXPECTED_SHA" =~ ^[0-9a-f]{40}$ && "$EXPECTED_SHA" == "$GITHUB_SHA" ]]
      [[ "$EXPECTED_SHA512" =~ ^[0-9a-f]{128}$ ]]
    fi
    printf 'mode=%s\nbump=current\n' "$route" >> "$GITHUB_OUTPUT"
    exit 0 ;;
  prepare|preview|finish) ;;
  *) exit 1 ;;
esac
if [[ "$GITHUB_EVENT_NAME" == push || "$route" == finish ]]; then
  prs=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls")
  if jq -e --arg sha "$GITHUB_SHA" --arg repo "$GITHUB_REPOSITORY" '
    any(.[]; .merged_at and .merge_commit_sha == $sha and .base.ref == "main" and
      .head.repo.full_name == $repo and .head.ref == "release/next")' <<<"$prs" >/dev/null; then
    test "$(head -1 CHANGELOG.md)" = "## v$version"
    base=$(sed -n '2s/^<!-- base: \([a-f0-9]\{40\}\) -->$/\1/p' CHANGELOG.md)
    test "$base" = "$(git rev-parse HEAD^1)"
    if git diff --name-only HEAD^1 HEAD | grep -Ev '^(CHANGELOG\.md|package(-lock)?\.json)$'; then
      echo "Release PR includes unexpected files" >&2
      exit 1
    fi
    if [[ "$route" != finish ]]; then
      route=publish
    fi
    bump=current
  elif [[ "$route" == finish ]]; then
    echo "Finish requires the merged release commit" >&2
    exit 1
  elif [[ "$version" == 0.8.0 ]] && ! jq -e --arg sha "$GITHUB_SHA" --arg repo "$GITHUB_REPOSITORY" '
    map(select(.merged_at and .merge_commit_sha == $sha and .base.ref == "main")) |
    length == 1 and (.[0].head | .repo.full_name and .ref and
      (.repo.full_name != $repo or
       (.ref != "integration/v1-bootstrap" and .ref != "integration/v1-bootstrap-cleanup" and
        .ref != "integration/v1-english-verifier" and .ref != "integration/v1-english")))' <<<"$prs" >/dev/null; then
    # Neither integration merge nor a missing PR association should propose 0.8.1.
    echo "Waiting for an ordinary, unambiguous main merge before preparing a release." >> "$GITHUB_STEP_SUMMARY"
    route=wait
  elif [[ -f CHANGELOG.md ]] && ! git rev-parse --verify --quiet "refs/tags/v$version" >/dev/null; then
    echo "Waiting for v$version to finish" >> "$GITHUB_STEP_SUMMARY"
    route=wait
  fi
fi
if [[ "$route" == prepare || "$route" == preview ]]; then
  if [[ ! -f CHANGELOG.md ]]; then
    bump=current
  else
    if [[ "$route" == prepare ]] && ! git rev-parse --verify --quiet "refs/tags/v$version" >/dev/null; then
      echo "Complete v$version before preparing another release" >&2
      exit 1
    fi
    if [[ "$bump" == auto ]]; then
      bump=patch
      if git show origin/release/next:CHANGELOG.md 2>/dev/null | grep -q '^## v'; then
        prev=$(git show origin/release/next:CHANGELOG.md | head -1)
        if [[ "$prev" != "## v$version" ]]; then
          saved=$(git show origin/release/next:CHANGELOG.md | sed -n '3s/^<!-- bump: \([a-z]*\) -->$/\1/p')
          case "$saved" in minor|major) bump="$saved";; esac
        fi
      fi
    fi
  fi
fi
printf 'mode=%s\nbump=%s\n' "$route" "$bump" >> "$GITHUB_OUTPUT"
