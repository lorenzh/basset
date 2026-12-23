# Releasing Basset

Each ordinary push to main refreshes a single `release/next` pull request. The workflow runs tests, installs the packed CLI and checks a Collie dry run. Review the changelog and CI before **squash-merging**. The workflow never approves or merges a PR. Reserve this branch for the bot. Keep Actions' default token read-only and enable “Allow GitHub Actions to create and approve pull requests” in repository settings.

The release must be based on the latest main commit. Wait for the refresh after other merges. Keep main unchanged from the release merge through tagging.

## First release (0.1.0)

1. With publish access to `@losoft` and 2FA, create a short-lived [granular npm token](https://docs.npmjs.com/creating-and-viewing-access-tokens/) with **Read and write (stage only)** for the `@losoft` scope. Leave organization permissions and 2FA bypass off. Store it in GitHub Actions as repository secret `NPM_STAGE_TOKEN`.
2. Squash-merge the green release PR. The workflow submits the tested archive for [staged publishing](https://docs.npmjs.com/staged-publishing/). Check the package, version and contents on npm and approve with 2FA. Revoke the token and delete the secret.
3. Run **Release Basset** on main with **finish**. It compares npm integrity with the rebuilt archive, verifies latest and the installed binary, then creates the tag and GitHub release with the archive attached. Finish never publishes to npm.
4. Run **Release Basset Action** in the separate action repository with **prepare**.

## Later releases

Before the next release configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions, owner `lorenzh`, repository `basset`, workflow `release.yml`, no environment, direct publishing. Set this up close to first use because an unused publisher can expire.

The default increment is patch. Use **Release Basset → prepare** with minor or major to change the pending PR. Automatic refreshes retain that choice. **Preview** only builds and tests. Squash-merging the release PR publishes via OIDC and creates the matching GitHub release. If npm succeeded but tagging failed, use **finish** on that same merge. If the merge was stale, review the diff and prepare a fresh release from a corrected main before publishing.
