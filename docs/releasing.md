# Release Basset

Use **Actions → Release Basset → Run workflow** on `main`. Only dispatch this workflow for a trusted revision. A push or merge never starts a release. Keep main unchanged until the release is complete. A protected branch must allow the release commit for version bumps. The workflow never force-pushes.

| Mode | Bump | Effect |
| --- | --- | --- |
| preview | current, patch, minor, major | Run tests, build, install the archive and plan a Collie case. Upload the candidate and print its SHA-512. |
| bootstrap | current | Submit the initial public package to npm for approval. No GitHub release yet. |
| finish | Same bump and revision as the submitted package | Rebuild, require identical registry bytes and the latest tag, install from npm and create the GitHub release. Never uploads to npm. |
| publish | patch, minor, major | Use npm trusted publishing for a new version, then verify and release. |

## First publication

1. Enable 2FA on an npm account with package creation rights under `@losoft`. Create a short-lived granular token with **Read and write (stage only)** for the **@losoft** scope under Packages and scopes. Leave bypass 2FA off. No organization administration access is needed.
2. Save it as the Actions repository secret `NPM_STAGE_TOKEN` in **lorenzh/basset**. Keep the token out of logs, issues and workflow inputs.
3. Run **preview** with **current**. Review the tarball. Run **bootstrap** with **current** on the same commit. npm creates a public placeholder for a new package. Review the staged package on npmjs.com and approve with 2FA. Revoke the token and delete the secret after staging.
4. Run **finish** with **current** on the same revision. Compare the summary hash with the preview. Check the release asset and install with `npx --yes @losoft/basset@0.1.0 --version`.
5. In npm package settings, configure GitHub Actions trusted publishing with owner `lorenzh`, repository `basset`, workflow `release.yml`, no environment, and direct publish permission. Configure it shortly before the next release. npm expires an unvalidated configuration after two days. Only the publish job receives OIDC permission.

## Later releases and recovery

Preview the desired bump and run **publish** with that bump. The workflow increments package.json and the lockfile in the build workspace. After verifying npm, it pushes the matching version commit and immutable tag together and creates a GitHub Release with generated notes and the tested archive. Update [the separate action](https://github.com/lorenzh/basset-action) using that exact CLI version.

If npm accepted an upload but verification timed out, run **finish** using the original bump while main is unchanged. Check npm and existing tags before retrying. If the version commit already reached main, use **current** at that commit. A different digest or moved main requires manual investigation. Never republish an occupied version.

See [npm staging](https://docs.npmjs.com/staged-publishing/) and [trusted publishing](https://docs.npmjs.com/trusted-publishers/).
