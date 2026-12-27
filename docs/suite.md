# Run a JSON suite

This guide covers the RC2 suite format. Published RC1 projects keep their existing command behavior. The **`format: "v1"`** field selects the four-module runner.

Start with [the hands-on tutorial](tutorial.md) for a new project and your own npm reporter.

## Try it locally

Build with Node.js 24.12 or later and npm. The compiled CLI supports Node 22.11 or later. Run these commands from the source checkout.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
node dist/cli.js run --root examples/suite --dry-run --full
node dist/cli.js run --root examples/suite --dry-run --module behavior \
  --profile astra --variant previous --variant candidate --repeat 2
node dist/cli.js run --root examples/suite --dry-run --scenario correction \
  --profile opus --variant candidate --repeat 1
```

The last command plans three separate sessions. A successful two-stage conversation takes between five and eleven turns across the subject, coordinator and reviewer. The projection lists cumulative session time at the timeout limit. Startup, setup, overlap and cancellation affect elapsed time. Token usage and price remain unknown before measurement. A running provider request can exceed a token target.

For a local installation, pack the checkout and install the exact archive into a fresh directory. This uses the checkout's existing package version. Keep the archive checksum with the results.

```sh
tools=$(mktemp -d)
file=$(npm pack --silent --ignore-scripts --pack-destination "$tools")
sha256sum "$tools/$file"
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund "$tools/$file"
"$tools/node_modules/.bin/basset" run --root examples/suite --module structure
```

## Discover test files

A suite still needs a project file. The following complete [example](../examples/discovery/basset.json) runs one [Structure check](../examples/discovery/evals/document.test.json) without starting an agent.

```json
{
  "format": "v1",
  "version": 1,
  "reporters": ["console"]
}
```

```sh
node dist/cli.js run --root examples/discovery
```

Save one JSON test per file. When both `tests` and `include` are absent, Basset searches for `evals/**/*.test.json` and `evals/**/*.spec.json`. Both patterns include files directly under `evals/`. A new matching file participates on the next run. For Activation, Behavior or Scenario, supply the relevant profiles and budget as in the [four-module example](../examples/suite/basset.json).

Choose one way to select files.

| Suite fields | Files selected |
| --- | --- |
| Neither `tests` nor `include` | Both default patterns, minus any `exclude` matches. |
| `include` | The union of your patterns replaces both defaults. `exclude` removes files and directories before JSON parsing. |
| `tests` | Only the explicit paths, in their original order. Remove both search fields. |

The [second configuration](../examples/discovery/basset.include.json) covers all JSON files under `evals/` except the archive.

```json
{
  "format": "v1",
  "version": 1,
  "reporters": ["console"],
  "include": ["evals/**/*.json"],
  "exclude": ["evals/archive/**"]
}
```

```sh
node dist/cli.js run --root examples/discovery --config basset.include.json
```

Use forward slashes relative to the project root even for a nested `--config`. In a segment, `*` matches zero or more characters and `?` matches one. A whole `**` segment spans zero or more path components. Matching is case-sensitive. Character classes, braces, negation, absolute paths and `.` or `..` segments are unsupported. Use ASCII letters, digits, hyphens and underscores with single dots between groups. Discovery skips hidden entries and `node_modules`. Keep reports outside search paths. Use a stable, reviewed checkout without links or special files.

Overlapping patterns select a file once. Relative paths sort by ASCII byte order before the ordinary case checks and CLI filters. Each ID must be unique. At least one JSON test must survive the exclusions. A custom pattern selecting nothing produces an indexed warning when other patterns do select tests. The two default patterns may be used separately or together without this warning.

Search accepts up to 64 patterns per list, 64 path segments and 1,024 characters per path. It stops with an error above 50,000 directory entries inspected or 1,000 selected files. Explicit lists keep their existing 1,000-file limit. All selected files are validated before `--id` or `--module` filtering.

Discovery runs again in every mode. Affected runs consider the suite, the selected files and their dependencies. A suite edit affects all selected tests. Pass both paths when supplying a rename via `--changed`. Incremental reuse binds each discovered case to its relative path and exact file bytes. Moving or editing a case refreshes it. Adding an unrelated case leaves eligible results reusable. Removed files no longer run. An affected run with no matching changes reports a coverage gap separately.

## Write the tests

Start from [the complete project](../examples/suite/basset.json). Copy its [four tests](../examples/suite/tests) and skill directories into a clean project. Paths are relative to the project root, even when you select a different project file with `--config`. Use public identifiers and reviewable source material. Keep secrets, scripts from untrusted sources and private conversations out of the project.

| Module | What it checks | Sessions per attempt and profile |
| --- | --- | --- |
| [Structure](../examples/suite/tests/document.json) | Skill metadata, instructions and local references | None. Runs once per test. |
| [Activation](../examples/suite/tests/routing.json) | Whether the subject accessed an expected or unwanted skill | One |
| [Behavior](../examples/suite/tests/note.json) | One answer or final workspace against assertions and optional review criteria | One, plus one with criteria |
| [Scenario](../examples/suite/tests/correction.json) | A changing request, questions and final deliverable | Two, plus one with criteria |

Use the [suite schema](../schema/suite.schema.json) and [test schema](../schema/module.schema.json) in an editor. Basset rejects duplicate keys, unknown fields and inconsistent references. Each test has an ID, a module `kind` and a target `skill` directory. Add additional project files under `dependsOn` when their contents affect validity. A dependency declaration tracks changes without giving agents access.

Read [checks and workspaces](checks.md) for declarative file, folder, answer and command checks. A local Git source uses a full commit and can select an explicit list of files. To use a public GitHub project, check it out separately under the project root at the reviewed commit, disable credential persistence and pin the same commit in `project`. Basset reads committed blobs. Keep the source tree separate from the test definitions. The [scenario guide](scenario.md) describes the coordinator, explicit background facts and source-bound review.

A completed, recorded [Activation](checks.md#activation) case reports `loaded` or `not-loaded` for every expected skill. A confirmed call or a matching document read counts as a load. An unsuccessful attempt alone is a non-load. A missing log or failed session is a technical failure, with no skill grade. The result describes recorded actions. A hidden read can remain invisible. Historical reports retain their original decisions. The new runner never reuses a pre-binary activation result.

To keep the source files of a changing application, see [private project capture and review](project-export.md). The optional `instructions` field on a skill variant points at a separately reviewed project-relative Markdown file. Its contents are staged read-only for that subject and enter the attempt fingerprint.

## Choose a run

| Mode | Work selected |
| --- | --- |
| `--full` | All selected tests, with no reuse. The suite default. |
| `--affected --changed-from REF` | Tests touched by changes to their inputs, variants, fixtures, declarations or dependencies. Local staged and unstaged changes count. |
| `--incremental` | Reuse complete matching evidence from an authenticated snapshot. Run the rest. |

Use `--changed PATH` one or more times to supply the change list directly for an affected run. Supply a complete list. An unavailable Git base widens the run and adds a warning. A selection that matches no definitions is a configuration error. When no tests are affected, Basset reports a coverage gap. It returns 3 unless a missing-data rule blocks the run, in which case it returns 1.

Repeat `--module`, `--skill`, `--scenario`, `--id`, `--profile` or `--variant` for several values of one selector. Different selectors intersect. `--skill` identifies the test's target directory. `--scenario` selects only the named scenarios. Profile filters choose subjects. The runner resolves other roles from the project's full profile list. `--repeat` overrides `attempts`.

Without live permissions, the runner checks structure and leaves model work visibly planned. `--dry-run` never starts a model or runs setup and workspace commands. Reporters can still write output. To authorize actual sessions on a supported host, read [the login and isolation requirements](live/README.md), review every input and replace `--dry-run` with `--live --trusted --use-login`. Keep role budgets in the project. The dry run warns if the selected session count exceeds the budget. A live run refuses the entire selection before starting any roles if even one session would be unfunded or there is less than one token per session. This applies to both named roles and profile matrices after selection and reuse. Narrow the plan with `--profile`, `--variant` or `--repeat`. Token targets cannot guarantee an upper spending limit. Each active attempt reserves its maximum session count before launch and divides the remaining token target among its roles. An unknown charge keeps its unused share reserved. Set `budget.unknown` to `stop` to prevent spending with the current adapters, which lack a hard provider cost cap.

For an evolving project, [save the milestones and inspect individual files](project-export.md). Use a new private directory for each capture. You can create a local copy of a verified stage before deciding whether to approve an independent source review.

## Compare versions and stacks

The [example](../examples/suite/basset.json) includes a previous copy, a candidate, a stack and an empty registration list.

```json
{
  "variants": [
    { "id": "previous", "skills": ["previous/handoff-note"], "required": false },
    { "id": "candidate", "skills": ["skills/handoff-note"] },
    { "id": "stack", "skills": ["skills/handoff-note", "skills/date-check"], "required": false },
    { "id": "vanilla", "skills": [], "required": false }
  ],
  "attempts": 2
}
```

Variants apply to Behavior and Scenario. Without a variants list, each test uses its own target skill as `default`. For a comparison with another skill, point one variant at its directory. Keep earlier versions in separate folders, each with a matching skill name. Basset rotates execution order across attempts. It compares each arm to the first selected variant for the same test, subject profile and attempt. Every arm receives the same initial task, project and rules. Actual clarification paths can differ. A single pair gives no repeatability estimate. Equal outcomes can expose a weak test. When two complete pairs agree entirely and further attempts remain, the console warns early and work continues.

The role sessions are separate. By default Basset chooses a profile with another adapter for review. Set `judge` to a profile ID to explicitly choose another independent session, including a same-family review. The coordinator defaults to a different adapter when available and can be selected with `coordinator`. Only released excerpts reach the reviewer. Skill installation, a confirmed read and successful performance answer different questions. Satisfying a formatting check alone provides little evidence of practical improvement.

## Set gates

Add limits to the project. This example blocks an average review-score drop greater than 0.05 and warns if the candidate uses more than 100,000 tokens per observation on average.

```json
{
  "gates": [
    { "id": "quality", "metric": "reviewScore", "variant": "candidate",
      "baseline": "previous", "min": -0.05, "severity": "block", "missing": "block" },
    { "id": "usage", "metric": "tokens", "variant": "candidate",
      "max": 100000, "severity": "warn", "missing": "warn" }
  ]
}
```

Select `module`, `test`, `profile` or `variant` on any rule. Bounds are inclusive. With a named `baseline` variant, Basset subtracts the matching reference mean from the selected variant mean. Deltas use the metric's own units. A rate difference of 0.05 means five percentage points. Missing, unmatched or duplicated pairs do not yield a numeric difference. Set `missing` independently of `severity`. Both accept `warn` and `block`. A planned live observation leaves a relevant gate planned. If filters remove the entire population of a configured gate, its missing-data rule applies. For zero affected tests, `missing: "warn"` leaves the coverage gap at exit 3 and `missing: "block"` takes priority with exit 1.

| Metric | Denominator and unit |
| --- | --- |
| `passRate` | Fraction of selected complete outcomes passing all findings, including requested reviews. Any unresolved finding leaves the rate open. |
| `accessRate` | Mean fraction of expected loads recorded per applicable Activation case. |
| `avoidRate` | Mean fraction of expected non-loads recorded per applicable Activation case. |
| `reviewScore` | Mean of per-outcome criterion means. Met scores 1, partial 0.5 and unmet 0. An unclear or absent review leaves the measure open. |
| `unknownRate` | Fraction of selected outcomes containing an unresolved finding. |
| `tokens`, `cacheRead`, `turns`, `durationMs`, `costUsd` | Per-outcome arithmetic mean across selected complete outcomes, including role work. Duration measures elapsed task time. Cache reads can already be included in total tokens. USD is known only when every required role reports usable cumulative session cost. See [measurements by milestone](suite-reporters.md#measurements-by-milestone). |

A zero means an observed zero. Unknown values stay `null`. The console shows usage for new model work only. A reused finding retains its original run ID, timestamp and measurements for threshold comparison. The series summary gives attempts, complete counts, pass fraction, review range and mixed results. The paired summary includes wins, losses, ties and missing pairs. These are descriptive statistics. Judge scores remain advisory unless a gate explicitly uses them.

Configuration and output errors return 2. Within a completed report, a blocked task takes priority (4), followed by a failed required objective check or blocking gate (1), then unresolved required evidence or no coverage (3). All other outcomes, including plans and warnings alone, return 0. Set `required: false` on control variants to keep expected objective failures as warnings. Task interruptions stay visible. A saved result preserves this decision across [all reports](suite-reporters.md).

For binary Activation, use `module: "activation"`. A case without the relevant expectation contributes no value to that rate. If the selection has no applicable case, the metric is missing. Incomplete sessions prevent an aggregate score. The activation summary counts individual expectations. The gates average per-case rates so a long expectation list does not dominate. Use `passRate` with a minimum of 1 and blocking missing evidence to require every case to pass.

## Reuse a snapshot

Use a fresh output directory for each run. A saved snapshot is a public JSON result. Verify its SHA-256 through a separate trusted channel before accepting it. The example uses its own local result for a round trip.

```sh
work=$(mktemp -d)
node dist/cli.js run --root examples/suite --module structure \
  --save-snapshot "$work/first.json"
digest=$(sha256sum "$work/first.json" | cut -d' ' -f1)
node dist/cli.js run --root examples/suite --module structure --incremental \
  --snapshot "$work/first.json" --snapshot-sha256 "$digest"
```

An incremental run without a snapshot starts fresh. Live reuse also requires stable `--image`, `--adapter-runtime` and `--evaluator` identities on the original and new runs. Supply immutable versions for all three. Code, Node version, profiles, roles, test text, review criteria, inputs, variants, attempts and limits enter the fingerprint. The default `maxAgeDays` is seven. Reuse requires every arm of a given attempt. Basset retains original timestamps. An offline plan never claims a previous live result as a new session.

## GitHub planning

The integrated action in this checkout always runs offline. Its `mode` accepts `full`, `affected` or `incremental` for a suite. Select `repo`, `config`, `module`, `skill`, `scenario`, `case`, `variant` and `profile` as needed. Legacy project selections retain their existing restrictions. A PR must check out the authorized head revision as data. Use a separately pinned, trusted action and avoid running code from a PR checkout. The development action has no published revision yet.

The action uploads five public files. For reuse, run a trusted main job with `image-id`, `adapter-runtime` and `evaluator` set. Keep the upload's `result.json`, authorized SHA and independently approved digest. Download the exact prior artifact into a fresh directory below `runner.temp` in another trusted main job. Set `mode: incremental`, `baseline` to the relative path of that file, `baseline-sha256` to its approved hash, `base` to the prior commit and the same three runtime inputs. A pull request cannot restore the snapshot. The action forces built-in reporters, so project settings cannot load npm code.

## Trusted GitHub run

The [manual workflow example](../examples/workflows/trusted-suite.yml) is inactive. It requires a dedicated private environment. Copy it to `.github/workflows/trusted-suite.yml` only after preparing all of the following.

1. Restrict a `basset-isolated` [runner group](https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/manage-access) to the reviewed workflow on protected `main` in the approved repository. Use a disposable Linux x64 runner, one job per VM, an unprivileged user, namespaces, Bubblewrap and prlimit. Install and verify the CLI and its adapters in advance at `/opt/basset/bin/basset`. Keep the tool tree immutable.
2. Restrict the `basset-live` [environment](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) to protected `main`, require independent approval, disallow self-approval and administrative bypass. Set environment variables `BASSET_APPROVED_REPOSITORY` to the exact owner/repository and `BASSET_RUNNER_POLICY` to `disposable-login` only when these controls are in place.
3. Review the run ID, attempt, workflow SHA, candidate SHA, profile, test, role bindings and spending limits. Use a separate short-lived provider account for each required adapter. Arrange external provisioning for the approved job, provider-side spending limits, revocation even after cancellation and runner destruction. Keep personal credentials, repository secrets, cloud metadata access and unrelated processes off the runner. Review [GitHub’s security guidance](https://docs.github.com/en/actions/reference/security/secure-use) before allocating a runner. Tools inside the built-in adapter boundary may read its login.
4. Dispatch manually with the reviewed main SHA. The workflow pins checkout and artifact actions, disables checkout credentials, runs the six built-in reporters and uploads only the public files. A blocking CLI decision fails the job.

The extra `--trusted-workflow` CLI flag checks [GitHub's job metadata](https://docs.github.com/en/actions/reference/workflows-and-actions/variables), the clean checkout, workflow identity, reviewed SHA, protected branch, named subject, self-hosted runner and public output location. It rejects snapshot inputs and external reporters. These values guard against mistakes. Environment variables alone cannot prove runner isolation, credential lifetime, account ownership or operator approval. If any of those guarantees is unavailable, use offline planning. Never remove the CI flags to force a local run.

For local disposable projects, [require a complete private exercise](project-export.md#require-a-complete-private-exercise) to block incomplete exports. A [limited source review](project-export.md#limit-a-source-review-explicitly) records its selection digest and coverage and cannot establish a full pass.
