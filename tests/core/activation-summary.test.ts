import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { activationSummary, gate, loadResult, plan, run, type ResultRow } from "../../src/index.ts";
import { confirmedAccess, observedVanilla } from "../../src/core/activation-summary.ts";

// These are excerpts of real RC1 and development observations. See docs/core/activation.md.
// Corruptions below exercise evidence validation only. Never count them as runs.
const excerpt = async (file: string): Promise<ResultRow[]> =>
  JSON.parse(await readFile(resolve("tests/fixtures", file), "utf8"));
const [native, content, missing, ...conversation] = await excerpt("activation.json");
const [skill, vanilla, otherVanilla, otherSkill] = await excerpt("comparison.json");
const root = resolve("examples/concept");
const none = { pass: 0, fail: 0, unknown: 0 };

test("a plan and an unavailable executor give no observation or rule failure", async () => {
  const prior = await loadResult(resolve(root, "result.json"));
  for (const rows of [[], prior.rows]) {
    assert.deepEqual(activationSummary(rows), {
      access: "not-applicable",
      discovery: "not-applicable",
      execution: "not-applicable",
      rules: none,
    });
  }
  const task = await plan({ root, scope: "full", live: true });
  const result = await (await run(task)).result;
  const blocked = result.rows.find((r) => r.kind === "discovery" && r.status === "blocked");
  assert.ok(blocked);
  assert.deepEqual(activationSummary([blocked]), {
    access: "unknown",
    discovery: "unknown",
    execution: "unknown",
    rules: none,
  });
  assert.equal(result.exit, 2);
});

test("discovery is independent of observed turns, skill availability and outcome checks", () => {
  for (const [row, access] of [
    [native, "native"],
    [content, "content"],
    [missing, "unknown"],
  ] as const) {
    assert.equal(confirmedAccess(row), access !== "unknown");
    const result = activationSummary([row]);
    assert.deepEqual(result, {
      access,
      discovery: access === "unknown" ? "unknown" : "pass",
      execution: "observed",
      rules: none,
    });
    assert.deepEqual(activationSummary([{ ...row, reason: "" }]), result);
  }
  assert.equal(activationSummary([{ ...missing, reason: native.reason }]).access, "unknown");
});

test("a measured comparison turn can satisfy its metric with no access evidence", () => {
  for (const row of [skill, vanilla, otherVanilla, otherSkill]) {
    const control = row.check === "vanilla-outcome";
    assert.equal(confirmedAccess(row), false);
    assert.equal(observedVanilla(row), control);
    assert.deepEqual(activationSummary([row]), {
      access: control ? "not-applicable" : "unknown",
      execution: "observed",
      discovery: "not-applicable",
      rules: { pass: 1, fail: 0, unknown: 0 },
    });
  }
});

test("a later pass retains the earlier failure without attributing another access", () => {
  const [first, , later, history] = conversation;
  assert.equal(gate(conversation), 1);
  assert.deepEqual(activationSummary(conversation), {
    access: "native",
    discovery: "not-applicable",
    execution: "observed",
    rules: { pass: 3, fail: 1, unknown: 0 },
  });
  assert.equal(confirmedAccess(first), true);
  assert.equal(confirmedAccess(later), false);
  assert.equal(confirmedAccess(history), false);
  assert.deepEqual(activationSummary([history]), {
    access: "unknown",
    discovery: "not-applicable",
    execution: "observed",
    rules: { pass: 1, fail: 0, unknown: 0 },
  });
  assert.equal(gate(conversation), 1);
});

test("inconsistent row metadata invalidates a group even with the same session digest", () => {
  const [first, , later] = conversation;
  for (const change of [
    { id: "other" },
    { profile: "other" },
    { attempt: later.attempt + 1 },
    { origin: { ...later.origin, runId: "other" } },
    { source: "reused" as const },
  ]) {
    assert.deepEqual(activationSummary([first, { ...later, ...change }]), {
      access: "unknown",
      discovery: "not-applicable",
      execution: "unknown",
      rules: { pass: 0, fail: 0, unknown: 2 },
    });
  }
});

test("every binding component must be present on the same row", () => {
  for (const row of [native, content, skill, vanilla]) {
    for (const token of row.evidence.filter((e) => !e.startsWith("access-"))) {
      const dropped = { ...row, evidence: row.evidence.filter((e) => e !== token) };
      assert.equal(confirmedAccess(dropped), false);
      assert.equal(observedVanilla(dropped), false);
      assert.equal(activationSummary([dropped]).execution, "unknown");
    }
  }
  for (const token of ["profile-", "session-", "skill-", "before-", "after-", "turn-"]) {
    const evidence = native.evidence.map((e) => (e.startsWith(token) ? e.slice(0, -1) : e));
    assert.equal(confirmedAccess({ ...native, evidence }), false);
  }
});

test("a different arm, session, profile or attempt cannot lend a missing observation", () => {
  for (const pair of [
    [native, content],
    [skill, vanilla],
    [skill, otherSkill],
    [native, missing],
  ]) {
    const summary = activationSummary(pair);
    assert.equal(summary.execution, "unknown");
    assert.equal(summary.access, "unknown");
    assert.equal(summary.rules.pass, 0);
  }
  const secondSession = content.evidence.find((e) => e.startsWith("session-"))!;
  assert.equal(confirmedAccess({ ...native, evidence: [...native.evidence, secondSession] }), false);
  for (const marker of native.evidence.filter((e) => /^(access|skill)-/.test(e))) {
    assert.equal(observedVanilla({ ...vanilla, evidence: [...vanilla.evidence, marker] }), false);
  }
  assert.equal(observedVanilla({ ...vanilla, kind: "behavior" }), false);
});

test("a conflicting or detached access marker does not satisfy discovery", () => {
  const extra = content.evidence.find((e) => e.startsWith("access-"))!;
  const conflict = { ...native, evidence: [...native.evidence, extra] };
  for (const row of [
    conflict,
    { ...native, evidence: native.evidence.filter((e) => !e.startsWith("access-")) },
  ]) {
    assert.equal(confirmedAccess(row), false);
    assert.equal(activationSummary([row]).discovery, "unknown");
  }
});
