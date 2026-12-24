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
  run("benchmark", "--case", "limits/zero", "--mode", "full", "--dry-run");
  assert.equal(plan().rows[0].behavior.mutations, 1);
  assert.equal(plan().budget.calls, 1);
  const example = JSON.parse(sample["evals/development/limits/evals.json"])
    .evals[0];
  const docs = readFileSync(
    new URL("../docs/behavior.md", import.meta.url),
    "utf8",
  );
  const block = (text, lang) =>
    text
      .split("```" + lang + "\n")[1]
      .split("```")[0]
      .trim();
  assert.deepEqual(JSON.parse(block(docs, "json")), example);
  if (process.argv[2]) {
    const guide = readFileSync(
      join(
        process.argv[2],
        "skills/agents/evaluating-skills/references/basset.md",
      ),
      "utf8",
    );
    assert.deepEqual(JSON.parse(block(guide, "json")), example.behavior);
    const snippets = guide
      .split("```js\n")
      .slice(1)
      .map((s) => s.split("```")[0].trim());
    assert.deepEqual(
      snippets,
      [example.behavior.check, example.behavior.mutations[0].replacement].map(
        (path) => sample["evals/development/limits/" + path],
      ),
    );
  }
  const security = fileURLToPath(
    new URL("../examples/security", import.meta.url),
  );
  run("validate", "--repo", security);
  run(
    "benchmark",
    "--repo",
    security,
    "--out",
    join(root, "security-plan"),
    "--mode",
    "full",
    "--agents",
    "claude,codex",
    "--dry-run",
  );
  assert.equal(
    JSON.parse(readFileSync(join(root, "security-plan/plan.json"), "utf8"))
      .budget.calls,
    4,
  );
  console.log("Developer examples OK");
} finally {
  rmSync(root, { recursive: true, force: true });
}
