import { projectCommands } from "./project.mjs";

export function reports(code) {
  return `<div class="p-wrap manual"><aside><nav class="topics" aria-label="On this page"><a href="#reports">Open a report</a><a href="#gate">Did it pass?</a><a href="#sharing">Keep and share it</a></nav></aside>
  <article class="text"><h1>Read a report</h1>
  <section id="reports" class="section"><h2>Open a report</h2>
  <p>You need the <a href="../docs/index.html#projects">sample project</a>. If you’ve already run these commands there, just open the files.</p>
  ${code(projectCommands.check, "Copy structure check")}
  ${code(projectCommands.view, "Copy HTML export")}
  <p>Open <code>reports/view/report.html</code>. The case <code>files</code> says <code>pass</code>, because all files are there. The other five say <code>skipped</code>. They need an agent, and none has started.</p>
  <dl>
    <div><dt><code>pass</code></dt><dd>The check was fine. It only covers what you wrote down.</dd></div>
    <div><dt><code>fail</code></dt><dd>The check found something else than you expected. Read the reason next to it.</dd></div>
    <div><dt><code>unclear</code></dt><dd>Basset couldn’t see enough to decide.</dd></div>
    <div><dt><code>blocked</code></dt><dd>The session couldn’t start or had to stop, for example because of a limit.</dd></div>
    <div><dt><code>skipped</code></dt><dd>Not tested in this run.</dd></div>
  </dl>
  </section>
  <section class="section"><h2>Read a paired comparison</h2>
  <p>For a live comparison, match the <code>skill-</code> and <code>vanilla-</code> findings by case, profile, attempt and rule. If both pass every pair, the rule has no room to show a higher pass rate. A difference on an exact text check can reflect formatting alone.</p>
  <p>Look for <code>access-native</code> or <code>access-content</code> in the skill session’s evidence. Without a confirmed signal, access remains unknown. Even a confirmed read leaves open whether the model followed the instructions.</p></section>
  <section class="section"><h2>Try a JSON suite</h2>
  <p>RC2 adds four JSON modules. Structure inspects the skill, Activation grades recorded loads and non-loads, Behavior checks one request and Scenario follows a changing request. The earlier project commands remain available.</p>
  <p>In an empty directory, run <code>basset init --suite</code> and <code>basset run --dry-run</code> using RC2. The examples below use a built source checkout. Compare named versions or a stack with an empty skill list. Read the session estimate and set limits for measurements and missing evidence before spending model quota.</p>
  <p>To discover tests, omit <code>tests</code> and <code>include</code> from your suite. Basset finds <code>*.test.json</code> and <code>*.spec.json</code> directly under <code>evals/</code> and in its subdirectories. Try <code>node dist/cli.js run --root examples/discovery</code>. Use <code>include</code> and <code>exclude</code> to customize the search.</p>
  <p>Use <code>roles.subject</code> for one developer and <code>skillsFrom</code> for a reviewed skill folder. Plan a single variant with <code>node dist/cli.js run --root examples/practice --variant b --dry-run</code>. See <code>docs/practice.md</code> for a consent-based layout change in a disposable local exercise.</p>
  <p>For a local exercise, save completed milestones privately. Inspect and copy a stage with <code>materialize-project</code>. Approve the final sources separately with <code>review-project</code>. See <code>docs/project-export.md</code> for the file checks and review limits.</p>
  <p>Use one or several reporters. Console, HTML, JSON, JUnit, NDJSON and GitHub read the same decision. The guide in <code>docs/suite-reporters.md</code> also covers the versioned npm interface.</p></section>
  <section id="gate" class="section"><h2>Did it pass?</h2>
  <p>For a script or your CI, the exit code says it. Only required cases count, so a run can end with 0 even though an optional case failed.</p>
  <dl>
    <div><dt>0</dt><dd>Everything required is fine. Without agents, that’s only the files.</dd></div>
    <div><dt>1</dt><dd>A required check failed. Fix the cause and run it again.</dd></div>
    <div><dt>2</dt><dd>Something broke: wrong input, a session that stopped or a report that couldn’t be written.</dd></div>
    <div><dt>3</dt><dd>Not enough evidence, or the result changed from one try to the next.</dd></div>
    <div><dt>4</dt><dd>A permission or the budget blocked it.</dd></div>
  </dl>
  <p>If several apply, 2 comes first, then 4, 1 and 3. This gives you the code of a saved result:</p>
  ${code("basset report reports/current/result.json --gate", "Copy saved gate command")}
  <p>Don’t forget <code>--gate</code>. Without it you get 0 as soon as the report is written, even if a check failed.</p></section>
  <section id="sharing" class="section"><h2>Keep and share it</h2>
  <p>Keep <code>result.json</code>. You can make an HTML or JUnit report from it later. Only the NDJSON file has to be written during the run.</p>
  <p>Read a report before you share it. The reasons and the evidence can contain private text.</p>
  <p><a href="../docs/index.html#projects">Make reports from JavaScript</a></p></section></article></div>`;
}
