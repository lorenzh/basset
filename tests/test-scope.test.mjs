import { test } from "node:test";
import assert from "node:assert/strict";
import { validateScope } from "../scripts/test-scope.mjs";

const structure = ["tests/example.test.ts"];
const live = ["tests/agent.live.mjs"];
const all = [...structure, ...live];
const scope = { structure, live };
const empty = () => "";

test("the test list is exhaustive, disjoint and never discovers live cases", () => {
  assert.deepEqual(validateScope(scope, all, [], empty), structure);
  assert.throws(
    () => validateScope(scope, [...all, "tests/new.test.ts"], [], empty),
    /Unclassified/,
  );
  assert.throws(() => validateScope(scope, live, [], empty), /Missing/);
  assert.throws(
    () => validateScope({ structure, live: all }, all, [], empty),
    /distinct/,
  );
  assert.throws(() => validateScope(scope, all, live, empty), /approved/);
  assert.throws(() => validateScope(scope, all, ["--test"], empty), /approved/);
});

test("explicit live flags and agent imports block structural execution", () => {
  const forbidden = ["live", "local", "use-login"].map((flag) => "--" + flag);
  for (const source of [
    ...forbidden,
    "../src/" + "live/index.ts",
    "../src/" + "agent.ts",
  ])
    assert.throws(
      () => validateScope(scope, all, [], () => source),
      /Live entry/,
    );
});
