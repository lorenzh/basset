// The site and its offline checks use the same commands and the same API example.
export const projectCommands = {
  init: "basset init",
  plan: "basset run --full --dry-run",
  check: "basset run --full --reporter json --out reports/current",
  view: "basset report reports/current/result.json --reporter html --out reports/view",
};

export const projectScript = `import { plan, summarizePlan, run, exportReports } from "@losoft/basset";

const job = await plan({ root: process.cwd(), scope: "full" });
console.log(summarizePlan(job));

const work = await run(job);
const events = [];
for await (const event of work.events) events.push(event);
const result = await work.result;

const reports = await exportReports(result, {
  formats: ["console", "json", "ndjson"],
  required: ["json"],
  out: "reports/api",
  events,
});
if (reports.console) process.stdout.write(reports.console);
for (const message of reports.errors) console.error(message);
process.exitCode = reports.requiredFailed ? 2 : result.exit;`;

function example(source) {
  const text = source.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<div class="snippet"><pre><code>${text}</code></pre></div>`;
}

export function projectGuide(code = example) {
  return `<p><strong>Development only.</strong> Use Node.js 22.11.0 or later. Check that <code>basset</code> points to the development build before following these steps. The published CLI has a different command set.</p>
    <h3>Create a project and preview its cost</h3>
    <p>Start in an empty directory. The starter project lists six tests in <code>basset.json</code>. Stay in that directory for all four commands.</p>
    ${code(projectCommands.init, "Copy project initialization")}
    ${code(projectCommands.plan, "Copy full dry run")}
    <p>The full plan forecasts 40 sessions and 44 turns across two profiles. The preview starts no sessions. Unknown prices stay unknown.</p>
    <h3>Check project files and read the report</h3>
    ${code(projectCommands.check, "Copy structure check")}
    ${code(projectCommands.view, "Copy offline report export")}
    <p>Open <code>reports/view/report.html</code> offline. The check validates files, skill metadata and references. Live cases are skipped. The export reads the saved result and starts no sessions.</p>
    <p>Choose a fresh <code>--out</code> directory for each report. Existing files are preserved. Review reasons, evidence and rework notes for private information before sharing.</p>
    <h3>Run the same check in JavaScript</h3>
    <p>Make the development package available as a local dependency. Save this example as <code>check.mjs</code> in the project root and run <code>node check.mjs</code>.</p>
    ${code(projectScript, "Copy the project API example")}
    <p>Keep the original plan for <code>run</code>. Use <code>summarizePlan</code> for display. It omits prompts and the local root. A live run requires an explicit live plan and an authorized executor.</p>
    <h3>Choose reports and interpret the gate</h3>
    <dl>
      <div><dt>Console and HTML</dt><dd>Read the findings in a terminal or filter the offline page by case, profile and turn.</dd></div>
      <div><dt>JSON and JUnit</dt><dd>Keep <code>result.json</code> for re-export. Use <code>junit.xml</code> for individual checks in CI.</dd></div>
      <div><dt>NDJSON</dt><dd>Write the events from this run to <code>events.ndjson</code>. A saved result alone cannot reconstruct the stream.</dd></div>
      <div><dt>Required reports</dt><dd>In the example, JSON must succeed. A required reporter failure sets the process exit code to 2 and preserves the original gate in <code>result.exit</code>.</dd></div>
    </dl>
    <p>Gate codes in priority order are <strong>2</strong> for technical or configuration failure, <strong>4</strong> for a policy or budget block, <strong>1</strong> for a violated required rule and <strong>3</strong> for missing or inconsistent required evidence. <strong>0</strong> means planning succeeded or all required checks in scope passed.</p>
    <h3>Package entry points</h3>
    <dl>
      <div><dt><code>@losoft/basset</code></dt><dd>Plan, run, load results and export reports through the public API.</dd></div>
      <div><dt><code>@losoft/basset/live</code></dt><dd>Create an executor for authorized, isolated sessions.</dd></div>
      <div><dt><code>@losoft/basset/review</code></dt><dd>Run a separate experimental review with calibrated criteria.</dd></div>
    </dl>
    <p>Version 1 schemas are available at <code>@losoft/basset/schema/config.schema.json</code>, <code>@losoft/basset/schema/case.schema.json</code> and <code>@losoft/basset/schema/result.schema.json</code>.</p>`;
}
