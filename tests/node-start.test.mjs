import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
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
  assert.ok(existsSync(join(root, "dist/case.json")));
  for (const arg of ["--help", "--version"]) {
    const result = run(cwd, [arg]);
    if (tooOld) {
      rejected(result);
      continue;
    }
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    if (arg === "--version") assert.equal(result.stdout.trim(), pkg.version);
    else assert.match(result.stdout, /basset discovery/);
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

test("discovery plans two repetitions for each client without a live run", (t) => {
  const cwd = project(t);
  const put = (path, contents) => {
    const file = join(cwd, path);
    mkdirSync(resolve(file, ".."), { recursive: true });
    writeFileSync(file, contents);
  };
  put(
    "skills/example/SKILL.md",
    "---\nname: example\ndescription: Check a date\n---\nPRIVATE_BODY",
  );
  put(
    "evals/discovery.json",
    JSON.stringify([
      { id: "p", prompt: "PRIVATE_PROMPT", expected: ["example"] },
    ]),
  );
  const args = [
    "discovery",
    "--agents",
    "claude,codex",
    "--repetitions",
    "2",
    "--dry-run",
    "--out",
    "plan",
  ];
  const result = run(cwd, args);
  const out = join(cwd, "plan");
  if (tooOld) {
    rejected(result);
    assert.equal(existsSync(out), false);
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(out).sort(), ["plan.html", "plan.json"]);
  const json = readFileSync(join(out, "plan.json"), "utf8");
  const html = readFileSync(join(out, "plan.html"), "utf8");
  const plan = JSON.parse(json);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.inventory, ["example"]);
  assert.deepEqual(
    plan.rows.map(({ agent, n, id, status }) => [agent, n, id, status]),
    [
      ["claude", 1, "p", "planned"],
      ["claude", 2, "p", "planned"],
      ["codex", 1, "p", "planned"],
      ["codex", 2, "p", "planned"],
    ],
  );
  assert.doesNotMatch(json + html + result.stdout + result.stderr, /PRIVATE_/);
  const again = run(cwd, args);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /fresh output directory/);
  assert.equal(readFileSync(join(out, "plan.json"), "utf8"), json);
  assert.equal(readFileSync(join(out, "plan.html"), "utf8"), html);
});
