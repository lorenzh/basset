import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

test("the Node matrix uses a trusted base, no login, and a separate aggregate", () => {
  for (const name of [
    "action.yml",
    ...["evaluate", "release", "pages"].map(
      (name) => ".github/workflows/" + name + ".yml",
    ),
  ]) {
    const yaml = readFileSync(name, "utf8");
    const external = [...yaml.matchAll(/uses:\s+([\w-]+\/[^\s]+)/g)];
    assert.ok(external.length);
    for (const [, action] of external) assert.match(action, /@[a-f0-9]{40}$/);
    const doc = parse(yaml);
    if (!name.endsWith("evaluate.yml")) continue;
    assert.equal(doc.permissions.contents, "read");
    assert.equal(doc.on.pull_request_target, undefined);
    const { checks, collect } = doc.jobs;
    assert.deepEqual(
      checks.strategy.matrix.include.map((s) => s.node),
      ["22.11.0", "22.x", "24.x", "26.x", "latest"],
    );

    assert.equal(collect.needs, "checks");
    const release = readFileSync("scripts/release-pr.sh", "utf8");
    assert.match(release, /^branch=release\/next$/m);
    assert.match(
      release,
      /^gh workflow run evaluate\.yml --ref "\$branch"$/m,
    );
    const prepared =
      "(github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/release/next')";
    const allowed =
      "github.event_name == 'pull_request' || github.ref == 'refs/heads/main' || " +
      prepared;
    assert.equal(checks.if, allowed);
    assert.equal(collect.if, "always() && (" + allowed + ")");
    assert.match(
      doc.env.BASSET_TRUST,
      /github\.ref == 'refs\/heads\/release\/next'\) && 'pr'/,
    );
    assert.deepEqual(Object.keys(doc.jobs).sort(), ["checks", "collect"]);
    assert.equal(doc.on.workflow_dispatch, null);
    assert.deepEqual(doc.permissions, { contents: "read" });
    assert.doesNotMatch(release, /-f (?:live|scope)=/);
    assert.match(collect.if, /always\(\)/);
    assert.match(
      collect.steps.at(-1).env.BASSET_CHECKS_RESULT,
      /needs\.checks\.result/,
    );
    assert.doesNotMatch(
      JSON.stringify({ checks, collect }),
      /secrets\.|pull_request_target/,
    );
    const actions = checks.steps.filter((s) =>
      s.uses?.startsWith("actions/checkout@"),
    );
    assert.deepEqual(
      actions.map((s) => s.with.path),
      ["verifier", "candidate"],
    );
    assert.match(actions[0].with.ref, /pull_request.base.sha/);
    for (const step of actions)
      assert.equal(step.with["persist-credentials"], false);
    assert.equal(actions[1].with["sparse-checkout"], "examples/concept");
    for (const step of checks.steps.filter((s) => s.run))
      assert.equal(step["working-directory"], "verifier");
  }
});

test("collector rejects unknown, ambiguous, missing and linked inputs before using them", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "basset-scope-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const directory = join(cwd, "artifacts");
  mkdirSync(directory);
  const bin = resolve("dist/cli.js");
  const source = "lorenzh/basset";
  const commit = "739eb0d24332a0997668980e84a86ed28f5235ee";
  const cell = {
    id: "minimum-astra",
    profile: "astra",
    platform: "linux-x64-minimum",
    required: true,
    trust: "pr",
    execution: "structure",
  };
  const collect = (cells) => {
    writeFileSync(
      join(cwd, "expected.json"),
      JSON.stringify({ version: 1, source, commit, cells }),
    );
    const r = spawnSync(
      process.execPath,
      [bin, "collect", "expected.json", "artifacts"],
      {
        cwd,
        encoding: "utf8",
        env: { HOME: cwd, TMPDIR: cwd },
        timeout: 15000,
      },
    );
    assert.ifError(r.error);
    return r;
  };
  for (const [cases, reason] of [
    [[], /at least one cell/],
    [[cell, { ...cell, platform: "linux-x64-node24" }], /duplicate cell ID/],
    [[cell, { ...cell, id: "other" }], /duplicate combination/],
    [[{ ...cell, execution: "live" }], /invalid mode for trust level/],
  ]) {
    const rejected = collect(cases);
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, reason);
  }
  const absent = collect([cell]);
  assert.equal(absent.status, 3, absent.stderr);
  assert.deepEqual(JSON.parse(absent.stdout), {
    exit: 3,
    missing: [cell.id],
    received: 0,
  });
  assert.equal(collect([{ ...cell, required: false }]).status, 0);
  const foreign = join(directory, "private-name.json");
  writeFileSync(foreign, "{}");
  const unknown = collect([cell]);
  assert.equal(unknown.status, 2);
  assert.doesNotMatch(unknown.stderr, /private-name/);
  rmSync(foreign);
  symlinkSync(join(cwd, "expected.json"), join(directory, cell.id + ".1.json"));
  const link = collect([cell]);
  assert.equal(link.status, 2);
  assert.match(link.stderr, /regular file without links/);
});

test("only real required structure evidence can satisfy a structural cell", async (t) => {
  const { plan, run } = await import("../dist/index.js");
  const { verifyEvidence, jobGate } = await import("../dist/ci/collect.js");
  const { initProject } = await import("../dist/project-files.js");
  const root = mkdtempSync(join(tmpdir(), "basset-evidence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initProject(root);
  const read = async () =>
    (await run(await plan({ root, profiles: ["astra"], scope: "full" })))
      .result;
  const good = await read();
  assert.equal(good.exit, 0);
  verifyEvidence(good, "structure", "astra");
  assert.equal(jobGate(good.exit, "success"), 0);
  for (const job of ["failure", "skipped", "cancelled", undefined])
    assert.equal(jobGate(good.exit, job), 2);
  assert.throws(
    () => verifyEvidence(good, "live", "astra"),
    /required execution/,
  );
  const file = join(root, "basset.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  config.tests = ["tests/frist.json"];
  writeFileSync(file, JSON.stringify(config));
  const empty = await read();
  assert.equal(empty.exit, 0);
  assert.throws(
    () => verifyEvidence(empty, "structure", "astra"),
    /required structure/,
  );
});

test("retry preserves lower-priority defects hidden by a technical interruption", async (t) => {
  const { plan, run, gate } = await import("../dist/index.js");
  const { initProject } = await import("../dist/project-files.js");
  const { attemptGate } = await import("../dist/ci/collect.js");
  const root = mkdtempSync(join(tmpdir(), "basset-precedence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initProject(root);
  // Only actual structural findings: missing executor, missing input and a valid offline run.
  // The lists exercise gate precedence without manufacturing a cross-run artifact.
  const interrupted = await (
    await run(await plan({ root, live: true, ids: ["frist"] }))
  ).result;
  const clean = await (await run(await plan({ root }))).result;
  const file = join(root, "tests/dateien.json");
  const entry = JSON.parse(readFileSync(file, "utf8"));
  entry.require.push("skills/rueckgabezettel/missing.txt");
  writeFileSync(file, JSON.stringify(entry));
  const defect = await (await run(await plan({ root }))).result;
  assert.equal(interrupted.exit, 2);
  assert.equal(clean.exit, 0);
  assert.equal(defect.exit, 1);
  const retry = (rows) =>
    attemptGate(
      [{ id: "required", required: true }],
      [
        { id: "required", attempt: 1, exit: gate(rows), rows },
        {
          id: "required",
          attempt: 2,
          replaces: 1,
          exit: clean.exit,
          rows: clean.rows,
        },
      ],
    );
  assert.equal(retry(interrupted.rows), 0);
  const mixed = [...interrupted.rows, ...defect.rows];
  assert.equal(gate(mixed), 2);
  assert.equal(retry(mixed), 1);
});
