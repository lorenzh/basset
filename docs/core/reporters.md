# Reporters

> Development only. This API is not part of a published release yet.

`src/core/reporters.ts` turns one finished `Result` into reports. It starts no sessions, prints nothing and never sets an exit code. All types come from `src/core/types.ts`.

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
