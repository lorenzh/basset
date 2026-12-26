import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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

    const [prior] = checks.steps.filter((s) =>
      s.uses?.startsWith("actions/download-artifact@"),
    );
    const [incoming] = collect.steps.filter((s) =>
      s.uses?.startsWith("actions/download-artifact@"),
    );
    const [upload] = checks.steps.filter((s) =>
      s.uses?.startsWith("actions/upload-artifact@"),
    );
    for (const step of [prior, incoming]) {
      assert.equal(
        step.uses,
        "actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131",
      );
      assert.ok(!step.with["merge-multiple"]);
    }
    assert.equal(
      upload.uses,
      "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
    );
    const prefix = "basset-${{ github.run_id }}-";
    const lane = prefix + "${{ matrix.lane }}-";
    assert.equal(prior.with.pattern, lane + "*");
    assert.equal(incoming.with.pattern, prefix + "*");
    assert.equal(upload.with.name, lane + "${{ github.run_attempt }}");
    assert.equal(upload.with.path, "${{ runner.temp }}/basset-cells/");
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

function matrix(temp, commit, attempt, ...args) {
  const child = spawnSync(
    process.execPath,
    ["scripts/ci-matrix.mjs", ...args],
    {
      encoding: "utf8",
      timeout: 30000,
      env: {
        HOME: temp,
        TMPDIR: temp,
        PATH: process.env.PATH,
        BASSET_SOURCE: "lorenzh/basset",
        BASSET_TRUST: "pr",
        BASSET_REVISION: commit,
        BASSET_CHECKS_RESULT: "success",
        RUNNER_TEMP: temp,
        GITHUB_WORKSPACE: process.cwd(),
        GITHUB_RUN_ID: "123",
        GITHUB_RUN_ATTEMPT: String(attempt),
      },
    },
  );
  assert.ifError(child.error);
  return child;
}

test("single and multiple downloads continue each cell's actual structure attempts", (t) => {
  if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    !existsSync(".git")
  )
    return t.skip("The real matrix producer requires a Linux x64 Git checkout");
  const root = mkdtempSync(join(tmpdir(), "basset-retry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const commit = execFileSync(
    "git",
    ["-c", "core.fsmonitor=false", "rev-parse", "HEAD"],
    { encoding: "utf8" },
  ).trim();
  const name = (job) => "basset-123-stable-" + job;
  const uploads = [];
  // The pinned download action adds an outer artifact folder only for multiple matches.
  function download(to, count = uploads.length) {
    for (const [i, upload] of uploads.slice(0, count).entries())
      cpSync(upload, count === 1 ? to : join(to, name(i + 1)), {
        recursive: true,
      });
  }
  for (const job of [1, 2, 3]) {
    const temp = mkdtempSync(join(root, "job-"));
    download(join(temp, "basset-prior"));
    const producer = matrix(
      temp,
      commit,
      job,
      "produce",
      "stable",
      "examples/concept",
    );
    assert.equal(producer.status, 0, producer.stderr);
    uploads.push(join(temp, "basset-cells"));
  }
  for (const [i, upload] of uploads.entries()) {
    const job = i + 1;
    const temp = mkdtempSync(join(root, "collector-"));
    download(join(temp, "basset-incoming"), job);
    const collector = matrix(temp, commit, job, "collect");
    // All other lanes are still required.
    assert.equal(collector.status, 3, collector.stderr);
    const decision = JSON.parse(collector.stdout);
    assert.equal(decision.received, 2 * job);
    assert.equal(decision.missing.length, 8);
    for (const profile of ["astra", "opus"]) {
      const file = join(
        upload,
        name(job),
        "stable-" + profile + "." + job + ".json",
      );
      const cell = JSON.parse(readFileSync(file, "utf8"));
      assert.equal(cell.attempt, job);
      assert.equal(cell.replaces, job === 1 ? undefined : job - 1);
    }
  }
});

test("the matrix rejects ambiguous downloads before parsing any cell", (t) => {
  const root = mkdtempSync(join(tmpdir(), "basset-layout-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = "basset-123-stable-1";
  const second = "basset-123-stable-2";
  const file = "stable-astra.1.json";
  const other = second + "/" + second + "/" + file;
  const job = /Unexpected job artifact/;
  const cell = /Wrong job-to-cell assignment/;
  for (const [paths, reason] of [
    [[file], job],
    [["basset-456-stable-1/" + file], job],
    [["basset-123-stable-01/" + file], job],
    [["basset-123-stable-3/" + file], job],
    [[first + "/minimum-astra.1.json"], cell],
    [[first + "/stable-astra.2.json"], cell],
    [[first + "/" + first + "/" + file], cell],
    [[first + "/" + file, other], job],
    [[first + "/" + second + "/" + file, other], job],
    [[first + "/" + first + "/" + file, first + "/extra", other], job],
    [[first + "/" + file + ".link"], cell],
  ]) {
    const temp = mkdtempSync(join(root, "invalid-"));
    for (const path of paths) {
      // These are directory checks only. Empty files are never valid results.
      const target = join(temp, "basset-incoming", path);
      mkdirSync(dirname(target), { recursive: true });
      if (path.endsWith(".link")) symlinkSync("absent", target.slice(0, -5));
      else writeFileSync(target, "");
    }
    const result = matrix(
      temp,
      "02f6f82bb8341abfbe76317518213e4bf8c62b13",
      2,
      "collect",
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, reason);
  }
});
