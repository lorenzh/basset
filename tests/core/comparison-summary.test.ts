import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  comparisonSummaries,
  exportReports,
  gate,
  loadResult,
  plan,
  run,
  type ResultRow,
  type Result,
} from "../../src/index.ts";
import { comparisonProgress } from "../../src/core/comparison-summary.ts";

// Two balanced pairs recorded in the RC1 Collie pilot. Identifiers are anonymized.
// No responses, prompts, timings or session credentials are needed to check the report.
const recorded: ResultRow[] = JSON.parse(await readFile("tests/fixtures/comparison.json", "utf8"));
const runId = recorded[0].origin.runId;
const root = resolve("examples/concept");
const full = await plan({ root, scope: "full", profiles: ["opus"] });
const comparison = full.cases.find((c) => c.kind === "effectiveness")!;
const rowsFor = (rows: ResultRow[]) => comparisonSummaries({ runId, rows });

test("records tied decisions separately from access and preserves the report contract", async (t) => {
  const out = await mkdtemp(join(tmpdir(), "basset-comparison-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  assert.deepEqual(rowsFor(recorded), [
    {
      id: recorded[0].id,
      profile: "opus",
      metric: "outcome",
      complete: 2,
      unresolved: 0,
      bothPassed: 2,
      bothFailed: 0,
      skillOnly: 0,
      vanillaOnly: 0,
      confirmedAccess: 0,
    },
  ]);
  const result: Result = {
    version: 1,
    runId,
    rows: recorded,
    exit: gate(recorded),
    previousRun: null,
    base: null,
    rework: [],
    commit: "redacted",
    profiles: full.profiles.map(({ isolation: _, ...p }) => p),
  };
  const initial = structuredClone(result);
  const report = await exportReports(result, { out, formats: ["console", "html", "json"] });
  assert.deepEqual(report.errors, []);
  for (const output of [report.console!, await readFile(join(out, "report.html"), "utf8")]) {
    assert.match(output, /2 complete pairs, 0 unresolved attempts/);
    assert.match(output, /2 ties \(2 both passed, 0 both failed\)/);
    assert.match(output, /skill access confirmed in 0\/2 complete pairs/);
    assert.match(output, /This check could not show an improvement/);
    assert.match(output, /No comparison after confirmed access/);
  }
  assert.deepEqual(result, initial);
  assert.deepEqual(await loadResult(join(out, "result.json")), initial);
  assert.equal(result.exit, 0);
});

test("only the first two scheduled orders can trigger one provisional notice", () => {
  const notices = (rows: ResultRow[], sessions = comparison.sessions) => {
    const observe = comparisonProgress({
      profiles: full.profiles,
      cases: [{ ...comparison, id: recorded[0].id, sessions }],
    });
    return rows.map((row) => observe({ runId, row })).filter(Boolean);
  };
  assert.equal(notices(recorded.slice(0, 3)).length, 0);
  assert.equal(notices(recorded, 4).length, 0);
  assert.deepEqual(notices([...recorded, ...recorded]), [
    `Early comparison · ${recorded[0].id} / opus / outcome · Both arms passed in the first 2 of 8 planned pairs. The run continues.`,
  ]);
  assert.equal(notices(recorded.toReversed()).length, 0);
  assert.equal(notices([recorded[0], recorded[1], recorded[3], recorded[2]]).length, 0);
});

test("discard damaged pairs and never equate a missing row or session with a pass", () => {
  const first = recorded.slice(0, 2);
  const stripped = (prefix: string) =>
    first.map((r) => ({ ...r, evidence: r.evidence.filter((e) => !e.startsWith(prefix)) }));
  for (const rows of [
    first.slice(0, 1),
    first.toReversed(),
    [...first, first[1]],
    stripped("session-"),
    stripped("profile-"),
    stripped("skill-"),
    stripped("before-"),
    [{ ...first[0], source: "reused" as const }, first[1]],
    [{ ...first[0], origin: { ...first[0].origin, runId: "mismatch" } }, first[1]],
    [first[0], { ...first[1], evidence: first[0].evidence }],
    [first[0], { ...first[1], check: "vanilla-other" }],
    [first[0], { ...first[1], profile: "other" }],
  ]) {
    const summaries = rowsFor(rows);
    assert.ok(summaries.length);
    assert.ok(summaries.every((s) => s.complete === 0 && s.unresolved === 1));
  }
  assert.equal(rowsFor(recorded.slice(2))[0].unresolved, 1);
  const duplicate = structuredClone(recorded);
  duplicate[3].evidence = duplicate[0].evidence;
  assert.equal(rowsFor(duplicate)[0].complete, 0);
});

test("unstarted or blocked comparisons cannot supply paired verdicts", async () => {
  const dry = await (await run(full)).result;
  assert.deepEqual(comparisonSummaries(dry), []);
  const job = await plan({ root, scope: "full", live: true, profiles: ["opus"] });
  const blocked = await (await run(job)).result;
  assert.equal(blocked.exit, 2);
  assert.ok(comparisonSummaries(blocked).some((s) => s.complete === 0 && s.unresolved > 0));
  const report = await exportReports(blocked, { formats: ["console"], out: "." });
  assert.match(report.console!, /Insufficient evidence for a comparison/);
  assert.doesNotMatch(report.console!, /every recorded pair/);
});

test("the summary labels cached evidence and leaves the original failure visible", async () => {
  const cases: ResultRow[] = JSON.parse(await readFile("tests/fixtures/activation.json", "utf8"));
  const rows = cases.filter((r) => r.kind === "conversation");
  assert.equal(rows.length, 4);
  // Re-export the same measured findings under the two presentation labels.
  for (const source of ["fresh", "reused"] as const) {
    const report: Result = {
      version: 1,
      runId: rows[0].origin.runId,
      previousRun: null,
      base: null,
      commit: "redacted",
      profiles: full.profiles.map(({ isolation: _, ...p }) => p),
      rework: [],
      rows: rows.map((row) => ({ ...row, source })),
      exit: gate(rows),
    };
    const text = (await exportReports(report, { formats: ["console"], out: "." })).console!;
    assert.equal(text.includes("reused evidence"), source === "reused");
    assert.match(text, /model turn observed · skill access native · rules 3 passed, 1 failed, 0 unknown/);
    assert.equal(report.exit, 1);
  }
});
