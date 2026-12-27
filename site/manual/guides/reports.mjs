import { group, h, p, steps, table, sh, source, starter, code } from "./common.mjs";

const page = group("Reports");

export const reports = [
  page("reading-reports", "Reading reports",
    "Open one result, identify which checks ran and regenerate the formats you need. A saved result lets you do this without starting another session.",
    h("open", "Read the starter report"),
    p('Finish the <a href="@quick-start">Quick Start</a> and open <code>reports/view/report.html</code>. Find the same observations under <code>tests</code> in <code>reports/plan/result.json</code>.'),
    table(["Starter row", "Source", "Status", "Reason"],
      ["document", "fresh", "pass", "skill-valid"],
      ["routing, astra", "plan", "skipped", "planned-only"]),
    p('The first row records a local check. The second has no recorded load decision. The starter’s <code>quality</code> gate has decision <code>planned</code> and reason <code>not-run</code>. The overall outcome is <code>planned</code>, with exit 0.'),
    h("replay", "Replay the decision and export events"),
    sh`basset report reports/plan/result.json --gate
basset report reports/plan/result.json \
  --reporter ndjson --reporter junit --out reports/replay
wc -l reports/replay/events.ndjson`,
    p('Expect 39 lines for the unchanged suite. The stream contains one start event, 37 completions and the final result. JUnit represents planned work as skipped. Use <code>--gate</code> when the caller needs the saved exit code. See <a href="@reporters">all output formats</a>.'),
    h("privacy", "Share a reviewed copy"),
    p('Keep the original result. Verify the origin of external files independently. Replay checks internal consistency. Suite reports omit raw answers, prompts and project files, but IDs, measurements and timing can still disclose information. For plain <code>basset init</code> reports, see <a href="@migration">the earlier format</a>.')),

  page("metrics", "Metrics",
    "Check the denominator, scope and unit before applying a threshold. Missing measurements stay null. A measured zero has a different meaning.",
    h("quality", "Read a quality score"),
    table(["Metric", "What it counts"],
      ["passRate", "Fraction passing all findings, including requested reviews. Unresolved findings leave it open."],
      ["accessRate", "Mean fraction of expected loads recorded per applicable Activation case."],
      ["avoidRate", "Mean fraction of expected non-loads recorded per applicable Activation case."],
      ["unknownRate", "Fraction of selected outcomes with an unresolved finding."],
      ["reviewScore", "Mean of the per-outcome criterion means. Met scores 1, partial 0.5 and unmet 0. An unclear or absent review leaves it open."]),
    p('For example, one case loads one of one expected skills and another loads one of three. The summary counts two loads out of four. The gate averages 1 and ⅓, giving ⅔. A case without a relevant expectation contributes no rate.'),
    h("usage", "Read resource measurements"),
    p('For gates, <code>tokens</code>, <code>cacheRead</code>, <code>turns</code>, <code>durationMs</code> and <code>costUsd</code> are per-outcome means including role work. Cache reads can already be included in total tokens. Only usable cumulative USD reports from all required roles support a total cost.'),
    p('For scenarios, inspect <code>test.stages</code> by milestone and role. Clarifications stay with the current milestone. Stage duration sums prompt time. Case duration also covers startup, coordination and teardown. Reused observations preserve their earlier measurements. See <a href="@quality-gates">thresholds</a>.')),

  page("understanding-results", "Understanding results",
    "Read the finding next to the test status. Then check which results are required and which gates affect the final decision.",
    h("statuses", "Interpret a suite row"),
    table(["Status", "What to inspect"],
      ["pass", "The stated check succeeded. Verify that it covers the intended claim."],
      ["fail", "A finding contradicted the expectation. Inspect the reason and the exact operation."],
      ["unknown", "There was insufficient evidence. Check completion and reviewer findings."],
      ["blocked", "A required operation could not proceed. Check isolation, policy and session limits."],
      ["skipped", "Read the reason. A planned-only test has no observed outcome."]),
    h("decision", "Trace the exit code"),
    p('Within a report, blocked work takes precedence. Next come required objective failures or blocking gates, then unresolved required evidence or missing coverage. A warning or planned gate alone leaves exit 0. A judge’s verdict is advisory unless a gate uses it. See <a href="@exit-codes">Exit Codes</a>.'),
    h("pairs", "Read a comparison"),
    p('Match the test ID, subject profile and attempt across variants. Check complete counts in <code>series</code> and missing pairs in <code>comparisons</code>. A tie can reflect two failures. Inspect each variant’s findings before drawing conclusions. Check the <a href="@baselines">reference variant</a> before interpreting a delta.')),

  page("custom-reporters", "Custom reporters",
    "Turn public suite events into a text file with an installed npm package. The starter includes a working ESM reporter and a configuration for testing it.",
    h("handler", "Inspect the example package"),
    starter(),
    p('Read <code>reporter/package.json</code>, <code>reporter/index.js</code> and <code>with-reporter.json</code>. The package exports its handler as the default. The following version produces the same output as the starter.'),
    code("js", String.raw`import { defineReporter } from "@losoft/basset/reporter";

export default defineReporter((event, options) => {
  if (event.version !== 1) throw Error("Unsupported event version");
  if (event.type === "testCompleted") {
    const { id, profile, variant, status, source } = event.test;
    return [options.prefix, id, profile ?? "offline", variant, status, source]
      .join(" ") + "\n";
  }
});`),
    h("install", "Install it under this project root"),
    p('Use a disposable copy with no secrets. Review the package before granting it execution. The explicit prefix keeps npm from installing the reporter in a parent project.'),
    sh`file=$(npm pack ./reporter --ignore-scripts --silent)
npm install --prefix "$PWD" --ignore-scripts --no-audit --no-fund \
  --save-exact @losoft/basset@1.0.0-rc.2 "./$file"
basset run --dry-run --config with-reporter.json \
  --trust-reporters --out reports/plugin
cat reports/plugin/reporter-@example-attempts.txt`,
    code("text", "attempt document offline default pass fresh"),
    h("events", "Write your own handler"),
    p('Handle <code>runStarted</code>, each <code>testCompleted</code> and <code>runCompleted</code> in order. Return a string or nothing, synchronously or in a promise. Each package receives a serialized copy after evaluation and has five seconds and 4 MiB of output. Failures produce a warning and omit the file.'),
    p('Node permissions cannot guarantee network isolation. The Action uses built-in reporters only. The trusted workflow rejects npm reporters. See <a href="@node-api">Node.js API</a> and the ' + source("docs/suite-reporters.md", "reporter contract") + '.'))
];
