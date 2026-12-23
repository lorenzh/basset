import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateGate, policy, enforce } from "../src/gate.ts";
import type { Row } from "../src/plan.ts";

const p = policy({ minPassRate: 50, minCoverage: 75 });
function trial(pass?: boolean, agent = "a"): Row {
  return {
    key: "one/1",
    agent,
    n: 1,
    status: pass === undefined ? "unknown" : "executed",
    inputsComplete: true,
    judge: "other",
    test: "t",
    revision: "r",
    review: { pass, model: "fake", version: "1", ms: 1 },
  };
}
test("pass rate excludes unknowns and coverage counts them", () => {
  const data = [trial(true), trial(false), trial(true), trial()];
  const result = evaluateGate(data, p);
  assert.equal(result.groups[0].coverage, 75);
  assert.equal(result.groups[0].passRate, 200 / 3);
  assert.equal(result.code, 0);
  assert.equal(enforce(result, 2, data), 0);
  assert.equal(evaluateGate(data, { ...p, minPassRate: 66.67 }).code, 1);
  assert.equal(evaluateGate(data, { ...p, minCoverage: 75.01 }).code, 2);
  assert.equal(evaluateGate(data, { ...p, criticalCases: ["one/1"] }).code, 2);
});
test("a strong agent cannot hide a weak one or a critical failure", () => {
  const data = [trial(true), trial(true), trial(false, "b")];
  assert.equal(evaluateGate(data, p).code, 1);
  const result = evaluateGate(data, {
    ...p,
    minPassRate: 0,
    criticalCases: ["one/1"],
    reportOnly: true,
  });
  assert.equal(result.code, 1);
  assert.equal(enforce(result, 0, data), 0);
  assert.equal(
    evaluateGate(data, { ...result.policy, maxCriticalFailures: 1 }).code,
    0,
  );
});
test("missing inputs, no evidence, no rows or interrupted sessions cannot pass", () => {
  for (const data of [
    [],
    [trial()],
    [{ ...trial(true), inputsComplete: false }],
    [{ ...trial(true), judge: undefined }],
    [trial(true), { ...trial(false), status: "incomplete" }],
  ]) {
    assert.equal(
      evaluateGate(data, { minPassRate: 0, minCoverage: 0 }).code,
      2,
    );
  }
  assert.equal(evaluateGate([trial(true)], p, ["missing"]).code, 2);
});
test("regression requires compatible evidence or exact baseline reuse", () => {
  const strict = { ...p, failOnRegression: true, minPassRate: 0 };
  assert.equal(evaluateGate([trial(true)], strict).code, 2);
  assert.equal(
    evaluateGate([{ ...trial(true), source: "reused" }], strict).code,
    0,
  );
  assert.equal(
    evaluateGate([{ ...trial(false), delta: { quality: -1, ms: 4 } }], strict)
      .code,
    1,
  );
  assert.equal(
    evaluateGate([{ ...trial(false), delta: { quality: 0, ms: 4 } }], strict)
      .code,
    0,
  );
});
test("invalid configuration fails before scoring", () => {
  for (const invalid of [
    {},
    { minCoverage: undefined },
    { minPassRate: -1 },
    { minPassRate: 101 },
    { minCoverage: "50" },
    { criticalCases: ["bad"] },
    { reportOnly: "false" },
    { maxCriticalFailures: 1 },
    { minCovrage: 90 },
  ])
    assert.throws(() =>
      policy(Object.keys(invalid).length ? { ...p, ...invalid } : invalid),
    );
});
