import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  checkStructure,
  estimateCheck,
  parseCheck,
} from "../../src/checks/index.ts";
import { gradeActivation } from "../../src/checks/behavior.ts";
import { prepareMaterial } from "../../src/workspace/index.ts";
import { readDocument } from "../../src/checks/document.ts";

const header = "---\nname: routing\ndescription: Select a queue\n---\n";
const skill = "skills/routing";
function workspace(t: { after(f: () => void): unknown }) {
  const root = mkdtempSync(join(tmpdir(), "basset-skill-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, skill);
  mkdirSync(dir, { recursive: true });
  return { root, dir, entry: join(dir, "SKILL.md") };
}
test("a missing or linked root document cannot qualify", async (t) => {
  const { root, dir, entry } = workspace(t);
  assert.equal(
    (await checkStructure(root, skill))[0].reason,
    "skill-document-missing",
  );
  writeFileSync(join(dir, "book.md"), header + "Forward urgent notices today.");
  symlinkSync("book.md", entry);
  assert.equal(
    (await checkStructure(root, skill))[0].reason,
    "unsafe-skill-document",
  );
});
test("parse an entire YAML mapping and match its declared name to the folder", () => {
  for (const [doc, reason] of [
    ["# start", "frontmatter-missing"],
    ["---\nname: routing", "frontmatter-unclosed"],
    ["---\nname: [\n---\n", "yaml-invalid"],
    ["---\n- name\n---\n", "yaml-not-mapping"],
    [
      header.replace("description:", "name: other\ndescription:"),
      "yaml-duplicate-key",
    ],
    [header.replace("routing", "other"), "name-folder-mismatch"],
    [header.replace("name: routing", "name: ''"), "name-empty"],
    [header.replace("name: routing", "name: false"), "name-not-string"],
    [header.replace("Select a queue", ""), "description-empty"],
    [header.replace("Select a queue", "[Hi]"), "description-not-string"],
    [
      header.replace("description:", "hooks: {}\ndescription:"),
      "hooks-not-allowed",
    ],
  ])
    assert.equal(readDocument(doc, "routing").reason, reason);
});
test("metadata, headings, placeholders, comments and repeated descriptions do not count as instructions", () => {
  for (const text of [
    "",
    " # Routing\n",
    "<!-- Fill this in -->",
    "TODO",
    "Select a queue.",
    "![Image](badge.svg)",
    "[Guide](guide.md)",
  ])
    assert.equal(
      readDocument(header + text, "routing").reason,
      "instructions-empty",
      text,
    );
  for (const text of [
    "Escalate immediately.",
    "1. 立即响应。",
    "Do it.",
    "Send the request to [Support](help.md).",
  ])
    assert.equal(
      readDocument("\uFEFF" + header.replaceAll("\n", "\r\n") + text, "routing")
        .reason,
      null,
      text,
    );
});
test("local references are checked transitively without following links outside the skill", async (t) => {
  const { root, dir, entry } = workspace(t);
  writeFileSync(entry, header + "Consult the [desk](desk.md) before routing.");
  const reason = async () => (await checkStructure(root, skill))[0].reason;
  assert.equal(await reason(), "missing-skill-reference");
  writeFileSync(
    join(dir, "desk.md"),
    "Route urgent messages immediately using the [policy](policy.md).",
  );
  assert.equal(await reason(), "missing-skill-reference");
  writeFileSync(join(dir, "policy.md"), "Use the phone for urgent requests.");
  assert.equal(await reason(), "skill-valid");
  writeFileSync(entry, header + "[Desk](desk.md)");
  assert.equal(await reason(), "instructions-empty");
  writeFileSync(entry, header + "Consult the [desk](desk.md) before routing.");
  writeFileSync(join(root, "private.md"), "not part of this skill");
  writeFileSync(join(dir, "policy.md"), "[Note](../../private.md)");
  assert.equal(await reason(), "unsafe-skill-reference");
});
test("activation names refer to unique installed skills and cannot overlap", () => {
  const value = {
    id: "choose",
    kind: "activation",
    skill,
    available: ["skills/draft"],
    prompt: "Route the letter.",
    expect: { load: ["routing"], avoid: ["draft"] },
  };
  assert.equal(estimateCheck(parseCheck(value)).sessions, 1);
  for (const expect of [
    { load: ["missing"] },
    { avoid: ["draft", "draft"] },
    { load: ["routing"], avoid: ["routing"] },
    {},
  ])
    assert.throws(() => parseCheck({ ...value, expect }));
  assert.throws(() => parseCheck({ ...value, available: ["another/routing"] }));
  assert.throws(() => parseCheck({ ...value, available: ["../../private"] }));
  assert.equal(
    estimateCheck(parseCheck({ id: "shape", kind: "structure", skill }))
      .sessions,
    0,
  );
});
test("grade load and avoid independently from the recorded activation state", () => {
  for (const [state, expected, reason] of [
    ["native", "loaded", "skill-native"],
    ["content", "loaded", "skill-content"],
    ["path", "loaded", "skill-path"],
    ["attempt", "not-loaded", "skill-attempt"],
    ["unknown", "not-loaded", "skill-not-loaded"],
  ] as const) {
    for (const requirement of ["load", "avoid"] as const) {
      const expectedStatus =
        requirement === "load"
          ? expected === "loaded"
            ? "pass"
            : "fail"
          : expected === "loaded"
            ? "fail"
            : "pass";
      assert.deepEqual(gradeActivation(requirement, state), {
        activation: expected,
        status: expectedStatus,
        reason,
      });
    }
  }
});

test("bind separate SKILL.md documents to their declared folders", (t) => {
  const { root, entry } = workspace(t);
  const related = "skills/routing-extra";
  mkdirSync(join(root, related));
  writeFileSync(entry, header + "Route orders by destination.");
  writeFileSync(
    join(root, related, "SKILL.md"),
    header.replace("routing", "routing-extra") + "Route express freight.",
  );
  const { inputs } = prepareMaterial(root, [skill, related]);
  assert.deepEqual(
    inputs.map((i) => i.path),
    [skill + "/SKILL.md", related + "/SKILL.md"],
  );
  assert.notEqual(inputs[0].sha256, inputs[1].sha256);
  const test = {
    id: "choose",
    kind: "activation",
    prompt: "Route my order.",
    skill,
    available: [related],
  };
  assert.doesNotThrow(() =>
    parseCheck({
      ...test,
      expect: { load: ["routing"], avoid: ["routing-extra"] },
    }),
  );
  assert.throws(() => parseCheck({ ...test, expect: { load: ["SKILL.md"] } }));
  assert.throws(() => parseCheck({ ...test, expect: { load: ["rout"] } }));
});

test("combine target assertions, reject missing values, illegal operations and collisions", () => {
  const base = {
    id: "desk",
    kind: "behavior",
    skill,
    prompt: "Update the letter.",
  };
  const assertions = [
    { type: "file", id: "approval", path: "draft/name", op: "changed" },
    { type: "directory", id: "folder", path: "archive", op: "created" },
    {
      type: "command",
      id: "check",
      argv: ["node", "--check", "draft/index.mjs"],
    },
    { type: "answer", id: "notice", op: "contains", value: "Done" },
  ];
  assert.equal(estimateCheck(parseCheck({ ...base, assertions })).sessions, 1);
  for (const bad of [
    { ...assertions[0], value: "no" },
    { ...assertions[1], op: "changed" },
    { ...assertions[2], path: "x" },
    { ...assertions[3], value: "" },
  ])
    assert.throws(() => parseCheck({ ...base, assertions: [bad] }));
  assert.throws(() =>
    parseCheck({ ...base, assertions: [...assertions, assertions[0]] }),
  );
  assert.throws(() => parseCheck(base));
});
