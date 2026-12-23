#!/usr/bin/env bash
set -euo pipefail
tag="v$VERSION"
file="$RUNNER_TEMP/candidate/losoft-basset-$VERSION.tgz"
echo "$DIGEST  $file" | sha512sum -c -
expected="sha512-$(openssl dgst -sha512 -binary "$file" | openssl base64 -A)"
registry=https://registry.npmjs.org
for delay in 0 3 6 12 24 30; do
  sleep "$delay"
  actual=$(npm view "@losoft/basset@$VERSION" dist.integrity --prefer-online --fetch-retries=0 --registry="$registry" || true)
  if [[ -n "$actual" ]]; then
    [[ "$actual" == "$expected" ]] || { echo "Registry integrity mismatch"; exit 1; }
    break
  fi
done
[[ "$actual" == "$expected" ]] || { echo "Version not available. Retry finish after npm approval."; exit 1; }
test "$(npm view @losoft/basset dist-tags.latest --registry="$registry")" = "$VERSION"
root=$(mktemp -d)
npm install --prefix "$root" --registry="$registry" --ignore-scripts --no-audit --no-fund "@losoft/basset@$VERSION"
test "$("$root/node_modules/.bin/basset" --version)" = "$VERSION"
if [[ "$(node -p "require('./package.json').version")" != "$VERSION" ]]; then
  npm version "$VERSION" --no-git-tag-version --ignore-scripts
  git add package.json package-lock.json
  git -c user.name=github-actions[bot] -c user.email=41898282+github-actions[bot]@users.noreply.github.com commit -m "Release $tag"
fi
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
if git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null; then
  test "$(git rev-parse "$tag^{commit}")" = "$(git rev-parse HEAD)"
else
  git tag "$tag"
  git push --atomic origin HEAD:main "refs/tags/$tag"
fi
gh release create "$tag" "$file" --verify-tag --generate-notes --title "Basset $tag"
