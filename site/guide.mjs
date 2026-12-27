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
