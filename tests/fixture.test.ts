import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fixture, prepare } from "../src/fixture.ts";
import { snapshot, capture } from "../src/workspace.ts";

test("named fixtures reject invalid modes and traversal", () => {
  for (const bad of ["--bad", "x y", "../escape", "$HOME", {}, false])
    assert.throws(() => fixture(bad, undefined));
  for (const bad of [
    "/outside",
    "../test",
    "sub/../../test",
    "a//b",
    "a\\..",
    1,
  ])
    assert.throws(() => fixture("existing", bad));
  assert.throws(() => fixture(undefined, "dir"));
  assert.equal(fixture(undefined, undefined), undefined);
});

test("an explicit local fixture script prepares a fresh nested cwd and baseline", (t) => {
  const root = mkdtempSync(join(tmpdir(), "fixture-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (path: string) => join(root, path);
  const script = file("setup.sh");
  writeFileSync(
    script,
    '#!/bin/sh\nset -eu\nmkdir -p "$1/.trees/topic"\necho "$2" > "$1/.trees/topic/README"\nln -s / "$1/outside"\n',
    { mode: 0o700 },
  );
  for (const path of ["skills/a", "evals/a"])
    mkdirSync(file(path), { recursive: true });
  writeFileSync(file("skills/a/SKILL.md"), "Example");
  writeFileSync(
    file("evals/a/evals.json"),
    JSON.stringify({
      skill_name: "a",
      evals: [
        {
          id: 1,
          prompt: "ask",
          expected_output: "ok",
          fixture: "existing",
          cwd: ".trees/topic",
        },
      ],
    }),
  );
  const cli = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        resolve("src/cli.ts"),
        "benchmark",
        "--mode",
        "full",
        "--repo",
        root,
        "--out",
        file("out"),
        ...args,
      ],
      { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "false" } },
    );
  assert.equal(cli("--local").status, 2);
  assert.match(readFileSync(file("out/plan.json"), "utf8"), /fixture-script/);
  assert.equal(cli("--dry-run", "--fixture-script", script).status, 0);
  const plan = () => JSON.parse(readFileSync(file("out/plan.json"), "utf8"));
  assert.equal(plan().blocked, undefined);
  const id = plan().rows[0].fingerprint;
  assert.equal(
    cli("--dry-run", "--profile", "isolated", "--fixture-script", script)
      .status,
    0,
  );
  assert.equal(plan().blocked, undefined);
  const body = readFileSync(script, "utf8");
  writeFileSync(script, body + "# changed\n");
  assert.equal(cli("--dry-run", "--fixture-script", script).status, 0);
  assert.notEqual(plan().rows[0].fingerprint, id);
  assert.equal(existsSync(file("project")), false);
  const cwd = prepare(root, { script, mode: "existing", cwd: ".trees/topic" });
  assert.equal(cwd, file("project/.trees/topic"));
  const before = snapshot(cwd);
  assert.equal(before.README, "existing\n");
  assert.equal(capture(cwd, before, []).summary.changes, 0);
  writeFileSync(join(cwd, "README"), "changed");
  assert.equal(capture(cwd, before, []).summary.changes, 1);
  mkdirSync(file("escape"));
  assert.throws(
    () => prepare(file("escape"), { script, mode: "existing", cwd: "outside" }),
    /Unsafe/,
  );
});

test("isolated builder uses a stable nested cwd without adapter credentials", (t) => {
  if (
    process.platform !== "linux" ||
    !existsSync("/usr/bin/bwrap") ||
    spawnSync("/usr/bin/bwrap", [
      "--unshare-net",
      "--ro-bind",
      "/",
      "/",
      "true",
    ]).status !== 0
  )
    return t.skip("Bubblewrap unavailable");
  const root = mkdtempSync(join(tmpdir(), "basset-box-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, "build");
  writeFileSync(
    script,
    '#!/bin/sh\nset -eu\ntest ! -e /home/agent\ntest ! -e /runtime/node_modules\nmkdir -p "$1/nested"\necho "$1:$2" > "$1/nested/check"\n',
    { mode: 0o700 },
  );
  const dir = prepare(root, { script, mode: "example", cwd: "nested" }, true);
  assert.equal(
    readFileSync(join(dir, "check"), "utf8"),
    "/work/project:example\n",
  );
});
