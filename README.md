# Basset

Evaluate skills with agents that use the Agent Client Protocol (ACP). Preview the work before spending model quota and open the HTML report offline.

Use Linux with Node.js 24.12 or newer. For a source checkout, follow the build instructions below. For the npm package, use these commands in a skill repository.

```sh
npx --yes @losoft/basset --version
npx --yes @losoft/basset validate
npx --yes @losoft/basset benchmark --dry-run
```

The packaged command `basset` accepts the same arguments as `node dist/cli.js` in the examples below.

See the [development guide](https://github.com/lorenzh/basset/blob/main/AGENTS.md) for the repository layout and focused tests.
See [release instructions](https://github.com/lorenzh/basset/blob/main/docs/releasing.md) for staging, trusted publishing and recovery.

## Try it with Collie

From the Basset checkout, with [Collie](https://github.com/lorenzh/collie) checked out next to it, run

```sh
npm ci
npm test
npm run build
node dist/cli.js validate --repo ../collie
node dist/cli.js benchmark --repo ../collie --agents claude,codex --dry-run
```

Open `results/benchmark/plan.html` to see the cases and call count. No agent runs during planning. For a live test, sign into both clients first and review the selected case.

```sh
node dist/cli.js eval --repo ../collie --case prose/2 \
  --agents claude,codex --mode full --local --review --max-runs 4 --out results/first
```

Each agent answers once. A fresh session in the other client reviews the answer against the hidden rubric. This sends the task and selected skill to the configured providers. To run just Claude, use `--agents claude` and omit `--review`.

**Use trusted inputs only.** By default, the local profile uses a temporary working directory and inherits local permissions, environment and installed plugins. Never give credentials to code or skills from an untrusted pull request. Put only synthetic data in fixtures.

## Bring your own ACP agent

Basset includes tested Claude and Codex adapters. To use another local ACP stdio server, explicitly pass a trusted JSON file with a name and an argument array per adapter. For example, save this as `adapters.json` after replacing the command with your installed agent.

```json
{"local": ["my-agent", "--acp"]}
```

```sh
node dist/cli.js benchmark --repo ../collie --adapters adapters.json --agents local --case prose/2 --dry-run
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

## Isolated discovery

```sh
node dist/cli.js benchmark --repo ../collie --agents claude,codex --case prose/1 \
  --profile isolated --dry-run --out results/plan
node dist/cli.js benchmark --repo ../collie --agents claude,codex --case prose/1 \
  --profile isolated --mode full --local --use-login --max-runs 2 --out results/discovery
```

Planning needs no login. Live isolation requires Linux, Bubblewrap at `/usr/bin/bwrap`, a standard npm layout and the built-in adapters. Basset checks all selected adapters and reviewers before the first prompt. Unsupported isolation fails without falling back to local execution.

Each call gets a fresh home, a restricted environment and a writable workspace. The adapter can read the host system tools, Node runtime, installed dependencies and its own read-only login file (`~/.claude/.credentials.json` or `~/.codex/auth.json`). Network access remains available. Trust the host, adapter, dependencies, skills and fixtures. This setup separates skill inventories and cannot protect a credential from malicious code inside the session.

Basset stages SKILL.md and UTF-8 files under references/ for the selected skill and its dependency closure under .claude/skills or .agents/skills. Review sessions start empty. The prompt contains the request without the instructions. Requested and staged names describe availability. See the observations below for evidence of use. Scripts and assets are outside this profile.

## Skill observations

The isolated benchmark records one signal per staged skill in `rows[].observations`. Only a native invocation sets the primary skill's `activation` to `native`. The local profile injects text and leaves activation unknown.

| Signal | Evidence from the adapter |
| --- | --- |
| native | Claude completed a skill call with matching skill input and label. |
| content | A completed Codex read or command returned the full, distinct staged SKILL.md text in its terminal stream. The source path and native invocation remain unconfirmed. |
| unknown | No qualifying evidence. This includes interrupted sessions, missing or truncated output, and unsupported adapters. |

These observations rely on trusted adapters. ACP command listings show availability. A title, path, mention in an answer or successful shell exit alone is insufficient. Basset matches Codex terminal chunks by tool ID in memory up to 512 KiB per tool call and discards the buffer. A compound command may expose several skills. Neither signal proves that the agent followed the instructions. Checks and review remain independent.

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

Use `evals/discovery.json` in your project or pass a suite path. The file is a JSON array. Use a prompt or a catalog case ID. A source reuses its prompt and, in automatic mode, its fixtures.

```json
[
  {"id":"wording","prompt":"Shorten this README sentence without changing its meaning. The command requires a token.","expected":["prose"]},
  {"id":"guide","source":"docs/1","expected":["docs"],"allow":["prose"]},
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

The acceptance script reads three pinned Git blobs into a temporary directory, calibrates the checker, then plans the original, a changed flag instruction and the byte-identical restoration. It checks literal preservation of the flag, version and platform names. A surviving mutation means the answer still satisfied those checks. Mixed or missing effects remain inconclusive. The answer checks cannot establish code quality or prove activation. The report counts native calls and visible skill content separately.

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

Basset fingerprints each trial using the skill, its references and declared dependencies, case inputs, fixtures, checks, review settings, profile and adapter configuration. A change to checks or the rubric alone can reuse a matching private answer locally. Without that answer Basset runs the case again. Public reports contain no answer text. Never upload `private/`.

Use `--cache-key` to identify a model or harness configuration that the CLI cannot see before a session starts. Change it when a provider switches an alias, a PATH-installed agent changes or you edit external settings. A new key can invalidate every case. Automatic GitHub workflows stop at a plan when the entire catalog needs new measurements. Preview the plan first. Savings are estimates based on historical usage, separate from the budget for new calls.

## Planning and baselines

| Scope | Cases |
| --- | --- |
| all | Every discovered case |
| changed | Skills and evals changed since the merge base of `--base REF` and HEAD, including working files |
| affected | Changed skills and transitive consumers |
| failed | Failed, unknown or incomplete trials from `--baseline run.json` for the selected agents |

Declare required dependencies in `basset.json`, for example `{"dependencies":{"collie":["prose"]}}`. Simple instructions to load a named skill also count. The dependency graph cannot predict all changes to skill selection.

```sh
node dist/cli.js benchmark --repo ../collie --scope affected --base origin/main \
  --agents claude,codex --review --baseline results/first/run.json \
  --prices examples/prices.example.json --dry-run --out results/forecast
```

Live HTML and JSON reports separate measured tokens from the forecast. `measured.tokens` includes only new sessions, including reviews. Regrading a stored answer counts only the new review. When any attempted session lacks token data, the total is null and `measured.reportedTokens` shows the known subtotal. A replay without calls uses zero tokens. Savings use historical usage and may differ from a fresh run or a provider bill.

The previous run provides matched trial deltas and historical usage. Override the latter with `--history run.json`. Compare the same test, trial, model alias, adapter and reviewer settings. Model aliases and local profiles may change. Repeat close results with `--repetitions 3`. Use the original trials for retries.

The example prices are **fictional** USD rates per million tokens by model alias. Replace them before budgeting. Estimates include reviews and remain open when historical coverage is incomplete. `--max-cost` checks the forecast before starting. Actual bills can differ. `--max-runs` caps the number of sessions.

## GitHub Actions

Check out the consuming repository with full history. The composite action sets up Node, installs the locked dependencies and uploads HTML and JSON even if a review fails. This example only plans work. Pin the action to a reviewed commit in production.

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: lorenzh/basset@main
        with:
          scope: affected
          agents: claude,codex
          dry-run: 'true'
```

For manual comparisons set `base` explicitly. For retries download a previous run.json and supply its path as `baseline`. Live Claude runs require a trusted branch, `dry-run: 'false'` and an `anthropic-api-key` secret. Leave cross-review off unless both agents can authenticate. See [action.yml](https://github.com/lorenzh/basset/blob/main/action.yml) for inputs.
