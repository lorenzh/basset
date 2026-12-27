import { fields, field as f, section } from "./html.mjs";
const def = (name, ...args) => fields("module", "/$defs/" + name, ...args);
const checkId = f(
  "summary",
  "Unique within this test. Use different IDs for assertions and criteria. Scenario reserves IDs starting with dialogue. for protocol checks.",
);
const base = (kind, meaning) => ({
  kind: f(kind, meaning),
  id: f(
    "route-note",
    "Unique test ID across all selected files. Filter with --id.",
  ),
  skill: f(
    "skills/note",
    "Project-relative directory containing SKILL.md. It identifies the target even when a variant changes the installed skills. Filter with --skill.",
  ),
  dependsOn: f(
    ["fixtures/input.md"],
    "Extra project files that invalidate a cached result when changed. They do not become workspace fixtures automatically.",
    "No additional dependencies.",
  ),
});
const prompt = f(
  "Write a short note.",
  "The user message sent to the subject. Only use text you have permission to share.",
);
const project = f(
  { type: "empty" },
  "Prepare a separate working directory. Pick a Project form below.",
  "Start with an empty project.",
);
const criterion = {
  id: "short",
  description: "The answer fits on one line.",
  source: "answer",
};
const assertion = {
  id: "header",
  type: "answer",
  op: "contains",
  value: "Title",
};
const quality = {
  assertions: f(
    [assertion],
    "Deterministic checks against the final observation. These checks do not start a judge.",
    "No deterministic assertions.",
  ),
  criteria: f(
    [criterion],
    "Use one separate judge session for all criteria for this attempt.",
    "No inline judgment.",
  ),
  reviewFiles: f(
    ["summary.md"],
    "Exact workspace paths that the judge may inspect. Requires criteria. File-based criteria require this list.",
    "No files supplied to the judge.",
  ),
};
const milestone = { id: "draft", request: "Write a short note." };
const perturbation = {
  selector: "body",
  property: "min-width",
  value: "1200px",
  important: true,
};
const cmd = { argv: ["node", "--check", "main.js"] };
const commandFields = {
  argv: f(
    cmd.argv,
    "Executable and arguments as separate array entries. The runner accepts a limited command set without a shell.",
  ),
  timeoutSeconds: f(15, "Maximum command time in seconds.", "15 seconds."),
};
const setup = f(
  [cmd],
  "Run these checked commands in order before the subject starts.",
  "No setup.",
);
const repoPath = f(
  "fixtures/sample",
  "Project-relative path to the local repository.",
);
const filename = f("summary.md", "Workspace-relative file to inspect.");
const compare = {
  op: f(
    "contains",
    "Exact, case-sensitive equality, substring presence or substring absence.",
  ),
  value: f(
    "Title",
    "Literal text, unchanged. Answer checks trim the observed answer first. File checks use the original file text. Only file equals accepts an empty or whitespace-only literal.",
  ),
};
const at = "In a test file under <code>evals/</code>, ";
export const modules = [
  def(
    "Structure",
    "structure",
    "Structure",
    "",
    at +
      'choose <code>kind: "structure"</code> for offline validation. This module has no profile or agent cost.',
    {
      ...base(
        "structure",
        "Check the skill document and its local references with the structural validator.",
      ),
    },
  ),
  def(
    "ActivationCase",
    "activation",
    "Activation",
    "",
    at +
      'use <code>kind: "activation"</code> to test routing in one subject session. The schema calls this object <code>ActivationCase</code>.',
    {
      ...base(
        "activation",
        "Check recorded skill loading in a completed session.",
      ),
      prompt,
      project,
      available: f(
        ["skills/calendar"],
        "Other skill directories presented alongside the target. Each must have a distinct skill name.",
        "Only the target is registered.",
      ),
      expect: f(
        { load: ["note"], avoid: ["calendar"] },
        "Choose at least one load or avoid expectation. See Activation expectations below.",
      ),
    },
  ),
  def(
    "Behavior",
    "behavior",
    "Behavior",
    "",
    at +
      "choose at least one assertion or criterion. Each fresh attempt needs a subject and, for criteria, a judge.",
    {
      ...base("behavior", "Check the result of a single user request."),
      prompt,
      project,
      ...quality,
    },
  ),
  def(
    "Scenario",
    "scenario",
    "Scenario",
    "",
    at +
      "supply assertions, criteria or project capture. For each fresh attempt, budget a subject and coordinator, plus a judge for inline criteria.",
    {
      ...base(
        "scenario",
        "Run an adaptive conversation with ordered milestones. Select by --scenario or --id.",
      ),
      project,
      ...quality,
      situation: f(
        "I need a short team update.",
        "Context for the opening request. Required unless captureProject is true.",
        "Only in capture mode. The first request can then stand alone.",
      ),
      persona: f(
        "A team lead preparing a status update.",
        "Role for the coordinator acting as the user. Keep future answers and scoring rules out of this text.",
      ),
      milestones: f(
        [milestone],
        "Ordered goals for the coordinator. See the fields below.",
      ),
      maxTurns: f(
        3,
        "Ceiling on subject turns across all milestones. Allow at least one per milestone and room for follow-up questions.",
      ),
      captureProject: f(
        true,
        "Capture a private empty-project exercise at each completed milestone. Requires --project-out for a real capture. Omit criteria and reviewFiles. Project must be empty without setup.",
        "No project export.",
      ),
      projectCriteria: f(
        [
          {
            id: "guide",
            description: "The guide explains setup.",
            source: "file",
          },
        ],
        "Deferred file-only review of the final captured milestone. Requires captureProject. It uses a separate review-project command and one judge session.",
        "No deferred criteria.",
      ),
    },
  ),
  def(
    "Scenario/properties/milestones/items",
    "milestones",
    "Scenario milestones",
    "milestones[]",
    "Each object describes one step in the same scenario test file. The coordinator receives the active step as the conversation progresses.",
    {
      id: f("draft", "Unique name within the ordered milestones."),
      request: f(
        milestone.request,
        "Request to deliver at this step. Do not include hidden evaluation rules.",
      ),
      background: f(
        ["The deadline is Friday."],
        "Facts released for follow-up answers during this step.",
        "No additional facts.",
      ),
      perturbation: f(
        perturbation,
        "Introduce a controlled layout defect before this request. Only one later milestone can use it in a private capture exercise.",
        "Leave the project unchanged between steps.",
      ),
    },
  ),
  def(
    "Scenario/properties/milestones/items/properties/perturbation",
    "perturbation",
    "Layout perturbation",
    "milestones[].perturbation",
    "Private synthetic projects only. Explicitly approve with <code>--allow-perturbation</code> and the required private capture flags. A failed intervention is a technical stop.",
    {
      selector: f("body", "HTML element to target. Select an allowed tag."),
      property: f("min-width", "Single CSS layout property to change."),
      value: f(
        "1200px",
        "Positive one-to-four-digit integer and an allowed unit, with no spaces.",
      ),
      important: f(
        true,
        "Whether the declaration carries the CSS important flag.",
      ),
    },
  ),
  def(
    "Activation",
    "expect",
    "Activation expectations",
    "expect",
    "In an Activation test, name registered skills by directory basename. Use each name at most once across both lists. A failed or unrecorded session cannot satisfy an avoidance expectation.",
    {
      load: f(
        ["note"],
        "Each named skill must have a qualifying recorded load.",
        "If omitted, set at least one avoid target.",
      ),
      avoid: f(
        ["calendar"],
        "Each named skill must have no qualifying load in the completed record.",
        "If omitted, set at least one load target.",
      ),
    },
  ),
  def(
    "Scenario/properties/projectCriteria/items/allOf/1",
    "project-criterion",
    "Deferred project criteria",
    "projectCriteria[]",
    'For a captured Scenario, use the same id and description fields as <a href="#criterion">Criterion</a>. Each project criterion has one additional constraint.',
    {
      source: f(
        "file",
        "Restrict judgment to the approved final project files. Set this key explicitly on every project criterion.",
      ),
    },
  ),
  def(
    "Criterion",
    "criterion",
    "Review criteria",
    "criteria[]",
    "In a Behavior or Scenario test use one object per criterion. Scenario <code>projectCriteria[]</code> uses this object with a mandatory <code>source</code> of <code>file</code>.",
    {
      id: checkId,
      description: f(
        criterion.description,
        "State one independently assessable condition. Avoid skill, provider and variant labels in a blind review.",
      ),
      source: f(
        "answer",
        "Restrict evidence to the answer or selected files. File-only review cannot rely on a claim that a file was written.",
        "Use available evidence. Deferred project review always requires file.",
      ),
    },
  ),
  ...["empty", "fixture", "repo"].map((type, i) =>
    def(
      "Project/oneOf/" + i,
      "project-" + type,
      "Project · " + type,
      "project",
      "Set this object in an Activation, Behavior or Scenario test. " +
        [
          "Choose an empty workspace to start from scratch.",
          "Copy checked files from a local fixture tree.",
          "Prepare a local checkout first. Pin its full revision. Select files to limit the checkout content exposed to the subject.",
        ][i],
      {
        type: f(
          type,
          [
            "Start with no fixture files.",
            "Use a fixture directory.",
            "Read files from a pinned Git tree.",
          ][i],
        ),
        setup,
        ...(i === 1
          ? {
              path: f(
                "fixtures/demo",
                "Directory of safe input files under the project root.",
              ),
            }
          : {}),
        ...(i === 2
          ? {
              path: repoPath,
              commit: f(
                "a".repeat(40),
                "Exact Git object ID. Replace this illustrative hash with the actual revision.",
              ),
              files: f(
                ["README.md", "src/main.js"],
                "Explicit file paths relative to the repository. Include all needed inputs.",
                "Use the repository tree subject to input safety limits.",
              ),
            }
          : {}),
      },
    ),
  ),
  def(
    "Command",
    "command",
    "Setup commands",
    "project.setup[]",
    "In the test file the runner accepts <code>node</code>, <code>cat</code>, <code>test</code>, <code>grep</code>, <code>true</code>, <code>false</code>, <code>wc</code>, <code>ls</code>, <code>mkdir</code>, <code>cp</code>, <code>mv</code>, <code>rm</code>, <code>touch</code>, <code>printf</code>, <code>sort</code>, <code>diff</code>, <code>head</code> and <code>tail</code>. Node requires project paths. Optional <code>--test</code> accepts one or more paths and <code>--check</code> exactly one. Inspect all executable project code. Never use untrusted fixtures.",
    commandFields,
  ),
  ...[
    [
      "answer",
      "Answer text",
      { ...compare },
      "Compare the final subject answer.",
    ],
    [
      "file",
      "File state",
      {
        path: filename,
        op: f(
          "changed",
          "Check existence, absence, creation or change relative to the initial workspace where applicable.",
        ),
      },
      "Inspect a file without prescribing its contents.",
    ],
    [
      "file",
      "File contents",
      { path: filename, ...compare },
      "Compare the captured contents of one file.",
    ],
    [
      "directory",
      "Directory state",
      {
        path: f("docs", "Workspace-relative directory."),
        op: f(
          "exists",
          "Check whether the directory exists, is absent or was created.",
        ),
      },
      "Inspect a directory.",
    ],
    [
      "command",
      "Command status",
      commandFields,
      "Require a successful command exit. The same restrictions apply as for setup commands.",
    ],
  ].map(([type, title, props, help], i) =>
    def(
      "Assertion/oneOf/" + i,
      "assertion-" + i,
      title,
      "assertions[]",
      "In a Behavior or Scenario file, use one assertion per object. " + help,
      { id: checkId, type: f(type, help), ...props },
    ),
  ),
];
export const moduleHtml = modules
  .map(
    (m) =>
      (m.id === "project-empty"
        ? section(
            "project",
            "Project",
            "<p>Choose an empty directory, a fixture or a repository. Paths must be relative and safe. Omit project for an empty workspace.</p>",
          )
        : m.id === "assertion-0"
          ? section(
              "assertion",
              "Assertion",
              "<p>Choose exactly one form per entry. Give each check an ID and keep comparison text literal.</p>",
            )
          : "") + m.html,
  )
  .join("");
