# Basset

Evaluate skills with agents that use the Agent Client Protocol (ACP). Preview the work before spending model quota and open the HTML report offline.

**Early development.** The npm package name is `@losoft/basset`. For now, build from source on Linux with Node.js 24.12 or newer.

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
  --agents claude,codex --local --review --max-runs 4 --out results/first
```

Each agent answers once. A fresh session in the other client reviews the answer against the hidden rubric. This sends the task and selected skill to the configured providers. To run just Claude, use `--agents claude` and omit `--review`.

**Use trusted inputs only.** A temporary directory separates working files. The agents inherit local permissions, environment and installed plugins. There is no security sandbox. Never give credentials to code or skills from an untrusted pull request. Put only synthetic data in fixtures.

## Bring your own ACP agent

Basset includes tested Claude and Codex adapters. To use another local ACP stdio server, explicitly pass a trusted JSON file with a name and an argument array per adapter. For example, save this as `adapters.json` after replacing the command with your installed agent.

```json
{"local": ["my-agent", "--acp"]}
```

```sh
node dist/cli.js benchmark --repo ../collie --adapters adapters.json --agents local --case prose/2 --dry-run
```

Replace `--dry-run` with `--local` for live execution. For cross-review specify two different names, for example `--agents local,codex --review`. The action also accepts an explicit `adapters` path. Never use adapter files from untrusted sources. Commands run directly without a shell. Paths containing a slash resolve from the calling directory. Configure authentication outside Basset. Use unique names for different adapter versions. The runner requires ACP initialization, session creation and prompt responses over stdio. It declines permission requests. The separate Collie smoke probe only knows Claude and Codex event formats.

## Reading the results

The report lives in `results/first/index.html`. Rebuild it with `node dist/cli.js report results/first/run.json` to write `report/index.html`. Keep the private answers and reviewer quotes in `private/` local. Choose a fresh output directory for each run.

| Status | Meaning |
| --- | --- |
| executed | A response arrived without a deterministic test verdict. |
| passed | The configured deterministic checks passed. |
| failed | A deterministic check failed. |
| unknown | Required evidence could not be established. |
| incomplete | The session or a required review did not finish. |

Review opinions appear separately. A reviewer can disagree with a check. The CLI exits with 1 for failed checks and 2 for missing evidence or execution errors. A successful process can mean execution only. Empty plans make zero calls.

## Case format

Place a skill in `skills/<category>/<name>/SKILL.md` and its cases in `evals/<category>/<name>/evals.json`. Use a unique name, matching YAML frontmatter, a description and instructions.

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

Checks match literal, case-sensitive text in the answer. They do not prove that a file changed. Optional text fixtures are relative to the case directory. A leading `fixtures/` is removed when staging files. The runner explicitly supplies SKILL.md. Supporting scripts and references are not staged yet. To observe automatic loading in the installed Collie plugin, use the separate `node dist/cli.js smoke --local claude codex` probe. A read or tool call alone cannot establish compliance.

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
  --prices prices.example.json --dry-run --out results/forecast
```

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

For manual comparisons set `base` explicitly. For retries download a previous run.json and supply its path as `baseline`. Live Claude runs require a trusted branch, `dry-run: 'false'` and an `anthropic-api-key` secret. Leave cross-review off unless both agents can authenticate. See [action.yml](action.yml) for inputs.
