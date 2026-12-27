# Test a skill with a Basset project

> RC2 also supports [four-module JSON suites](suite.md) and [reporter packages](suite-reporters.md). This guide describes the existing RC1 project commands.

A Basset project keeps test cases for an agent skill next to the skill itself. Planning needs no login and starts no agent. Paid live sessions are a separate step near the end. If you have an older suite, read [Move to project format 1](guide.md) first.

## Set up the command

Use Node.js 22.11.0 or later, npm and Bash. Install the exact [release candidate](release-candidate.md) for this guide. Before the exact version is available, replace the package specifier in the installation command with the absolute path to the reviewed local tarball. The npm tag `latest` still selects 0.8.0, which uses different commands.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund --save-exact @losoft/basset@1.0.0-rc.2
basset() { "$tools/node_modules/.bin/basset" "$@"; }
basset --version
basset --help
```

Check for version `1.0.0-rc.2`. The shell function lasts for this session. Keep the shell open and copy out any files you want to keep before the temporary directory is removed.

## Create a project

```sh
mkdir "$tools/demo"
cd "$tools/demo"
basset init
```

In an empty directory this prints `Created 9 files. Existing files are unchanged.` If you run it again, it only adds missing files. It does not convert an older configuration.

- `basset.json` lists the test files, agent profiles, reporters and session budget.
- `skills/return-slip/` holds a sample skill that writes return slips for borrowed workshop tools.
- `tests/` holds one JSON file per case.

To test your own skill, add it under `skills/`, point `skill` and `dependsOn` in a case file at it and list that case file under `tests` in `basset.json`.

## Check the structure

```sh
basset run
```

This checks that the required files exist and marks the agent cases as `skipped`. It prints a report and writes `report.html` and `result.json` to `results/RUN_ID/`. A pass here says nothing about how an agent uses the skill. If the project is in Git, add `results/` to `.gitignore` so old reports do not count as changes.

## Plan agent sessions

```sh
basset run --full --dry-run
```

The plan is JSON on standard output and writes no files. A session is one agent conversation and a turn is one prompt within it. The six sample cases with two profiles add up as follows.

| Case | What it checks | Sessions | Turns |
| --- | --- | ---: | ---: |
| `files` | Required files exist | 0 | 0 |
| `selection` | The agent loads the skill for a matching request | 2 | 2 |
| `door` | The agent leaves the skill alone for another request | 2 | 2 |
| `deadline` | One answer is correct | 2 | 2 |
| `correction` | A three-turn conversation handles a correction and a stop | 2 | 6 |
| `benefit` | Eight pairs compare answers with and without the skill | 32 | 32 |
| Total | | 40 | 44 |

These numbers describe the planned work. With `order: "balanced"`, the pair count must be an even integer of at least two. To compare two pairs, change `pairs` in `tests/benefit.json` to 2. That case alone then plans eight sessions across the two profiles. Restore 8 before continuing. Start smaller with one case and one profile, which plans one session with three turns. Repeat `--id` or `--profile` to choose more.

```sh
basset run --id correction --profile astra --dry-run
```

Without `--full` or `--id`, Basset picks cases affected by changes since the `baseline` in `basset.json`, including uncommitted ones. Use `--changed-from REF` for another baseline. An unavailable comparison or incomplete graph can expand the plan to the whole suite. Pass an explicit list of relative paths with repeated `--changed PATH` only when another trusted tool established that the list is complete.

To refresh the plan while you edit, use `watch`. It checks every second, prints a new plan when something changes and never starts an agent. Stop it with Ctrl+C or add `--once` for a single plan.

```sh
basset watch --id correction --profile astra
```

## Read and export results

Each result row is `pass`, `fail`, `unclear`, `blocked` or `skipped`. A skipped case has not been tested. `basset run` sets the exit codes below. Treat any nonzero code as a request to inspect the outcome.

| Code | Meaning |
| ---: | --- |
| 0 | The required checks passed. In a run without `--live`, only structure is required |
| 1 | A required check failed |
| 2 | The input was invalid, a session was interrupted or a required report could not be written |
| 3 | Evidence is insufficient or unstable, or a required case is missing |
| 4 | A policy, permission or budget blocked a required session |

Export an existing result without running anything again. Replace `RUN_ID` with the directory name from your run and use a new output directory each time.

```sh
basset report results/RUN_ID/result.json --reporter html --reporter junit --out exported
basset report results/RUN_ID/result.json --gate
```

Re-export uses a fresh target and never overwrites existing files. NDJSON needs the original event stream and is available only during a run. The second command prints the result and returns its stored exit code. Without `--gate`, a successful export returns 0 even if the tests failed.

**Added in RC2.** Console and HTML reports separate [recorded model turns, skill access and paired outcomes](core/reporters.md#read-session-and-comparison-evidence). An early note during an interactive comparison leaves the run and its gate unchanged.

## Set limits in a policy file

Save this as `policy.json` and pass it with `--policy policy.json`. Limits can lower the budget in `basset.json` but never raise it. Unknown fields are rejected. Set `allowLive` to `false` to forbid live sessions. The value `true` does not start or authorize one. Keep credentials out of this file.

```json
{
  "allowLive": true,
  "requiredReporters": ["html", "json"],
  "maxSessions": 1,
  "maxTokens": 200000,
  "maxSecondsPerSession": 180
}
```

## Run a live session

> **The next command can cost money.** It sends the sample prompts to a real agent through your own login. Basset cannot predict the price, and a running turn can exceed the token limit. Check the plan first.

```sh
basset run --id correction --profile astra --policy policy.json --live --trusted --use-login
```

All three live flags are needed. `--live` requests sessions, `--trusted` confirms that you trust this workspace and `--use-login` permits use of your agent login. Live sessions require Linux on x64, a user other than root and a working local sandbox. They are blocked when `CI` or `GITHUB_ACTIONS` is set. Read the [isolation and adapter requirements](live/README.md) before granting access. See the [CI guide](ci.md) for checks that need no login.

Basset does not simulate agents. In a comparison such as `benefit`, the vanilla session gets the same prompt without the skill. The comparison is descriptive and its summary row stays `unclear`.

## Keep a trace or reuse evidence

Add `--trace trace.json` to a live command to save models, token counts, timings and tool counts. The trace contains no prompts or answers. Choose a new file name each time.

Snapshots are optional. Add `--save-snapshot snapshot.json` to a live run, together with `--image`, `--adapter-runtime` and `--evaluator`. These three IDs describe your environment. Basset cannot verify them, so use fixed identifiers such as digests. The snapshot is saved only after exit code 0, and its SHA-256 is printed. Keep that hash somewhere you trust.

To reuse it, start a live run with the same three IDs, `--snapshot snapshot.json` and `--snapshot-sha256 HASH`, without `--id` or `--full`. Only passing evidence for unchanged cases within `maxAgeDays` qualifies. Policy, reporter flags, profiles and Node.js version must also match. **Other cases can start new paid sessions.** Comparisons are never reused, so `benefit` still plans its own 32 sessions with both profiles. Selecting it with `--id benefit` also plans 2 sessions for the linked `deadline` case, 34 in total. Leave out `--trusted` and `--use-login` to block new sessions.

## Formats and API

`basset.json`, results and snapshots each use `"version": 1`. Results from earlier formats cannot be reused. From JavaScript, `@losoft/basset` exports `plan`, `run`, `loadResult` and `exportReports`. The separate `@losoft/basset/live` entry provides `createLiveExecutor`, which needs the same explicit permissions.

See the [core API](core/README.md) and [reporter hooks](core/reporters.md) for examples. The experimental `@losoft/basset/review` entry needs independent calibration before it can support a qualitative judgment.

## Coordinate several jobs on one machine

To reserve one local budget across processes, create a ledger first with `SharedSessionBudget.create(directory, budget, jobs)` from `@losoft/basset`. Choose a new directory in a private local folder, separate from the project, logins and report targets. The processes must share the same filesystem. Give each trusted job a distinct ID before launching any of them.

For a new authorized session, append `--budget-dir DIR --budget-job ID` to the live command. A job can claim its ID only once. An invalid or duplicate claim is an input error (2). Insufficient budget for required work blocks it (4). A plan or a fully reused run does not need these options. The ledger cannot enforce a provider token limit or coordinate isolated runner filesystems. See the [core API](core/README.md) for reservation and accounting details.
