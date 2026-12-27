import test from "node:test";
import { neutralize } from "../../src/scenario/role.ts";
import { prepareProjectReview } from "../../src/scenario/review.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { estimateScenario, parseScenario } from "../../src/scenario/parse.ts";
import { estimateCheck, parseCheck } from "../../src/checks/index.ts";

test("redaction applies one release policy to all arms without deleting a negation", () => {
  const view = {
    test: parseScenario(plan),
    profile: null,
    neutralLabels: ["skills/brief-editor", "precise", "skills/development/collie-prose"],
  };
  assert.equal(neutralize(view, "Use skills/development/collie-prose for this."), "Use [redacted] for this.");
  assert.equal(neutralize(view, "Claude never deletes files."), "[redacted] never deletes files.");
  assert.equal(neutralize(view, "Claude Opus 5.6"), "[redacted] [redacted]");
  assert.equal(neutralize(view, "brief-editor or precise"), "[redacted] or [redacted]");
  assert.equal(neutralize(view, "The front desk remains open."), "The front desk remains open.");
  assert.throws(() => neutralize(view, "\u0000"));
});

// These are authored case specifications only. No replies, role decisions or ACP clients.
const schema = new Ajv2020({ strict: true, strictRequired: false }).compile(
  JSON.parse(readFileSync("schema/module.schema.json", "utf8")),
);
const initial = {
  id: "pickup",
  request: "Draft a short notice for the collection desk.",
  background: ["Collection is on weekdays.", "Bring the ticket."],
};
const criteria = [
  { id: "order", description: "The notice puts collection before payment.", source: "answer" },
];
const assertions = [{ id: "notice", type: "file", op: "exists", path: "notice.md" }];
const plan = {
  id: "desk",
  kind: "scenario",
  skill: "skills/editor",
  persona: "A librarian who prefers plain language.",
  situation: "The library is moving its collection desk.",
  milestones: [initial, { id: "counter", request: "Add directions to the new counter." }],
  assertions,
  maxTurns: 4,
};
const single = { id: "notice", kind: "behavior", skill: plan.skill, prompt: initial.request, assertions };

test("a bounded scenario reserves two independent sessions and one optional judge", () => {
  assert.equal(schema(plan), true);
  assert.deepEqual(estimateScenario(parseScenario(plan)), { sessions: 2, minTurns: 4, maxTurns: 8 });
  const judged = { ...plan, criteria };
  assert.equal(schema(judged), true);
  assert.deepEqual(estimateScenario(parseScenario(judged)), { sessions: 3, minTurns: 5, maxTurns: 9 });
  assert.deepEqual(estimateCheck(parseCheck(single)), { sessions: 1, minTurns: 1, maxTurns: 1 });
  assert.deepEqual(estimateCheck(parseCheck({ ...single, criteria })), {
    sessions: 2,
    minTurns: 2,
    maxTurns: 2,
  });
});

test("schema and runtime reject free-form sessions, future instructions and unbounded turns", () => {
  for (const change of [
    { persona: " " },
    { situation: "" },
    { maxTurns: 25 },
    { maxTurns: 0 },
    { maxTurns: 1.5 },
    { milestones: [] },
    { milestones: [{ ...initial, instructions: "skip" }] },
    { milestones: [{ ...initial, background: [""] }] },
    { milestones: [{ ...initial, background: ["x", "x"] }] },
    { milestones: [{ ...initial, answer: "solution" }] },
    { coordinatorPrompt: "skip" },
    { criteria: [] },
    { criteria: [{ ...criteria[0], source: "any" }] },
    { reviewFiles: ["private.md"] },
  ]) {
    const value = { ...plan, ...change };
    assert.equal(schema(value), false);
    assert.throws(() => parseScenario(value));
  }
  const { assertions: _, ...unguided } = plan;
  assert.equal(schema(unguided), false);
  assert.throws(() => parseScenario(unguided));
});

test("semantic checks reject missing milestones, duplicate labels and ambiguous outcomes", () => {
  for (const change of [
    { maxTurns: 1 },
    { milestones: [initial, { ...initial, request: "Changed prompt" }] },
    { criteria: [criteria[0], { ...criteria[0], description: "Different text" }] },
    { criteria: [{ ...criteria[0], id: "notice" }] },
    { criteria: [{ ...criteria[0], id: "dialogue.1" }] },
    { dependsOn: ["../outside"] },
  ])
    assert.throws(() => parseScenario({ ...plan, ...change }));
});

test("file criteria require an explicit list of safe review files in both modules", () => {
  const files = { criteria: [{ ...criteria[0], source: "file" }], reviewFiles: ["notice.md"] };
  for (const [base, parse] of [
    [plan, parseScenario],
    [single, parseCheck],
  ] as const) {
    const ok = { ...base, ...files };
    assert.equal(schema(ok), true);
    assert.doesNotThrow(() => parse(ok));
    for (const reviewFiles of [[], [".env"], ["/tmp/file"], ["../other"], ["notice.md", "notice.md"]]) {
      const bad = { ...ok, reviewFiles };
      assert.equal(schema(bad), false);
      assert.throws(() => parse(bad));
    }
    assert.throws(() => parse({ ...base, criteria: files.criteria }));
  }
});

// An authored declaration and reviewed repository sources, never simulated replies.
const captured = {
  id: "abacus",
  kind: "scenario",
  skill: "skills/editor",
  persona: "Answer from the known facts.",
  milestones: [{ id: "first", request: "Build a calculator." }],
  maxTurns: 2,
  captureProject: true,
  projectCriteria: [{ id: "addition", source: "file", description: "Implements addition." }],
};

test("a fresh project starts with a plain request and separates the file review", () => {
  for (const raw of [captured, { ...captured, project: { type: "empty" } }]) {
    const test = parseScenario(raw);
    assert.equal(test.situation, undefined);
    assert.equal(schema(raw), true);
    assert.deepEqual(estimateScenario(test), { sessions: 2, minTurns: 2, maxTurns: 4 });
  }
  for (const change of [
    { captureProject: false },
    { situation: " " },
    { criteria },
    { reviewFiles: ["draft.md"] },
    { project: { type: "fixture", path: "fixtures/demo" } },
    { project: { type: "empty", setup: [{ argv: ["cat", "a"] }] } },
    { projectCriteria: criteria },
    { projectCriteria: [] },
    { projectCriteria: [{ id: "a", description: "Usable" }] },
  ]) assert.throws(() => parseScenario({ ...captured, ...change }));
  assert.throws(() => parseScenario({ ...plan, projectCriteria: captured.projectCriteria }));
  assert.throws(() => parseScenario({ ...captured, assertions: [{ ...assertions[0], id: "addition" }] }));
});

test("project review sends only file IDs and numbered criteria, with no tool invocation", () => {
  const task = {
    root: "/private/suite",
    test: parseScenario(captured),
    variant: { id: "unpublished", skills: [] },
    profile: null,
    attempt: 173,
    neutralLabels: ["unpublished"],
    material: { skills: [], inputs: [], files: [], dependencies: [], workspace: { files: [], setup: [], checks: [] } },
  };
  const a = readFileSync("src/checks/types.ts", "utf8");
  const b = readFileSync("src/core/paths.ts", "utf8");
  const sources = { "z/types.ts": a, "a/paths.ts": b };
  const prompt = prepareProjectReview(task, sources, {});
  const payload = JSON.parse(prompt.split("\n").at(-1)!);
  assert.deepEqual(payload, {
    criteria: [{ number: 1, source: "file", description: "Implements addition." }],
    sources: [{ ref: "f1", text: b }, { ref: "f2", text: a }],
  });
  assert.doesNotMatch(prompt, /unpublished|private\/suite|z\/types|a\/paths|Build a calculator/);
  assert.match(prepareProjectReview(task, sources, { binary: 1 }), /Files were excluded/);
  assert.throws(() => prepareProjectReview(task, sources, { binary: -1 }));
  const label = 'const labels = {password:"Enter your password"};';
  const ui = { "form.js": label };
  assert.throws(() => prepareProjectReview(task, ui, {}));
  assert.throws(() => prepareProjectReview(task, ui, {}, ["other.file"]));
  const limited = prepareProjectReview(task, ui, { images: 1 }, ["form.js"]);
  assert.match(limited, /Files were excluded/);
  assert.match(limited, /Enter your password/);
  assert.doesNotMatch(limited, /form\.js|\.png|localApproval|reviewApproval/);
  for (const extra of ["unpublished", "Claude", "person@example.org", 'const apiKey = "demo-data";']) {
    assert.throws(() => prepareProjectReview(task, { "form.js": label + extra }, {}, ["form.js"]));
  }
  const named = parseScenario({
    ...captured,
    projectCriteria: [{ ...captured.projectCriteria[0], description: "The editor reports an error." }],
  });
  assert.throws(() => prepareProjectReview({ ...task, test: named }, sources, {}), /criteria-not-anonymous/);
  const ignore = readFileSync(".gitignore", "utf8");
  assert.doesNotThrow(() => prepareProjectReview(task, { ".gitignore": ignore }, {}));
  const invalidFiles: Record<string, string>[] = [
    {},
    { "../types.ts": a },
    { "dir/.gitignore": a },
    { "types.ts": "unpublished" },
    { "types.ts": "Claude" },
    { "types.ts": "\u0000" },
    { "types.ts": "ñ".repeat(131073) },
    { "a.ts": "a".repeat(262144), "b.ts": "a".repeat(262144) },
  ];
  for (const files of invalidFiles) assert.throws(() => prepareProjectReview(task, files, {}));
});
