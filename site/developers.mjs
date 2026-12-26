import { projectGuide } from "./project.mjs";
import { readFileSync } from "node:fs";

const comparison = readFileSync(
  new URL("../examples/concept/tests/mehrwert.json", import.meta.url),
  "utf8",
).trim();

export function developers(code) {
  return `<article class="manual">
  <p class="eyebrow">Development checkout · Project format 1</p>
  <h1>Test a skill</h1>
  <nav aria-label="Guide"><a href="#setup">Setup</a><a href="#projects">Projects and API</a><a href="#cases">Cases</a><a href="#live">Live sessions</a></nav>
  <section id="setup">
    <h2>Build the CLI</h2>
    <p>Use Node.js 22.11.0 or later and npm. The npm release numbered 0.8.0 has different commands. Start in the root of this development checkout in Bash.</p>
    ${code('npm ci --ignore-scripts\nnpm run build\nentry="$PWD/dist/cli.js"\nbasset() { node "$entry" "$@"; }\nbasset --help', "Copy build instructions")}
    <p>The shell function points at the local build. Leave the shell open and move into a new, empty directory. Keep any earlier project and its reports separate.</p>
  </section>
  <section id="projects"><h2>Projects and API</h2>${projectGuide(code)}</section>
  <section id="cases"><h2>Choose what to check</h2>
    <p>The German starter skill writes return slips for workshop tools. Its six case files live under <code>tests/</code>. Register each file in <code>basset.json</code> and declare the paths it relies on in <code>dependsOn</code>.</p>
    <dl>
      <dt>Files · dateien</dt><dd>A missing required file fails a structure check. A missing declared dependency makes the definition invalid.</dd>
      <dt>Selection · auswahl and tuer</dt><dd>Compare a matching request with an unrelated task. Incomplete access tracking cannot establish that the agent left a skill alone.</dd>
      <dt>Answer · frist</dt><dd>The <code>zettel</code> rule checks the completed answer after trimming outer whitespace. A second rule compares the workspace before and after the task.</dd>
      <dt>Conversation · korrektur</dt><dd>Use one session for three turns. Replacing a named rule updates it. Dropping it stops further checks. Every other rule stays active.</dd>
      <dt>Comparison · mehrwert</dt><dd>Measure the same objective rule with and without the skill. Alternate the first condition across an even number of pairs, starting at two.</dd>
    </dl>
    ${code(comparison, "Copy comparison case")}
    <p>The linked <code>frist</code> case runs once per profile in addition to the pairs. Repeating one task cannot establish a general advantage.</p>
    <h3>Refresh a plan</h3>
    ${code("basset watch --id korrektur --profile astra --once", "Copy one plan refresh")}
    <p>Omit <code>--once</code> to refresh as files change. In a Git project, use <code>--changed-from REF</code> for a specific revision. If comparison is unavailable Basset can expand the selection.</p>
  </section>
  <section id="live"><h2>Before going live</h2>
    <p>Inspect every prompt, skill and dependency. Isolated live sessions can send material to a provider and use paid quota. Read <code>docs/live/README.md</code> and <code>docs/projects.md</code> in your checkout before allowing a login. The built-in adapters require a supported Linux environment.</p>
    <p>Check the profile, model, effort and budget first. An active turn can exceed a token target. The strict unknown-cost policy blocks starts without an enforceable limit.</p>
    <p><a href="../reports/index.html">Read and export a result →</a></p>
  </section></article>`;
}
