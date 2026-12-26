import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import {
  evaluateComparison,
  loadResult,
  plan,
  prepareComparison,
  prepareReviewTarget,
  run,
  type ComparisonOptions,
  type Config,
} from "../../src/index.ts";
import { pairOutcome } from "../../src/core/effect.ts";
import { context } from "../../src/core/planner.ts";

const root = resolve("examples/concept");
const options: ComparisonOptions = {
  ids: ["benefit"],
  profile: "opus",
  minimumTasks: 2,
  confidence: 0.95,
  familySize: 1,
  independent: true,
};
async function fresh(t: TestContext) {
  const local = await mkdtemp(join(tmpdir(), "basset-design-"));
  t.after(() => rm(local, { recursive: true, force: true }));
  await cp(root, local, { recursive: true });
  return local;
}

test("a single repeated subject cannot establish an advantage", async () => {
  const dry = await plan({ root, scope: "full" });
  const study = prepareComparison(dry, options);
  assert.equal(study.tasks, 1);
  assert.equal(study.pairs, 8);
  assert.equal(study.advantagePossible, false);
  assert.ok(Object.isFrozen(study.ids));
  assert.doesNotMatch(JSON.stringify(study), /QV7|cordless screwdriver|return-slip/);
  await assert.rejects(run(dry, { study }), /fresh comparison/);
  for (const bad of [
    { ids: [] },
    { ids: ["benefit", "benefit"] },
    { ids: ["deadline"] },
    { profile: "other" },
    { minimumTasks: 1 },
    { confidence: 1 },
    { familySize: 0 },
  ])
    assert.throws(() => prepareComparison(dry, { ...options, ...bad }));
});

test("incomplete pairs span the full interval and a study cannot be re-enrolled", async () => {
  const job = await plan({ root, scope: "full", live: true });
  const study = prepareComparison(job, options);
  const result = await (await run(job, { study })).result;
  assert.equal(result.exit, 2);
  const report = evaluateComparison(study, result);
  assert.equal(report.preregistered, true);
  assert.equal(report.completeTasks, 0);
  assert.equal(report.groups[0].incomplete, 8);
  assert.equal(report.delta, null);
  assert.equal(report.verdict, "open");
  assert.deepEqual([report.lower, report.upper], [-1, 1]);
  assert.equal(report.required, false);
  assert.equal(Object.isFrozen(report.groups[0]), true);
  assert.equal(result.exit, 2);
  await assert.rejects(run(job, { study }), /fresh comparison/);
  const exploratory = prepareComparison(job, options);
  assert.equal(evaluateComparison(exploratory, result).preregistered, false);
  assert.throws(() => evaluateComparison(structuredClone(study), result), /original/);
});

test("plan precision before any session, count subjects once and reject relabelled prompts", async (t) => {
  const local = await fresh(t);
  const config: Config = JSON.parse(await readFile(join(local, "basset.json"), "utf8"));
  const subject = JSON.parse(await readFile(join(local, "tests/deadline.json"), "utf8"));
  const comparison = JSON.parse(await readFile(join(local, "tests/benefit.json"), "utf8"));
  const ids: string[] = [];
  config.tests = [];
  for (let i = 0; i < 10; i++) {
    const name = "subject-" + i;
    const id = "pair-" + i;
    ids.push(id);
    const task = { ...subject, id: name, prompt: subject.prompt.replace("4182", String(4200 + i)) };
    const experiment = { ...comparison, id, subject: name, pairs: 2 };
    for (const entry of [task, experiment]) {
      const path = "tests/" + entry.id + ".json";
      await writeFile(join(local, path), JSON.stringify(entry));
      config.tests.push(path);
    }
  }
  const repeated = { ...comparison, id: "same", subject: "subject-0", pairs: 100 };
  await writeFile(join(local, "tests/same.json"), JSON.stringify(repeated));
  config.tests.push("tests/same.json");
  await writeFile(join(local, "basset.json"), JSON.stringify(config));
  const job = await plan({ root: local, scope: "full" });
  const base = { ...options, ids };
  const ten = prepareComparison(job, base);
  assert.equal(ten.advantagePossible, true);
  assert.equal(ten.tasks, 10);
  assert.equal(ten.pairs, 20);
  assert.equal(prepareComparison(job, { ...base, ids: ids.slice(0, 9) }).advantagePossible, false);
  assert.equal(prepareComparison(job, { ...base, familySize: 2 }).advantagePossible, false);
  const more = prepareComparison(job, { ...base, ids: [...ids, "same"] });
  assert.equal(more.tasks, 10);
  assert.equal(more.pairs, 120);
  assert.equal(more.radius, ten.radius);
  await writeFile(
    join(local, "tests/subject-1.json"),
    JSON.stringify({ ...subject, id: "subject-1", prompt: subject.prompt.replace("4182", "4200") }),
  );
  const duplicate = await plan({ root: local, scope: "full" });
  assert.throws(() => prepareComparison(duplicate, base), /Duplicate task/);
});

test("pair classification is symmetric and undecided cases stay incomplete", () => {
  for (const left of ["pass", "fail", "blocked", "unclear", "skipped", undefined]) {
    for (const right of ["pass", "fail", "blocked", "unclear", "skipped", undefined]) {
      const a = pairOutcome(left, right);
      const b = pairOutcome(right, left);
      if (![left, right].every((state) => state === "pass" || state === "fail"))
        assert.equal(a, "incomplete");
      else if (left === right) assert.equal(a, "tie");
      else assert.deepEqual([a, b], left === "pass" ? ["better", "worse"] : ["worse", "better"]);
    }
  }
});

test("the public plan omits environment identifiers and a structural run cannot certify a review", async () => {
  const environment = {
    image: "isolated-image-test",
    adapterRuntime: "adapter-identity-test",
    evaluator: "evaluator-version-test",
  };
  const job = await plan({ root, scope: "full", environment });
  assert.deepEqual(context(job).environment, environment);
  assert.ok(!JSON.stringify(job).includes(environment.adapterRuntime));
  const result = await (await run(job)).result;
  const selector = { id: "deadline", profile: "opus", attempt: 1, turn: 1, check: "slip" };
  assert.throws(() => prepareReviewTarget(job, result, selector, "0".repeat(64)), /Missing review rule/);
  const sample = await loadResult(join(root, "result.json"));
  assert.throws(() => prepareReviewTarget(job, sample, selector, "0".repeat(64)), /Missing review rule/);
  assert.equal(result.exit, 0);
  assert.equal(sample.exit, 0);
});
