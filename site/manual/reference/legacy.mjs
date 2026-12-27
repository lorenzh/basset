import { fields, field as f, source, render, section } from "./html.mjs";
import {
  versionField,
  astra,
  profileFields,
  budgetFields,
  limits,
} from "./settings.mjs";
const key = f(
  "header",
  "Unique check name. A conversation can replace the active rule for this key.",
);
const required = f(
  true,
  "Set false to make a case or check exploratory. A required check still depends on its parent case.",
  "true.",
);
const prompt = f("Write a note.", "User message for the subject.");
const check = { op: "answer.contains", text: "Title" };
const rule = { key: "header", check };
const rules = f([rule], "Named rules to evaluate on this turn.");
const text = f("Title", "Literal expected or forbidden text.");
const signal = f(
  "loaded",
  "Accept a supported load, require native or content evidence specifically, or check for none under the earlier evidence rules.",
);
const cfg = (ptr, slug, title, path, data) =>
  fields(
    "config",
    ptr,
    "earlier-" + slug,
    title,
    path,
    "Earlier project format only. Write these fields in the config produced by <code>basset init</code> without <code>--suite</code>.",
    data,
  );
export const oldConfig = [
  cfg("", "project", "Earlier project configuration", "", {
    version: versionField,
    tests: f(
      ["tests/files.json"],
      "Explicit relative paths to earlier case files.",
    ),
    profiles: f([astra], "List of agent profiles. --profile selects a subset."),
    reporters: f(
      ["console"],
      "Earlier built-in reporters. --reporter selects outputs, subject to policy.",
    ),
    baseline: f(
      "main",
      "Base Git reference. --changed-from selects another reference.",
    ),
    maxAgeDays: f(7, "Maximum age in days for compatible prior evidence."),
    budget: f(limits, "Supply all four budget keys."),
  }),
  cfg(
    "/properties/profiles/items",
    "profiles",
    "Earlier profiles",
    "profiles[]",
    profileFields,
  ),
  cfg("/properties/budget", "limits", "Earlier budget", "budget", {
    ...budgetFields,
    unknown: f("warn", "Warn or stop when consumption is unknown."),
  }),
];
const behavior = "/oneOf/2/properties/checks/items";
const conversation = "/oneOf/3/properties/turns/items";
const set = conversation + "/properties/set/items";
const note =
  "Earlier case files only. Keep these rules separate from suite modules.";
export const oldCases = [
  ...[
    [
      "structure",
      "Check declared project files offline.",
      {
        require: f(
          ["skills/note/SKILL.md"],
          "List every required project-relative path.",
        ),
      },
    ],
    [
      "discovery",
      "Observe skill access in one session per repeat.",
      { prompt, expect: signal },
    ],
    [
      "behavior",
      "Run a single request and evaluate named checks.",
      { prompt, checks: rules },
    ],
    [
      "conversation",
      "Maintain rules over successive user turns in one session.",
      {
        turns: f(
          [
            { prompt: "Write a note.", set: [rule], drop: [] },
            { prompt: "Now use a shorter title.", set: [], drop: [] },
          ],
          "Ordered messages and updates to active rules.",
        ),
      },
    ],
    [
      "effectiveness",
      "Compare installed and unassisted conditions.",
      {
        subject: f("note", "ID of the Behavior case to compare."),
        metric: f("header", "Key of the objective check in that case."),
        pairs: f(
          2,
          "Even number of comparisons. Each pair requires two sessions per profile.",
        ),
        margin: f(0.1, "Prespecified minimum advantage in success rate."),
        order: f("balanced", "Alternate the condition that runs first."),
      },
    ],
  ].map(([kind, meaning, entries], i) =>
    fields(
      "case",
      "/oneOf/" + i,
      "old-" + kind,
      "Earlier " + kind + " case",
      "",
      note,
      {
        kind: f(kind, meaning),
        id: f("check-note", "Project-wide case ID. --id selects one or more."),
        skill: f("skills/note", "Target skill directory."),
        dependsOn: f(
          [],
          "Additional paths affecting this case. Supply an empty list if there are none.",
        ),
        required,
        ...(i > 0 && i < 4
          ? {
              repeat: f(
                1,
                "Session repetitions per profile. --repeat overrides this count.",
              ),
            }
          : {}),
        ...entries,
      },
    ),
  ),
  fields(
    "case",
    conversation,
    "old-turn",
    "Earlier conversation turns",
    "turns[]",
    note,
    {
      prompt,
      set: rules,
      drop: f(
        ["header"],
        "Previously active keys to retire. Use an empty list to retain them.",
      ),
    },
  ),
  fields(
    "case",
    behavior,
    "old-rule",
    "Earlier checks",
    "checks[]",
    note + " The same object applies to <code>turns[].set[]</code>.",
    {
      key,
      check: f(
        check,
        "Choose one operation below. Each operation also applies to turns[].set[].check.",
      ),
      required,
    },
    [set],
  ),
  ...[
    ["answer.eq", "Compare the entire answer.", { text }],
    ["answer.contains", "Require this substring.", { text }],
    ["answer.absent", "Forbid this substring.", { text }],
    ["workspace.unchanged", "Compare initial and final workspace state.", {}],
    ["write.never", "Check for recorded write attempts.", {}],
    [
      "file.eq",
      "Compare the exact observed file text.",
      { path: f("note.md", "Workspace path to inspect."), text },
    ],
    ["access", "Test evidence of skill access.", { signal }],
    [
      "review",
      "Associate a review rubric with the check.",
      { rubric: f("rubrics/note.md", "Path to the rubric file.") },
    ],
  ].map(([op, meaning, values], i) => {
    const ptr = "/properties/check/oneOf/" + i;
    return fields(
      "case",
      behavior + ptr,
      "old-op-" + i,
      "Check · " + op,
      "checks[].check",
      note + " Also valid under <code>turns[].set[].check</code>.",
      { op: f(op, meaning), ...values },
      [set + ptr],
    );
  }),
];
const old = (ptr, slug, title, path, entries) =>
  fields(
    "result",
    ptr,
    "earlier-" + slug,
    title,
    path,
    "Output from the earlier project format. Use <code>basset report</code> with this result format.",
    entries,
  );
const runId = f("run-1", "Unique run identifier.");
const { isolation, ...profile } = profileFields;
const id = f("note", "Source case ID.");
const reason = f("planned", "Reason for this entry.");
const origin = { runId: "run-1", recordedAt: "2026-01-01T00:00:00.000Z" };
export const oldResults = [
  old("", "result", "Earlier result file", "", {
    version: versionField,
    runId,
    previousRun: f(null, "Originating prior run, if supplied."),
    profiles: f([], "Compact profile descriptions."),
    rework: f([], "Corrections and associated evidence."),
    base: f(null, "Comparison revision when known."),
    commit: f("a".repeat(40), "Source revision."),
    rows: f([], "Individual check rows."),
    exit: f(0, "Process outcome recorded for this result."),
  }),
  old(
    "/properties/profiles/items",
    "result-profile-fields",
    "Earlier result profiles",
    "profiles[]",
    { ...profile, id: f("astra", "Profile ID.") },
  ),
  old("/properties/rework/items", "rework", "Rework records", "rework[]", {
    id,
    reason,
    minutes: f(5, "Minutes spent on remediation."),
    files: f(["note.md"], "Files involved in remediation."),
    actions: f(["Corrected heading"], "Work performed."),
    sourceRun: f("run-1", "Earlier run ID for this correction."),
  }),
  old("/properties/rows/items", "rows", "Earlier result rows", "rows[]", {
    id,
    kind: f("structure", "Earlier case type."),
    profile: f(null, "Profile or null for offline work."),
    attempt: f(1, "One-based attempt."),
    check: f("header", "Rule key."),
    required: f(true, "Whether the rule counts toward required checks."),
    supersededBy: f(null, "Later turn replacing this rule, if any."),
    origin: f(origin, "Evidence origin."),
    turn: f(null, "Conversation turn if applicable."),
    status: f("skipped", "Outcome of the rule."),
    source: f("plan", "Fresh, reused or planned work."),
    basis: f("structure", "Evidence type."),
    reason,
    evidence: f([], "Public evidence references."),
    tokens: f(null, "Observed tokens or null if unavailable."),
  }),
  old(
    "/properties/rows/items/properties/origin",
    "origin",
    "Earlier evidence origin",
    "rows[].origin",
    {
      runId,
      recordedAt: f(origin.recordedAt, "Timestamp of the original evidence."),
    },
  ),
];
export const previous =
  section(
    "earlier-formats",
    "Earlier project files",
    '<p>For projects without <code>format: "v1"</code>, consult <a href="@migration">Migration</a>. A suite needs the suite schema and individual module files.</p>',
  ) +
  source("config") +
  render(oldConfig) +
  source("result") +
  render(oldResults);
