import { test } from "node:test";
import assert from "node:assert/strict";
import { policy } from "../src/gate.ts";
const p = policy({ minPassRate: 50, minCoverage: 75 });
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
