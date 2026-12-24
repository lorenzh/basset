#!/usr/bin/env bash
set -euo pipefail
tag="v$VERSION"
file="$RUNNER_TEMP/candidate/losoft-basset-$VERSION.tgz"
echo "$DIGEST  $file" | sha512sum -c -
expected="sha512-$(openssl dgst -sha512 -binary "$file" | openssl base64 -A)"
registry=https://registry.npmjs.org
# Registry metadata and dist-tags can reach readers at different times.
metadata() {
  npm view "$@" --prefer-online --fetch-retries=0 --fetch-timeout=10000 --registry="$registry"
}
ready=false
for delay in 0 5 10 15 30 30 30 30 30 30 30 30 30; do
  sleep "$delay"
  if ! actual=$(metadata "@losoft/basset@$VERSION" dist.integrity) || [[ -z "$actual" ]]; then
    echo "Waiting for @losoft/basset@$VERSION on npm"
    continue
  fi
  [[ "$actual" == "$expected" ]] || { echo "Registry integrity mismatch" >&2; exit 1; }
  if latest=$(metadata @losoft/basset dist-tags.latest) && [[ "$latest" == "$VERSION" ]]; then
    ready=true
    break
  fi
  echo "Waiting for npm latest to point to $VERSION"
done
if [[ "$ready" != true ]]; then
  echo "npm verification timed out. Retry the release job or run finish on this merge. Do not republish." >&2
  exit 1
fi
root=$(mktemp -d)
npm install --prefix "$root" --registry="$registry" --ignore-scripts --no-audit --no-fund "@losoft/basset@$VERSION"
test "$("$root/node_modules/.bin/basset" --version)" = "$VERSION"
test "$(node -p "require('./package.json').version")" = "$VERSION"
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$GITHUB_SHA"
if git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null; then
  test "$(git rev-parse "$tag^{commit}")" = "$(git rev-parse HEAD)"
else
  git tag "$tag"
  git push origin "refs/tags/$tag"
fi
if gh release view "$tag" >/dev/null; then
  # A retry after a successful release must preserve the published asset.
  gh release download "$tag" --pattern "$(basename "$file")" --output - | cmp "$file" -
else
  gh release create "$tag" "$file" --verify-tag --generate-notes --title "Basset $tag"
fi
