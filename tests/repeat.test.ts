import { test } from "node:test";
import assert from "node:assert/strict";
import { compare } from "../src/metrics.ts";
import type { Row } from "../src/plan.ts";
test("repeat token deltas include both calls and checks survive reviewer interruption", () => {
  const before: Row = {
    key: "a/1",
    agent: "one",
    judge: "two",
    n: 1,
    profile: "local",
    delivery: "injected",
    adapter: "test",
    model: "m",
    version: "1",
    ms: 1,
    requested: ["a"],
    staged: ["a"],
    inputsComplete: true,
    status: "passed",
    revision: "r",
    test: "t",
    usage: { totalTokens: 100 },
    repeatUsage: { totalTokens: 100 },
    check: { verdict: "pass", failed: [] },
    review: { model: "r", adapter: "test", version: "1", ms: 1, pass: true },
  };
  const after: Row = {
    ...before,
    repeatUsage: { totalTokens: 500 },
    review: undefined,
    status: "failed",
    check: { verdict: "fail", failed: ["one"] },
  };
  compare(after, [before]);
  assert.equal(after.delta?.checks, "regression");
  assert.equal(after.delta?.tokens, 400);
  assert.equal(after.delta?.quality, undefined);
  after.repeatUsage = null;
  compare(after, [before]);
  assert.equal(after.delta?.tokens, undefined);
});
