#!/usr/bin/env bash
set -euo pipefail
branch=release/next
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
old=$(git ls-remote origin refs/heads/$branch | cut -f1)
range=HEAD
if [[ -f CHANGELOG.md ]]; then
  previous=$(head -1 CHANGELOG.md | cut -d' ' -f2)
  [[ "$previous" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
  git rev-parse --verify "refs/tags/$previous"
  range="$previous..HEAD"
fi
{
  echo "## v$VERSION"
  echo "<!-- base: $GITHUB_SHA -->"
  echo "<!-- bump: $BUMP -->"
  echo
  echo "npm package @losoft/basset@$VERSION"; echo
  git log --first-parent --format='- %s' "$range"
  if [[ -f CHANGELOG.md ]]; then echo; cat CHANGELOG.md; fi
} > "$RUNNER_TEMP/notes.md"
mv "$RUNNER_TEMP/notes.md" CHANGELOG.md
git add CHANGELOG.md package.json package-lock.json
if [[ -n "$old" ]]; then
  git fetch origin "$branch"
  test "$(git rev-parse FETCH_HEAD)" = "$old"
  test "$(git log -1 --format=%ae "$old")" = '41898282+github-actions[bot]@users.noreply.github.com' || { echo "Refusing to overwrite an unrecognized branch"; exit 1; }
fi
if [[ -z "$old" ]] || ! git diff --cached --quiet "$old"; then
  git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit -m "chore: release v$VERSION"
  git push --force-with-lease="refs/heads/$branch:$old" origin HEAD:refs/heads/$branch
fi
title="chore: release v$VERSION"
body="Review CHANGELOG.md and wait for CI. Squash-merge to submit the initial version for npm approval or publish subsequent releases via OIDC. This branch is maintained by the release workflow."
number=$(gh pr list --head "$branch" --base main --state open --json number --jq '.[0].number // empty')
if [[ -z "$number" ]]; then
  gh pr create --head "$branch" --base main --title "$title" --body "$body"
else
  gh pr edit "$number" --title "$title" --body "$body"
fi
# GitHub suppresses most events caused by the workflow token.
gh workflow run evaluate.yml --ref "$branch" -f scope=all -f live=false
