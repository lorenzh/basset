#!/usr/bin/env bash
set -euo pipefail
if [[ "$MODE" == prepare ]]; then MODE=preview; fi
case "$MODE:$BUMP" in
  publish:current|preview:current|finish:current|bootstrap:current) ;;
  preview:patch|preview:minor|preview:major|publish:patch|publish:minor|publish:major|finish:patch|finish:minor|finish:major)
    npm version "$BUMP" --no-git-tag-version --ignore-scripts ;;
  *) echo "Use current for bootstrap or a version increment for publish" >&2; exit 1 ;;
esac
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$(node -p "require('./package.json').name")" == "@losoft/basset" ]]
if [[ "$MODE" == bootstrap ]]; then
  [[ "$version" == 0.1.0 ]]
  status=$(curl -sS -o /dev/null -w '%{http_code}' 'https://registry.npmjs.org/@losoft%2fbasset')
  [[ "$status" == 404 ]] || { echo "Package already exists or registry unavailable. Check pending stages."; exit 1; }
fi
if [[ "$MODE" == publish ]]; then
  current=$(git show HEAD^1:package.json | node -p "JSON.parse(require('fs').readFileSync(0)).version")
  [[ "$(npm view @losoft/basset dist-tags.latest --registry=https://registry.npmjs.org)" == "$current" ]]
  ! git rev-parse --verify --quiet "refs/tags/v$version" >/dev/null || exit 1
fi
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
out="$RUNNER_TEMP/candidate"
mkdir -p "$out"
npm pack --silent --ignore-scripts --pack-destination "$out"
file="$out/losoft-basset-$version.tgz"
digest=$(sha512sum "$file" | cut -d' ' -f1)
install=$(mktemp -d)
npm install --prefix "$install" --ignore-scripts --no-audit --no-fund "$file"
cli="$install/node_modules/.bin/basset"
test "$("$cli" --version)" = "$version"
"$cli" --help
"$cli" validate --repo collie
"$cli" benchmark --repo collie --agents claude,codex --case prose/1 --dry-run --out "$install/plan"
test -s "$install/plan/plan.html"
node -e 'const p=require(process.argv[1]);require("node:assert/strict")(p.dryRun && p.rows.length===2 && p.budget.calls===2)' "$install/plan/plan.json"
npm publish "$file" --ignore-scripts --access public --dry-run
if [[ "$MODE" != preview ]]; then
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
fi
printf 'version=%s\ndigest=%s\n' "$version" "$digest" >> "$GITHUB_OUTPUT"
printf '### @losoft/basset@%s · %s\n\nSHA-512: `%s`\n' "$version" "$MODE" "$digest" >> "$GITHUB_STEP_SUMMARY"
