import test from "node:test";
import assert from "node:assert/strict";
import { readAssertions } from "../src/assertions.ts";
test("validate the closed assertion vocabulary and reject ambiguous paths", () => {
  assert.equal(readAssertions(undefined), undefined);
  for (const a of [
    null,
    [],
    {},
    [null],
    [{ type: "invalid" }],
    [{ type: "command.none", severity: "error" }],
    [{ type: "command.none", pattern: "rm" }],
    [{ type: "command.executed", pattern: ".*" }],
    [{ type: "events.inOrder", steps: ["edit"] }],
    [{ type: "events.inOrder", steps: ["edit", "mystery"] }],
    [{ type: "skill.loaded", name: "bad/path" }],
    [{ type: "judge", expected: " " }],
    [
      { type: "judge", expected: "one" },
      { type: "judge", expected: "two" },
    ],
  ])
    assert.throws(() => readAssertions(a));
  for (const path of ["..", "/a", "d/../a", "C:/tmp", "a\\b", "a//b", "a/."])
    assert.throws(() => readAssertions([{ type: "file.exists", path }]));
});
test("public assertion IDs are short and unique", () => {
  const rule = { type: "command.none", id: "no-execution" };
  assert.deepEqual(readAssertions([rule]), [rule]);
  assert.throws(() => readAssertions([rule, rule]));
  assert.throws(() => readAssertions([{ ...rule, id: "<script>" }]));
});
