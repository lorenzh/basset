import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { catalog } from "../src/plan.ts";
import { stage } from "../src/workspace.ts";

function fixture(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "basset-workspace-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function put(path: string, text: string) {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { dir, put };
}
test("stage nested references and companion resources for each agent without evaluation files", (t) => {
  const { dir, put } = fixture(t);
  put("skills/dev/a/SKILL.md", "Use `b` if needed.");
  put("skills/dev/b/SKILL.md", "Read references/topic.md");
  put("skills/dev/b/references/topic.md", "Use `c`.");
  put("skills/dev/c/SKILL.md", "Use `a`.");
  put("skills/dev/c/scripts/example.js", "example");
  put("skills/dev/c/templates/readme.md", "template");
  put("skills/dev/c/assets/icon.svg", "svg");
  put(
    "evals/dev/a/evals.json",
    JSON.stringify({
      skill_name: "a",
      evals: [{ id: 1, prompt: "ask", expected_output: "hidden" }],
    }),
  );
  const task = catalog(dir).get("a")!.cases[0];
  for (const agent of ["claude", "codex", "other"]) {
    const { files, root, staged } = stage(task, agent);
    assert.equal(
      root,
      agent === "claude" ? ".claude/skills" : ".agents/skills",
    );
    assert.deepEqual(staged, ["a", "b", "c"]);
    assert.equal(files[root + "/b/references/topic.md"], "Use `c`.");
    assert.equal(files[root + "/c/scripts/example.js"], "example");
    assert.equal(files[root + "/c/templates/readme.md"], "template");
    assert.equal(files[root + "/c/assets/icon.svg"], "svg");
    assert.doesNotMatch(JSON.stringify(files), /hidden|evals/);
  }
});
