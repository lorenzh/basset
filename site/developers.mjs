import { readFileSync } from "node:fs";
import { projectGuide, release, setup } from "./project.mjs";

const comparison = readFileSync(
  new URL("../examples/concept/tests/benefit.json", import.meta.url),
  "utf8",
).trim();
const files = "https://github.com/lorenzh/basset/blob/main/";

const chapters = [
  ["setup", "Install it"],
  ["projects", "Your first project"],
  ["cases", "What you can check"],
  ["live", "Start real agents"],
];

export function developers(code) {
  const texts = {
    setup: `<p>You need Node.js 22.11 or newer, npm and Bash. This puts Basset into a temporary folder, so your other projects stay as they are.</p>
    ${code(setup, "Copy installation and demo setup")}
    <p>It should print <code>${release.version}</code>. Keep the terminal open, because the <code>basset</code> command only exists there. If you want to keep a report, save it somewhere else.</p>
    <p>This is a release candidate. <code>${release.name}@${release.distTag}</code> gives you the newest one. If you install without a version, you get ${release.stable}, and that has other commands.</p>
    <h3>You already use ${release.stable}?</h3>
    <p>Your old cases and results don’t work with the new version. Start a new project next to the old one and rewrite the cases you still need. <a href="${files}docs/guide.md">How to move</a></p>`,
    projects: projectGuide(code),
    cases: `<p>The sample skill writes return slips for a workshop that lends tools. It comes with six cases, one file each in <code>tests/</code>.</p>
    <p>For your own skill, put it in <code>skills/</code>, write a case and add the file to <code>basset.json</code>. In <code>dependsOn</code> you list the files the skill needs.</p>
    <dl>
      <div><dt>Are the files there? <code>files</code></dt><dd>Fails if a file is missing. This is the only one that doesn’t need an agent.</dd></div>
      <div><dt>Does it open the skill? <code>selection</code>, <code>door</code></dt><dd>One request fits the skill, the other one doesn’t. If Basset can’t see everything the agent opened, it says <code>unclear</code>.</dd></div>
      <div><dt>Is the answer right? <code>deadline</code></dt><dd>Compares the answer with the text you expect. A second check makes sure that no file has changed.</dd></div>
      <div><dt>Does it follow a conversation? <code>correction</code></dt><dd>Three messages in one session. Every message can change a check or drop it. The others stay.</dd></div>
      <div><dt>Does the skill help? <code>benefit</code></dt><dd>The same task with and without the skill, in pairs. The number of pairs has to be even. This is experimental.</dd></div>
    </dl>
    <h3>A comparison with and without the skill</h3>
    ${code(comparison, "Copy comparison case")}
    <p><code>subject</code> is the case it repeats, here <code>deadline</code>. That one also runs once by itself. It’s still only one task, so the result doesn’t tell you if the skill helps in general.</p>
    <h3>See the plan while you write</h3>
    ${code("basset watch --id correction --profile astra --once", "Copy one plan refresh")}
    <p>Leave out <code>--once</code> and the plan updates whenever you save a file. In a Git project, <code>--changed-from REF</code> only plans what has changed since that commit. If Basset can’t work that out, it may plan everything.</p>`,
    live: `<p><strong>This can cost money.</strong> Your prompts and the skill go to the provider of the agent, through your own login. Read them first, and look at the plan.</p>
    <p>Basset doesn’t start an agent by accident. You have to add three flags:</p>
    <dl>
      <div><dt><code>--live</code></dt><dd>Start real agents.</dd></div>
      <div><dt><code>--trusted</code></dt><dd>You’ve read the project and trust it.</dd></div>
      <div><dt><code>--use-login</code></dt><dd>The agent may use your login.</dd></div>
    </dl>
    <p>It works on Linux x64 with Bubblewrap and prlimit, for Claude and Codex. It refuses to run as root or in CI. You can set a limit for tokens, but an answer that’s already running can go over it.</p>
    <p>Start with one case and one agent. <a href="${files}docs/projects.md#run-a-live-session">The first live session, step by step</a></p>
    <p><a href="../reports/index.html">How to read the result</a></p>`,
  };
  return `<div class="p-wrap manual"><aside><nav class="topics" aria-label="On this page">${chapters.map(([id, title]) => `<a href="#${id}">${title}</a>`).join("")}</nav></aside>
  <article class="text"><h1>Test your first skill</h1>
  ${chapters.map(([id, title]) => `<section id="${id}" class="section"><h2>${title}</h2>${texts[id]}</section>`).join("\n  ")}</article></div>`;
}
