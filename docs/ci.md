# CI for versioned projects

> For the unreleased four-module runner, see [offline action planning](suite.md#github-planning) and [manually approved jobs](suite.md#trusted-github-run). Ordinary PRs remain offline.

The Basset source repository includes a local coordinator for its Node.js matrix. All five lanes exercise a built package. The minimum uses Node.js 22.11.0, followed by the latest 22.x, 24.x, 26.x and stable Node. The two profiles in the starter project give ten structural cells. A profile identifies the planned session settings. It does not grant model access.

## What runs

The workflow in `.github/workflows/evaluate.yml` in the source checkout builds its verifier from the pull request's base commit. It installs with lifecycle scripts disabled and checkout credentials disabled. Only the candidate's example suite enters the data check. The trusted CLI reads it as data at the exact head revision. The first deployment requires a base with this verifier already available. No job should fall back to code supplied by the pull request.

On main, the project CLI uses the parent commit for change selection. The generated plan and structure result are local to the job. Explicit JSON, HTML and JUnit reporters must all succeed. The producer saves each valid cell even if a rule fails. It uploads only sanitized result envelopes. An infrastructure failure before export can leave a missing cell. The collector reads artifacts for the current workflow run, ties file names to job lanes, checks eligibility, then applies the gate.

Each candidate must keep the mandatory structure checks from the trusted base, including their IDs, skill paths and required files. A green check from a previous attempt cannot clear a failed, skipped or cancelled matrix job. A new successful attempt can resolve a technical interruption, while earlier rule failures, policy blocks and evidence gaps still count.

The matrix requests 35 days of retention for each job artifact. A [GitHub rerun](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) can start up to 30 days after the initial run and needs the evidence from earlier attempts. The extra five days leave time for queueing and execution. Keep the repository's retention limit at 35 days or more. The release workflow requests the same period for the original `basset-package` archive. Earlier uploads keep their original expiry dates.

For externally scheduled or approved live runs, use a protected coordinator with an exact approved revision, isolated ephemeral machines, a trusted runner image and an independent credential broker. This repository does not provision that infrastructure. The local adapter refuses CI. The repository workflow checks structure only. A manual dispatch has no credential or live input. Never grant a candidate's own workflow access to credentials. Restrict changes to workflow definitions through repository policy.

## Required GitHub check

Protect `main` with the `checks` status from GitHub Actions. Only the collector reports that name. Each matrix job has a separate Node label. The collector runs even after a failed or skipped matrix and accepts only a successful matrix with complete, valid evidence.

Both jobs validate the event and choose the verifier before checkout. Pull requests targeting `main` use the exact base SHA. Opening, updating, reopening or editing a PR starts the workflow. This includes changes to the target branch and edits to the title or body. Pushes to `main` and manual runs on `main` or `release/next` use the event SHA. A missing verifier or an unsupported event blocks the check.

After a bot opens a release PR with `GITHUB_TOKEN`, verify the required check on the current PR revision. GitHub [excludes manual dispatches from PR checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#checks-from-some-workflow-jobs-are-not-evaluated). If the PR check is missing, have an authorized maintainer trigger a qualifying PR event, such as reopening the PR, and confirm the result before merging. Review workflow changes separately. The app and check name alone cannot authenticate a workflow definition.

## Use the collector locally

```sh
node dist/cli.js collect expected.json downloaded-cells
```

Generate the expected file independently of the downloaded data. Its top-level fields are `version` (1), `source` (owner/repository), `commit` (exact 40-character lowercase Git SHA) and `cells`. Each expected cell has these fields.

| Field | Meaning |
| --- | --- |
| `id` | Unique lowercase identifier in the matrix |
| `profile` | One approved profile ID |
| `platform` | The trusted job's platform and runtime lane |
| `trust` | `pr`, `main`, `approved` or `scheduled` |
| `execution` | `structure` for offline checks or `live` for verified sessions. PRs permit only structure. |
| `required` | Boolean membership in the gate |

Use regular files named `<id>.<attempt>.json` in a fresh directory. Include version, source, commit and all cell fields except `required`. Add the integer `attempt`, beginning with 1, plus the complete versioned `result`. For a replacement, set `replaces` to the previous attempt and retain both artifacts. Each attempt needs a distinct run ID. A retry of a job without a saved result is its first recorded attempt. Do not copy a finding from another run or count an offline plan as live evidence.

The collector rejects extra fields, duplicate assignments, invalid results, unexpected files and mismatching commits. A required cell with no result gives exit 3. Invalid input gives 2. For valid inputs the combined gate takes precedence in the order 2, 4, 1, 3, 0. Output lists missing required IDs and the number of accepted artifacts, including earlier attempts.

The local collector validates consistency. It cannot authenticate an uploader from a file, check external approvals, or prove that a working tree was clean. Restrict uploads to the expected jobs and run IDs. Do not use checkouts, caches or credential contexts shared with untrusted jobs. Keep an immutable successful live snapshot in trusted storage and obtain its digest independently.

See [GitHub's secure use reference](https://docs.github.com/en/actions/reference/security/secure-use) and [the Node.js maintenance schedule](https://nodejs.org/en/about/previous-releases). Review toolchain versions and pinned Actions when upgrading.

## Use the version 1 Action

Migrating from `lorenzh/basset-action@v0.3.0`? The [separate Action pins Basset CLI 0.7.0](https://github.com/lorenzh/basset-action/blob/v0.3.0/release.json). For project format 1, use the Action in this repository. Set `uses: lorenzh/basset@<reviewed-commit-sha>` and replace the placeholder with the full 40-character SHA of a trusted v1 revision. Update the inputs to match the example below. The npm tag `rc` does not select an Action revision.

A GitHub-hosted pull request job needs only `contents: read`, a checkout of the exact head revision with `persist-credentials: false`, and the project files. Leave out credentials, fixture scripts and checkout hooks. A local `uses: ./` must refer to a separately checked out and trusted Action, never the candidate. Keep the two checkout paths distinct. The [release candidate](release-candidate.md) is an npm package. It has no matching Action tag.

Use this input block on the pinned Action step.

```yaml
with:
  repo: candidate
  dry-run: "true"
  profile: astra
  artifact: basset-project-astra
```

The version 1 path only plans and checks structure. It rejects a request to start a model. A PR gets a full plan. A push, manual run or scheduled job on main accepts `mode: incremental` or `full` and `scope: affected` or `all`. An incremental job can use `base` and select a single `case`. The current checkout SHA must match the event. The five outputs are the plan, HTML report, JSON result, JUnit and event files. A structure violation still uploads these files and fails the step. The plan and the JSON result are different outputs. Read planned sessions and turns from the plan, and rule findings from the result.

## Approve a protected run

The `@losoft/basset/ci` API has no built-in access to VMs or credentials. The trusted coordinator must authenticate the approved commit and source, enforce a clean immutable checkout and use its own independently approved policy, runner image and adapter versions. Never construct authorization from candidate files.

1. Call `plan` with `live: true`, one protected profile, the matching pinned `environment.image`, adapter and evaluator IDs. Reserve all planned sessions, including both arms of each pair, before dispatch. A local box is ineligible.
2. Bind a `ProtectedCell` to the exact source, revision, full profile, platform, image digest, cell ID and trust level. Obtain an independent, expiring `ProtectedGrant` with the same cell, all case fingerprints, verified boundary records and the reservation. `checkProtectedPlan(binding, Date.now())` checks record consistency. A null result does not authenticate these records or the runner.
3. Create the executor with `createProtectedExecutor({ expected, plan: job, grant, dispatch })`. Pass it to `run(job, { executor })` with the same in-memory plan. The external dispatch must verify grants, claim reservations and order IDs atomically across machines, copy only listed and hash-checked inputs and operate a fresh isolated VM for each session. The local coordinator path stays local. A separate service controls provider access. A receipt must identify the actual assigned environment independently of the observed session.
4. Save the sanitized reports even on a gate failure. The collector checks source, revision, attempts and structure or live evidence. Record the authenticated job identity, grant, image and receipt separately. A failed gate, unverified receipt, missing required export or missing cell prevents promotion.

## Pin and restore a baseline

After verifying all prerequisites and a successful aggregate gate, use `saveBaseline(file, source, job, result)` in the same process as the successful live run. The file is created exclusively. The function refuses incomplete required coverage, unknown revision IDs and structure-only runs. The coordinator must authenticate the job and store the returned SHA-256, source, immutable job and artifact IDs and commit in a separate protected record. Keep the artifacts private and never take those identifiers from a PR.

For an incremental main job, supply an independently retrieved artifact under a new runner temporary directory. The trusted download step needs `actions: read` and `contents: read` and an exact run and artifact ID from the protected record. If the downloaded files are absent or untrusted, omit the restore and plan fresh work. Never accept a cache key or fallback branch as proof of origin.

Set `baseline` to the artifact file relative to `runner.temp`, `baseline-sha256` to the trusted digest, `base` to the exact prior commit, plus `image-id`, `adapter-runtime` and `evaluator` from the active runner. The Action uses the snapshot only to forecast new work. It awards no live pass. In a separate protected process, use `restoreBaseline(file, {source, commit, sha256})` as the `cache` input to `plan`. Compatibility, age and coverage are checked for each case. The API validates the data, while authentication and VM enforcement remain external prerequisites.
