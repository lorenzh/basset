import test from "node:test";
import assert from "node:assert/strict";
import { readBehavior } from "../src/behavior.ts";

const mutation = {
  id: "wrong",
  target: "app.mjs",
  replacement: "checks/fault.mjs",
};
const input = { check: "checks/1.mjs", mutations: [mutation] };
const body = "export const answer=42";
test("behavior definitions require bounded local scripts and valid fixture targets", () => {
  const read = (raw: unknown) =>
    readBehavior(raw, { "app.mjs": body }, () => body);
  assert.equal(read(undefined), undefined);
  assert.equal(read(input)?.mutations[0].code, body);
  for (const invalid of [
    null,
    {},
    { ...input, check: "checks/../leak.mjs" },
    { ...input, baseline: "unknown.mjs" },
    { ...input, mutations: [mutation, mutation] },
    { ...input, mutations: [{ ...mutation, target: "../app.mjs" }] },
    { ...input, command: "run" },
    { ...input, mutations: null },
    { ...input, mutations: [{ ...mutation, id: "<script>" }] },
  ])
    assert.throws(() => read(invalid));
});
