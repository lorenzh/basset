import { sample } from "./developers.mjs";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "basset-docs-"));
try {
  for (const [file, body] of Object.entries(sample)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body + "\n");
  }
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const plan = () =>
    JSON.parse(readFileSync(join(root, "results/benchmark/plan.json"), "utf8"));
  run("validate");
  run("eval", "--case", "release-note/csv", "--mode", "full", "--dry-run");
  assert.equal(plan().budget.calls, 1);
  run(
    "eval",
    "--case",
    "release-note/csv",
    "--agents",
    "claude,codex",
    "--review",
    "--mode",
    "full",
    "--max-runs",
    "4",
    "--dry-run",
  );
  assert.equal(plan().budget.calls, 4);
  run(
    "discovery",
    "--agents",
    "claude,codex",
    "--mode",
    "automatic",
    "--dry-run",
  );
  run(
    "eval",
    "--adapters",
    "adapters.json",
    "--agents",
    "local",
    "--case",
    "release-note/csv",
    "--mode",
    "full",
    "--dry-run",
  );
  assert.equal(plan().rows[0].agent, "local");
  console.log("Developer examples OK");
} finally {
  rmSync(root, { recursive: true, force: true });
}
