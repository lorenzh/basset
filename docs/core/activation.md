# Read a skill evidence summary

This feature is in development. It reads a trusted v1 result without starting a model or changing a check, the result schema or the exit code.

A model can answer correctly without opening a skill. It can also read a skill and reject its advice. For example, the RC1 Collie pilot had 20 complete comparison pairs. Both arms passed every pair. None of the 20 skill arms had a confirmed access signal. The answers support a tie on the selected metric. The effect of following the skill remains unknown.

## Read the signals separately

| Field | What the summary can show | What remains open |
| --- | --- | --- |
| `execution` | `observed` means at least one model turn is recorded for the attempt. | Whether every turn completed, a command ran, or the model followed a particular instruction. Check the original rows for interruptions. |
| `discovery` | In a discovery case, `pass` or `fail` reports the configured access expectation with direct evidence. | Whether the model would find this skill in a different project or without a hint. The expectation can also prohibit access. |
| `access` | `native` records a successful native load. `content` records a complete matching read. `both` means separate rows of the attempt record both paths. | Registration, a partial read and a model's own claim cannot confirm a load. An absent signal leaves access `unknown`. |
| `rules` | Counts observed checks and policy conditions by turn. Each check can pass, fail or remain unknown. | A text match alone cannot establish meaning. A file match establishes a captured state. It cannot prove who wrote a file or that a test ran. |

A check that verifies an instruction's observable consequence can support that specific claim. For example, check a changed value **and** an unaffected neighbor. An access event alone cannot establish compliance. An advisory review and an access check stay outside the outcome counts. One active rule checked on three turns contributes three checks.

Use `comparisonSummaries` to see which arm met a metric and how many complete pairs had confirmed access. A pair still counts if both answers were measured but the skill's use is unknown. A tie cannot establish equivalence. A single repeated subject cannot establish a general advantage. See [evaluation](evaluation.md) for study design.

## Inspect a saved result

Use a result from a source you trust. The identifiers link observations within the report. They do not authenticate the producer.

```ts
import { activationSummary, loadResult } from "@losoft/basset";

const result = await loadResult("result.json");
const rows = result.rows.filter(row =>
  row.kind === "conversation" && row.id === "dev-conversation" &&
  row.profile === "astra" && row.attempt === 1 &&
  row.origin.runId === result.runId && row.source === "fresh"
);
if (rows.length) console.log(activationSummary(rows));
```

Pass one case, kind, profile, attempt, origin run and source at a time. For an effectiveness case, pass the skill and vanilla rows separately. Retain the original source label when presenting reused results. An observed turn on a reused row belongs to its original run. Plans and structure checks have no model observation. A clean vanilla arm has no applicable skill. Missing or conflicting evidence stays unknown.

The built-in [live executor](../live/README.md#read-the-evidence) records session and profile digests, the turn number and workspace digests. A skill arm also records its skill digest. Direct access requires an unambiguous signal on that turn. A workspace rule may carry evidence across turns, so an aggregate history alone cannot identify when a load occurred. Declared custom adapters can leave access unknown. Older reports and other executors can have valid results without these built-in evidence identifiers. Read their original rows for the check results.

## Recheck the parser offline

After installing development dependencies in the source checkout, use this command.

```sh
npm run test:structure -- tests/core/activation-summary.test.ts
```

The three discovery rows in `tests/fixtures/activation.json` and the four rows in `tests/fixtures/comparison.json` come from [the public Collie pilot cases](https://github.com/lorenzh/collie/tree/f1f280f270373d0cba3bc3d7e3516e34a0bd91eb/evals/development) run with Basset 1.0.0-rc.1.

The other four rows in `activation.json` come from one real two-turn development run. First, the user asked the model to display the integer zero as `0`. The next turn changed the requirement to `-`. We deliberately checked for `-` one turn early. The model answered both requests correctly, but the first check failed and the gate stayed red. The workspace stayed unchanged on both turns. A failure identifies a disagreement with a check, which can itself be wrong.

Run IDs were replaced, timestamps reduced to the UTC date, token counts removed and session digests pseudonymized again with a discarded random key. The checks, turn bindings, order and outcomes are preserved. Tests also remove or mix evidence in memory to verify the parser. Those damaged copies are never observations.
