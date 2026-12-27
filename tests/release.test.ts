import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";

test("release workflow separates packaging, npm publication and release permissions", () => {
  const workflow = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  const { pack, publish, release } = workflow.jobs;
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(pack.needs, "classify");
  assert.deepEqual(publish.needs, ["classify", "pack"]);
  assert.equal(publish.permissions["id-token"], "write");
  assert.equal(publish.permissions.contents, "read");
  assert.deepEqual(release.needs, ["classify", "pack", "publish"]);
  assert.equal(release.permissions.contents, "write");
  assert.match(release.if, /needs\.classify\.outputs\.mode == 'finish'/);
  assert.match(release.if, /needs\.publish\.result == 'success'/);
});

test("the release candidate runs only the installed project tests", () => {
  const { jobs } = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  assert.ok(jobs.pack.steps.every((step: { with?: { repository?: string } }) =>
    step.with?.repository === undefined));
  const script = readFileSync("scripts/release-pack.sh", "utf8");
  assert.match(script, /BASSET_PACKAGE_DIR="\$install\/node_modules\/@losoft\/basset" node --test tests\/node-start\.test\.mjs tests\/project\.test\.mjs/);
  assert.doesNotMatch(script, /\b(?:benchmark|validate|collie)\b/);
});

test("package versions match and only release candidates set an npm tag", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  assert.match(pkg.version, /^\d+\.\d+\.\d+(-rc\.\d+)?$/);
  assert.equal(pkg.license, "MIT");
  assert.equal(lock.packages[""].license, pkg.license);
  assert.match(readFileSync("LICENSE", "utf8"), /^MIT License\n/);
  assert.ok(pkg.files.includes("docs/release-candidate.md"));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.equal(
    pkg.publishConfig.tag,
    pkg.version.includes("-rc.") ? "rc" : undefined,
  );
});

test("stable release routing rejects candidates in every mode", (t) => {
  if (process.platform !== "linux" || !existsSync("/bin/bash"))
    return t.skip("The GitHub release workflow uses Bash on Linux");
  const dir = mkdtempSync(join(tmpdir(), "basset-route-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = resolve("scripts/release-route.sh");
  const output = join(dir, "output");
  const changelog = join(dir, "CHANGELOG.md");
  writeFileSync(changelog, "## v0.8.0\n");

  // Restrict PATH to Node. No gh, git or npm command can run in these cases.
  symlinkSync(process.execPath, join(dir, "node"));
  const sha = "a".repeat(40);
  const digest = "b".repeat(128);
  function route(version: string, mode: string, bump = "", env: Record<string, string> = {}) {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
    writeFileSync(output, "");
    const result = spawnSync("/bin/bash", [script], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: dir,
        GITHUB_EVENT_NAME: mode ? "workflow_dispatch" : "push",
        GITHUB_OUTPUT: output,
        MODE: mode,
        BUMP: bump,
        GITHUB_REPOSITORY: "lorenzh/basset",
        GITHUB_REF: "refs/heads/main",
        GITHUB_REF_PROTECTED: "true",
        GITHUB_SHA: sha,
        EXPECTED_SHA: sha,
        EXPECTED_SHA512: digest,
        ...env,
      },
      timeout: 10000,
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, "", mode || "push");
    return { status: result.status, output: readFileSync(output, "utf8") };
  }

  for (const mode of ["", "preview", "prepare", "finish", "preview-rc", "publish-rc"])
    for (const candidate of ["1.0.0-rc.1","1.0.0-rc.2"])
      assert.deepEqual(route(candidate, mode), { status: 1, output: "" }, mode || "push");

  assert.deepEqual(route("0.8.0", "preview", "minor"), {
    status: 0,
    output: "mode=preview\nbump=minor\n",
  });
  for (const mode of ["preview-rc", "publish-rc"]) {
    assert.deepEqual(route("0.8.0", mode, "auto"), {
      status: 0,
      output: "mode=" + mode + "\nbump=current\n",
    });
    for (const [version, bump] of [["0.8.1", "auto"], ["0.8.0", "patch"]])
      assert.deepEqual(route(version, mode, bump), { status: 1, output: "" });
  }
  for (const [field, value] of [
    ["GITHUB_EVENT_NAME", "push"],
    ["GITHUB_REF", "refs/heads/release/next"],
    ["GITHUB_REF_PROTECTED", "false"],
    ["GITHUB_REPOSITORY", "other/basset"],
    ["EXPECTED_SHA", ""],
    ["EXPECTED_SHA", "c".repeat(40)],
    ["EXPECTED_SHA512", ""],
    ["EXPECTED_SHA512", digest + "\nextra"],
  ])
    assert.deepEqual(route("0.8.0", "publish-rc", "auto", { [field]: value }),
      { status: 1, output: "" }, field);
  assert.equal(readFileSync(changelog, "utf8"), "## v0.8.0\n");
});

test("the release route defers both English integration PRs without changing ordinary merges", (t) => {
  if (process.platform !== "linux" || !existsSync("/usr/bin/jq"))
    return t.skip("The GitHub runner uses jq on Linux");
  const script = readFileSync("scripts/release-route.sh", "utf8");
  const query = script.match(/version" == 0\.8\.0 \]\] && ! jq -e [^']+'([^']+)' <<<"\$prs"/)?.[1];
  assert.ok(query);
  const repo = "lorenzh/basset";
  const revision = "a".repeat(40);
  function proposed(ref: string, origin = repo) {
    return {
      merged_at: "2025-01-01T00:00:00Z",
      merge_commit_sha: revision,
      base: { ref: "main" },
      head: { repo: { full_name: origin }, ref },
    };
  }
  function ordinary(...pulls: ReturnType<typeof proposed>[]) {
    const run = spawnSync("/usr/bin/jq", ["-e", "--arg", "sha", revision, "--arg", "repo", repo, query!], {
      encoding: "utf8",
      input: JSON.stringify(pulls),
    });
    assert.ifError(run.error);
    assert.equal(run.stderr, "");
    assert.ok(run.status === 0 || run.status === 1);
    return run.status === 0;
  }
  for (const ref of ["integration/v1-english-verifier", "integration/v1-english"]) {
    assert.equal(ordinary(proposed(ref)), false);
    assert.equal(ordinary(proposed(ref + "-other")), true);
    assert.equal(ordinary(proposed(ref, "external/basset")), true);
  }
  assert.equal(ordinary(), false);
  assert.equal(ordinary(proposed("feature/a"), proposed("feature/b")), false);
  assert.equal(ordinary(proposed("feature/a")), true);
});

test("RC2 publication uses only a reviewed archive and the rc tag", () => {
  const { jobs } = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  const publish = jobs["publish-rc"];
  assert.equal(jobs.publish.if, "needs.classify.outputs.mode == 'publish'");
  assert.deepEqual(publish.needs, ["classify", "pack"]);
  assert.deepEqual(publish.permissions, {
    actions: "read", contents: "read", "id-token": "write",
  });
  assert.match(publish.if, /github\.ref_protected && needs\.classify\.outputs\.mode == 'publish-rc'/);
  assert.doesNotMatch(JSON.stringify(publish), /checkout@|--tag latest|NODE_AUTH_TOKEN/);
  const [candidate, checks, send] = publish.steps.slice(-3);
  assert.equal(candidate.id, "candidate");
  assert.match(candidate.run, /sha512sum -c -/);
  assert.equal(checks.if, "steps.candidate.outputs.publish == 'true'");
  assert.match(checks.run, /evaluate\.yml\/runs\?event=push&branch=main&head_sha=/);
  assert.match(checks.run, /\.protected == true and \.commit.sha == \$sha/);
  assert.equal(send.if, checks.if);
  for (const step of [candidate, send]) {
    assert.match(step.run, /jq -ser --arg expected "\$expected" "\$RC_POLICY"/);
    assert.match(step.run, /sha512sum -c -/);
  }
  assert.ok(send.run.indexOf('[[ "$decision" == "publish=true" ]]') > send.run.indexOf("jq -ser"));
  assert.equal(send.run.trim().split("\n").at(-1), "npm publish ./losoft-basset-1.0.0-rc.2.tgz --access public --tag rc --provenance --ignore-scripts --registry=https://registry.npmjs.org");
  assert.deepEqual(jobs["verify-rc"].permissions, { contents: "read" });
  assert.deepEqual(jobs["verify-rc"].needs, ["pack", "publish-rc"]);
  assert.equal(jobs.pages.needs, "release");
});

test("registry checks reject conflicting tags or bytes and recognize accepted uploads", (t) => {
  if (process.platform !== "linux" || !existsSync("/usr/bin/jq"))
    return t.skip("The GitHub runner uses jq on Linux");
  const { jobs } = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  const filter = jobs["publish-rc"].env.RC_POLICY;
  const previous = "sha512-Xs1KK0maUItDCjlGQQIxPePvUWGem1YBfMXPLWZWLTjx03d2VNHenrhhdFyGh8qQjG0EZEBB6oTCQaRwviutXg==";
  function decide(latest: string, rc?: string, integrity?: string, prior: string | null = previous) {
    const versions: Record<string, unknown> = { "0.8.0": {} };
    if (prior) versions["1.0.0-rc.1"] = { dist: { integrity:prior } };
    if (integrity) versions["1.0.0-rc.2"] = { dist: { integrity } };
    const result = spawnSync("/usr/bin/jq", ["-ser", "--arg", "expected", "sha512-match", filter], {
      encoding: "utf8",
      input: JSON.stringify({ name: "@losoft/basset", versions, "dist-tags": { latest, rc } }),
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, "");
    return result.status === 0 ? result.stdout.trim() : "blocked";
  }
  assert.equal(decide("0.8.0", "1.0.0-rc.1"), "publish=true");
  assert.equal(decide("0.8.0", "1.0.0-rc.2", "sha512-match"), "publish=false");
  for (const tag of [undefined, "1.0.0-rc.2", "1.0.0-rc.3"])
    assert.equal(decide("0.8.0", tag), "blocked");
  for (const prior of [null, "sha512-other"]) {
    assert.equal(decide("0.8.0", "1.0.0-rc.1",undefined,prior), "blocked");
    assert.equal(decide("0.8.0", "1.0.0-rc.2","sha512-match",prior), "blocked");
  }
  assert.equal(decide("0.8.1", "1.0.0-rc.1"), "blocked");
  assert.equal(decide("0.8.1", "1.0.0-rc.2","sha512-match"), "blocked");
  assert.equal(decide("0.8.0", "1.0.0-rc.1","sha512-match"), "blocked");
  assert.equal(decide("0.8.0", "1.0.0-rc.2","sha512-other"), "blocked");
});
