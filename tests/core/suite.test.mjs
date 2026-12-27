import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtempSync,
  rmSync,
  cpSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { verifyReport } from "../../dist/core/suite/replay.js";
import { planSuite, runSuite } from "../../dist/core/suite/index.js";
import {
  comparisons,
  evaluateGate,
  measure,
} from "../../dist/core/suite/results.js";

const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
function project(t) {
  const root = mkdtempSync(join(tmpdir(), "basset-suite-"));
  cpSync("examples/suite", root, { recursive: true });
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}
function update(root, file, change) {
  const path = join(root, file),
    cfg = JSON.parse(readFileSync(path, "utf8"));
  change(cfg);
  writeFileSync(path, JSON.stringify(cfg, null, 2));
}
const structure = { modules: ["structure"], reporters: ["json"] };
test("an offline plan has explicit roles, bounded estimates and balanced repeated comparisons", async (t) => {
  const root = project(t);
  const opts = {
    root,
    profiles: ["astra"],
    scenarios: ["correction"],
    variants: ["candidate", "previous"],
  };
  const first = await planSuite(opts);
  assert.equal(first.tests.length, 4);
  assert.deepEqual(
    first.tests.map((t) => t.variant),
    ["previous", "candidate", "candidate", "previous"],
  );
  assert.equal(new Set(first.tests.map((t) => t.fingerprint)).size, 4);
  assert.ok(
    first.tests.every(
      (t) =>
        t.judge === "opus" && t.coordinator === "opus" && t.source === "plan",
    ),
  );
  assert.deepEqual(first.estimate, {
    sessions: 12,
    minTurns: 20,
    maxTurns: 44,
  });
  assert.deepEqual((await planSuite(opts)).tests, first.tests);
  update(
    root,
    "tests/correction.json",
    (c) => (c.criteria[0].description += " Check the update."),
  );
  const revised = await planSuite(opts);
  assert.ok(
    revised.tests.every((t, i) => first.tests[i].fingerprint !== t.fingerprint),
  );
  update(root, "basset.json", (c) => (c.profiles = c.profiles.slice(0, 1)));
  await assert.rejects(planSuite(opts), /independent judge/);
  update(root, "basset.json", (c) => (c.judge = "astra"));
  assert.ok((await planSuite(opts)).tests.every((t) => t.judge === "astra"));
});
test("filters and affected plans include the whole selected comparison group", async (t) => {
  const root = project(t);
  const plan = await planSuite({
    root,
    mode: "affected",
    skills: ["skills/handoff-note"],
    profiles: ["opus"],
    changed: ["previous/handoff-note/SKILL.md"],
  });
  assert.ok(plan.tests.length);
  assert.deepEqual(
    new Set(plan.tests.map((t) => t.module)),
    new Set(["behavior", "scenario"]),
  );
  assert.deepEqual(
    new Set(plan.tests.map((t) => t.variant)),
    new Set(["candidate", "previous", "stack", "vanilla"]),
  );
  const none = await runSuite({
    root,
    mode: "affected",
    changed: ["other.txt"],
    reporters: ["json"],
  });
  assert.equal(none.tests.length, 0);
  assert.equal(none.exit, 3);
  await assert.rejects(
    planSuite({ root, modules: ["incorrect"] }),
    /selection/,
  );
  await assert.rejects(
    planSuite({ root, ids: ["note"], modules: ["scenario"] }),
    /No tests/,
  );
  await assert.rejects(
    planSuite({ root, changed: ["../foreign"] }),
    /affected/,
  );
});
test("authenticated incremental reuse binds input digests and keeps original measurement provenance", async (t) => {
  const root = project(t),
    snapshot = join(root, "prior.json");
  const first = await runSuite({
    root,
    ...structure,
    out: join(root, "a"),
    saveSnapshot: snapshot,
  });
  assert.equal(first.tests[0].status, "pass");
  const options = {
    root,
    ...structure,
    mode: "incremental",
    snapshot,
    snapshotSha256: sha(snapshot),
  };
  const second = await runSuite({ ...options, out: join(root, "b") });
  assert.equal(second.tests[0].source, "reused");
  assert.equal(second.tests[0].runId, first.runId);
  assert.notEqual(second.runId, first.runId);
  await assert.rejects(
    planSuite({ ...options, snapshotSha256: "0".repeat(64) }),
    /mismatch/,
  );
  appendFileSync(
    join(root, "skills/handoff-note/SKILL.md"),
    "\nMore instructions.\n",
  );
  assert.equal((await planSuite(options)).tests[0].source, "fresh");
  update(root, "prior.json", (s) => (s.tests[0].raw = "private"));
  await assert.rejects(
    planSuite({ ...options, snapshotSha256: sha(snapshot) }),
    /Invalid public/,
  );
});
test("gates keep missing measurements separate from zero, skip planned work and enforce exact bounds", async (t) => {
  const root = project(t);
  const checks = [
    {
      id: "exact",
      module: "structure",
      metric: "passRate",
      min: 1,
      max: 1,
      severity: "block",
      missing: "block",
    },
    {
      id: "missing",
      metric: "reviewScore",
      module: "structure",
      min: 0,
      severity: "block",
      missing: "warn",
    },
    {
      id: "pending",
      metric: "passRate",
      module: "scenario",
      min: 1,
      severity: "block",
      missing: "block",
    },
  ];
  update(root, "basset.json", (c) => (c.gates = checks));
  const r = await runSuite({ root, reporters: ["json"] });
  assert.deepEqual(
    r.gates.map((g) => g.decision),
    ["pass", "warn", "planned"],
  );
  assert.equal(r.gates[1].measured, null);
  assert.equal(r.exit, 0);
  assert.equal(r.outcome, "warn");
  assert.equal(measure([], "passRate"), null);
  assert.deepEqual(comparisons(r.tests, ["previous", "candidate"]), []);
  const missing = evaluateGate({ ...checks[1], missing: "block" }, r.tests);
  assert.equal(missing.decision, "block");
  const delta = evaluateGate(
    { ...checks[0], variant: "default", baseline: "previous" },
    r.tests,
  );
  assert.equal(delta.measured, 1);
  assert.equal(delta.value, null);
  assert.equal(delta.reason, "missing");
});
test("malformed declarations and symlinks are refused before work", async (t) => {
  const root = project(t);
  update(root, "tests/note.json", (c) => (c.criteria[0].source = "file"));
  await assert.rejects(planSuite({ root }));
  update(root, "tests/note.json", (c) => (c.criteria[0].source = "answer"));
  symlinkSync("basset.json", join(root, "alias.json"));
  await assert.rejects(planSuite({ root, config: "alias.json" }), /Symlink/);
  update(root, "basset.json", (c) => (c.hidden = "unknown"));
  await assert.rejects(planSuite({ root }), /additional/);
  writeFileSync(join(root, "basset.json"), '{"format":"v1","format":"v1"}');
  await assert.rejects(planSuite({ root }), /Duplicate/);
});
test("selected modules can plan without reading other cases' undeclared material", async (t) => {
  const root = project(t);
  update(root, "tests/note.json", (c) => (c.dependsOn = ["unrelated.txt"]));
  const plan = await planSuite({ root, modules: ["structure"] });
  assert.equal(plan.tests.length, 1);
  const selected = await planSuite({
    root,
    mode: "affected",
    changed: ["tests/document.json"],
  });
  assert.equal(selected.tests.length, 1);
  await assert.rejects(planSuite({ root, modules: ["behavior"] }), /Missing/);
});

test("activation plans accept separate positive and negative gates without assigning a grade", async (t) => {
  const root = project(t);
  update(root, "basset.json", (cfg) => {
    cfg.gates = ["accessRate", "avoidRate"].map((metric) => ({
      id: metric,
      metric,
      module: "activation",
      min: 1,
      severity: "block",
      missing: "block",
    }));
  });
  const result = await runSuite({
    root,
    modules: ["activation"],
    dryRun: true,
    reporters: ["json"],
  });
  assert.ok(
    result.gates.every((g) => g.decision === "planned" && g.value === null),
  );
  assert.ok(
    result.tests.every((r) => r.status === "skipped" && !r.receipts.length),
  );
});
test(
  "private capture separates instructions, attempts and eventual review without starting a role",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = project(t);
    writeFileSync(join(root, "guide.md"), "Use the local skills.");
    const name = "tests/correction.json";
    update(root, "basset.json", (cfg) => {
      cfg.tests = [name];
      cfg.variants = [
        {
          id: "candidate",
          skills: ["skills/handoff-note"],
          instructions: "guide.md",
        },
        { id: "vanilla", skills: [] },
      ];
      delete cfg.gates;
      cfg.projectGates = [
        {
          id: "review",
          metric: "reviewScore",
          min: 0.75,
          severity: "block",
          missing: "block",
        },
      ];
    });
    update(root, name, (x) => {
      delete x.situation;
      delete x.criteria;
      delete x.assertions;
      x.captureProject = true;
      x.projectCriteria = [
        { id: "body", description: "The file has a title.", source: "file" },
      ];
    });
    const opts = {
      root,
      profiles: ["astra"],
      repeat: 1,
      dryRun: true,
      reporters: ["json"],
    };
    const first = await planSuite(opts);
    assert.equal(first.estimate.sessions, 4);
    assert.ok(first.tests.every((t) => t.captureProject && !t.judge));
    assert.equal(
      first.tests[0].instructionsSha256,
      sha(join(root, "guide.md")),
    );
    assert.equal(first.tests[1].instructionsSha256, undefined);
    appendFileSync(join(root, "guide.md"), "\nChanged.");
    assert.notEqual(
      (await planSuite(opts)).tests[0].fingerprint,
      first.tests[0].fingerprint,
    );
    await assert.rejects(
      runSuite({ ...opts, projectOut: join(root, "exports") }),
      /outside|local Linux/,
    );
    await assert.rejects(
      runSuite({ ...opts, mode: "incremental" }),
      /snapshots|local Linux/,
    );
    await assert.rejects(
      runSuite({ ...opts, reporters: ["github"] }),
      /CI|local Linux/,
    );
    update(root, "basset.json", (cfg) => {
      cfg.variants[1].instructions = "guide.md";
    });
    await assert.rejects(planSuite(opts));
    update(root, "basset.json", (cfg) => {
      delete cfg.variants[1].instructions;
    });
    update(root, name, (x) => {
      x.criteria = x.projectCriteria;
      x.reviewFiles = ["answer.txt"];
    });
    await assert.rejects(planSuite(opts));
  },
);

test("an aborted suite retains its per-case baseline when default is also a variant", async (t) => {
  const root = project(t);
  update(root, "basset.json", (c) => {
    c.tests = ["tests/document.json", "tests/routing.json", "tests/note.json"];
    c.variants = [c.variants[0], { ...c.variants[1], id: "default" }];
    c.budget.unknown = "stop";
    delete c.gates;
  });
  // An already cancelled run can exercise the full serialization path without a session.
  const result = await runSuite({
    root,
    live: true,
    trusted: true,
    useLogin: true,
    signal: AbortSignal.abort(),
    reporters: ["json"],
  });
  assert.equal(result.exit, 4);
  assert.ok(result.tests.every((row) => row.receipts.length === 0));
  assert.equal(result.comparisons.length, 2);
  assert.ok(
    result.comparisons.every(
      (c) => c.baseline === "previous" && c.variant === "default",
    ),
  );
  const body = JSON.parse(JSON.stringify(result));
  assert.deepEqual(verifyReport(body), result);
  const reordered = structuredClone(body);
  const i = reordered.tests.findIndex(
    (r) => r.id === "note" && r.attempt === 2,
  );
  assert.ok(i >= 0);
  for (const rows of [reordered.plan.tests, reordered.tests])
    [rows[i], rows[i + 1]] = [rows[i + 1], rows[i]];
  assert.throws(() => verifyReport(reordered), /inconsistent/);
  body.comparisons[0].baseline = "default";
  assert.throws(() => verifyReport(body), /inconsistent/);
});
test("an empty affected set honors the gate's explicit missing policy", async (t) => {
  const root = project(t);
  for (const [missing, exit] of [
    ["warn", 3],
    ["block", 1],
  ]) {
    update(root, "basset.json", (c) => (c.gates[0].missing = missing));
    const report = await runSuite({
      root,
      mode: "affected",
      changed: ["other.txt"],
      reporters: ["json"],
      out: join(root, missing),
    });
    assert.equal(report.gates[0].decision, missing);
    assert.equal(report.exit, exit);
    assert.equal(report.tests.length, 0);
  }
});
test("static role material is checked for the entire selection before any session", async (t) => {
  const root = project(t);
  const path = "tests/correction.json";
  const original = JSON.parse(readFileSync(join(root, path), "utf8"));
  const marker = "Authorization: synthetic-header";
  for (const change of [
    (c) => (c.persona = marker),
    (c) => (c.situation = marker),
    (c) => (c.milestones[1].request = marker),
    (c) => c.milestones[0].background.push(marker),
    (c) => {
      c.situation = "Authorization:";
      c.milestones[0].request = "synthetic-header";
    },
  ]) {
    const c = structuredClone(original);
    change(c);
    writeFileSync(join(root, path), JSON.stringify(c));
    for (const flags of [
      { dryRun: true },
      { live: true, trusted: true, useLogin: true },
    ]) {
      await assert.rejects(
        planSuite({ root, ...flags }),
        (err) =>
          /correction.*unreleased-material/.test(err.message) &&
          !err.message.includes("synthetic-header"),
      );
    }
  }
  assert.equal((await planSuite({ root, ...structure })).tests.length, 1);
  assert.equal(
    (
      await planSuite({
        root,
        mode: "affected",
        changed: ["tests/document.json"],
      })
    ).tests.length,
    1,
  );
  update(root, path, (c) => {
    c.situation = "Use an authorization header.";
    c.milestones[0].request = "Describe the request.";
  });
  assert.ok((await planSuite({ root })).tests.length);
});
test("inclusive delta gates survive cancellation without hiding real differences", async (t) => {
  const root = project(t);
  const run = async (out) =>
    (await runSuite({ root, ...structure, out: join(root, out) })).tests[0];
  const pass = await run("positive");
  writeFileSync(
    join(root, "skills/handoff-note/SKILL.md"),
    "Missing front matter",
  );
  const fail = await run("negative");
  assert.equal(pass.status, "pass");
  assert.equal(fail.status, "fail");
  const arm = (variant, n) =>
    Array.from({ length: 20 }, (_, i) => ({
      ...(i < n ? pass : fail),
      attempt: i + 1,
      variant,
    }));
  const gate = {
    id: "change",
    metric: "passRate",
    variant: "b",
    baseline: "a",
    severity: "block",
    missing: "block",
  };
  for (const n of [10, 18]) {
    const results = [...arm("b", n + 1), ...arm("a", n)];
    for (const direction of [1, -1]) {
      const compare = (limit) =>
        evaluateGate(
          {
            ...gate,
            ...(direction === 1
              ? { min: limit }
              : { variant: "a", baseline: "b", max: -limit }),
          },
          results,
        );
      const exact = compare(0.05);
      assert.equal(exact.decision, "pass");
      assert.equal(exact.value, direction * ((n + 1) / 20 - n / 20));
      assert.equal(compare(0.05000000000001).decision, "block");
    }
  }
  const tied = [...arm("b", 18), ...arm("a", 18)];
  assert.equal(evaluateGate({ ...gate, min: 1e-17 }, tied).decision, "block");
  assert.equal(
    evaluateGate({ ...gate, min: 0.05 }, tied.slice(1)).reason,
    "missing",
  );
});

test("a single project review preserves its original attempt across replay", async () => {
  const { buildPlan } = await import("../../dist/core/suite/plan.js");
  const { executePlan } = await import("../../dist/core/suite/execute.js");
  const options = {
    root: "examples/capture",
    config: "capture.json",
    profiles: ["opus"],
    variants: ["guided"],
    repeat: 2,
    dryRun: true,
  };
  const { work } = await buildPlan(options);
  assert.deepEqual(
    work.map((w) => w.item.attempt),
    [1, 2],
  );
  for (const { item, task, binding } of work) {
    const { id, profile, variant, attempt } = item;
    const manifest = {
      id,
      profile,
      variant,
      attempt,
      binding,
      milestone: task.test.milestones.at(-1).id,
    };
    // A project selection and a local input only. No observation or receipt.
    const {
      plan,
      work: selected,
      gates,
      order,
    } = await buildPlan(options, {
      manifest,
      sha: createHash("sha256").update(JSON.stringify(manifest)).digest("hex"),
      approved: [],
      excluded: {},
      files: { "entry.js": "export const ok=true;" },
    });
    const report = await executePlan(plan, selected, gates, order);
    assert.equal(report.tests.length, 1);
    assert.equal(report.tests[0].attempt, attempt);
    assert.equal(report.tests[0].receipts.length, 0);
    const copy = JSON.parse(JSON.stringify(report));
    assert.deepEqual(verifyReport(copy), report);
    const mismatched = structuredClone(copy);
    mismatched.tests[0].attempt = 3 - attempt;
    assert.throws(() => verifyReport(mismatched), /inconsistent/);
  }
});
