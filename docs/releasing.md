# Releasing Basset

## Release candidate 1.0.0-rc.2

Before a new upload verify that npm still has `rc=1.0.0-rc.1` with the exact predecessor integrity recorded in the workflow, that `latest=0.8.0` and that the target version is absent. This is a separate check from the local preview. Keep the source version at `0.8.0` and the stable changelog entry first. The [candidate notes](release-candidate.md) describe the breaking changes and installation. An ordinary main merge may update the stable release PR. Keep that PR separate and do not merge it for an RC.

1. Choose the exact protected `main` commit in `lorenzh/basset` after integration. Check that the latest push run of `evaluate.yml` at that SHA passed all five Node jobs and the `checks` collector. Keep `main` unchanged through verification.
2. Run **Release Basset** on `main` with `mode=preview-rc`, `bump=auto` and both SHA inputs empty. The workflow sets the candidate version and `publishConfig.tag=rc` in the build workspace before compiling. It tests and installs the package, checks the license and notes and performs a publish dry run.
3. Extract the `basset-package` artifact. Review the contained `losoft-basset-1.0.0-rc.2.tgz`, run the installation and API examples against that file, and record its SHA-512 using `sha512sum losoft-basset-1.0.0-rc.2.tgz`. Use the digest of the tarball itself. Verify the source revision, site preview and [trusted publishing](#trusted-publishing) configuration before authorizing a publish.
4. For an approved release, run **Release Basset** on the same protected `main` with `mode=publish-rc`, `bump=auto`, `expected_sha` set to the full 40-character commit and `expected_sha512` set to the reviewed 128 lowercase hex digits. The workflow rebuilds, compares bytes by digest and requires the successful push checks before publishing that archive via OIDC with `--tag rc --provenance`. This creates no Git tag, GitHub release or Pages deployment.
5. Check the registry and test a fresh installation with `@losoft/basset@rc` using the [README](../README.md#try-it-without-an-agent). Verify the [website](#website) separately.

```sh
npm view @losoft/basset dist-tags --prefer-online
npm view @losoft/basset@1.0.0-rc.2 dist.integrity dist.attestations --prefer-online
openssl dgst -sha512 -binary losoft-basset-1.0.0-rc.2.tgz | openssl base64 -A
```

Expect `latest=0.8.0`, `rc=1.0.0-rc.2`, a provenance entry and `dist.integrity` equal to `sha512-` followed by the Base64 output. The registry metadata check establishes presence. Inspect the provenance link and source revision independently.

### Recover a candidate run

After any interruption, inspect npm first. If the archive is present and the digest and tags match, the publish job skips the upload. Repeat only verification and installation. Never republish an accepted version. If a tag, digest or provenance differs, stop and investigate. Retry an upload only with a confirmed absent target version, the matching RC1 predecessor and fresh approval for the same SHA and archive. A failed registry read never establishes absence. Registry reads and publication are separate operations. Check for intervening changes and concurrent maintainers before dispatch. Use the same `publish-rc` inputs. Stable `finish` cannot recover a candidate.

## Stable releases

Keep `main` on the last published version without a `publishConfig.tag` override until the stable release PR. For the move from 0.8.0 to 1.0.0, select **prepare → major**. Verify the generated version and rerun the checks on the stable package before approving publication.

Each ordinary push to main outside the integration exceptions refreshes a single `release/next` pull request. The workflow runs tests, installs the packed CLI and runs the startup and project tests against that installed package. The package check exercises the supplied suite without starting any models. Review the changelog and CI before **squash-merging**. The workflow never approves or merges a PR. Reserve this branch for the bot. Keep Actions' default token read-only and enable “Allow GitHub Actions to create and approve pull requests” in repository settings.

When the release bot opens, reopens or updates a PR using `GITHUB_TOKEN`, [GitHub requires approval to run the PR workflows](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow). A maintainer with write access should inspect the changes and select **Approve workflows to run** in the PR. This authorizes CI only. Wait for the required `checks` job on the current PR revision. Confirm the event and commit in the PR checks box after each refresh. The bot also dispatches a separate run for `release/next`. [GitHub excludes `workflow_dispatch` runs from the required PR check](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#checks-from-some-workflow-jobs-are-not-evaluated), even at the same commit.

The release must be based on the latest main commit. Wait for the refresh after other merges. Keep main unchanged from the release merge through tagging.

## Trusted publishing

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `@losoft/basset` under the package settings. Choose GitHub Actions, owner `lorenzh`, repository `basset`, workflow `release.yml` and leave the environment empty. Allow `npm publish`. The publish step sets the dist-tag. npm requires Node.js 22.14.0 or later and npm 11.5.1 or later for OIDC. The candidate workflow pins Node.js 24.24.0 and npm 11.21.3.

Complete the first publish within two days of setup or recreate the expired configuration. After verifying the first OIDC release, select **Require two-factor authentication and disallow tokens** in the package settings. Revoke any remaining bootstrap token on npm. The npm publish job and the separate Pages deployment use OIDC for their respective services. No npm secret is required.

## Stable release and recovery

The default increment is patch. Use **Release Basset → prepare** with minor or major to change the pending PR. Automatic refreshes retain that choice. **Preview** only builds and tests. Squash-merging the release PR publishes via OIDC and creates the matching GitHub release.

### After npm accepts a publish

The workflow requests 35 days of retention for the `basset-package` artifact. The release job waits for the package checksum and the latest tag to agree. It allows five minutes of backoff plus request time. A checksum mismatch stops the release immediately.

1. If verification times out, check `npm view @losoft/basset dist-tags.latest` and retry the **release** job with the original artifact. Never repeat a successful publish.
2. If the original run is unavailable, choose **Release Basset → finish** while main still points to the release merge. This rebuilds and tests the package, skips both publish commands and verifies npm before tagging. An existing GitHub release must contain the same archive.
3. If main moved or the bytes differ, stop and investigate. Keep published versions and tags intact.

Run `npm run test:structure -- tests/release.test.ts` to check package metadata, candidate routing, workflow permissions and job dependencies offline.

## Website

After npm verification, dispatch **Pages** on the approved `main` revision with `publish` enabled. Reuse exactly the `expected_sha` and `expected_sha512` from `publish-rc`. Check [the site metadata](../site/README.md), the installation command and the MIT and font licenses. Compare the public `/release.json` and the version on all three pages with the published candidate. A site failure needs only a Pages retry while the revision and registry still match.

For a stable release, replace the RC metadata and examples before preparing the stable PR. After the GitHub release succeeds, the release workflow calls Pages at the release commit. The Pages deployment checks the GitHub release and npm `latest` against `package.json`. Release preparation and PRs never publish the site. If only Pages fails, retry Pages on main with publish enabled. Leave the npm package and Git tag intact.
