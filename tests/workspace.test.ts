import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  linkSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { catalog } from "../src/plan.ts";
import { capture, stage } from "../src/workspace.ts";

function fixture(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "basset-workspace-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function put(path: string, text: string) {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { dir, put };
}
test("a reviewer gets the final file state, initial fixtures and observed commands", (t) => {
  const { dir, put } = fixture(t);
  put("src/a", "second");
  put("same", "untouched");
  put("new", "test");
  put(".agents/skills/a/SKILL.md", "private skill");
  put(".claude/skills/a/references/b", "private reference");
  const { evidence, summary } = capture(
    dir,
    { "src/a": "first", same: "untouched", old: "removed" },
    [
      { id: "read", kind: "read", output: "private read" },
      {
        id: "x",
        kind: "execute",
        rawInput: { command: ["node", "--test"] },
        status: "completed",
        exitCode: 1,
        output: "test failed",
      },
      {
        id: "y",
        kind: "execute",
        title: "npm test",
        status: "completed",
        content: [{ type: "content", content: { text: "test passed" } }],
      },
    ],
  );
  assert.deepEqual(summary, { changes: 3, commands: 2, skipped: 0 });
  assert.match(
    evidence["command-2"],
    /npm test.*Exit code: not reported.*test passed/s,
  );
  assert.match(
    evidence["command-1"],
    /node --test.*Exit code: 1.*test failed/s,
  );
  assert.match(evidence["fixture-1"], /src\/a\nfirst/);
  const all = Object.values(evidence).join("\n");
  for (const info of ["Modified src/a", "second", "Created new", "Deleted old"])
    assert.ok(all.includes(info));
  assert.doesNotMatch(all, /private|Modified same/);
});
test("capture skips links, binary and secret files and bounds command output", (t) => {
  const { dir, put } = fixture(t);
  put(".env", "credential");
  put("a.key", "credential");
  put("blob", "binary\0credential");
  put("source", "credential");
  linkSync(join(dir, "source"), join(dir, "alias"));
  symlinkSync(join(dir, "source"), join(dir, "pointer"));
  const { evidence, summary } = capture(dir, {}, [
    {
      kind: "execute",
      id: "1",
      output: "token=credential " + "x".repeat(4096),
    },
  ]);
  assert.equal(summary.changes, 0);
  assert.ok(summary.skipped >= 7);
  assert.match(evidence["command-1"], /truncated/);
  assert.doesNotMatch(JSON.stringify(evidence), /credential/);
});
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

test("long edits and scripts leave room for each test result", (t) => {
  const { dir, put } = fixture(t);
  for (let i = 0; i < 8; i++) put("edit" + i, "x".repeat(9000));
  const { evidence, summary } = capture(dir, {}, [
    {
      id: "a",
      kind: "execute",
      rawInput: { command: "npm test " + "x".repeat(6000) },
      stdout: "ok".repeat(4000),
      stderr: "token=private\n1 failure",
      exitCode: 1,
    },
    {
      id: "b",
      kind: "execute",
      title: "check",
      resultText: "done",
      output: "suite passed",
      exitCode: 0,
    },
  ]);
  assert.match(
    evidence["command-1"],
    /truncated.*Exit code: 1.*Stdout.*Stderr.*1 failure/s,
  );
  assert.doesNotMatch(evidence["command-1"], /private/);
  assert.match(evidence["command-2"], /Exit code: 0.*suite passed.*done/s);
  assert.ok(summary.skipped > 0);
});

test("redact before truncation and report oversized streams", (t) => {
  const { dir } = fixture(t);
  const { evidence, summary } = capture(dir, {}, [
    {
      kind: "execute",
      id: "a",
      output: null,
      stdout: '{"password":"secret phrase"} token=' + "private".repeat(900),
    },
  ]);
  assert.doesNotMatch(evidence["command-1"], /private|secret phrase/);
  assert.match(evidence["command-1"], /omitted, too large/);
  assert.equal(summary.skipped, 1);
});

test("retain named browser results between verbose logs after redaction", (t) => {
  const { dir } = fixture(t);
  const { evidence } = capture(dir, {}, [
    {
      id: "browser",
      kind: "execute",
      stdout:
        "x".repeat(5000) +
        "\nPASS navigation 320px\nFAIL form token=private\n" +
        "y".repeat(5000),
      exitCode: 1,
    },
  ]);
  assert.match(
    evidence["command-1"],
    /Exit code: 1.*PASS navigation 320px.*FAIL form/s,
  );
  assert.doesNotMatch(evidence["command-1"], /private/);
  assert.ok(evidence["command-1"].length <= 3600);
});
