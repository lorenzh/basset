import {
  page,
  anchor,
  link,
  table,
  section,
  json,
  shell,
  code,
} from "./html.mjs";
import { astra, opus, limits } from "./settings.mjs";
const config = { format: "v1", version: 1 };
const simple = { ...config, reporters: ["console"] };
const roles = { subject: "astra", coordinator: "opus", judge: "opus" };
const variants = [
  { id: "previous", skills: ["previous/handoff-note"], required: false },
  { id: "candidate", skills: ["skills/handoff-note"] },
  { id: "control", skills: [], required: false },
];
const gates = [
  {
    id: "review-change",
    metric: "reviewScore",
    variant: "candidate",
    baseline: "previous",
    min: -0.05,
    severity: "block",
    missing: "block",
  },
  {
    id: "usage",
    metric: "tokens",
    variant: "candidate",
    max: 100000,
    severity: "warn",
    missing: "warn",
  },
];
const lineup = ["console", "html", "json", "junit", "ndjson", "github"];
const fields = (id, label) =>
  "<p>" +
  anchor("@configuration-schema#" + id, label + " fields and limits") +
  "</p>";
const file = (cfg) =>
  "<p>Save as <code>basset.json</code> in the project root.</p>" +
  json({ ...config, ...cfg });
export const settingsPages = [
  page(
    "basset-json",
    "basset.json",
    "Set the project-wide defaults once, then put each test in a separate JSON file.",
    section(
      "smallest",
      "Start with offline checks",
      file(simple) +
        "<p>Only <code>format</code> and <code>version</code> are required here. The explicit console entry shows where to add another output. The suite needs at least one test file.</p><p>Save this test as <code>evals/note.test.json</code>. Use an existing skill directory containing a valid <code>SKILL.md</code>.</p>" +
        json({ id: "note", kind: "structure", skill: "skills/note" }) +
        shell("basset run --dry-run\nbasset run --module structure") +
        '<p>Both commands run structural checks locally. The first also plans any model work. Neither needs an agent login. Follow <a href="@test-your-first-skill">Test Your First Skill</a> to create the skill itself.</p>',
    ) +
      section(
        "files",
        "Select the files to load",
        table(
          ["Configuration", "Result"],
          [
            [
              "No tests or include",
              "Search evals/ recursively for .test.json and .spec.json, including files directly in evals/.",
            ],
            [
              code("include") + " and optional " + code("exclude"),
              "Replace the default patterns. Exclusions remove paths before parsing. With only exclude, the default search still applies.",
            ],
            [
              code("tests"),
              "Load only these exact paths. Remove include and exclude.",
            ],
          ],
        ) +
          file({
            include: ["evals/**/*.test.json", "evals/**/*.spec.json"],
            exclude: ["evals/drafts/**"],
          }) +
          '<p>Matching paths are deduplicated and sorted. One unused pattern can produce a warning. A completely empty discovery or duplicate ID is an error. Read <a href="@test-discovery">Test Discovery</a> for directory boundaries.</p>',
      ) +
      section(
        "order",
        "Resolve settings",
        '<ol><li>Select the project with <code>--root</code> and the project-relative file with <code>--config</code>. Use JSON without comments or trailing commas.</li><li>Resolve declared profiles and roles, test files and skill stacks. Resolve any missing settings using the defaults in the schema reference.</li><li>Apply the <a href="@cli">CLI filters</a>. Repeating a selector adds choices. Different selectors intersect.</li><li>Check the plan and budget. A reporter override replaces the entire list, and <code>--repeat</code> replaces attempts. Neither flag edits the file.</li></ol><p>' +
          anchor(
            link("examples/suite/basset.json"),
            "Open the complete four-module configuration",
          ) +
          ".</p>" +
          fields("suite", "Suite"),
      ),
  ),
  page(
    "agent-profiles",
    "Agent Profiles",
    "A profile binds a local ACP adapter, model, effort and isolation setting to one reusable name.",
    section(
      "presets",
      "Use a preset for a single subject",
      file({ roles: { subject: "astra", judge: "opus" } }) +
        '<p>The preset names resolve in <code>roles</code>. They do not download adapters, authenticate accounts or reserve quota. Check <a href="@authentication">Authentication</a> before enabling a model.</p>' +
        table(
          ["ID", "Adapter", "Model", "Effort", "Isolation"],
          [astra, opus].map((v) => Object.values(v).map(code)),
        ),
    ) +
      section(
        "matrix",
        "Declare exact profiles for a matrix",
        file({ profiles: [astra, opus] }) +
          "<p>With no roles object, both profiles are potential subjects. A subject filter narrows the run while leaving other profiles available as judges or coordinators. Structure still runs once. Repeating a profile ID or omitting any field in a profile is invalid.</p>" +
          shell("basset run --profile astra --dry-run") +
          "<p>To change one preset, supply its full object under <code>profiles</code> and refer to its ID under <code>roles</code>. An explicit definition replaces the whole preset.</p>",
      ) +
      section(
        "compatibility",
        "Check the bundled runner",
        "<p>The JSON schema permits additional adapter, effort and isolation labels. A valid plan alone cannot establish that these can execute. The bundled local runner targets non-root Linux x64 and <code>local-box</code>. Use one of the pinned adapters above. Model IDs use lowercase letters, digits, dots and hyphens and start with a letter or digit. Effort values accepted by the live check are <code>low</code>, <code>medium</code>, <code>high</code>, <code>xhigh</code> and <code>max</code>. Provider support can be narrower.</p><p>Record the adapter version and immutable runtime identities before reusing live results. Different effort settings can change both quality and cost.</p>" +
          fields("profiles", "Profile"),
      ),
  ),
  page(
    "roles",
    "Roles",
    "Choose who answers the question, who plays the user and who grades the evidence.",
    section(
      "one-subject",
      "Choose one subject without a matrix",
      file({ roles }) +
        "<p>Here Astra performs the task. Opus can play the user and assess the result in separate sessions. A Behavior test with criteria uses two sessions. A Scenario with criteria uses three. An unjudged Behavior needs only the subject.</p>",
    ) +
      section(
        "selection",
        "Resolve the role for each attempt",
        table(
          ["Role", "Resolution"],
          [
            [
              "Subject",
              "Use roles.subject or each selected matrix profile. A --profile filter cannot turn a judge-only profile into the subject in roles mode.",
            ],
            [
              "Coordinator",
              "Scenarios only. Use an explicit coordinator. Otherwise try the first different adapter family, then the subject profile in a fresh session.",
            ],
            [
              "Judge",
              "For criteria, use the explicit judge. In roles mode an explicit coordinator is the next choice. Otherwise try the first different adapter family. If none exists, choose a judge explicitly.",
            ],
          ],
        ) +
          '<p>Search declared profiles in array order, followed by any missing presets named in roles, in role-entry order. With only roles.subject set to astra and no profiles, Opus is unavailable until you name it. A scenario can reuse Astra for coordination, but a judged test still needs an explicit judge or a second family. Adapter family means the part before <code>@</code>. An explicit judge may use the same family. A new review session separates contexts, though the models can still share biases. Keep identities out of assessment criteria and inspect <a href="@criteria">what evidence the judge can see</a>.</p>',
      ) +
      section(
        "matrix-roles",
        "Assign roles while comparing subjects",
        file({ profiles: [astra, opus], coordinator: "opus", judge: "opus" }) +
          "<p>These top-level role keys name declared profiles in matrix mode. Remove them when switching to the nested roles form. With this file, filter to <code>--profile astra</code> for one subject.</p>" +
          fields("roles", "Role"),
      ),
  ),
  page(
    "variants",
    "Variants",
    "Hold the task constant while changing which skills or project instructions the subject receives.",
    section(
      "versions",
      "Compare two versions with the same skill name",
      file({ roles: { subject: "astra", judge: "opus" }, variants }) +
        "<p>Place a <code>SKILL.md</code> in both <code>previous/handoff-note/</code> and <code>skills/handoff-note/</code>. Each variant installs one version in a separate workspace. Both directories may share a basename across installations. Inside one installation names must be distinct. The empty list measures a subject with no installed skill.</p>" +
        "<p>Behavior and Scenario use this matrix. Structure checks the target directly. Activation presents the target plus its own <code>available</code> folders. With no variants, Behavior and Scenario install the target under the implicit variant ID <code>default</code>.</p>",
    ) +
      section(
        "stacks",
        "Install a stack from a folder",
        file({
          roles: { subject: "astra" },
          variants: [
            {
              id: "stack",
              skillsFrom: "skills",
              instructions: "rules/team.md",
            },
          ],
        }) +
          "<p>Use exactly one of <code>skills</code> and <code>skillsFrom</code>. The folder scan looks for SKILL.md, sorts the paths and rejects links, nested skills, duplicate names, dependencies and empty stacks. Keep the tree within 64 skills, 32 levels and 10,000 entries. The optional Markdown instructions require a nonempty stack. The runner stages them read-only as CLAUDE.md or AGENTS.md for the corresponding adapter. Review those instructions before use.</p>",
      ) +
      section(
        "compare",
        "Keep the comparison meaningful",
        shell(
          "basset run --module behavior --variant previous --variant candidate --repeat 2 --dry-run",
        ) +
          "<p>Run this command with the first file and a matching test. Each added variant multiplies subject and review work. A variant marked <code>required: false</code> can serve as an exploratory control. It still participates in matching gates. State any change to the instructions along with the skill version.</p>" +
          fields("variants", "Variant"),
      ),
  ),
  page(
    "budgets",
    "Budgets",
    "Check how many sessions the selected tests require before committing time or quota.",
    section(
      "limits",
      "Start with the actual defaults",
      file({ budget: limits }) +
        "<p>Omit the whole budget to accept these values. To change one limit, provide all four. Limits apply to the selected run. The configuration contains no price guarantee.</p>",
    ) +
      section(
        "estimate",
        "Calculate the fresh work",
        table(
          ["Selected module", "New sessions per attempt"],
          [
            ["Structure", "0. The structural test runs once."],
            ["Activation", "1 subject."],
            ["Behavior", "1 subject plus 1 judge when criteria are present."],
            [
              "Scenario",
              "1 subject and 1 coordinator plus 1 judge for inline criteria.",
            ],
            [
              "Separate project review",
              "1 judge after explicit approval of the captured files.",
            ],
          ],
        ) +
          "<p>For Activation, multiply subjects by attempts. For Behavior or Scenario, multiply subjects by variants and attempts. For example, two attempts across two variants for one judged scenario with one subject require 2 × 2 × 3 = 12 sessions. A second subject doubles that count. Reused tests have no new sessions. A dynamic scenario gives a turn range. The time projection multiplies sessions by the time limit. Actual elapsed time depends on overlap, setup and cancellations.</p>" +
          shell("basset run --dry-run --reporter console"),
      ) +
      section(
        "exhaustion",
        "Handle insufficient or unknown usage",
        '<aside class="warning">A running provider call can exceed a token target. Set an independent account or provider limit when you need a hard spending cap.</aside><p>The dry run warns when the plan exceeds the session limit or cannot reserve one token per fresh session. A live run rejects those selections before its first model call. Reduce the selection, lower attempts or raise the relevant limit after review.</p><p>Token usage and USD cost stay unknown in the forecast. In RC2, <code>unknown: "stop"</code> blocks every fresh model session with <code>unbounded-provider-cost</code>. Offline Structure still runs. With <code>warn</code>, the runner reserves a share of the remaining tokens for each session in the next group. Missing usage is never proof of a free call.</p>' +
          fields("budget", "Budget"),
      ),
  ),
  page(
    "quality-gates",
    "Quality Gates",
    "Use a gate to convert a measured threshold or an incomplete comparison into a warning or a failing run.",
    section(
      "bounds",
      "Choose a threshold and a missing-data policy",
      file({
        roles: { subject: "astra", judge: "opus" },
        variants: variants.slice(0, 2),
        gates,
      }) +
        "<p>The first gate allows an average review score drop of at most five percentage points. The second warns when average tokens per candidate outcome exceed 100,000. Run both variants on the same judged tests. Set <code>severity</code> for a known violation and <code>missing</code> for an unevaluable rule.</p>",
    ) +
      section(
        "metrics",
        "Choose a metric",
        table(
          ["Metric", "How the value is calculated"],
          [
            [
              code("passRate"),
              "Fraction of complete selected outcomes that pass every finding, including requested reviews. Any unresolved finding leaves this rate open.",
            ],
            [
              code("unknownRate"),
              "Fraction of selected outcomes with an unresolved finding.",
            ],
            [
              code("accessRate") + " and " + code("avoidRate"),
              "For each applicable Activation outcome, compute the fraction of satisfied load or avoidance expectations. Average those fractions.",
            ],
            [
              code("reviewScore"),
              "Average each outcome’s criterion scores, then average the outcomes. Met is 1, partial is 0.5 and unmet is 0. An absent or unclear assessment leaves the value open.",
            ],
            [
              code("tokens") + ", " + code("cacheRead") + ", " + code("turns"),
              "Mean per complete outcome including role work. Cache reads can already be included in total tokens.",
            ],
            [
              code("durationMs") + " and " + code("costUsd"),
              "Mean elapsed task time in milliseconds or mean reported charge in US dollars. Missing observations leave the metric open.",
            ],
          ],
        ),
      ) +
      section(
        "pairing",
        "Match the baseline and interpret the exit",
        '<p>Bounds include equality. Supply at least one bound and keep <code>min ≤ max</code>. The optional test, module, profile and variant filters intersect. A baseline names a distinct installation. Match by test, profile and attempt. Subtract the baseline mean from the selected variant mean in the same units. Missing, duplicate or unmatched partners prevent a delta.</p><p>A planned model observation leaves the gate planned. If filters remove all its rows, the missing-data rule applies. A blocking missing-data decision takes precedence over an empty affected selection. For example, with the rules above, selecting only Structure removes the candidate rows. Even a passing structure check then exits 1. Selecting only the candidate for a measured delta leaves its baseline missing. For an isolated smoke test use a separate reviewed configuration with gates that fit the selection. Reused rows can contribute their original measurements. For deferred project reviews configure <code>projectGates</code> separately.</p><p>Judge findings are advisory unless you apply a gate. Check <a href="@exit-codes">Exit Codes</a> when a review failure and a successful process exit appear together.</p>' +
          fields("gate-rules", "Gate"),
      ),
  ),
  page(
    "reporters",
    "Reporters",
    "Produce a terminal summary and machine-readable artifacts from one evaluation.",
    section(
      "destinations",
      "Select built-in outputs",
      file({ reporters: lineup }) +
        table(
          ["Name", "Destination", "Use"],
          [
            ["console", "Terminal", "Default human summary and progress."],
            ["html", "report.html", "Open a self-contained report."],
            ["json", "result.json", "Inspect the complete suite report."],
            ["junit", "junit.xml", "Publish test outcomes to a CI reader."],
            [
              "ndjson",
              "events.ndjson",
              "Process ordered events, one JSON object per line.",
            ],
            [
              "github",
              "summary.md",
              "Write a Markdown summary. In GitHub Actions also emit annotations and append to an available regular step summary file.",
            ],
          ].map(([key, ...cols]) => [code(key), ...cols]),
        ),
    ) +
      section(
        "override",
        "Override the list for one invocation",
        shell(
          "basset run --reporter console --reporter json --out reports/run-01",
        ) +
          "<p>Repeat <code>--reporter</code> for every desired built-in. The list replaces the configured outputs. File reporters default to the project’s <code>reports/</code> directory. Choose a fresh destination because existing files are protected. For a dry run before a live run, choose <code>--reporter console</code> or different <code>--out</code> directories. A conflicting output path causes exit 2. The runner uses one completed report for every format. NDJSON records the event sequence after evaluation.</p>",
      ) +
      section(
        "extensions",
        "Authorize an npm extension",
        file({
          reporters: [
            "console",
            { package: "@acme/basset-reporter", options: { label: "quality" } },
          ],
        }) +
          '<p>The package name is illustrative. Install an audited package in the project, pin its version and explicitly pass <code>--trust-reporters</code>. Each extension receives a separate copy of the events and options. The parent writes returned text to <code>reporter-@acme-basset-reporter.txt</code>. An extension failure emits a diagnostic without revising gates. A built-in write failure is a command error.</p><aside class="warning">The five-second child process limit, empty environment, restricted file access and four MiB output limit do not make an unknown npm package trustworthy. Keep credentials and private project files out of reporter options.</aside><p>Follow <a href="@custom-reporters">Custom Reporters</a> to implement a handler.</p>' +
          fields("reporter-package", "Extension"),
      ),
  ),
];
