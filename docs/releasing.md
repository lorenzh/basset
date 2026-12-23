# Releasing Basset

Each ordinary push to main refreshes a single `release/next` pull request. The workflow runs tests, installs the packed CLI and checks a Collie dry run. Review the changelog and CI before **squash-merging**. The workflow never approves or merges a PR. Reserve this branch for the bot. Keep Actions' default token read-only and enable “Allow GitHub Actions to create and approve pull requests” in repository settings.

The release must be based on the latest main commit. Wait for the refresh after other merges. Keep main unchanged from the release merge through tagging.

## Trusted publishing

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `@losoft/basset` under the package settings. Choose GitHub Actions, owner `lorenzh`, repository `basset`, workflow `release.yml` and leave the environment empty. Allow `npm publish`. Separate dist-tag management is unnecessary.

Complete the first publish within two days of setup or recreate the expired configuration. After verifying the first OIDC release, select **Require two-factor authentication and disallow tokens** in the package settings. Revoke any remaining bootstrap token on npm. The npm publish job and the separate Pages deployment use OIDC for their respective services. No npm secret is required.

## Release and recovery

The default increment is patch. Use **Release Basset → prepare** with minor or major to change the pending PR. Automatic refreshes retain that choice. **Preview** only builds and tests. Squash-merging the release PR publishes via OIDC and creates the matching GitHub release. If npm succeeded but tagging failed, use **finish** on that same merge. If the merge was stale, review the diff and prepare a fresh release from a corrected main before publishing.

## Website

After the GitHub release succeeds, the release workflow calls Pages at the release commit. The website reads the CLI version from package.json. Release preparation and PRs never publish the site. If only Pages fails, retry Pages on main with publish enabled. Leave the npm package and Git tag intact.
