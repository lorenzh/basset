import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Run under each real Node binary. Point BASSET_PACKAGE_DIR at the unpacked
// tarball to exercise the shipped files instead of the local build.
const root = process.env.BASSET_PACKAGE_DIR
  ? resolve(process.env.BASSET_PACKAGE_DIR)
  : fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const bin = join(root, pkg.bin.basset);
const [major, minor] = process.versions.node.split(".").map(Number);
const tooOld = major < 22 || (major === 22 && minor < 11);

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), "basset-start-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  return cwd;
}

function run(cwd, args, cli = bin) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    env: { HOME: cwd, TMPDIR: cwd },
    encoding: "utf8",
    timeout: 15000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function rejected(result) {
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim().split("\n").length, 1);
  assert.match(result.stderr, /22\.11\.0/);
  assert.ok(result.stderr.includes(process.versions.node), result.stderr);
}

test("package entry checks the real runtime for help and version", (t) => {
  const cwd = project(t);
  assert.equal(pkg.bin.basset, "dist/cli.js");
  for (const arg of ["--help", "help", "--version"]) {
    const result = run(cwd, [arg]);
    if (tooOld) {
      rejected(result);
      continue;
    }
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    if (arg === "--version") {
      assert.equal(result.stdout.trim(), pkg.version);
      continue;
    }
    for (const command of ["init", "run", "watch", "report", "collect"]) {
      assert.match(result.stdout, new RegExp(`\\b${command}\\b`));
    }
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test("only supported runtimes reach the core import", (t) => {
  const cwd = project(t);
  const entry = join(cwd, "cli.js");
  copyFileSync(bin, entry);
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
  const result = run(cwd, ["--help"], entry);
  if (tooOld) return rejected(result);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /cli-core\.js/);
  assert.match(result.stderr, /ERR_MODULE_NOT_FOUND/);
});

test("packaged concept suite plans both profiles without starting agents", (t) => {
  const cwd = project(t);
  const suite = join(root, "examples/concept");
  const list = () => readdirSync(suite, { recursive: true }).sort();
  const before = list();

  const result = run(cwd, [
    "run",
    "--root",
    suite,
    "--id",
    "deadline",
    "--repeat",
    "2",
    "--dry-run",
  ]);

  assert.deepEqual(readdirSync(cwd), []);
  assert.deepEqual(list(), before);
  if (tooOld) return rejected(result);

  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.live, false);
  assert.deepEqual(plan.profiles, ["astra", "opus"]);
  assert.deepEqual([plan.sessions, plan.turns], [4, 4]);
  // Structure cases may stay in the plan, but they need no session.
  assert.deepEqual(
    plan.cases
      .filter((c) => c.sessions || c.turns)
      .map((c) => [c.id, c.sessions, c.turns]),
    [["deadline", 4, 4]],
  );

  const { prompt } = JSON.parse(readFileSync(join(suite, "tests/deadline.json"), "utf8"));
  assert.ok(prompt.length > 0);
  assert.equal(result.stdout.includes(prompt), false);
  assert.doesNotMatch(result.stdout, /"prompt"\s*:/);
});
