# Basset core API

Basset 1.0.0-rc.2 uses JavaScript ES modules and includes TypeScript declarations. Node.js 22.11.0 or later is required. The core entry point has no login or adapter side effects.

**Added in RC2.** Read [model turns and skill access](activation.md) with `activationSummary` and [recorded pair outcomes](reporters.md#read-session-and-comparison-evidence) with `comparisonSummaries`. These helpers are absent from the published RC1.

## Plan and check a project

Create the [starter project](../projects.md#create-a-project) under the installation directory. Save the example as `check.mjs` in the project directory and run `node check.mjs` there. Node resolves the package from the parent directory.

```js
import { plan, summarizePlan, run, exportReports } from "@losoft/basset";

const job = await plan({ root: process.cwd(), scope: "full" });
console.log(summarizePlan(job));
const work = await run(job);
const events = [];
for await (const event of work.events) events.push(event);
const result = await work.result;
const reports = await exportReports(result, {
  formats: ["console", "html", "json", "junit", "ndjson"],
  required: ["json"],
  out: "reports/api-example",
  events,
});
console.log(reports.console);
process.exitCode = reports.requiredFailed ? 2 : result.exit;
```

This example validates the whole suite and starts zero sessions. The full forecast for its two profiles is 40 sessions and 44 turns. Use a fresh output directory for each export. A rejected configuration or malformed file throws. The API never exits the process. [Reporter options and output formats](reporters.md) include live hooks with bounded queues.

## Write tests

The entry file is `basset.json`. Its `tests` list names JSON files relative to the project root. The three closed schemas in `schema/` describe version 1. Import them through `@losoft/basset/schema/config.schema.json`, `@losoft/basset/schema/case.schema.json` and `@losoft/basset/schema/result.schema.json`. Every file uses UTF-8. Keep skill trees free of links, hidden entries, spaces and special characters. The loader reads referenced files as data. Use a trusted, stable project directory without concurrent writers.

| Kind | Example | What it checks |
| --- | --- | --- |
| Structure | [files](../../examples/concept/tests/files.json) | Required files, skill metadata and references |
| Discovery | [selection](../../examples/concept/tests/selection.json), [door](../../examples/concept/tests/door.json) | Positive and negative evidence of access |
| Behavior | [deadline](../../examples/concept/tests/deadline.json) | A single prompt and a set of named rules |
| Conversation | [correction](../../examples/concept/tests/correction.json) | Ordered prompts in one session, with rule changes |
| Effectiveness | [benefit](../../examples/concept/tests/benefit.json) | Experimental paired comparison against the same behavior metric |

Each case has a unique ID, a skill directory and explicit dependencies. `loadSuite` validates every file before selection. It returns projects with raw prompts and should stay on the trusted side. The executor receives the checked file paths and digests, prompts, requested output paths and session parameters. Test cases, private comparison markers, reference answers and review rubrics do not belong in agent input. Keep fixtures and links in skill material free of private information, as they may be included in the live workspace.

For conversations, a new value with the same key replaces the previous rule. `drop` removes an active key. Other rules survive. `activeRules` exposes the start turn for each active rule. A required behavior or conversation needs at least one required objective rule across the case. A missing required file is a structural finding. A missing declared dependency makes the definition invalid.

`answer.eq` trims the outside of the completed answer. Substrings are literal. A missing answer boundary, unknown file state or incomplete monitor leaves a required observation unclear. `file.eq` expects UTF-8. A file known to be absent differs from an unknown file. `workspace.unchanged` compares snapshots. `write.never` needs complete coverage of write attempts, including reverted writes. For `access`, either native activation or a verified content read satisfies `loaded`. A partial trace cannot establish absence.

## Select cases and reuse evidence

The default scope is `affected`. `baseline` is a Git revision. Local selection includes the common-ancestor diff, staged and unstaged changes, and untracked files. Missing revision information expands the selection to the full suite. Outside a Git worktree, a trusted snapshot with the identical project tree hash can establish an empty diff. Every case still needs its own compatible evidence. `changedFiles` replaces Git discovery with caller-supplied project paths. The caller must include removed paths, both sides of renames and all affected inputs. An empty array asserts a known empty diff. Scripts or unresolved dynamic links lead to conservative selection on changes. Use `dependsOn` to declare dependencies outside the skill, including files read by scripts. Markdown scanning is conservative and does not interpret code.

`scope: "full"` requests all live cases. `ids` targets particular cases, `profiles` selects profiles, and `repeat` overrides repetitions of ordinary live cases. A comparison also selects its subject. Every selection includes all structure checks. `summarizePlan` omits private prompts and the local root. Keep the original in-memory plan for `run`.

A previous result supplied as `previous` links the new run to its predecessor. Supply human interventions in `rework` with that source run, active minutes, files, reasons and actions. Keep the original evidence intact.

Reuse is opt-in. Supply a pinned `environment` with `image`, `adapterRuntime` and `evaluator`. Create a snapshot with `snapshot(job, result)` after a successful live run in this process. A later plan may accept it as `cache` from trusted storage. Never accept a cache from an untrusted branch. The core checks the result schema, input and runtime fingerprints, dependency graph, coverage of attempts, turns and checks, evidence identifiers and original recording age. The caller authenticates the snapshot and environment. Node version, profiles, policy and effective budgets must match. Dynamic cases and comparisons require fresh evidence. Old dependencies contribute to selection when supplied. A saved result alone never provides a cache.

## Start a live run

To allow live execution, create a new plan with `live: true`, then pass an authorized `executor` and optional `signal` to `run`. The separate live adapter controls workspace isolation, model and effort binding, access to credentials, network permissions, deadlines and cleanup. An executor must honor cancellation and report only verified, ordered observations. Supply only trusted implementations. Without an executor, a selected required live case ends with code 2. A denied policy or exhausted budget blocks it with 4.

The policy can reduce session, token and time limits and add required reporters. The runner reserves the whole required group before starting any sessions. Optional experiments come later. A pair needs two places together. With a coordinator, each reservation holds token targets for the whole group. Without one, an ordinary session may use the remaining local allowance. Use a shared `SessionBudget` as `coordinator` for concurrent jobs in one process. For multiple trusted local processes, use [SharedSessionBudget](shared-budget.md). Separate hosts still need an external coordinator. The `unknown: "stop"` policy prevents starts without enforceable token cost. With `"warn"`, a running turn may exceed the token target. The runner charges known session totals once. If a total is unknown, the adapter may supply a verified lower bound through `knownTokens`. The coordinator keeps any unknown part of the allocated target reserved. NDJSON usage events preserve per-turn deltas and elapsed milliseconds if provided. Cache and reasoning counters may overlap totals. A null value means unknown. `usageTotals` accepts only compatible, documented, non-overlapping counters.

For shared public working files, declare paths under `fixtures/`, `assets/` or `inputs/` in `dependsOn`. Both arms receive these files from the subject and comparison, with the same digests. Explicitly declare each shared link target or its containing folder. For local Markdown links recognized by the scanner, shared material can only point to shared files or a fully declared, nonempty public folder. Dynamic targets and links into private skill knowledge invalidate the comparison. Review unrecognized markup separately. Keep instructions, answers and private references out of those directories. Only the skill arm receives skill files. The live adapter rejects unsupported external input paths.

Experimental comparisons alternate the first arm, use independent sessions and report complete, tied and incomplete pairs. Supply exclusive content indicators through `privateMarkers`, keyed by comparison ID. A match in a vanilla answer blocks that arm. One repeated subject cannot support a general advantage claim. `evaluateComparison` computes a task-level interval and checks the prespecified minimum sample. `classifyInterval` can also classify a supplied interval. Reviews are optional and need separate calibration and verified citations. The core never starts reviewers automatically. See [experimental comparisons and reviews](evaluation.md) for preregistration, interval calculations and evidence binding.

## Interpret results

`gate` uses required findings only. A documented replacement can resolve an interrupted technical attempt. A mix of successes and failures is unclear, and an observed forbidden action still fails. `combineExit` applies the precedence below. `matrixGate` checks expected cell identities and contiguous replacement chains starting at attempt 1. A replacement can resolve a technical failure. It cannot erase a policy block, missing evidence or a rule violation. The caller must verify the source, commit and platform of each trusted artifact.

| Exit | Meaning |
| --- | --- |
| 2 | Invalid configuration, technical failure or required reporter failure |
| 4 | Required work blocked by policy or budget |
| 1 | Required rule violated |
| 3 | Missing or inconsistent required evidence |
| 0 | All required checks in scope passed, or planning succeeded |

A successful dry run says nothing about agent behavior. `loadResult` validates a saved result for display. The source checkout includes the result of a real offline run of this starter project at `examples/concept/result.json`. One structure check passed and five live cases were skipped. The npm package omits this file. You can produce your own result with `basset run --full --out reports/first`. Re-exporting the result keeps its original gate and creates no observations. The [historical pilot](https://github.com/lorenzh/basset/tree/8c5005b77050a699b31f78740a7693a8f4cc7829/examples/concept) used different prompts and case IDs. Its observations do not describe the English starter project.
