# Releasing Basset

Each ordinary push to main refreshes a single `release/next` pull request. The workflow runs tests, installs the packed CLI and runs the startup and project tests against that installed package. The package check exercises the supplied suite without starting any models. Review the changelog and CI before **squash-merging**. The workflow never approves or merges a PR. Reserve this branch for the bot. Keep Actions' default token read-only and enable “Allow GitHub Actions to create and approve pull requests” in repository settings.

The release must be based on the latest main commit. Wait for the refresh after other merges. Keep main unchanged from the release merge through tagging.

## Trusted publishing

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `@losoft/basset` under the package settings. Choose GitHub Actions, owner `lorenzh`, repository `basset`, workflow `release.yml` and leave the environment empty. Allow `npm publish`. Separate dist-tag management is unnecessary.

Complete the first publish within two days of setup or recreate the expired configuration. After verifying the first OIDC release, select **Require two-factor authentication and disallow tokens** in the package settings. Revoke any remaining bootstrap token on npm. The npm publish job and the separate Pages deployment use OIDC for their respective services. No npm secret is required.

## Release and recovery

The default increment is patch. Use **Release Basset → prepare** with minor or major to change the pending PR. Automatic refreshes retain that choice. **Preview** only builds and tests. Squash-merging the release PR publishes via OIDC and creates the matching GitHub release.

### After npm accepts a publish

The release job waits for the package checksum and the latest tag to agree. It allows five minutes of backoff plus request time. A checksum mismatch stops the release immediately.

1. If verification times out, check `npm view @losoft/basset dist-tags.latest` and retry the **release** job with the original artifact. Never repeat a successful publish.
2. If the original run is unavailable, choose **Release Basset → finish** while main still points to the release merge. This rebuilds and tests the package, skips both publish commands and verifies npm before tagging. An existing GitHub release must contain the same archive.
3. If main moved or the bytes differ, stop and investigate. Keep published versions and tags intact.

Run `npm run test:structure -- tests/release.test.ts` to check the workflow permissions and job dependencies offline.

## Website

After the GitHub release succeeds, the release workflow calls Pages at the release commit. The website reads the CLI version from package.json. Release preparation and PRs never publish the site. If only Pages fails, retry Pages on main with publish enabled. Leave the npm package and Git tag intact.
