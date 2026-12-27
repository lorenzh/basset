import { readFileSync } from "node:fs";

export const release = JSON.parse(readFileSync(new URL("./release.json", import.meta.url), "utf8"));
export const setup = `tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund --save-exact ${release.name}@${release.version}
basset() { "$tools/node_modules/.bin/basset" "$@"; }
basset --version
mkdir "$tools/demo"
cd "$tools/demo"`;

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

export function projectGuide(code) {
  return `<h3>Create the sample project</h3>
    <p>Setup left you in the empty <code>demo</code> folder. Stay there for all of these commands. The first one creates nine files, the second one shows what a complete run would take.</p>
    ${code(projectCommands.init, "Copy project initialization")}
    ${code(projectCommands.plan, "Copy full dry run")}
    <p>The plan lists 40 sessions with 44 messages for two agents. Nothing has started yet. Basset doesn’t know the price, so it doesn’t guess one.</p>
    <h3>Check the files and open the report</h3>
    ${code(projectCommands.check, "Copy structure check")}
    ${code(projectCommands.view, "Copy offline report export")}
    <p>Open <code>reports/view/report.html</code> in your browser. This run only looks at the files: are they all there, and is the description of the skill valid? Everything that needs an agent is marked <code>skipped</code>.</p>
    <p>Use a new <code>--out</code> folder for every report. Basset doesn’t overwrite files.</p>
    <h3>Do the same in JavaScript</h3>
    <p>Save this as <code>check.mjs</code> in the demo folder and run <code>node check.mjs</code>. If you run it twice, change the output folder first.</p>
    ${code(projectScript, "Copy the project API example")}
    <p>Give <code>run</code> the plan as it is. <code>summarizePlan</code> is only for showing it, and it leaves out the prompts and your local path. To start agents from JavaScript, you need a live plan and an executor with the same three permissions as in the terminal.</p>
    <h3>Which report for what?</h3>
    <dl>
      <div><dt>Console and HTML</dt><dd>For reading. In the HTML page you can filter by case, agent and message.</dd></div>
      <div><dt>JSON</dt><dd>Keep <code>result.json</code>. You can make the other reports from it later.</dd></div>
      <div><dt>JUnit</dt><dd><code>junit.xml</code> shows each check in your CI.</dd></div>
      <div><dt>NDJSON</dt><dd>Everything that happened, in order, in <code>events.ndjson</code>. You only get it during the run.</dd></div>
    </dl>
    <p>In the script above JSON is required. If it can’t be written, the script ends with exit code 2. <a href="../reports/index.html#gate">All exit codes</a></p>
    <h3>What the package contains</h3>
    <dl>
      <div><dt><code>@losoft/basset</code></dt><dd>Plan, run, load a result and export reports.</dd></div>
      <div><dt><code>@losoft/basset/live</code></dt><dd>Start real agents in an isolated session.</dd></div>
      <div><dt><code>@losoft/basset/ci</code></dt><dd>Put the results of several CI jobs together.</dd></div>
      <div><dt><code>@losoft/basset/review</code></dt><dd>Let a model review an answer. This is experimental.</dd></div>
    </dl>
    <p>The JSON schemas are <code>@losoft/basset/schema/config.schema.json</code>, <code>@losoft/basset/schema/case.schema.json</code> and <code>@losoft/basset/schema/result.schema.json</code>.</p>`;
}

// These forecasts belong to the six checked-in cases. test-docs runs each
// command against a fresh starter project and checks counts and selected IDs.
export const forecasts = [
  {
    label: "Everything",
    command: projectCommands.plan,
    sessions: 40,
    turns: 44,
    cases: ["files", "selection", "door", "deadline", "correction", "benefit"],
    description:
      "All six cases with two agents. Most of it is the comparison: eight times with and eight times without the skill, for each agent.",
  },
  {
    label: "One conversation",
    command: "basset run --id correction --profile astra --dry-run",
    sessions: 1,
    turns: 3,
    cases: ["files", "correction"],
    description:
      "Somebody asks for a slip, then changes the tool, then cancels. That’s three messages in one conversation with Codex.",
  },
  {
    label: "With and without the skill",
    command: "basset run --id benefit --profile opus --dry-run",
    sessions: 17,
    turns: 17,
    cases: ["files", "deadline", "benefit"],
    description:
      "Claude gets the same task eight times with the skill and eight times without it. One more session checks the task itself.",
  },
  {
    label: "Only the files",
    command: "basset run --id files --dry-run",
    sessions: 0,
    turns: 0,
    cases: ["files"],
    description:
      "Are the skill and the list it needs in place? No agent has to start for that.",
  },
];
