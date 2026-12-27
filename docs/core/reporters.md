# Reporters

`exportReports` from `@losoft/basset` turns a finished `Result` into reports. It starts no sessions, prints nothing and never sets an exit code. The package includes TypeScript declarations.

## Export reports

```ts
import { exportReports } from "@losoft/basset";

const summary = await exportReports(result, {
  formats: ["console", "html"],
  required: ["junit"],
  out: "reports",
});
if (summary.console) process.stdout.write(summary.console);
process.exitCode = summary.requiredFailed ? 2 : result.exit;
```

| Option | Meaning |
| --- | --- |
| `formats` | Requested formats. Duplicates count once. An empty list means `console`. |
| `required` | Formats that must succeed. They are added when `formats` omits them. |
| `out` | Output directory. Created only when a file is written. |
| `events` | Events recorded during this run. Needed only for `ndjson`. |

| Summary field | Meaning |
| --- | --- |
| `console` | Console text with a trailing newline, if requested. |
| `files` | Absolute paths of the files written by this call. |
| `errors` | One message per failed reporter, prefixed with its format. |
| `requiredFailed` | `true` if a required format failed. The caller then exits with 2. `result.exit` stays unchanged. |

One failing reporter does not stop the others. Validate saved files with `loadResult` before exporting. A reporter expects a valid `Result`.

## Read session and comparison evidence

**Added in RC2.** The console and HTML reports now summarize a trusted result above the findings. The summary describes the whole run even when you filter the HTML findings. It leaves the JSON, NDJSON, JUnit, budget and gate unchanged. Re-export a saved v1 result with `basset report result.json`. This starts no agent.

For a regular attempt, look for a recorded model turn, [skill access](activation.md) and the individual rule counts. A `reused evidence` label identifies an earlier observation. A successful answer check cannot establish which information the model used. An interrupted attempt can still have an observed turn. Check the original findings for interruptions.

For a comparison, read the selected rule and the two arms separately.

- **Both arms pass every recorded pair.** The rule has no room to show a higher pass rate here. Choose a representative boundary case for a separate follow-up. Keep the original result.
- **Both fail.** Check the task and the rule against an independently known answer. A tie does not establish equivalence.
- **Only one arm passes.** Inspect the rule before interpreting a difference. For instance, an answer that includes a correct code plus an explanation can fail `answer.eq`. A substring check can pass even when the explanation contradicts the code.
- **Unresolved attempts.** Missing evidence, mixed metrics, contaminated arms and interrupted sessions cannot support a complete pair. The summary counts recorded attempts. It cannot infer unrecorded attempts at the end of a truncated file.
- **Access.** The confirmed count belongs to complete pairs only. A missing signal leaves access open. A confirmed read does not prove that the model followed the instruction.

In an interactive live run with the console reporter, Basset writes one early note to standard error when both arms pass or both fail in the first two scheduled pairs and more pairs remain. The first pair starts with the skill, the second without it. A missing or ambiguous pair suppresses the note. Short runs still get the final summary. The note never cancels work, changes the budget or affects the gate. CI and redirected standard error get no progress note.

You can also inspect the counts in JavaScript. Supply a trusted result and use the findings to investigate missing evidence. The summary groups recorded pairs by case and profile and keeps the selected metric separate from the access signal.

```js
import { comparisonSummaries, loadResult } from "@losoft/basset";

const result = await loadResult("result.json");
for (const pair of comparisonSummaries(result)) {
  console.log(pair.id, pair.profile, pair.metric, pair.complete, pair.unresolved);
  console.log(pair.bothPassed, pair.bothFailed, pair.skillOnly, pair.vanillaOnly);
  console.log(pair.confirmedAccess);
}
```

This view describes the recorded checks. Use [the comparison study API](evaluation.md) for a prespecified design across independent tasks.

## Formats

| Format | File | Content |
| --- | --- | --- |
| `console` | none | Aligned findings, counts and gate. Control characters are removed. |
| `json` | `result.json` | The complete result, limited to the fields in `Result`. |
| `html` | `report.html` | Offline report with filters for case, profile and turn. All findings stay visible without JavaScript. |
| `junit` | `junit.xml` | One suite per case and profile, one test case per finding. |
| `ndjson` | `events.ndjson` | One recorded event per line, including available per-turn usage deltas. |

Existing files and symbolic links are never replaced. Use a new directory for each export.

NDJSON needs the real events of the same run. The reporter fails if events are missing, empty, repeated, out of order or from another run. A saved result contains no events, so NDJSON cannot be recreated from it.

### JUnit mapping

| Finding | JUnit |
| --- | --- |
| `pass` | Passed test case |
| `fail`, required or optional | `failure` |
| `blocked` | `error` |
| Technical `blocked` with a recorded replacement attempt | `skipped` |
| `unclear`, required | `error` |
| `unclear`, optional | `skipped` |
| `skipped`, required, gate other than 0 | `error` |
| Any other `skipped` | `skipped` |

Optional findings carry `optional` in their name. JUnit has no notion of the Basset gate, so use the exit code to block a merge. Each suite stores it as the `exit` property. Durations are omitted because results do not record them.

## Privacy

Exports copy known fields only. HTML and XML escape all report text, and the HTML content security policy allows only the built-in script and style. `reason`, `evidence` and rework text are exported as written. Keep answers, prompts and secrets out of them when creating a result.

## Custom reporters

`openReporters` delivers live events to your own hooks. Use a fresh run for this example. Each stream has a single reader.

```ts
import { openReporters, plan, run } from "@losoft/basset";

const job = await plan({ root: process.cwd(), scope: "full" });
const work = await run(job);
const reporters = openReporters([
  { name: "progress", onEvent: (event) => console.log(event.seq, event.type) },
]);
for await (const event of work.events) reporters.publish(event);
const { requiredFailed, errors } = await reporters.close(await work.result);
```

| Hook | Receives |
| --- | --- |
| `onStart` | The `start` event |
| `onEvent` | Every other event, including `finish` |
| `onFinish` | The final `Result`, after all queued events |

Every value is a deeply frozen copy with known fields only. Each hook has its own ordered queue with up to `limit` waiting events (default 1,000). `close` waits up to `timeoutMs` (default 10,000) for all hooks.

A hook that throws, overflows its queue or exceeds the timeout gets no further calls and appears in `errors`. The other hooks continue. Set `required: true` to include a hook in `requiredFailed`. A timeout cannot stop work the hook already started. Hooks manage their own output directories.
