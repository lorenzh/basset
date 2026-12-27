# Suite reporters

Available in RC2 for [JSON suites](suite.md). The default is `console`. The console gives a compact outcome, estimates, new usage, per-test findings, reviewer scores, repeated measurements, paired differences and gate decisions. Warnings leave the decision intact.

## Choose a format

Set `reporters` in the project or repeat `--reporter` on the command line. CLI selections replace the configured list. Reporters run against one frozen result. File targets must be new.

```json
{
  "reporters": ["console", "html", "json", "junit", "ndjson", "github"]
}
```

| Name | Output |
| --- | --- |
| `console` | Readable standard output. Early warnings go to standard error. |
| `html` | Self-contained `report.html` with expandable tests. |
| `json` | `result.json` with the public plan, per-attempt observations, series, paired outcomes, gate rules and decision. |
| `junit` | `junit.xml` with one test case per attempt or gate. Planned and advisory-only failures are marked skipped. Read the suite output for the exact decision. |
| `ndjson` | `events.ndjson` with a versioned start event, ordered test completions and the final result. |
| `github` | `summary.md`, the GitHub step summary when available and up to 100 annotations during Actions runs. |

Generate several files and inspect the same result later.

```sh
out=$(mktemp -d)
node dist/cli.js run --root examples/suite --dry-run --out "$out" \
  --reporter console --reporter html --reporter json --reporter junit \
  --reporter ndjson --reporter github
node dist/cli.js report "$out/result.json" --gate
node dist/cli.js report "$out/result.json" --out "$out/view" --reporter html
```

Replay verifies the [plan](../schema/suite-plan.schema.json), the [public findings](../schema/suite-row.schema.json) and the derived decisions. The `--gate` flag returns the saved exit code. Verification checks internal consistency. Authenticate externally supplied reports with an independently obtained digest. Review public IDs, timing and measurements before sharing.

For new Activation checks, `test.findings[].activation` is `loaded` or `not-loaded`. Read the separate `status` to tell whether that observation satisfied a `load-` or `avoid-` expectation. Technical failures and planned rows have no observation. Historical reports can also lack this field. Never infer a non-load from an absent field. Private project content stays outside reporter events. See [the source approval procedure](project-export.md).

## Add an npm reporter

A reporter is a trusted ESM package installed under the project root. Provide a default export using the public `@losoft/basset/reporter` contract. The following module writes a one-line record for every completed test.

```js
import { defineReporter } from "@losoft/basset/reporter";

export default defineReporter((event, options) => {
  if (event.version !== 1) throw Error("Unsupported event version");
  if (event.type === "testCompleted") {
    const { id, profile, variant, status, source } = event.test;
    return [options.prefix, id, profile ?? "offline", variant, status, source].join(" ") + "\n";
  }
});
```

Install the RC2 package alongside the reporter so that the import resolves. Export the module from the reporter's `package.json` as the package root. Pin and review dependencies and their lockfile. A plain JavaScript package may export the handler directly. TypeScript users can import `ReporterEvent`, `ReporterHandler` and `SuiteReport` from the same entry point.

```json
{
  "reporters": [
    "console",
    "json",
    { "package": "@example/attempts", "options": { "prefix": "attempt" } }
  ]
}
```

Replace the example package name with your installed package. Run the suite with explicit `--trust-reporters` after inspecting its code. The parent writes the returned UTF-8 text to `reporter-@example-attempts.txt`. A package name or an options object in JSON alone never authorizes execution. The offline Action and manual trusted GitHub mode do not load these packages.

The worker receives an independent serialized copy of the complete public event sequence after evaluation. It has no reference to mutable runner state, no inherited environment and no callback into the gate engine. The events follow this order.

1. `runStarted` carries `version: 1`, `runId` and the public plan.
2. Each `testCompleted` carries the same version and run ID plus one `test`. A reused observation retains the earlier measurement's own run ID.
3. `runCompleted` carries the same version and run ID plus the full public report.

A handler may return a string or nothing, synchronously or in a promise. Each package gets a separate child process, a five-second timeout and a combined 4 MiB output limit. The runtime starts with Node's permission controls and read access to installed packages. A failed, slow or mutating extension cannot change the evaluated result or exit code. Basset warns and omits the failed package's output. A failed built-in output returns 2 from the CLI.

Treat installed packages as trusted code. Node permission controls do not establish a hostile-code sandbox or guarantee network isolation. Use a disposable installation without secrets. The public stream excludes prompts, source text, logins, raw answers, project files and unrestricted model explanations. Never put secrets in IDs or settings.

## Use the suite from JavaScript

```js
import { planSuite, runSuite } from "@losoft/basset/suite";
const options = { root: "examples/suite", modules: ["structure"], dryRun: true };
const plan = await planSuite(options);
console.log(plan.estimate);
const report = await runSuite(options);
process.exitCode = report.exit;
```

The optional local `onObservation` hook is intentionally separate from reporting. It receives a private copy of each session's request and result for an authorized investigator. This includes raw prompts, workspace files and answers. It is unavailable from JSON and from the trusted workflow. Keep its output outside public artifacts, version control and shared reports.

## Measurements by milestone

For a confirmed scenario session, read `test.stages[]` by milestone ID and role. A clarification remains part of the current stage. The subject and coordinator have separate measurements. A later source review has its own judge receipt and no development stage. Stages describe observed work, including work on an unfinished milestone. Check the findings for completion.

- `turns` counts measured prompts. `durationMs` on stages and role receipts sums prompt time including tool work. The case duration also includes startup, coordination and teardown. It is measured separately.
- `tokens` counts reported total tokens. `cacheRead` counts reported cache reads, which may be part of the total. Do not add them together.
- `costUsd` uses differences between consecutive cumulative USD reports within one fresh ACP session. The initial counter is zero. Gaps, decreases or other units leave affected deltas unknown. Provider reports are not invoices.
- Missing measurements remain null, including totals with a missing component. Interrupted or unconfirmed roles may lack stage records. Historical records can lack these fields. Reused tests retain the previous figures and add no new spend.
