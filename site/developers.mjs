import { projectGuide, release, setup } from "./project.mjs";
import { readFileSync } from "node:fs";

const comparison = readFileSync(
  new URL("../examples/concept/tests/benefit.json", import.meta.url),
  "utf8",
).trim();

export function developers(code) {
  return `<article class="manual">
  <p class="eyebrow">Release candidate ${release.version} · Project format 1</p>
  <h1>Test a skill</h1>
  <nav aria-label="Guide"><a href="#setup">Setup</a><a href="#projects">Projects and API</a><a href="#cases">Cases</a><a href="#live">Live sessions</a></nav>
  <section id="setup">
    <h2>Install the CLI</h2>
    <p>Use Node.js 22.11.0 or later, npm and Bash. The <code>latest</code> tag installs ${release.stable}, which has different commands. This guide pins the candidate in a temporary directory.</p>
    ${code(setup, "Copy installation and demo setup")}
    <p>Check that the command prints <code>${release.version}</code>. To try the current candidate instead, replace the package name and version with <code>${release.name}@${release.distTag}</code>. This tag can move.</p>
    <p>Keep this shell open. The function points to your local installation. Use <code>unset -f basset</code> when finished. Save any reports you want to keep outside the temporary directory.</p>
    <h3>Moving from ${release.stable}</h3>
    <p>Keep your earlier suite and results separate. Project format 1 uses a manifest and one file per test. Rewrite the cases you still need. Older catalogs, results and snapshots cannot be imported.</p>
  </section>
  <section id="projects"><h2>Projects and API</h2>${projectGuide(code)}</section>
  <section id="cases"><h2>Choose what to check</h2>
    <p>The starter skill writes return slips for workshop tools. Its six case files live under <code>tests/</code>. Register each file in <code>basset.json</code> and declare the paths it relies on in <code>dependsOn</code>.</p>
    <dl>
      <dt>Required files · <code>files</code></dt><dd>A missing required file fails a structure check. A missing declared dependency makes the definition invalid.</dd>
      <dt>Skill access · <code>selection</code> and <code>door</code></dt><dd>Compare a matching request with an unrelated task. Incomplete access tracking cannot establish that the agent left a skill alone.</dd>
      <dt>Answer · <code>deadline</code></dt><dd>The <code>slip</code> rule checks the completed answer after trimming outer whitespace. A second rule compares the workspace before and after the task.</dd>
      <dt>Conversation · <code>correction</code></dt><dd>Use one session for three turns. Replacing a named rule updates it. Dropping it stops further checks. Every other rule stays active.</dd>
      <dt>Comparison · <code>benefit</code></dt><dd>Measure the same objective rule with and without the skill. Alternate the first condition across an even number of pairs, starting at two.</dd>
    </dl>
    ${code(comparison, "Copy comparison case")}
    <p>The linked <code>deadline</code> case runs once per profile in addition to the pairs. Repeating one task cannot establish a general advantage.</p>
    <h3>Refresh a plan</h3>
    ${code("basset watch --id correction --profile astra --once", "Copy one plan refresh")}
    <p>Omit <code>--once</code> to refresh as files change. In a Git project, use <code>--changed-from REF</code> for a specific revision. If comparison is unavailable Basset can expand the selection.</p>
  </section>
  <section id="live"><h2>Before going live</h2>
    <p>Inspect every prompt, skill and dependency. Isolated live sessions can send material to a provider and use paid quota. Read <code>docs/live/README.md</code> and <code>docs/projects.md</code> inside <code>$tools/node_modules/@losoft/basset</code> before allowing a login. The built-in adapters require Linux x64, Bubblewrap and prlimit.</p>
    <p>Check the profile, model, effort and budget first. An active turn can exceed a token target. The strict unknown-cost policy blocks starts without an enforceable limit.</p>
    <p><a href="../reports/index.html">Read and export a result →</a></p>
  </section></article>`;
}
