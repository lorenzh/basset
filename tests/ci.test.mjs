import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { checkPage, pagesTarget } from "../scripts/pages-guard.mjs";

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
    if (name.endsWith("release.yml")) {
      const bundles = doc.jobs.pack.steps.filter(
        (s) =>
          s.uses?.startsWith("actions/upload-artifact@") &&
          s.with.name === "basset-package",
      );
      assert.equal(bundles.length, 1);
      assert.equal(bundles[0].with["retention-days"], 35);
    }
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
    assert.equal(upload.with["retention-days"], 35);
    assert.equal(collect.needs, "checks");
    const release = readFileSync("scripts/release-pr.sh", "utf8");
    assert.match(release, /^branch=release\/next$/m);
    assert.match(
      release,
      /^gh workflow run evaluate\.yml --ref "\$branch"$/m,
    );
    assert.equal(checks.if, undefined);
    assert.equal(collect.if, "always()");
    assert.equal(collect.name, "checks");
    assert.equal(checks.name, "Node ${{ matrix.lane }} (${{ matrix.node }})");
    assert.deepEqual(doc.on, {
      push: { branches: ["main"] },
      pull_request: {
        branches: ["main"],
        types: ["opened", "synchronize", "reopened", "edited"],
      },
      workflow_dispatch: null,
    });
    assert.equal(
      doc.env.BASSET_SOURCE,
      "${{ github.event_name != 'pull_request' && github.repository || github.event.pull_request.head.repo.full_name }}",
    );
    assert.equal(
      doc.env.BASSET_REVISION,
      "${{ github.event_name != 'pull_request' && github.sha || github.event.pull_request.head.sha }}",
    );
    const guard = checks.steps[0];
    assert.deepEqual(guard, collect.steps[0]);
    assert.equal(guard.id, "verifier");
    assert.equal(guard.shell, "bash");
    assert.equal(
      guard.env.BASE_REPO,
      "${{ github.event.pull_request.base.repo.full_name }}",
    );
    assert.equal(
      guard.env.BASE_SHA,
      "${{ github.event.pull_request.base.sha }}",
    );
    assert.doesNotMatch(guard.run, /\$\{\{/);
    for (const job of [checks, collect]) {
      assert.equal(job["continue-on-error"], undefined);
      assert.equal(job.steps[0].if, undefined);
      assert.equal(job.steps[0]["continue-on-error"], undefined);
      const checkout = job.steps[1];
      assert.match(checkout.uses, /^actions\/checkout@/);
      assert.equal(checkout.with.ref, "${{ steps.verifier.outputs.sha }}");
      assert.equal(checkout.with["persist-credentials"], false);
      const build = job.steps.find((step) => step.run?.includes("npm ci"));
      assert.equal(build.env.VERIFIER_SHA, checkout.with.ref);
      assert.ok(
        build.run.startsWith(
          'test -n "$VERIFIER_SHA"\n' +
            'test "$(git -c core.fsmonitor=false rev-parse --verify HEAD)" = "$VERIFIER_SHA"\n' +
            "npm ci ",
        ),
      );
    }
    for (const step of collect.steps) {
      assert.equal(step.if, undefined);
      assert.equal(step["continue-on-error"], undefined);
    }
    assert.match(
      doc.env.BASSET_TRUST,
      /github\.ref == 'refs\/heads\/release\/next'\) && 'pr'/,
    );
    assert.deepEqual(Object.keys(doc.jobs).sort(), ["checks", "collect"]);
    assert.deepEqual(doc.permissions, { contents: "read" });
    assert.doesNotMatch(release, /-f (?:live|scope)=/);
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
    assert.equal(actions[1].with.ref, "${{ env.BASSET_REVISION }}");
    assert.equal(actions[1].with.repository, "${{ env.BASSET_SOURCE }}");
    for (const step of actions)
      assert.equal(step.with["persist-credentials"], false);
    assert.equal(actions[1].with["sparse-checkout"], "examples/concept");
    for (const step of checks.steps.slice(1).filter((s) => s.run))
      assert.equal(step["working-directory"], "verifier");
  }
});

test("only the collector reports the required checks status", () => {
  const reported = [];
  for (const file of readdirSync(".github/workflows").filter((f) =>
    /\.ya?ml$/.test(f),
  )) {
    const { jobs } = parse(
      readFileSync(join(".github/workflows", file), "utf8"),
    );
    for (const [id, job] of Object.entries(jobs)) {
      if ((job.name ?? id) === "checks") reported.push([file, id]);
    }
  }
  assert.deepEqual(reported, [["evaluate.yml", "collect"]]);
});

test("the pre-checkout guard binds only the trusted base or authorized revision", (t) => {
  if (process.platform !== "linux") return t.skip("Workflow runs on Linux");
  const guard = parse(readFileSync(".github/workflows/evaluate.yml", "utf8"))
    .jobs.checks.steps[0];
  const home = mkdtempSync(join(tmpdir(), "basset-verifier-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const main = "refs/heads/main";
  const base = "a".repeat(40);
  const event = "b".repeat(40);
  const pr = {
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_REF: "refs/pull/42/merge",
    GITHUB_REPOSITORY: "lorenzh/basset",
    GITHUB_BASE_REF: "main",
    GITHUB_HEAD_REF: "feature/job",
    GITHUB_SHA: event,
    BASE_REPO: "lorenzh/basset",
    BASE_SHA: base,
    BASSET_SOURCE: "contributor/basset",
    BASSET_REVISION: "c".repeat(40),
  };
  function bind(fields, expected) {
    const output = join(home, "output");
    writeFileSync(output, "");
    const result = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-c", guard.run],
      {
        cwd: home,
        env: { ...pr, ...fields, GITHUB_OUTPUT: output },
        timeout: 5000,
        encoding: "utf8",
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, expected ? 0 : 1, result.stderr);
    assert.equal(
      readFileSync(output, "utf8"),
      expected ? "sha=" + expected + "\n" : "",
    );
  }
  bind({}, base);
  for (const field of [
    "GITHUB_HEAD_REF",
    "BASE_SHA",
    "BASE_REPO",
    "BASSET_SOURCE",
    "BASSET_REVISION",
  ])
    bind({ [field]: "" });
  bind({ BASE_REPO: "foreign/basset" });
  bind({ BASE_SHA: base + "\nsha=" + event });
  bind({ GITHUB_BASE_REF: "release/next" });
  bind({ GITHUB_REF: main });
  bind({
    GITHUB_EVENT_NAME: "push",
    GITHUB_REF: main,
    BASSET_SOURCE: pr.GITHUB_REPOSITORY,
    BASSET_REVISION: base,
  });
  bind({
    GITHUB_EVENT_NAME: "push",
    GITHUB_REF: main,
    BASSET_REVISION: event,
  });
  for (const [name, ref, allowed] of [
    ["push", main, true],
    ["workflow_dispatch", main, true],
    ["workflow_dispatch", "refs/heads/release/next", true],
    ["push", "refs/heads/release/next"],
    ["workflow_dispatch", "refs/heads/Main"],
    ["workflow_dispatch", "refs/heads/feature"],
    ["workflow_dispatch", "refs/tags/release/next"],
    ["schedule", main],
    ["pull_request_target", main],
  ])
    bind(
      {
        GITHUB_EVENT_NAME: name,
        GITHUB_REF: ref,
        GITHUB_BASE_REF: "",
        GITHUB_HEAD_REF: "",
        BASE_REPO: "",
        BASE_SHA: "",
        BASSET_SOURCE: pr.GITHUB_REPOSITORY,
        BASSET_REVISION: event,
      },
      allowed ? event : undefined,
    );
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
  for (const job of ["failure", "skipped", "neutral", "cancelled", undefined])
    assert.equal(jobGate(good.exit, job), 2);
  assert.throws(
    () => verifyEvidence(good, "live", "astra"),
    /required execution/,
  );
  const file = join(root, "basset.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  config.tests = ["tests/deadline.json"];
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
    await run(await plan({ root, live: true, ids: ["deadline"] }))
  ).result;
  const clean = await (await run(await plan({ root }))).result;
  const file = join(root, "tests/files.json");
  const entry = JSON.parse(readFileSync(file, "utf8"));
  entry.require.push("skills/return-slip/missing.txt");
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

test("pagesTarget accepts only approved stable and RC targets", () => {
  // SHA-1 and SHA-512 of empty input, plus the matching SRI literal.
  const sha = "da39a3ee5e6b4b0d3255bfef95601890afd80709";
  const sha512 =
    "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce" +
    "47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e";
  const integrity =
    "sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==";
  const stable = "0.8.0";
  const candidate = "1.0.0-rc.1";

  // Fixed values only: the checkout may itself be a release candidate.
  const run = (tag, { meta, pkg, env } = {}) => {
    const rc = tag === "rc";
    const base = { name: "@losoft/basset", license: "MIT" };
    return pagesTarget(
      {
        ...base,
        distTag: tag,
        version: rc ? candidate : stable,
        stable,
        ...meta,
      },
      { ...base, version: stable, ...pkg },
      {
        GITHUB_REPOSITORY: "lorenzh/basset",
        GITHUB_REF: "refs/heads/main",
        GITHUB_SHA: sha,
        ...(rc && {
          GITHUB_EVENT_NAME: "workflow_dispatch",
          EXPECTED_SHA: sha,
          EXPECTED_SHA512: sha512,
        }),
        ...env,
      },
    );
  };
  const rejects = (tag, changes) => {
    for (const change of changes)
      assert.throws(
        () => run(tag, change),
        { code: "ERR_ASSERTION" },
        `${tag}: ${JSON.stringify(change)}`,
      );
  };

  assert.deepEqual(run("latest"), { tag: "latest" });
  assert.deepEqual(
    run("latest", { env: { EXPECTED_SHA: "", EXPECTED_SHA512: "" } }),
    { tag: "latest" },
  );
  assert.deepEqual(run("rc"), { tag: "rc", integrity });

  for (const tag of ["latest", "rc"])
    rejects(tag, [
      { env: { GITHUB_REPOSITORY: "fork/basset" } },
      { env: { GITHUB_REF: "refs/heads/candidate" } },
      { env: { GITHUB_SHA: sha.toUpperCase() } },
      { pkg: { name: "basset" } },
      { meta: { name: "basset" }, pkg: { name: "basset" } },
      { pkg: { license: "ISC" } },
      { meta: { license: "ISC" }, pkg: { license: "ISC" } },
      { meta: { stable: "0.7.0" } },
      { pkg: { version: candidate } },
      { meta: { stable: candidate }, pkg: { version: candidate } },
    ]);

  rejects("latest", [
    { meta: { version: candidate } },
    { env: { EXPECTED_SHA: sha } },
    { env: { EXPECTED_SHA512: sha512 } },
  ]);

  rejects("rc", [
    { meta: { distTag: "next" } },
    { meta: { version: stable } },
    { meta: { version: "1.0.0-rc.0" } },
    { env: { GITHUB_EVENT_NAME: "push" } },
    { env: { EXPECTED_SHA: "" } },
    { env: { EXPECTED_SHA: "0".repeat(40) } },
    { env: { EXPECTED_SHA512: "" } },
    { env: { EXPECTED_SHA512: sha512.slice(2) } },
    { env: { EXPECTED_SHA512: sha512.toUpperCase() } },
  ]);
});

test("checkPage requires exactly one matching version and dist-tag", () => {
  const meta = { version: "1.0.0-rc.1", distTag: "rc" };
  const tag = (name, value) =>
    `<meta name="basset-${name}" content="${value}">`;
  const version = tag("version", meta.version);
  const distTag = tag("dist-tag", meta.distTag);

  checkPage(version + distTag, meta);

  for (const html of [
    distTag,
    version,
    tag("version", "1.0.0-rc.10") + distTag,
    version + tag("dist-tag", "latest"),
    version + tag("version", "0.8.0") + distTag,
    version + distTag + distTag,
    version + distTag + "<meta content='latest' name='basset-dist-tag'>",
  ])
    assert.throws(() => checkPage(html, meta), { code: "ERR_ASSERTION" }, html);
});

test("Pages gates publication on the checked site and current main", () => {
  const workflow = parse(readFileSync(".github/workflows/pages.yml", "utf8"));
  const { preview, deploy } = workflow.jobs;
  const guard = preview.steps.findIndex(
    (s) => s.run === "node scripts/pages-guard.mjs",
  );
  const upload = preview.steps.findIndex((s) =>
    s.uses?.startsWith("actions/upload-pages-artifact@"),
  );
  assert.ok(guard > 0 && upload > guard);
  assert.equal(workflow.on.workflow_dispatch.inputs.publish.default, false);
  assert.equal(
    preview.steps[guard].if,
    "github.ref == 'refs/heads/main' && inputs.publish",
  );
  assert.equal(preview.steps[upload].if, preview.steps[guard].if);
  assert.equal(
    preview.steps[guard].env.EXPECTED_SHA,
    "${{ inputs.expected_sha }}",
  );
  assert.equal(
    preview.steps[guard].env.EXPECTED_SHA512,
    "${{ inputs.expected_sha512 }}",
  );
  assert.equal(deploy.needs, "preview");
  assert.equal(deploy.if, preview.steps[guard].if);
  assert.match(
    deploy.steps.at(-2).run,
    /git ls-remote --exit-code .*refs\/heads\/main/,
  );
  assert.match(deploy.steps.at(-2).run, /test "\$branch" = "\$GITHUB_SHA"/);
  assert.ok(deploy.steps.at(-1).uses.startsWith("actions/deploy-pages@"));
});
