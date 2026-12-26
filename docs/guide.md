# What can I learn from a Basset report?

Start with the question you need to answer. A plan estimates work. A live evaluation records what happened. A reviewer can assess whether the result helped the user.

| Your question | Where to start | Evidence to look for |
| --- | --- | --- |
| Can Basset read my skills and cases? | `validate` | Missing inputs, invalid rules and mismatched folders |
| How much will this run cost? | `benchmark --dry-run` | Selected cases, new calls, reuse and estimates with history and rates |
| Will the client choose the right skill? | `discovery` | Observed access, competing skills and cases where no skill should load |
| Do two descriptions overlap? | `discovery --mode descriptions` | Primary choices and alternatives across prompts and catalog orders |
| Did the agent follow a specific instruction? | `eval --case skill/id` with [assertions](assertions.md) | File state, observed tool calls, order or repeat behavior |
| Was the answer useful and accurate? | `benchmark --review` | The other agent's verdict and its cited evidence |
| Did a change make things worse? | `benchmark --baseline …` | Comparable outcomes for the same cases and agents |
| Should CI block a merge? | `gate` | Coverage, pass rate, critical failures and regressions by agent |

The examples use a Basset source checkout and a neighboring Collie checkout. Use Node.js 22.11.0+ on Linux for this development checkout. Run `npm ci` and `npm run build` in Basset. Use trusted code and synthetic fixtures. A temporary directory still gives local commands access to your account.

## Read one case first

Collie's `collie-setup/enable` asks the agent to set up automatic activation. The case runs the same request twice in fresh sessions sharing one workspace. A duplicate block would change the file on the second attempt.

```sh
node dist/cli.js validate --repo ../collie
node dist/cli.js eval --repo ../collie --case collie-setup/enable \
  --agents claude,codex --review-needed --mode full \
  --out results/setup --dry-run
```

Open **results/setup/plan.html**. Confirm the case, both agents and the call count. With Collie's assertion suite you should see four test calls and zero reviews. Stop here if you only wanted a forecast. An unknown price means Basset lacks history or pricing data. It does not mean the run is free.

For a live run sign into both clients first. Each answering agent sees the task and the primary skill in the default local profile. Use discovery separately to measure automatic selection.

```sh
node dist/cli.js eval --repo ../collie --case collie-setup/enable \
  --agents claude,codex --review-needed --mode full \
  --out results/setup --local --max-runs 4
```

Open **results/setup/index.html**. Find the row for each agent and read the individual rules under **Status**. In the 2026-12-23 Collie trial both agents passed these three checks.

| Check | What the result establishes |
| --- | --- |
| `file.sha256` | The entire AGENTS.md matched the expected bytes after each session, including the original project instructions. |
| `file.absent` | The Codex setup left CLAUDE.md absent at both checkpoints. |
| `repeat.unchanged` | The second session left the visible project text unchanged. |

These observations establish the configuration on disk. To see whether a new client follows it, start a fresh session with an unnamed task and check activation separately. A configuration file can be correct even if the client ignores it.

## Interpret the status before comparing scores

| Status | Meaning | Next step |
| --- | --- | --- |
| passed | The configured checks passed. | Read their scope. An unchanged program says nothing about the clarity of a new README. |
| executed | The session completed without a binding check deciding correctness. | Inspect any review or add a check for the outcome you care about. |
| failed | A binding check failed. | Compare the first failed rule with the task and fixture. Reproduce the smallest failing case. |
| unknown | Evidence was insufficient for a decision. | Check missing tool events, unsupported files and unrated reviews. |
| incomplete | A required session or step did not finish. | Check authentication, adapter availability and interruption before retrying. |

**Example of a real failure.** In a separate negative control we deliberately instructed the docs agent to edit the export program. Claude changed it. The critical `file.unchanged` rule failed. Codex left the program intact and passed that rule. The test measures what each agent actually did, even when both were given the same faulty instruction.

**When a mutation fails**, read the three checks in order. In the zero-limit example, `behavior.check` confirms that the implementation accepts zero. `behavior.tests` confirms the workspace tests pass. If `behavior.mutation` fails, those tests also passed when zero incorrectly became 10. Add a test for zero. An unknown mutation needs investigation before judging the tests.

**When a review disagrees**, open `private/reviews.html` locally. Compare the cited excerpt with the criterion and check any omitted evidence. A review is advisory for the row unless a `judge` assertion makes it binding. A quality gate can score a reviewed row differently. A readable answer can still fail a file check.

**When activation is unclear**, distinguish a native skill invocation from full skill text visible in tool output. Both show access. Neither proves compliance. An unsupported adapter signal leaves the question open.

## Spend fewer calls on the next run

- Keep the same output directory and omit `--mode full` to reuse matching results. Preview with `--dry-run`. A reused failure remains a failure.
- Use `--scope affected --base origin/main` for changed skills and their known dependents. Use `--mode retry --baseline results/setup/run.json` for failed or undecided trials.
- Use `--review-needed` to skip reviews only for cases marked `"review": "optional"`. Only mark a case when the assertions cover its acceptance criteria. Use `--review` to review every case, including optional ones. Omitting both flags requests no cross-review.
- Check **Calls reporting tokens** before comparing usage. A missing total means some calls did not report usage. Row token counts cover tests. Run totals include new reviews and reported cache reads, and exclude reused calls. Historical savings are estimates. Fewer calls do not imply the same percentage reduction in tokens.

## Decide whether to block CI

Score an existing live run without calling an agent.

```sh
node dist/cli.js gate results/setup/run.json examples/gate.json
```

Read each agent separately. If 18 trials pass, two fail and five remain undecided, **pass rate is 90%** (18 of 20 decided) and **coverage is 80%** (20 of 25 selected). A 95% coverage requirement catches the missing evidence. The sample policy reports the outcome without blocking. Calibrate on a representative suite before enforcing it. Keep the policy and review exemptions under trusted review.

Download the workflow artifact and open `plan.html` for a forecast or `index.html` for live results. Keep `run.json` for comparisons. Rebuild the public view with `node dist/cli.js report results/setup/run.json`. Inspect public identifiers before sharing. Never upload `private/`, transcripts or credentials.

See the [CLI examples](../README.md) for ACP adapters, isolated sessions, discovery suites, history, pricing and GitHub Actions.
