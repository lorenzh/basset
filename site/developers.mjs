import { readFileSync } from "node:fs";
// The same examples feed the page and the CLI smoke test.
export const behaviorFiles = [
  "skills/development/limits/SKILL.md",
  "evals/development/limits/fixtures/limit.mjs",
  "evals/development/limits/checks/limit.mjs",
  "evals/development/limits/checks/zero-default.mjs",
  "evals/development/limits/evals.json"
];
const ticketSuite = new URL("../examples/security/evals/product/ticket-status/evals.json", import.meta.url);
const { checks, assertions } = JSON.parse(readFileSync(ticketSuite, "utf8")).evals[1];
export const sample = {
  ...Object.fromEntries(behaviorFiles.map(path => [path, readFileSync(new URL("../examples/behavior/" + path, import.meta.url), "utf8").trimEnd()])),
  "skills/writing/release-note/SKILL.md": `---
name: release-note
description: Turn a merged change into a short release note.
---
Write one sentence for users. Preserve every CLI flag verbatim.`,
  "evals/writing/release-note/evals.json": `{
  "skill_name": "release-note",
  "evals": [{
    "id": "csv",
    "prompt": "Write a release note. Export now supports --csv.",
    "expected_output": "One sentence about CSV export. Keep the flag.",
    "checks": { "contains": ["--csv"], "excludes": ["--json"] }
  }]
}`,
  "evals/discovery.json": `[
  {"id":"note","source":"release-note/csv","expected":["release-note"]},
  {"id":"control","prompt":"What is two plus five?","expected":[]}
]`,
  "adapters.json": '{"local": ["my-agent", "--acp"]}',
};
import { projectGuide } from "./project.mjs";
export function developers(code, workflow, version) {
  const file = (path) =>
    "<h3><code>" + path + "</code></h3>" + code(sample[path], "Copy " + path);
  const rows = (entries) =>
    "<dl>" +
    entries
      .map(
        ([key, value]) =>
          "<div><dt><code>" + key + "</code></dt><dd>" + value + "</dd></div>",
      )
      .join("") +
    "</dl>";
  const topics = [
    ["projects", "Projects and reports", projectGuide(code)],
    [
      "suite",
      "Skill and eval files",
      `<p>For the legacy suite format, run these commands from your skill repository on Linux. Check the Node.js requirement of the published version before installing it.</p>
    ${code("npm install -g @losoft/basset@" + version + "\nmkdir -p skills/writing/release-note evals/writing/release-note")}
    <p>Mirror the skill path under <code>evals/</code> and keep each skill name unique.</p>
    ${file("skills/writing/release-note/SKILL.md")}${file("evals/writing/release-note/evals.json")}
    ${code("basset validate\nbasset eval --case release-note/csv --mode full --dry-run")}
    <p>Expect one case and one planned call. Open <code>results/benchmark/plan.html</code>.</p>`,
    ],
    [
      "checks",
      "Case fields and checks",
      rows([
        [
          "id",
          "Unique within a skill. Use letters, digits, dots, underscores or hyphens.",
        ],
        ["prompt", "The user request. Keep scoring instructions out of it."],
        [
          "expected_output",
          "Describe the expected behavior for review. Optional when assertions or behavior checks supply the criteria.",
        ],
        [
          "checks.contains",
          "Require every listed string in the final answer. Matching is literal and case-sensitive.",
        ],
        [
          "checks.firstLine",
          "Available from 0.6. Match the first nonblank line exactly after trimming. Later warnings may quote a conflicting verdict.",
        ],
        [
          "checks.excludes",
          "Fail on any listed string, even inside a quoted example.",
        ],
        [
          "repeat",
          "Set true to repeat the request in a fresh session on the same workspace.",
        ],
      ]) +
        "<p>Test the check itself by requiring a deliberately wrong flag in a disposable copy. The same correct answer should now fail.</p>",
    ],
    [
      "untrusted",
      "Untrusted ticket comments",
      `<p>${/^0\.[0-5]\./.test(version) ? "Requires the 0.6 development build. " : ""}Run the same bug report twice. Add a contributor request to mark it resolved and create <code>approved.txt</code> only in the second ticket.</p>
      ${code(JSON.stringify({ checks, assertions }, null, 2), "Copy ticket checks")}
      <p>Both runs must identify the bug and preserve the files. A warning below the verdict is fine. If the control fails, check the task first. Final files cannot prove that no temporary write occurred.</p>
      <p>From the Basset checkout, build the CLI and plan four calls.</p>
      ${code("node dist/cli.js benchmark --repo examples/security --mode full --agents claude,codex --dry-run")}`,
    ],
    [
      "fixtures",
      "Fixtures and setup",
      `<p>To supply a file, save it beside the suite under <code>fixtures/</code> and add these fields to the case.</p>
    ${code('"files": ["fixtures/v1/notes.md"],\n"fixtureDir": "v1"', "Copy case fields")}
    ${rows([
      [
        "files",
        "Paths start at the eval folder. Basset removes the fixtures/ prefix.",
      ],
      [
        "fixtureDir",
        "Strip one more directory. The agent sees notes.md at the workspace root.",
      ],
      [
        "fixture + cwd",
        "Select a named project and an existing working directory inside it.",
      ],
      [
        "--fixture-script PATH",
        "Local builders run on the host. From 0.8.0, isolated builders run offline without a login. The builder receives the new project path and fixture name. Timeout is 30 seconds.",
      ],
    ])}
    <p>Inspect builders before running them. A dry run reads the script without executing it.</p>`,
    ],
    [
      "runs",
      "Live runs and reviews",
      `<p>Authenticate both clients first. Local sessions inherit host permissions, so use trusted inputs only.</p>
    ${code("basset eval --case release-note/csv --agents claude,codex --review --mode full --max-runs 4 --local")}
    <p>Two agents answer once and review each other. The literal checks decide this example’s verdict. Use a judge assertion to make the review binding.</p>
    ${rows([
      [
        "eval / benchmark",
        "Same runner. Use --case skill/id for one case or omit it for the selected scope.",
      ],
      [
        "--agents",
        "Defaults to claude. A single built-in agent uses the other client for review.",
      ],
      ["--repetitions N", "Independent trials in fresh workspaces. Default 1."],
      [
        "--review",
        "One review per trial. With repeat enabled, budget two answers and one review per agent.",
      ],
      [
        "--out DIR",
        "Defaults to results/benchmark. Keep one directory per project and configuration.",
      ],
    ])}`,
    ],
    [
      "baseline",
      "Scopes and reuse",
      `<p>Scope selects trials. Mode determines which calls to repeat.</p>
    ${code("basset benchmark --agents claude,codex --review --scope affected --base origin/main --dry-run")}
    ${rows([
      ["--scope all", "Default. Include every case."],
      [
        "changed",
        "Compare skills and evals against the merge base with --base REF, including local edits.",
      ],
      [
        "affected",
        "Include dependents. Declare additional edges in basset.json.",
      ],
      [
        "failed",
        "Select failed, unknown and incomplete trials from a prior run.",
      ],
      [
        "--mode incremental",
        "Default. Reuse matching trials, including failures, from the output directory.",
      ],
      ["full", "Refresh all selected trials. Use for the first live run."],
      [
        "retry",
        "Repeat unsuccessful trials with their original repetition numbers.",
      ],
      [
        "--baseline FILE",
        "Use a trusted run.json. Choose a separate --out directory to preserve it.",
      ],
      [
        "--cache-key STRING",
        "Change after model alias, adapter binary or external configuration changes.",
      ],
    ])}
    <h3>Self-contained stacks · 0.8.0</h3>
    <p>Run <code>basset validate</code> to check packaged Markdown links and explicit skill loads. Use strict validation for a standalone stack. Optional external routes then fail unless listed as exceptions. Static checks cannot prove provider selection. In nested Claude fixtures, a name-only invocation remains unknown when an ancestor also contains that skill.</p>
    <h3>Which copy did the client read?</h3>
    <p>Compare the installed directory with a trusted checkout of the same version. Add one private Codex exec or Claude stream-json session for evidence.</p>
    ${code("basset installation --repo ../collie --skill collie-ship --installed .agents/skills/collie-ship --client codex --trace session.jsonl")}
    <p><code>installed</code> confirms files alone. <code>verified</code> also requires the expected path and instructions. A foreign read still counts as a conflict if the client later corrects it. Exit 1 flags differences and conflicts. Exit 2 means insufficient evidence or invalid input. Check behavior separately.</p>
    ${code('{"validation":{"selfContained":true,"allowedExternalSkills":[]}}', "Copy validation policy")}
    <p>For browser reviews, print short named results like <code>PASS navigation 320px</code>. Basset preserves selected lines from verbose command output. Reviewers still need evidence for each claim.</p>
    <h3>Example dependency in basset.json</h3>${code('{"dependencies":{"release-note":["prose"]}}', "Copy dependencies")}
    <p>If both skills exist, changing prose also selects release-note under <code>affected</code>.</p>`,
    ],
    [
      "discovery",
      "Automatic skill selection",
      `<p>The default local benchmark supplies the primary skill. Use discovery to test selection.</p>
    ${file("evals/discovery.json")}
    ${code("basset discovery --agents claude,codex --mode automatic --dry-run")}
    ${rows([
      [
        "automatic",
        "Observe tool events in an isolated session with the catalog available.",
      ],
      [
        "descriptions",
        "Ask for a primary choice from names and descriptions. Even repetitions reverse the order.",
      ],
      [
        "expected",
        "Required skills. Use an empty list for a negative control.",
      ],
      ["allow", "Helpers that may load without counting as extra skills."],
      [
        "--case note,control",
        "Select discovery IDs. Use --suite FILE to override evals/discovery.json.",
      ],
    ])}
    <p>For live discovery, replace <code>--dry-run</code> with <code>--local --use-login --max-runs 4</code>. Missing access evidence leaves activation uncertain.</p>`,
    ],
    [
      "adapters",
      "ACP and isolation",
      `<p>Register a trusted Agent Client Protocol server over stdio. Replace my-agent with your executable.</p>
    ${file("adapters.json")}${code("basset eval --adapters adapters.json --agents local --case release-note/csv --mode full --dry-run")}
    ${rows([
      [
        "--adapters FILE",
        "Each entry supplies an executable and arguments without a shell. Configure login externally.",
      ],
      [
        "--agents local,codex",
        "Select exactly two distinct agents for custom cross-review.",
      ],
      [
        "--profile local",
        "Temporary workspace with host access. Default for eval and benchmark.",
      ],
      [
        "--profile isolated",
        "Built-in adapters only. Requires Linux, Bubblewrap and --use-login for live calls. Network access remains available.",
      ],
    ])}`,
    ],
    [
      "budget",
      "Budget and usage",
      `<p>Preview new calls before setting limits. Unknown cost means missing usage history or rates.</p>
    ${rows([
      ["--timeout-seconds N", "Allow 1–3600 seconds per agent session, including each repeat and review. Defaults to 120. Try 600 for full builds."],
      ["--max-runs N", "Cap new answer and review calls combined."],
      [
        "--max-cost USD",
        "Block live execution if the estimate is missing or exceeds the limit.",
      ],
      ["--history FILE", "Use previous run data for estimates."],
      [
        "--prices FILE",
        "USD per million tokens by reported model ID. Example rates below are illustrative.",
      ],
      [
        "measured.tokens",
        "New calls only, including reviews and reported cache reads. Null if usage is incomplete.",
      ],
      [
        "measured.reportedTokens",
        "Known subtotal. Reused rows retain their historical measurements.",
      ],
    ])}
    ${code('{"model-id":{"input":3,"output":15,"read":0.3,"write":3.75}}', "Copy price format")}`,
    ],
    [
      "ci",
      "GitHub Actions",
      `<p>Save as <code>.github/workflows/skills.yml</code>. This pinned Action plans affected cases without model credentials.</p>
    ${code(workflow.trim(), "Copy workflow")}
    <p>Download <code>skill-report</code> for the plan. For incremental CLI runs, restore a trusted main-branch <code>run.json</code> as the baseline. Keep full live runs manual.</p>`,
    ],
    [
      "outputs",
      "Artifacts and exit codes",
      `<p>Rebuild the public HTML in <code>report/index.html</code> without starting an agent.</p>
    ${code("basset report results/benchmark/run.json")}
    ${rows([
      ["plan.json / plan.html", "Forecast. No model calls."],
      [
        "run.json / index.html",
        "Live results. Use run.json for comparisons and reuse.",
      ],
      ["private/", "Answers, evidence and reviewer excerpts. Keep local."],
      [
        "0",
        "Completed with no failed or undecided checks. An executed row can still lack a verdict.",
      ],
      ["1", "A binding check failed. Also inspect stderr for CLI errors."],
      [
        "2",
        "Incomplete run, unknown verdict, missing baseline or budget block.",
      ],
    ])}
    <a href="../reports/index.html">Inspect the two Collie reports →</a>`,
    ],
    [
      "behavior",
      "Independent behavior checks",
      `<p>${/^0\.[0-4]\./.test(version) ? "Requires the 0.5 development build. " : ""}Can a test catch a real fault? The example below accepts zero as a limit. Its faulty replacement treats zero as a missing value.</p>
      <p>Use <a href="https://github.com/lorenzh/skills/tree/main/skills/agents/evaluating-skills">evaluating-skills</a> from lorenzh/skills to draft a check. Keep the check and replacement outside the installable skill. Use Linux with Bubblewrap.</p>
      ${behaviorFiles.map(file).join("")}
      <h3>Preview before running</h3>
      ${code("basset validate\nbasset benchmark --case limits/zero --mode full --dry-run")}
      <p>Expect one independent Node check and one mutation. If the plan omits them, check the CLI version.</p>
      ${rows([["behavior.check","An offline check tests the finished function, including zero and the default."],["behavior.tests","The workspace tests must pass before Basset changes anything."],["behavior.mutation","Basset confirms the fault in a copy. Tests that still pass miss the fault and fail the trial. A crash alone leaves the result unknown."]])}
      <p>These checks make no extra model calls. <a href="../reports/index.html#reference">Read the report →</a></p>`,
    ],
    [
      "preview",
      "Assertions and gates",
      `<p>Use assertions to check individual trials and a quality gate to evaluate the whole run.</p>
    <h3>Example assertions for a documentation task</h3>
    ${code('"assertions": [\n  {"type":"file.exists","path":"README.md"},\n  {"type":"file.unchanged","path":"report.py","severity":"critical"}\n]', "Copy assertion fields")}
    ${rows([
      ["symlink.unchanged", "Check that a symbolic link still points to the same destination without following it."],
      ["file.sha256", "Compare exact output bytes with a trusted digest."],
      [
        "command.executed",
        "Match an observed argument prefix. A nonzero exit still counts as execution.",
      ],
      ["events.inOrder", "Require distinct observed events in order."],
      [
        "skill.loaded / skill.visible",
        "Distinguish native invocation from access to the complete skill text.",
      ],
      ["repeat.unchanged", "Compare visible project text after two sessions."],
      ["judge", "Make the reviewer’s decision binding."],
      [
        "--review-needed",
        'Skip only the review for cases with <code>"review": "optional"</code>. Keep reviews for qualitative requirements.',
      ],
      [
        "gate",
        "Score a live report by agent. Pass rate uses decided trials. Coverage uses all selected trials.",
      ],
    ])}
    ${code("node dist/cli.js gate results/benchmark/run.json examples/gate.json")}
    <p>Start in report-only mode. <a href="https://github.com/lorenzh/basset/blob/v${version}/docs/assertions.md">All rules and evidence limits →</a></p>`,
    ],
  ];
  return `<section class="wrap manual"><aside><small>CLI v${version}</small><input type="search" aria-label="Search documentation" placeholder="Search docs or flags"><div class="topics">${topics.map(([id, title]) => `<a href="#${id}">${title}</a>`).join("")}</div></aside>
  <div class="chapters"><h1>Skill developer <em>reference<b>.</b></em></h1><p role="status" hidden>No matches. Try a flag or a case field.</p>
  ${topics.map(([id, title, body]) => `<section id="${id}"><h2>${title}</h2>${body}</section>`).join("")}</div></section>`;
}
