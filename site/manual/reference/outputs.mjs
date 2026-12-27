import {
  fields,
  field as f,
  source,
  render,
  section,
  table,
  code,
  anchor,
  link,
} from "./html.mjs";
import {
  versionField,
  astra,
  profileFields,
  budgetFields,
  limits,
} from "./settings.mjs";
const digest = "a".repeat(64);
const stamp = f(
  "2026-01-01T00:00:00.000Z",
  "UTC recording time. Reuse preserves evidence age.",
);
const runId = f("run-1", "Originating run identifier.");
const profile = f("astra", "Subject profile identifier. Structure uses null.");
const id = f("note", "Test identifier matching the suite.");
const attempt = f(1, "One-based repetition index.");
const variant = f(
  "default",
  "Installation identifier, including the implicit default when applicable.",
);
const module = f("structure", "Module that produces this row.");
const sourceField = f(
  "plan",
  "Fresh evaluation, reused evidence or a planned item.",
);
const estimate = { sessions: 0, minTurns: 0, maxTurns: 0 };
const estimateFields = {
  sessions: f(
    0,
    "Number of fresh model sessions. Reused work adds no new sessions.",
  ),
  minTurns: f(0, "Lower bound on planned model turns."),
  maxTurns: f(
    0,
    "Upper bound, including the coordinator and judge where applicable.",
  ),
};
const projection = { maxSessionSeconds: 0, tokens: null, costUsd: null };
const unavailable = "Unavailable when omitted.";
const usage = {
  turns: 0,
  tokens: null,
  cacheRead: null,
  durationMs: null,
  costUsd: null,
};
const measurements = {
  turns: f(0, "Number of recorded turns."),
  tokens: f(
    null,
    "Token count, or null if incomplete. Do not add cache reads a second time.",
  ),
  cacheRead: f(
    null,
    "Reported cached input tokens, or null if unavailable.",
    unavailable,
  ),
  durationMs: f(
    null,
    "Elapsed milliseconds for the row, role or stage. Concurrent sessions can overlap. Null means missing.",
    unavailable,
  ),
  costUsd: f(
    null,
    "Reported charge in US dollars. Unknown prices remain null.",
    unavailable,
  ),
};
const receiptRole = f("subject", "Role whose work was measured.");
const receiptMissing = f(
  "unavailable",
  "Machine-readable reason for a missing measurement.",
  "No additional reason.",
);
const rowStatus = f(
  "skipped",
  "Outcome for this attempt or finding. A technical block differs from a failed check.",
);
const warn = f(
  [],
  "Advisories from planning, including estimates or discovery notices.",
);
const profileRef = f(
  "opus",
  "ID of a selected role profile or null when the role does not apply.",
);
const plan = (ptr, slug, title, path, entries, aliases = []) =>
  fields(
    "suite-plan",
    ptr,
    "plan-" + slug,
    title,
    path,
    "In <code>result.json</code> under <code>plan</code>. These are output fields. Only the schema fragment for the plan is shown.",
    entries,
    aliases,
  );
const rows = (ptr, slug, title, path, entries) =>
  fields(
    "suite-row",
    ptr,
    "rows-" + slug,
    title,
    path,
    "In <code>result.json</code> under <code>tests[]</code>. These objects describing evidence are read-only to reporters.",
    entries,
  );
export const planFields = [
  plan("", "root", "Execution plan", "plan", {
    version: versionField,
    mode: f(
      "full",
      "Effective selection mode after resolving change information.",
    ),
    live: f(false, "Whether actual model sessions are enabled."),
    commit: f("a".repeat(40), "Source revision or working tree identity."),
    base: f(null, "Comparison revision for changed paths, or null."),
    profiles: f(
      [astra],
      "Profiles actually used in the plan.",
      "No profile list.",
    ),
    tests: f(
      [],
      "One item per selected attempt. An affected run may be empty.",
    ),
    estimate: f(
      estimate,
      "Totals for planned work across attempts. The same fields appear in plan.tests[].estimate.",
    ),
    budget: f(limits, "Effective resource limits for this plan."),
    warnings: warn,
    projection: f(
      projection,
      "Maximum total session time and explicitly unknown token and cost forecasts.",
      "No forecast available.",
    ),
    projectReview: f(
      digest,
      "Digest binding the project review to its manifest.",
      "Ordinary suite plan.",
    ),
    presetProfiles: f(
      ["astra"],
      "Preset names that were resolved for used roles.",
      "No preset list.",
    ),
    reviewSelection: f(
      { sha256: digest, included: 1, excluded: 2 },
      "Fingerprint and size of an explicitly limited file selection.",
      "No limited selection recorded.",
    ),
  }),
  plan(
    "/properties/profiles/items",
    "profiles",
    "Resolved profiles",
    "plan.profiles[]",
    Object.fromEntries(
      Object.entries(profileFields).map(([k, v]) => [
        k,
        k === "id" ? f("astra", "Resolved profile identifier.") : v,
      ]),
    ),
  ),
  plan("/properties/tests/items", "tests", "Planned attempts", "plan.tests[]", {
    id,
    module,
    profile,
    variant,
    attempt,
    source: sourceField,
    fingerprint: f(digest, "Input fingerprint for reuse decisions."),
    required: f(true, "Whether the attempt contributes required outcomes."),
    judge: profileRef,
    coordinator: profileRef,
    estimate: f(estimate, "Session and turn counts for this attempt."),
    captureProject: f(
      true,
      "This attempt captures a private project.",
      "No capture flag.",
    ),
    instructionsSha256: f(
      digest,
      "Digest of supplied project instructions.",
      "No instruction digest.",
    ),
    skillCount: f(
      1,
      "Number of skills in the resolved installation.",
      "No explicit count.",
    ),
    perturbationSha256: f(
      digest,
      "Identity of the authorized layout change.",
      "No layout change.",
    ),
  }),
  plan(
    "/properties/estimate",
    "estimate",
    "Session and turn estimates",
    "plan.estimate",
    estimateFields,
    ["/properties/tests/items/properties/estimate"],
  ),
  plan(
    "/properties/budget",
    "budget",
    "Effective budget",
    "plan.budget",
    budgetFields,
  ),
  plan(
    "/properties/projection",
    "projection",
    "Resource forecast",
    "plan.projection",
    {
      maxSessionSeconds: f(
        0,
        "Session estimate multiplied by the per-session limit, in seconds.",
      ),
      tokens: f(null, "No advance token prediction."),
      costUsd: f(null, "No advance dollar quote."),
    },
  ),
  plan(
    "/properties/reviewSelection",
    "selection",
    "Review selection",
    "plan.reviewSelection",
    {
      sha256: f(digest, "Digest of the reviewed selection."),
      included: f(1, "Number of included files."),
      excluded: f(2, "Number excluded."),
    },
  ),
];
export const rowFields = [
  rows("", "root", "Individual test row", "tests[]", {
    id,
    module,
    profile,
    variant,
    attempt,
    source: sourceField,
    status: rowStatus,
    findings: f([], "Recorded checks and their outcomes."),
    usage: f(
      { sessions: 0, ...usage },
      "Consumption attributed to this row. Separate reused evidence when estimating new cost.",
    ),
    recordedAt: stamp,
    runId,
    receipts: f(
      [],
      "Per-session records. An empty list cannot establish agent activity.",
    ),
    stages: f(
      [{ milestone: "draft", role: "subject", ...usage }],
      "Breakdown by scenario milestone and role. Do not add these amounts to the row totals.",
      "No stage-level evidence.",
    ),
  }),
  rows(
    "/properties/findings/items",
    "findings",
    "Findings",
    "tests[].findings[]",
    {
      id: f("header", "Check, criterion or diagnostic identifier."),
      status: rowStatus,
      basis: f(
        "structure",
        "What produced this finding, from a structural check to an independent judgment.",
      ),
      reason: f("planned", "Machine-readable explanation."),
      turn: f(1, "Turn index recorded by the check.", "No turn association."),
      score: f(
        1,
        "Numeric assessment on the zero-to-one scale.",
        "No numeric score.",
      ),
      verdict: f(
        "met",
        "Independent assessment for one rubric criterion.",
        "No review verdict.",
      ),
      evidence: f(
        [],
        "Public evidence references. They do not include a transcript.",
        "No references listed.",
      ),
      activation: f(
        "loaded",
        "Recorded binary skill access on a valid observation.",
        "No usable activation judgment.",
      ),
    },
  ),
  rows("/properties/usage", "usage", "Row usage", "tests[].usage", {
    sessions: f(0, "Recorded model session count."),
    ...measurements,
  }),
  rows(
    "/properties/receipts/items",
    "receipts",
    "Session receipts",
    "tests[].receipts[]",
    {
      role: receiptRole,
      profile: f("astra", "Profile for this specific session role."),
      session: f(null, "Session digest if available."),
      ...measurements,
      reported: f(false, "Whether the session supplied token usage."),
      reason: receiptMissing,
    },
  ),
  rows(
    "/properties/stages/items",
    "stages",
    "Stage measurements",
    "tests[].stages[]",
    {
      milestone: f("draft", "Milestone ID in the scenario."),
      role: receiptRole,
      ...measurements,
    },
  ),
];
const overview = section(
  "report",
  "Suite report file",
  "<p>The JSON reporter writes <code>result.json</code>. Read its " +
    anchor(link("src/core/suite/api.ts"), "SuiteReport interface") +
    " for the outer object. The two schemas below validate its plan and individual test rows. A replay also checks their consistency.</p>" +
    table(
      ["Property in result.json", "What to read"],
      [
        [
          "version, format, runId",
          "Schema revision 1, format basset-suite and the current run identifier. Evidence reused in tests can have earlier run IDs.",
        ],
        [
          "plan",
          "Resolved settings and selected attempts, including estimated work.",
        ],
        [
          "tests[]",
          "One outcome per planned attempt. For a planned model call the source is plan and the status is skipped. Offline structural checks can still have fresh outcomes.",
        ],
        [
          "series[]",
          "Results grouped by id, profile and variant. attempts counts rows, completed counts fully scored rows. passRate and reviewScore are null when incomplete. reviewRange gives the lowest and highest complete criterion averages. inconsistent flags mixed outcomes among completed attempts.",
        ],
        [
          "comparisons[]",
          "For each test id and profile, compare each variant with the first selected baseline in configuration order. pairs counts complete matches. missing counts unresolved pairs. wins, losses, tiedPass and tiedFail describe those matches. delta is wins minus losses divided by pairs. reviewDelta subtracts the baseline review mean. Incomplete pairs leave these differences null. warning can be incomplete-pair, single-pair, all-pass, all-fail or null.",
        ],
        [
          "gates[]",
          "Each configured rule gains measured, reference and value. The value is an absolute measurement or the paired difference. Unknown values stay null. decision is pass, warn, block or planned. reason is within-limit, outside-limit, missing or not-run. A gate can select a different baseline from the comparison summary.",
        ],
        [
          "warnings[]",
          "Planning and evidence advisories. Check them before treating a comparison as meaningful.",
        ],
        [
          "exit, outcome",
          "The process decision and its label. Outcomes are pass, fail, warn, unknown, blocked and planned. Warnings can take precedence over a planned label, so always check the source of each row.",
        ],
      ].map(([label, description]) => [code(label), description]),
    ) +
    '<p>See <a href="@exit-codes">Exit Codes</a> and <a href="@reading-reports">Reading Reports</a> for examples.</p>',
);
export const outputHtml =
  overview +
  "<p>Output examples below illustrate individual JSON fields, including empty and missing measurements. They are not measured runs. Read the plan and row schemas as parts of the suite report. The CLI and the Node.js API also check relationships across rows and gates.</p>" +
  source("suite-plan") +
  render(planFields) +
  source("suite-row") +
  render(rowFields);
