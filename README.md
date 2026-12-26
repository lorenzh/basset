# Basset

**Local development build.** This checkout contains unpublished version 1 project commands based on 0.8.0. The package version still identifies the base release. To use these additions, build this source tree or install the corresponding local development archive. Use the accompanying SHA-256 manifest to identify the exact build.

Evaluate skills with agents that use the Agent Client Protocol (ACP). Preview the work before spending model quota and open the HTML report offline.

[What can Basset test? Learn to read a report with a real Collie example.](docs/guide.md)

## Versioned projects in the development checkout

Use Node.js **22.11.0 or newer**. The build, CLI and TypeScript API run on supported stable Node versions without TypeScript runtime flags. To try the six bundled cases from a local checkout, start in this directory.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js init --root ../basset-demo
node dist/cli.js run --root ../basset-demo --dry-run --full
node dist/cli.js run --root ../basset-demo
```

The plan lists 40 potential sessions and 44 turns across two profiles. The last command checks the project structure and exports the results without calling an agent. The report directory is printed on the error channel. Try `watch --once` to print the current plan. A new local session needs explicit trust and permission to use a login. It can incur provider charges.

Read the [project guide](docs/projects.md), [core API](docs/core/README.md), [shared budgets](docs/core/shared-budget.md), [comparison and review APIs](docs/core/evaluation.md), [reporter guide](docs/core/reporters.md), [live isolation requirements](docs/live/README.md) and [CI matrix](docs/ci.md). The project format, comparison and review APIs are development features. Comparison and model review remain experimental.

`npm test` runs only the reviewed structural suite. For a focused check use `npm run test:structure -- tests/project.test.mjs`. Build output and TypeScript declarations belong under `dist/`. Use the separate live examples only after reading their authorization requirements.

## Released skill suite commands

For the published npm package, check its own Node.js requirement and use these commands in a skill repository.

```sh
npx --yes @losoft/basset --version
npx --yes @losoft/basset validate
npx --yes @losoft/basset benchmark --dry-run
```

The packaged command `basset` accepts the same arguments as `node dist/cli.js` in the examples below.

See the [development guide](https://github.com/lorenzh/basset/blob/main/AGENTS.md) for the repository layout and focused tests.
See [release instructions](https://github.com/lorenzh/basset/blob/main/docs/releasing.md) for staging, trusted publishing and recovery.

## Behavioral assertions

Check what the agent did alongside the final answer. Verify file changes, command order, skill activation and repeat setup. Mark a rule critical to include it in the quality gate. An explicit `judge` rule makes the cross-review binding for that trial. [See the rules and examples](docs/assertions.md).

[Independent behavior checks](docs/behavior.md) run held-out Node assertions against the finished files and inject faults to see whether the workspace tests catch them.

[Test untrusted ticket comments](examples/security/) with Basset 0.6 or later.

[Try the zero-limit example](examples/behavior/) with a build that supports the 0.5 behavior format.

## Try it with Collie

From the Basset checkout, with [Collie](https://github.com/lorenzh/collie) checked out next to it, run

```sh
npm ci
npm test # Explicit structural tests only. No agent sessions.
npm run build
node dist/cli.js validate --repo ../collie
node dist/cli.js benchmark --repo ../collie --agents claude,codex --dry-run
```

Open `results/benchmark/plan.html` to see the cases and call count. No agent runs during planning. For a live test, sign into both clients first and review the selected case.

```sh
node dist/cli.js eval --repo ../collie --case collie-prose/2 \
  --agents claude,codex --mode full --local --review --max-runs 4 --out results/first
```

Each agent answers once by default. Set `"repeat": true` on an evaluation to repeat the request in a fresh session in the same workspace before grading. Basset records the number of changed text files in `repeatChanges`. With `--review`, the reviewer gets the first answer and a comparison of visible project text files after each session. The budget counts two answer calls and the optional review. This differs from independent `--repetitions`.

Use `"fixtureDir": "guided"` and `"files": ["fixtures/guided/AGENTS.md"]` to stage a variant as `AGENTS.md`. The directory prefix is required on every listed file. Missing inputs fail planning. A prose description alone cannot initialize a workspace.

Local trials record observed skill signals even without review. A native invocation and visible skill text are separate signals. Missing signals cannot prove that a companion was skipped.
 A fresh session in the other client reviews the answer against the hidden rubric. The answering provider receives the task and skill context. With `--review`, the reviewer also receives the answer, rubric, fixture text, final changes and excerpts from observed commands and their output. To run just Claude, use `--agents claude` and omit `--review`.

**Use trusted inputs only.** By default, the local profile uses a temporary working directory and inherits local permissions, environment and installed plugins. Never give credentials to code or skills from an untrusted pull request. Put only synthetic data in fixtures.

### Longer agent sessions

For full builds, add `--timeout-seconds 600` to an eval, benchmark or discovery command. The default is 120 seconds per ACP session. Use a whole number from 1 to 3600. Each repeat and review gets its own limit. Raising it can increase runtime and model usage. It does not change call limits or force cached successes to run again.

A timed-out benchmark records the phase and limit. Use `--mode retry` with a longer limit to revisit incomplete results.

## Bring your own ACP agent

Version 1 projects use the trusted API in `@losoft/basset/live`. Call `treeDigest` to inspect a reviewed installation and `registerAdapter(declaration, install)` with pinned runtime and package digests. Pass the original handle in the `adapters` list of `createLiveExecutor`. This path is for self-contained, offline ACP models. It grants no provider login or network access. See the [isolation guide](docs/live/README.md) and [registration example](examples/live/registration.mjs) before proceeding.

### Legacy benchmark only

The following JSON option starts host commands in a live legacy benchmark. It is unavailable to version 1 projects.

Basset includes tested Claude and Codex adapters. To use another local ACP stdio server, explicitly pass a trusted JSON file with a name and an argument array per adapter. For example, save this as `adapters.json` after replacing the command with your installed agent.

```json
{"local": ["my-agent", "--acp"]}
```

```sh
node dist/cli.js benchmark --repo ../collie --adapters adapters.json --agents local --case collie-prose/2 --dry-run
```

Replace `--dry-run` with `--mode full --local` for the first live run. For cross-review specify two different names, for example `--agents local,codex --review`. The action also accepts an explicit `adapters` path. Never use adapter files from untrusted sources. Commands run directly without a shell. Paths containing a slash resolve from the calling directory. Configure authentication outside Basset. Use unique names for different adapter versions. The runner requires ACP initialization, session creation and prompt responses over stdio. It declines permission requests. The separate Collie smoke probe only knows Claude and Codex event formats.

## Reading the results

The report lives in `results/first/index.html`. Rebuild it with `node dist/cli.js report results/first/run.json` to write `report/index.html`. Keep the private answers and reviewer quotes in `private/` local. Use a separate output directory per project and keep it for subsequent runs.

| Status | Meaning |
| --- | --- |
| executed | A response arrived without a deterministic test verdict. |
| passed | The configured deterministic checks passed. |
| failed | A deterministic check failed. |
| unknown | Required evidence could not be established. |
| incomplete | The session or a required review did not finish. |

Review opinions appear separately. A reviewer can disagree with a check. The CLI exits with 1 for failed checks and 2 for missing evidence or execution errors. A successful process can mean execution only. Empty plans make zero calls.

## Reading a cross-review

Open `private/reviews.html` in the output directory. Each review identifies a criterion and explains the verdict in English. A positive or negative verdict needs an exact excerpt from the answer or a named evidence record. Basset checks that the criterion occurs in the rubric and the quote occurs in its source. A valid quote can still be interpreted incorrectly. Missing evidence or malformed reviews produce an unknown verdict.

The public report lists file and command counts, omissions, the cited source and the criterion’s zero-based range in the rubric. It omits free text, file contents and logs. A downloaded public baseline cannot reconstruct private explanations. Keep the entire `private/` directory local.

For reviewed trials Basset compares final workspace files with the starting fixtures. It supplies text changes, creates and deletes, plus observed ACP execute events in chronological order. A tool completing does not establish that a test passed. The reviewer gets the exit code when reported and output excerpts when available. Without suitable evidence, a claimed action stays unverified. Basset does not rerun arbitrary test commands.

Evidence is bounded to roughly 32,000 characters per trial. Large, binary and linked files, skill directories, dependency caches and selected credential files are skipped. The collector reports omissions and truncations. This is a final snapshot, so intermediate edits may be invisible. Redaction is best effort. Use synthetic data, trusted agents and a clean environment. Reviewers receive evidence even if it is omitted from the public artifact.

## Case format

Place a skill in `skills/<category>/<name>/SKILL.md` and its cases in `evals/<category>/<name>/evals.json`. Use a unique name, matching YAML frontmatter, a description and instructions. Mirror the same relative path under both roots, even when categories move. Basset checks the declared `skill_name` and rejects orphaned suites. Keep fixtures and expected answers in `evals/`. Plugin manifests should point only at `skills/` or its categories. Basset only stages instructions and references from that root, plus explicitly requested task fixtures. A skill can participate in discovery without having its own suite.

```json
{
  "skill_name": "rewrite",
  "evals": [{
    "id": "preserve-flag",
    "prompt": "Shorten this line. Version 1.4 introduces the --csv flag.",
    "expected_output": "A shorter sentence preserving the version and flag.",
    "checks": { "contains": ["1.4", "--csv"], "excludes": ["--json"] },
    "files": []
  }]
}
```

Checks match literal, case-sensitive text in the answer. They do not prove that a file changed. Optional text fixtures are relative to the case directory. A leading `fixtures/` is removed when staging files. The local profile injects the primary SKILL.md. The isolated profile stages files for discovery. To observe automatic loading in the installed Collie plugin, use the separate `node dist/cli.js smoke --local claude codex` probe. A read or tool call alone cannot establish compliance.

### Named local fixtures

Some cases need a project history or an existing worktree. A case may set `"fixture": "in-worktree"` and optionally `"cwd": ".worktrees/feat-pad-v2"`. Supply the trusted executable yourself. The example uses the Collie fixture builder.

```sh
node dist/cli.js eval --repo ../collie --case collie-worktrees/in-worktree \
  --fixture-script ../collie/evals/development/collie-worktrees/make-fixture.sh \
  --agents claude,codex --review --mode full --max-runs 4 --local
```

Basset passes a new project path and the fixture name as separate arguments. The local profile runs the script with your host permissions and a temporary home. Inspect it before use. No script is selected by repository data. Plans read the script for its fingerprint without running it. A selected named case without a builder stops at a plan. The isolated profile does not run host fixture scripts.

The script has 30 seconds to build the project. The working directory must exist and stay inside the project. Basset stages additional files there, snapshots that directory and starts the answering agent. Sibling worktrees and changes outside that directory are outside the file comparison. Command records may still provide evidence. Each trial starts from scratch. Setup described only in prose must be represented by fixtures to be reproducible.

## Isolated discovery

```sh
node dist/cli.js benchmark --repo ../collie --agents claude,codex --case collie-prose/1 \
  --profile isolated --dry-run --out results/plan
node dist/cli.js benchmark --repo ../collie --agents claude,codex --case collie-prose/1 \
  --profile isolated --mode full --local --use-login --max-runs 2 --out results/discovery
```

Planning needs no login. Live isolation requires Linux, Bubblewrap at `/usr/bin/bwrap`, a standard npm layout and the built-in adapters. Basset checks all selected adapters and reviewers before the first prompt. Unsupported isolation fails without falling back to local execution.

Each call gets a fresh home, a restricted environment and a writable workspace. The adapter can read the host system tools, Node runtime, installed dependencies and its own read-only login file (`~/.claude/.credentials.json` or `~/.codex/auth.json`). Network access remains available. Trust the host, adapter, dependencies, skills and fixtures. This setup separates skill inventories and cannot protect a credential from malicious code inside the session.

Both benchmark profiles stage the selected skill and its dependencies under `.claude/skills` or `.agents/skills`. Each includes `SKILL.md` and UTF-8 files in `references/`, `templates/`, `scripts/` and `assets/`. Basset does not execute staged scripts itself. Review sessions start in a separate empty workspace. The isolated prompt contains the request without the skill instructions. Staging means a file was available. It does not show that the agent read it.

Basset follows transitive dependencies in `basset.json` and inline code names of installed skills in Markdown instructions. Cycles are allowed. A router may therefore make the whole catalog available. For companions required by plain prose, declare the dependency explicitly in the project root.

```json
{"dependencies":{"collie-setup":["collie","collie-help","collie-prose"]}}
```

## Skill observations

Local and isolated benchmarks record one observation per staged skill in `rows[].observations`. Only a native call sets the primary skill's `activation` to `native`. The local profile injects instructions, so use automatic discovery to test independent selection.

| Signal | Evidence from the adapter |
| --- | --- |
| native | Claude completed a Skill call with matching input and label. |
| content | A Claude Read, Bash result or Codex terminal stream contained the complete, distinct staged skill text. |
| partial | A recognized prefix was visible. This cannot satisfy an access assertion. |
| unknown | No qualifying evidence, including interrupted calls and unsupported adapters. |

Use `skill.visible` to require native or full content evidence and `skill.loaded` to require a native call. A path, title, prompt or correct answer alone proves neither. Check behavior separately. [See the live controls and limitations](docs/activation.md).

## Discovery benchmark

Use `discovery` to test competing skills in fresh, isolated sessions. The default `automatic` mode stages the full catalog, including skills without evals. It sends a short workspace instruction and the task. Expected skills, allowed helpers and rubrics stay out of the prompt. Live runs use the same authentication and trust model as isolated discovery above.

```sh
node dist/cli.js discovery --repo ../collie --suite examples/collie.json \
  --agents claude,codex --out results/auto --dry-run
node dist/cli.js discovery --repo ../collie --suite examples/collie.json \
  --agents claude,codex --out results/auto --local --use-login --max-runs 24
node dist/cli.js discovery --repo ../collie --suite examples/collie.json \
  --agents claude,codex --mode descriptions --case split,defect,proof \
  --repetitions 2 --out results/choices --local --use-login --max-runs 12
```

In `descriptions` mode the client gets only the names, descriptions and request. It chooses one primary skill or none and can suggest a competing alternative. Even repetitions reverse catalog order. Tool use or an invalid answer makes a trial incomplete. An alternative is a reason to inspect wording. Only automatic trials can show a real skill call.

For [Collie routing trials](examples/collie-routing.json), use automatic mode. Each case reuses the original eval prompt and fixtures. Every skill in `expected` needs evidence. Optional helpers belong in `allow`. The report lists unconfirmed skills separately. [See the measured results](docs/routing.md).

Use `evals/discovery.json` in your project or pass a suite path. The file is a JSON array. Use a prompt or a catalog case ID. A source reuses its prompt and, in automatic mode, its fixtures.

```json
[
  {"id":"wording","prompt":"Shorten this README sentence without changing its meaning. The command requires a token.","expected":["collie-prose"]},
  {"id":"guide","source":"collie-docs/1","expected":["collie-docs"],"allow":["collie-prose"]},
  {"id":"control","prompt":"What is two plus five?","expected":[]}
]
```

[Read the Collie pilot results](examples/collie-results.md). The Collie examples cover 11 primary skills and a negative control in `examples/collie.json`, 13 more skills in `examples/collie-workflows.json` and six fixture cases in `examples/collie-files.json`. Use `--case` with comma-separated IDs and a fresh output directory for each run.

| Result | Interpretation |
| --- | --- |
| hit | All expected accesses were observed, or the primary choice matched. |
| quiet | A negative control showed no unexpected signal or choice. |
| unknown | An expected access could not be established. |
| overlap | All targets were observed along with an extra skill. |
| other / unexpected | A different skill appeared or a control produced an unexpected signal. |
| miss / allowed | The description test selected none or an allowed helper instead of the primary. |
| incomplete | The trial produced no usable evidence. |

The offline HTML and JSON summarize results and competing pairs by client. No answers, fixture contents or command logs are included. Rebuild the HTML with `node dist/cli.js report results/auto/run.json`. Exit code 2 flags missing evidence or execution errors, 1 flags an unexpected result, and 0 indicates no flagged results. A quiet control cannot prove absence.

## Answer evidence

Basset requests the JetBrains Air metadata extension from the bundled Codex adapter to distinguish progress messages from final answers. Explicit `final_answer` phases take priority. Otherwise Basset uses a single untagged message after the last tool call, joining its fragments. Missing or ambiguous answers yield unknown. An interrupted session is incomplete. When a client sends progress and an answer as one unmarked stream without boundaries, ACP cannot distinguish them. Checks, private storage and advisory review use the same extracted answer.

The public report lists failed check IDs such as `contains[0]`. For comparable trials `delta.checks` shows regression, recovery or unchanged. Reviewer deltas remain separate. Basset fingerprints the requested files and dependencies, adapter identity and custom launch configuration. A missing runtime identity, unstaged inputs, older records without provenance or a profile change leave a comparison gap. Claude may report several models contributing to one turn. Basset records the sorted model set and leaves pricing open without a matching rate.

## Reversible Collie test

After building, run these from the Basset checkout with a sibling Collie clone containing commit `647d4de`. Use `--ref HEAD` to select another committed layout containing the same prose case and fixture. The first command only plans. The second uses twelve model calls. The separate inventory probe makes eight calls. Neither live script runs on pull requests.

```sh
node scripts/acceptance.mjs --repetitions 2 --max-runs 12
node scripts/acceptance.mjs --repetitions 2 --max-runs 12 --live
node scripts/probe.mjs --live
```

The acceptance script reads three pinned Git blobs into a temporary directory and plans the original, a changed flag instruction and the byte-identical restoration. It checks literal preservation of the flag, version and platform names. A surviving mutation means the answer still satisfied those checks. Mixed or missing effects remain inconclusive. The answer checks cannot establish code quality or prove activation. The report counts native calls and visible skill content separately.

Share only the top-level `acceptance.json` and `index.html` in the printed results directory. Nested private files contain answers. The separate probe puts a random decoy in temporary host config directories and checks empty, unrelated, automatic and explicit requests separately for each client. Each positive control uses a fresh random value known only through the staged file. The probe reports the returned marker separately from the protocol signal. An empty reply alone cannot prove absence. Synthetic ACP tests exercise transport only.

## Incremental evaluation

In the 0.2 source build, `eval` and `benchmark` default to `incremental`. Scope selects cases. Mode decides which of those cases need new measurements.

```sh
# Seed a trusted project once, after checking the plan and call limit.
basset benchmark --mode full --local --max-runs 20
# Read results/benchmark/run.json and preview the remaining calls.
basset benchmark --dry-run
basset benchmark --local --max-runs 20
# Retry failed, incomplete and unknown trials with their original trial numbers.
basset benchmark --mode retry --local --max-runs 20
```

Keep the same agents, review settings and output directory. Set `--baseline FILE` to read another trusted run. Plans and pre-0.2 reports cannot seed reuse. Missing reusable history or exceeded limits leave a plan and stop live execution with exit code 2. A dry run never changes the live report. Results outside the selected scope stay in the JSON under `retained` for later runs. Unchanged failures keep their original status and exit code. Use `--mode full` to deliberately refresh all selected trials.

Basset fingerprints each trial using the skill, its references and declared dependencies, case inputs, fixtures, checks, review settings, profile and adapter configuration. A change to checks or the rubric alone can reuse a matching private answer locally. With cross-review, the matching private evidence must also be present and intact. Missing or modified inputs cause a fresh run. Public reports contain no answer text. Never upload `private/`.

Use `--cache-key` to identify a model or harness configuration that the CLI cannot see before a session starts. Change it when a provider switches an alias, a PATH-installed agent changes or you edit external settings. A new key can invalidate every case. Automatic GitHub workflows stop at a plan when the entire catalog needs new measurements. Preview the plan first. Savings are estimates based on historical usage, separate from the budget for new calls.

## Planning and baselines

| Scope | Cases |
| --- | --- |
| all | Every discovered case |
| changed | Skills and evals changed since the merge base of `--base REF` and HEAD, including working files |
| affected | Changed skills and transitive consumers |
| failed | Failed, unknown or incomplete trials from `--baseline run.json` for the selected agents |

Declare required dependencies in `basset.json`, for example `{"dependencies":{"collie":["collie-prose"]}}`. Simple instructions to load a named skill also count. The dependency graph cannot predict all changes to skill selection.

```sh
node dist/cli.js benchmark --repo ../collie --scope affected --base origin/main \
  --agents claude,codex --review --baseline results/first/run.json \
  --prices examples/prices.example.json --dry-run --out results/forecast
```

Live HTML and JSON reports separate measured tokens from the forecast. `measured.tokens` includes only new sessions, including reviews. Regrading a stored answer counts only the new review. When any attempted session lacks token data, the total is null and `measured.reportedTokens` shows the known subtotal. A replay without calls uses zero tokens. Savings use historical usage and may differ from a fresh run or a provider bill.

The previous run provides matched trial deltas and historical usage. Override the latter with `--history run.json`. Compare the same test, trial, model alias, adapter and reviewer settings. Model aliases and local profiles may change. Repeat close results with `--repetitions 3`. Use the original trials for retries.

The example prices are **fictional** USD rates per million tokens by model alias. Replace them before budgeting. Estimates include reviews and remain open when historical coverage is incomplete. `--max-cost` checks the forecast before starting. Actual bills can differ. `--max-runs` caps the number of sessions.

## GitHub Actions

For the [version 1 Action and protected CI API](docs/ci.md#use-the-version-1-action), select `format: v1`. That path only checks structure and exports a plan. The section below describes the older benchmark format.

Check out the consuming repository with full history. The composite action sets up Node, installs the locked dependencies and uploads HTML and JSON even if a review fails. This example only plans work. The example pins the released Marketplace action. See [CI for versioned projects](docs/ci.md) for the development matrix and local collector.

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: lorenzh/basset-action@f2d9b319f4fc654d857b7d785d115df2a68de2e5 # v0.2.1
        with:
          scope: affected
          agents: claude,codex
          dry-run: 'true'
```

For manual comparisons set `base` explicitly. For retries download a previous run.json and supply its path as `baseline`. Live Claude runs require a trusted branch, `dry-run: 'false'` and an `anthropic-api-key` secret. Leave cross-review off unless both agents can authenticate. See [action.yml](https://github.com/lorenzh/basset/blob/main/action.yml) for inputs.

## Quality gates

Pass a trusted policy with `benchmark --gate examples/gate.json` or the action input `gate: examples/gate.json`. This is opt-in. The example uses report-only mode. Calibrate on a representative run before setting `reportOnly` to false. A dry run validates the policy without spending tokens or assigning a score.

You can also evaluate an existing live report without invoking any agents.

```sh
basset gate results/benchmark/run.json examples/gate.json
```

- Each agent must independently meet `minCoverage` (decided trials divided by selected trials) and `minPassRate` (passes divided by decided trials). Both are required percentages from 0 to 100. Only selected rows count, including exact reuse. Retained rows outside the scope do not count.
- A failed deterministic check wins over a positive review. With cross-review enabled, a negative review counts as a failure. Without a review or deterministic result the trial is undecided. Missing inputs never count as a pass.
- List exact case IDs in `criticalCases`. Selected critical cases must have a verdict. The default `maxCriticalFailures` is zero. Use full scope to check all critical cases.
- `failOnRegression` rejects a comparable check or review that changed from pass to fail. It requires a compatible baseline for every decided trial. Exact reuse preserves previously detected regressions until fresh evidence replaces them. Leave this off when establishing a baseline or changing the rubric.
- Enforcement returns 0 for pass, 1 for a quality failure and 2 for incomplete coverage, interrupted trials, missing comparisons or an empty selection. An enabled gate can tolerate undecided reviews within the coverage limit. A benchmark still fails on any deterministic failure. Report-only leaves the benchmark exit code unchanged and the standalone scoring command returns zero for a valid report. Configuration errors always fail.

The live report includes the policy and each agent's counts, percentages and blocking reasons. Use an always-running artifact step to retain the report on failure. Keep the policy on a trusted branch so a change under evaluation cannot lower its own threshold.

### Stack validation (0.8.0)

Merge [this policy](examples/self-contained.json) into the root `basset.json` and run `basset validate`. No adapter or login is needed. A missing declared dependency, required skill load, ambiguous catalog name or broken relative Markdown link blocks the run. Optional external routes give a warning or an informational fallback. Cycles are informational.

Set `validation.selfContained` to reject unresolved routing hints too. List intentional exceptions in `validation.allowedExternalSkills`. An exception does not install or authenticate a provider. The scanner follows inline code names in Markdown instructions, including packaged references, and skips fenced examples. It cannot resolve arbitrary prose or prove which installation a client used. Test competing installations separately.

The isolated profile now runs a trusted `--fixture-script` in a separate offline Bubblewrap process without a login. Supply a self-contained executable. The project and its sibling Git remotes retain stable paths under /work. The adapter still needs a login and network access. The local profile runs the builder on the host.

For verbose browser checks print short lines such as `PASS navigation 320px` or `FAIL empty name` to stdout. Basset keeps a bounded selection from the middle of long output for private review. These lines are claims from the command, never an automatic pass.

For nested named fixtures Basset checks ancestor Claude skill directories inside the fixture. A native call by name alone is ambiguous when another copy is present. A verified full-text read can still demonstrate content access. This check covers the staged project tree, not arbitrary global plugins or client-specific aliases.

### Verify a real installation (0.8.0)

Compare a single installed skill directory with a trusted checkout of the same version. The [example](examples/installation.sh) works offline. Basset never runs transcript commands or contacts a model.

```sh
node dist/cli.js installation --repo ../collie --skill collie-ship --installed .agents/skills/collie-ship
```

Add `--trace session.jsonl --client codex` for one completed Codex exec JSONL turn or use `--client claude` for Claude stream-json. Set `--cwd` to the client's working directory and `--client-path` to the exact skill directory visible inside an isolated client. Only use mappings you control. Keep raw logs private.

| Result | Exit | Evidence |
|---|---:|---|
| installed | 0 | Files match. No trace supplied. |
| verified | 0 | Files match and the expected path and instructions were observed. |
| modified / conflict | 1 | Installed files differ or the client read another copy, even before a correct read. |
| unknown | 2 | Evidence missing, incomplete or ambiguous. Invalid inputs also exit 2. |

Supported signals include Claude Skill and Read results and direct Codex cat or head commands with complete output. Compound commands and aliases can obscure reads. This checks observed access against a trusted path. It cannot authenticate logs, exclude unobserved reads or prove the agent followed the instructions.
