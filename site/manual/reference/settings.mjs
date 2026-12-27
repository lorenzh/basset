import { fields, field as f, section, schemas, code } from "./html.mjs";
export const versionField = f(
  1,
  "Schema revision. The npm release number is separate.",
);
export const astra = {
  id: "astra",
  adapter: "codex-acp@2.17.0",
  model: "gpt-6.3-astra",
  effort: "xhigh",
  isolation: "local-box",
};
export const opus = {
  id: "opus",
  adapter: "claude-agent-acp@0.119.2",
  model: "claude-opus-5-6",
  effort: "medium",
  isolation: "local-box",
};
export const limits = {
  sessions: 12,
  secondsPerSession: 180,
  tokens: 600000,
  unknown: "warn",
};
export const policy = {
  id: "passing",
  metric: "passRate",
  min: 0.9,
  severity: "block",
  missing: "warn",
};
export const roleSubject = f(
  "astra",
  "Profile ID for the agent performing the task. This selects exactly one subject.",
);
const coordination = f(
  "opus",
  "Profile for the user side of a scenario. Each scenario needs a separate coordinator session.",
  "First other adapter family, then a fresh subject-profile session.",
);
const judge = f(
  "opus",
  "Profile for a fresh independent assessment. Explicit selection permits the same model family.",
  "First other adapter family. If none exists, judged tests need an explicit choice.",
);
export const profileFields = {
  id: f(
    "astra",
    "Unique profile name. Use --profile to select it in a matrix.",
  ),
  adapter: f(
    astra.adapter,
    "ACP adapter and exact version. Match the installed executable.",
  ),
  model: f(
    astra.model,
    "Provider model ID. Check your account and adapter support before a live run.",
  ),
  effort: f(
    "xhigh",
    "Requested reasoning effort. Higher effort may consume more time and tokens.",
  ),
  isolation: f(
    "local-box",
    "Execution environment. The bundled live runner supports local-box on its supported host only.",
  ),
};
export const budgetFields = {
  sessions: f(
    limits.sessions,
    "Maximum fresh sessions across all roles, variants, tests and attempts.",
  ),
  secondsPerSession: f(
    limits.secondsPerSession,
    "Time limit for each separate session, in seconds.",
  ),
  tokens: f(
    limits.tokens,
    "Total token allowance. The runner allocates the remaining allowance across sessions in a group.",
  ),
  unknown: f(
    "warn",
    "In RC2, stop blocks all fresh provider sessions (unbounded-provider-cost). Offline Structure still runs. Warn permits reservations.",
  ),
};
export const reporterFields = {
  package: f(
    "@acme/basset-reporter",
    "Installed npm package name, with optional scope. Inspect it and opt in with --trust-reporters.",
  ),
  options: f(
    { label: "quality" },
    "JSON object passed to the package. Keep secrets out of it.",
    "Empty object.",
  ),
};
export const suiteFields = [
  fields(
    "suite",
    "",
    "suite",
    "Suite settings",
    "",
    'Write these top-level keys in <code>basset.json</code>. Choose explicit files or discovery. Use <a href="@basset-json">the starter file</a> for a complete example.',
    {
      format: f(
        "v1",
        "Selects the suite reader. A file without format can select the earlier project reader.",
      ),
      version: versionField,
      tests: f(
        ["evals/note.test.json"],
        "Exact paths to individual module files. Do not combine with include or exclude.",
        "Use discovery.",
      ),
      include: f(
        ["evals/**/*.test.json"],
        "Patterns relative to the project root. A nonempty match across all patterns is required.",
        "Discover .test.json and .spec.json under evals, including its top level.",
      ),
      exclude: f(
        ["evals/drafts/**"],
        "Drop matching files from discovery before loading them.",
        "No additional exclusions.",
      ),
      profiles: f(
        [astra, opus],
        "Declare complete profiles. Each selected subject multiplies model-backed tests. Use --profile in matrix mode.",
        "No matrix. Roles can resolve named presets.",
      ),
      roles: f(
        { subject: "astra", judge: "opus" },
        "Pick a single subject and optional reviewers. Place coordinator and judge inside roles when using this form.",
        "Matrix mode.",
      ),
      variants: f(
        [
          { id: "candidate", skills: ["skills/note"] },
          { id: "control", skills: [] },
        ],
        "Compare installations for Behavior and Scenario. Use --variant to select a subset.",
        "One implicit default with the target skill.",
      ),
      coordinator: coordination,
      judge,
      attempts: f(
        2,
        "Repetitions per selected model-backed combination. --repeat replaces this value.",
        "1 attempt.",
      ),
      baseline: f(
        "main",
        "Git reference used to compute changes in affected mode. --changed-from replaces it.",
        "main.",
      ),
      maxAgeDays: f(
        7,
        "Maximum snapshot age for incremental reuse, in days.",
        "7 days.",
      ),
      budget: f(
        limits,
        "Supply all four limits together. See Budgets for session accounting.",
        "12 sessions, 180 seconds each, 600000 tokens, warn.",
      ),
      reporters: f(
        ["console", "json"],
        "Choose one or more outputs. A repeated --reporter list replaces the configured list.",
        "Console.",
      ),
      gates: f(
        [policy],
        "Rules evaluated over selected test rows. A rule can warn or block.",
        "No aggregate quality gate.",
      ),
      projectGates: f(
        [policy],
        "Same rule shape as gates, evaluated separately by review-project. Use the reviewed row as scope.",
        "No project review gate.",
      ),
    },
  ),
  fields(
    "suite",
    "/properties/profiles/items",
    "profiles",
    "Agent profiles",
    "profiles[]",
    'One object per entry in <code>basset.json</code>. Use the <a href="@agent-profiles">live compatibility list</a> before selecting model names.',
    profileFields,
  ),
  fields(
    "suite",
    "/properties/roles",
    "roles",
    "Explicit roles",
    "roles",
    "Set <code>roles</code> in <code>basset.json</code>. A matching explicit profile takes precedence over a preset.",
    {
      subject: roleSubject,
      coordinator: coordination,
      judge: f(
        "opus",
        judge.description,
        "Explicit roles.coordinator if set. Otherwise use the first other adapter family.",
      ),
    },
  ),
  fields(
    "suite",
    "/properties/variants/items",
    "variants",
    "Installations",
    "variants[]",
    "Each <code>basset.json</code> entry requires exactly one of <code>skills</code> or <code>skillsFrom</code>. Keep skill directory names distinct within an installation.",
    {
      id: f(
        "candidate",
        "Unique name for --variant, gate filters and comparison labels.",
      ),
      skills: f(
        ["skills/note"],
        "List the exact skill directories to install. An empty array creates a no-skill control.",
        "If omitted, set skillsFrom. Never combine both keys.",
      ),
      skillsFrom: f(
        "skills",
        "Collect skill directories recursively in deterministic order. Empty stacks are errors.",
        "If omitted, set skills. Never combine both keys.",
      ),
      required: f(
        true,
        "Set false for an exploratory comparison. Technical blocks and explicit gates still matter.",
        "true.",
      ),
      instructions: f(
        "rules/team.md",
        "Read-only project instructions for a nonempty stack. These affect the comparison and its fingerprint.",
        "No extra instruction file.",
      ),
    },
  ),
  fields(
    "suite",
    "/properties/budget",
    "budget",
    "Budget limits",
    "budget",
    'When replacing the default budget in <code>basset.json</code>, include all keys. See <a href="@budgets">how to estimate usage</a>.',
    budgetFields,
  ),
  fields(
    "suite",
    "/properties/reporters/items/oneOf/1",
    "reporter-package",
    "Reporter packages",
    "reporters[]",
    "In <code>basset.json</code>, a reporter can be a built-in name or this object. The exported <code>suite-reporters.schema.json</code> validates the same list on its own.",
    reporterFields,
  ),
  fields(
    "suite",
    "/properties/gates/items",
    "gate-rules",
    "Gate rules",
    "gates[]",
    'Each rule in <code>basset.json</code> under <code>gates[]</code> or <code>projectGates[]</code> needs a lower bound, an upper bound or both. See <a href="@quality-gates">metric definitions</a>.',
    {
      id: f("passing", "Unique gate ID within this list."),
      metric: f(
        "passRate",
        "Aggregate to compare with the bounds. Use fractions for rates.",
      ),
      min: f(
        0.9,
        "Inclusive minimum. If both bounds exist, min must be at most max.",
        "If omitted, set max to provide an upper bound.",
      ),
      max: f(
        1,
        "Inclusive maximum in metric units.",
        "If omitted, set min to provide a lower bound.",
      ),
      severity: f(
        "block",
        "Action for a known violation. Warn records it, block fails the gate.",
      ),
      missing: f(
        "warn",
        "Action when evidence is missing, including an empty selection.",
      ),
      variant: f(
        "candidate",
        "Filter to one installation ID. Required for delta gates.",
        "All applicable variants.",
      ),
      baseline: f(
        "previous",
        "Subtract the matched reference variant. Select a different variant and run both.",
        "Use the absolute metric.",
      ),
      test: f("note", "Select one known test ID.", "All selected tests."),
      module: f("behavior", "Restrict the test kind.", "All selected modules."),
      profile: f(
        "astra",
        "Select one known subject profile.",
        "All selected profiles.",
      ),
    },
  ),
];
export const glob = section(
  "discovery-patterns",
  "Discovery patterns",
  "<p>In <code>basset.json</code>, the <code>$defs.glob</code> definition applies to each include or exclude string. Use <code>*</code> for characters within one segment, <code>?</code> for one character and <code>**</code> as an entire segment for any depth. Use forward slashes. The maximum length is " +
    schemas.suite.$defs.glob.maxLength +
    " characters.</p><p>" +
    code('{"include":["evals/**/*.test.json","evals/**/*.spec.json"]}') +
    "</p><details><summary>Pattern</summary>" +
    code(schemas.suite.$defs.glob.pattern) +
    "</details>",
);
