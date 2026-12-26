import { projectCommands, release } from "./project.mjs";

export function reports(code) {
  return `<article class="manual">
  <p class="eyebrow">Release candidate ${release.version} · Offline reports</p><h1>Read a result</h1>
  <p>The six starter cases separate what Basset can check on disk from what requires an agent. Start in your <a href="../docs/index.html#setup">new project</a> after <code>basset init</code>. If you already ran these commands in the developer guide, open the existing files.</p>
  <section id="reports"><h2>Save the evidence</h2>
  ${code(projectCommands.check, "Copy structure check")}
  <p>Open <code>reports/current/result.json</code>. Find the <code>files</code> case in <code>rows</code>. If the required files are present, this structure row has status <code>pass</code>. The five other cases are <code>skipped</code>. No agent answered a prompt.</p>
  ${code(projectCommands.view, "Copy HTML export")}
  <p>Open <code>reports/view/report.html</code>. Filter by case to inspect one row, then reset the filters. Live results can also be narrowed by profile and turn.</p>
  </section>
  <section id="gate"><h2>Decide what needs attention</h2>
  <p>Check <code>required</code> before relying on the gate. A failed optional finding can appear in the report while the gate is still green. A technical interruption can be resolved by a documented replacement.</p>
  <dl>
    <dt>2 · Technical failure</dt><dd>Fix the input, interrupted session or required reporter first.</dd>
    <dt>4 · Blocked by policy</dt><dd>Check permissions and budget before considering another run.</dd>
    <dt>1 · Required check failed</dt><dd>Read the failing rule and its evidence. Repeat the check after fixing the cause.</dd>
    <dt>3 · Insufficient evidence</dt><dd>Look for missing observations or inconsistent outcomes across attempts.</dd>
    <dt>0 · Passed in scope</dt><dd>A successful structure check covers files alone. A successful preview covers the plan.</dd>
  </dl>
  <p>These codes appear in priority order. To read the original gate in your shell, use the saved result.</p>
  ${code("basset report reports/current/result.json --gate", "Copy saved gate command")}
  <p>A successful re-export without <code>--gate</code> returns 0 even if a test failed. A required reporter failure exits with 2.</p></section>
  <section id="sharing"><h2>Keep a useful record</h2>
  <p>Keep the original JSON for future exports. Use JUnit for individual checks in CI. Capture NDJSON events during the run, because a result alone cannot reconstruct the event stream.</p>
  <p>Read reasons, evidence and rework notes before sharing files. Exported text can include private material. Choose a new output directory to avoid collisions.</p>
  <a href="../docs/index.html#projects">Export from JavaScript →</a></section></article>`;
}
