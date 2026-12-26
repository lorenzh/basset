import { request } from "../../src/core/run.ts";
import { mkdir, readFile } from "node:fs/promises";
import { loadResult, run, snapshot } from "../../src/index.ts";
import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { activeRules, loadSuite, plan, summarizePlan, type Plan } from "../../src/index.ts";

const root = resolve("examples/concept");
const file = "skills/rueckgabezettel/references/fachplan.md";
const suite = await loadSuite(root);

async function fresh(t: TestContext) {
  const local = await mkdtemp(join(tmpdir(), "basset-plan-"));
  t.after(() => rm(local, { recursive: true, force: true }));
  await cp(root, local, { recursive: true });
  return local;
}

function selected(p: Plan) {
  return p.cases.filter((c) => c.selected).map((c) => c.id);
}

test("all six cases project 40 sessions, 44 turns and no assumed price", async () => {
  const whole = await plan({ root, scope: "full" });
  assert.equal(whole.live, false);
  assert.deepEqual(
    selected(whole),
    suite.cases.map((c) => c.id),
  );
  assert.deepEqual(
    whole.cases.map((c) => [c.sessions, c.turns]),
    [
      [0, 0],
      [2, 2],
      [2, 2],
      [2, 2],
      [2, 6],
      [32, 32],
    ],
  );
  assert.equal(whole.sessions, 40);
  assert.equal(whole.turns, 44);
  assert.deepEqual(whole.budget, { sessions: 40, tokens: 500000, secondsPerSession: 180, unknown: "warn" });
  const display = summarizePlan(whole);
  assert.deepEqual(display.structureFailures, []);
  assert.equal(display.tokens, null);
  assert.equal(display.cost, null);
  assert.ok(display.warnings.some((w) => w.includes("continuous monitoring")));
  assert.ok(display.warnings.some((w) => w.includes("complete coverage")));
  assert.equal(JSON.stringify(display).includes(root), false);
  assert.doesNotMatch(JSON.stringify(whole), /KV7|QV7|KRANICH|Akkuschrauber|Laser-Entfernungsmesser/);
  assert.equal(Object.isFrozen(whole.cases[2]), true);
});

test("profile, explicit case and repeat selections preserve the structure pass", async () => {
  const half = await plan({ root, profiles: ["opus"], scope: "full" });
  assert.deepEqual([half.sessions, half.turns], [20, 22]);
  const repeated = await plan({ root, profiles: ["astra"], ids: ["frist"], repeat: 3, live: true });
  assert.deepEqual(selected(repeated), ["dateien", "frist"]);
  assert.deepEqual([repeated.sessions, repeated.turns], [3, 3]);
  const comparison = await plan({ root, ids: ["mehrwert"], profiles: ["opus"] });
  assert.deepEqual(selected(comparison), ["dateien", "frist", "mehrwert"]);
  assert.equal(comparison.sessions, 17);
});

test("active rules retain their start turns when an unrelated key changes", () => {
  const dialog = suite.cases.find((c) => c.id === "korrektur")!;
  const steps = activeRules(dialog);
  assert.deepEqual(
    steps.map((step) => Object.fromEntries(step.from)),
    [
      { zettel: 1, zustand: 1 },
      { zettel: 2, zustand: 1 },
      { zustand: 1, stopp: 3, schreiben: 3 },
    ],
  );
  assert.deepEqual(steps[2].dropped, ["zettel"]);
  assert.equal(
    steps[0].rules.some((r) => r.key === "zettel"),
    true,
  );
  assert.equal(
    steps[2].rules.some((r) => r.key === "zettel"),
    false,
  );
});

test("changed inputs include all dependent cases and preserve explicit control over an empty diff", async () => {
  assert.equal((await plan({ root, changedFiles: [file] })).sessions, 40);
  assert.ok(
    (await plan({ root, changedFiles: ["other.md"] })).warnings.some((w) =>
      w.includes("outside the current input graph"),
    ),
  );
  assert.deepEqual(selected(await plan({ root, changedFiles: ["tests/frist.json"] })), [
    "dateien",
    "frist",
    "mehrwert",
  ]);
  assert.deepEqual(selected(await plan({ root, changedFiles: ["tests/tuer.json"] })), ["dateien", "tuer"]);
  assert.deepEqual(selected(await plan({ root, changedFiles: ["tests/mehrwert.json"] })), [
    "dateien",
    "frist",
    "mehrwert",
  ]);
  assert.deepEqual(selected(await plan({ root, changedFiles: [] })), ["dateien"]);
  assert.deepEqual(selected(await plan({ root, changedFiles: ["other.md"] })), ["dateien"]);
  assert.equal((await plan({ root, changedFiles: ["basset.json"] })).sessions, 40);
  assert.equal((await plan({ root, scope: "full", changedFiles: [] })).sessions, 40);
});

test("missing revisions and executable dependencies expand scope conservatively", async (t) => {
  const local = await fresh(t);
  const expanded = await plan({ root: local, baseline: "no-such-reference" });
  assert.equal(expanded.sessions, 40);
  assert.equal(expanded.base, null);
  assert.ok(expanded.warnings.some((w) => w.includes("unavailable")));
  await writeFile(join(local, "skills/rueckgabezettel/unknown.sh"), "# declaration only\n");
  assert.equal((await plan({ root: local, changedFiles: ["unknown.md"] })).sessions, 40);
});

test("a nested reference, a different runtime or a tighter policy changes the reuse fingerprint", async (t) => {
  const local = await fresh(t);
  const options = {
    root: local,
    changedFiles: [],
    environment: { image: "a", adapterRuntime: "r1", evaluator: "e1" },
  };
  const fingerprints = async (p: Promise<Plan>) => (await p).cases.map((c) => c.fingerprint);
  const before = await fingerprints(plan(options));
  assert.deepEqual(await fingerprints(plan(options)), before);
  await appendFile(join(local, file), "\n");
  const after = await fingerprints(plan(options));
  assert.ok(after.every((hash, i) => hash !== before[i]));
  assert.notDeepEqual(await fingerprints(plan({ ...options, policy: { maxTokens: 100 } })), after);
  assert.notDeepEqual(
    await fingerprints(plan({ ...options, environment: { ...options.environment, image: "b" } })),
    after,
  );
});

test("limits can only reduce the configured budget and required formats survive selection", async () => {
  const p = await plan({
    root,
    scope: "full",
    reporters: ["console"],
    policy: {
      maxSessions: 2,
      maxTokens: 510000,
      maxSecondsPerSession: 6,
      requiredReporters: ["json", "junit"],
    },
  });
  assert.deepEqual(p.reporters, ["console", "json", "junit"]);
  assert.deepEqual(p.budget, { sessions: 2, tokens: 500000, secondsPerSession: 6, unknown: "warn" });
  assert.ok(p.warnings.some((w) => w.includes("exceed")));
  for (const options of [
    { ids: [] },
    { ids: ["absent"] },
    { profiles: ["opus", "opus"] },
    { repeat: 0 },
    { repeat: 1.5 },
    { changedFiles: ["../exit.md"] },
    { policy: { maxSessions: 0 } },
    { privateMarkers: { frist: ["secret"] } },
  ])
    await assert.rejects(plan({ root, ...options }));
});

test("comparison arms share only declared workspace files, including pair dependencies", async (t) => {
  const local = await fresh(t);
  await mkdir(join(local, "fixtures"));
  const extra = ["fixtures/subject.md", "fixtures/pair.md"];
  for (const [i, id] of ["frist", "mehrwert"].entries()) {
    const path = join(local, "tests/" + id + ".json");
    const current = JSON.parse(await readFile(path, "utf8"));
    current.dependsOn.push(extra[i]);
    await writeFile(path, JSON.stringify(current));
    await writeFile(join(local, extra[i]), "Public task input " + id);
  }
  const suite = await loadSuite(local);
  const test = suite.cases.find((c) => c.id === "mehrwert")!;
  assert.ok(test.kind === "effectiveness");
  const p = await plan({ root: local, scope: "full" });
  const skill = request(p, test, p.profiles[0], 1, "skill");
  const vanilla = request(p, test, p.profiles[0], 1, "vanilla");
  const intended = extra.sort().map((path) => ({ path, sha256: suite.files[path] }));
  assert.deepEqual(vanilla.inputs, intended);
  assert.deepEqual(
    skill.inputs?.filter((f) => !f.path.startsWith("skills/")),
    intended,
  );
  assert.ok(skill.inputs?.some((f) => f.path.endsWith("/SKILL.md")));
  assert.deepEqual(skill.turns, vanilla.turns);
  assert.doesNotMatch(JSON.stringify(vanilla), /QV7|KRANICH|tests\/|rubric/);
});

test("incompatible evidence forecasts fresh sessions and gaps in both live and dry plans", async () => {
  const previous = await loadResult(join(root, "result.json"));
  const cache = { version: 1 as const, result: previous, fingerprints: {}, dependencies: {} };
  const options = { root, changedFiles: [], cache };
  const dry = await plan(options);
  const live = await plan({ ...options, live: true });
  assert.deepEqual([dry.sessions, dry.turns], [40, 44]);
  assert.equal(dry.sessions, live.sessions);
  assert.equal(dry.turns, live.turns);
  assert.deepEqual(selected(dry), selected(live));
  assert.ok(dry.warnings.some((w) => w.includes("continuous monitoring")));
  assert.ok(live.warnings.some((w) => w.includes("complete coverage")));
});

test("trusted versionless tree identity never substitutes for live evidence or changed files", async (t) => {
  const local = await fresh(t);
  const environment = { image: "isolated", adapterRuntime: "no-execution", evaluator: "structure" };
  const first = await plan({ root: local, scope: "full", live: true, ids: ["dateien"], environment });
  const result = await (await run(first)).result;
  assert.equal(result.exit, 0);
  assert.match(result.commit, /^tree-/);
  const cache = snapshot(first, result);
  const identical = await plan({ root: local, environment, cache });
  assert.equal(identical.sessions, 40);
  assert.equal(identical.cases.find((c) => c.id === "frist")?.reason, "Fresh evidence needed");
  assert.ok(!identical.warnings.some((w) => w.includes("Comparison unavailable")));
  await mkdir(join(local, ".git"));
  const broken = await plan({ root: local, environment, cache });
  assert.equal(broken.sessions, 40);
  assert.ok(broken.warnings.some((w) => w.includes("Comparison unavailable")));
  await rm(join(local, ".git"), { recursive: true });
  await appendFile(join(local, file), "\n");
  const changed = await plan({ root: local, environment, cache });
  assert.notEqual(changed.commit, result.commit);
  assert.ok(changed.warnings.some((w) => w.includes("Comparison unavailable")));
});

test("dry structural failures use the case obligation even when no structure case exists", async (t) => {
  const local = await fresh(t);
  const config = { ...suite.config, tests: ["tests/frist.json"] };
  await writeFile(join(local, "basset.json"), JSON.stringify(config));
  await writeFile(join(local, "skills/rueckgabezettel/SKILL.md"), "Broken header");
  const path = join(local, "tests/frist.json");
  const original = JSON.parse(await readFile(path, "utf8"));
  for (const required of [true, false]) {
    await writeFile(path, JSON.stringify({ ...original, required }));
    const dry = await plan({ root: local, changedFiles: [] });
    const failures = summarizePlan(dry).structureFailures;
    assert.equal(failures.length, 1);
    assert.deepEqual(
      failures.map((f) => ("required" in f ? f.required : undefined)),
      [required],
    );
    assert.equal((await (await run(dry)).result).exit, required ? 1 : 0);
  }
});

test("plans distinguish required evidence gaps from optional checks before any session", async (t) => {
  const local = await fresh(t);
  const options = { root: local, ids: ["tuer", "korrektur", "frist"] };
  const first = await plan(options);
  assert.ok(first.warnings.some((w) => /korrektur: optional .*unclear.*continuous monitoring/.test(w)));
  assert.ok(first.warnings.some((w) => /tuer: optional .*unclear.*complete coverage/.test(w)));
  const read = async (id: string) => JSON.parse(await readFile(join(local, "tests/" + id + ".json"), "utf8"));
  const write = async (id: string, value: unknown) =>
    writeFile(join(local, "tests/" + id + ".json"), JSON.stringify(value));
  const correction = await read("korrektur");
  correction.turns[2].set[1].required = true;
  await write("korrektur", correction);
  const discovery = await read("tuer");
  discovery.required = true;
  await write("tuer", discovery);
  const subject = await read("frist");
  subject.checks.push({ key: "negative", check: { op: "access", signal: "none" } });
  await write("frist", subject);
  for (const live of [false, true]) {
    const revised = await plan({ ...options, live });
    assert.equal(first.sessions, revised.sessions);
    assert.ok(revised.warnings.some((w) => /korrektur: required .*unclear.*continuous monitoring/.test(w)));
    for (const name of ["frist", "tuer"])
      assert.ok(
        revised.warnings.some(
          (w) => w.startsWith(name + ": required ") && /unclear.*complete coverage/.test(w),
        ),
      );
  }
  correction.required = false;
  await write("korrektur", correction);
  assert.ok((await plan(options)).warnings.some((w) => /korrektur: optional .*unclear/.test(w)));
});
