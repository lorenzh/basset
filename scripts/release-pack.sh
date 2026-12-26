#!/usr/bin/env bash
set -euo pipefail
if [[ "$MODE" == prepare ]]; then MODE=preview; fi
rc=false
case "$MODE:$BUMP" in
  publish:current|preview:current|finish:current) ;;
  preview-rc:current|publish-rc:current)
    [[ "$(node -p "require('./package.json').version")" == 0.8.0 ]]
    [[ "$(npm --version)" == 11.21.3 ]]
    npm version 1.0.0-rc.1 --no-git-tag-version --ignore-scripts
    npm pkg set publishConfig.tag=rc --ignore-scripts
    rc=true ;;
  preview:patch|preview:minor|preview:major)
    npm version "$BUMP" --no-git-tag-version --ignore-scripts ;;
  *) echo "Only previews may change the checked-out version" >&2; exit 1 ;;
esac
version=$(node -p "require('./package.json').version")
if [[ "$rc" == true ]]; then
  [[ "$version" == 1.0.0-rc.1 ]]
else
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
fi
[[ "$(node -p "require('./package.json').name")" == "@losoft/basset" ]]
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
BASSET_PACKAGE_DIR="$install/node_modules/@losoft/basset" node --test tests/node-start.test.mjs tests/project.test.mjs
# npm rejects even a dry run once this version exists.
if [[ "$rc" == true ]]; then
  cmp LICENSE <(tar -xOf "$file" package/LICENSE)
  cmp docs/release-candidate.md <(tar -xOf "$file" package/docs/release-candidate.md)
  if [[ "$MODE" == publish-rc ]]; then
    [[ "$digest" == "$EXPECTED_SHA512" ]]
    verifier=$(cat .github/workflows/evaluate.yml)
    [[ "$verifier" != *integration/v1-bootstrap* ]]
  else
    npm publish "$file" --ignore-scripts --access public --tag rc --dry-run --registry=https://registry.npmjs.org
  fi
elif [[ "$MODE" != finish ]]; then
  npm publish "$file" --ignore-scripts --access public --dry-run
fi
if [[ "$rc" == false && "$MODE" != preview ]]; then
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
fi
printf 'version=%s\ndigest=%s\n' "$version" "$digest" >> "$GITHUB_OUTPUT"
printf '### @losoft/basset@%s · %s\n\nSHA-512: `%s`\n' "$version" "$MODE" "$digest" >> "$GITHUB_STEP_SUMMARY"
