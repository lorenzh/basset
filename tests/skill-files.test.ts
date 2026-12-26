import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

test("installation compares skill files without inferring access", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "installation-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const installed = join(cwd, "local/compare");
  for (const folder of [join(cwd, "skills/test/compare"), installed]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "SKILL.md"),
      "---\nname: compare\ndescription: Check options\n---\n\nPrivate rule.\n",
    );
  }
  const check = () =>
    spawnSync(
      process.execPath,
      [
        resolve("dist/cli.js"),
        "installation",
        "--installed",
        installed,
        "--skill",
        "compare",
      ],
      { cwd, env: { HOME: cwd, TMPDIR: cwd }, encoding: "utf8" },
    );
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    skill: "compare",
    status: "installed",
    filesMatch: true,
  });
  writeFileSync(join(installed, "SKILL.md"), "different");
  const changed = check();
  assert.equal(changed.status, 1, changed.stderr);
  assert.equal(JSON.parse(changed.stdout).status, "modified");
  assert.doesNotMatch(result.stdout + changed.stdout, /Private rule|different/);
  rmSync(installed, { recursive: true });
  assert.equal(check().status, 2);
});
