import test from "node:test";
import assert from "node:assert/strict";
import { inspected } from "../src/installation.ts";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
const text =
  "---\nname: compare\ndescription: Check options\n---\n\nPrivate rule.\n";
const target = { skill: "compare", text, path: "/good/compare", cwd: "/good" };
const log = (...events: unknown[]) =>
  events.map((e) => JSON.stringify(e)).join("\n");
const cat = (path: string, out = text, code = 0) => ({
  type: "item.completed",
  item: {
    type: "command_execution",
    command: "/bin/bash -lc 'cat " + path + "'",
    exit_code: code,
    aggregated_output: out,
  },
});
const end = { type: "turn.completed" };
const codex = (...events: unknown[]) =>
  inspected(log(...events), "codex", target);
test("correct answer or final read cannot hide the first foreign file", () => {
  const good = cat("compare/SKILL.md");
  const head = cat("compare/SKILL.md");
  head.item.command = "head -80 compare/SKILL.md";
  assert.equal(codex(head, end).status, "verified");
  head.item.aggregated_output = text.slice(0, 20);
  assert.equal(codex(head, end).status, "unknown");
  assert.equal(codex(good, end).status, "verified");
  assert.deepEqual(codex(cat("/other/compare/SKILL.md"), good, end), {
    status: "conflict",
    reads: ["other", "expected"],
  });
  assert.equal(
    codex(cat("compare/SKILL.md", "foreign"), end).status,
    "conflict",
  );
  assert.equal(codex(cat("compare/SKILL.md", text, 1), end).status, "unknown");
  assert.equal(codex(good).status, "unknown");
  assert.equal(
    codex(cat("compare/SKILL.md sibling/SKILL.md", text), end).status,
    "unknown",
  );
  assert.throws(() => codex(end, end));
});
test("Claude requires matching invocation, completion, directory and instructions", () => {
  const msg = (type: string, block: unknown) => ({
    type,
    message: { content: [block] },
  });
  const call = msg("assistant", {
    type: "tool_use",
    name: "Skill",
    id: "a",
    input: { skill: "plugin:compare" },
  });
  const result = {
    ...msg("user", { type: "tool_result", tool_use_id: "a" }),
    tool_use_result: { success: true, commandName: "plugin:compare" },
  };
  const body = (p: string, s = "Private rule.") =>
    msg("user", {
      type: "text",
      text: "Base directory for this skill: " + p + "\n\n" + s,
    });
  const grade = (...events: unknown[]) =>
    inspected(
      log(...events, { type: "result", subtype: "success" }),
      "claude",
      target,
    ).status;
  const read = (filePath: string) => [
    msg("assistant", {
      type: "tool_use",
      name: "Read",
      id: "r",
      input: { file_path: filePath },
    }),
    {
      ...msg("user", { type: "tool_result", tool_use_id: "r" }),
      tool_use_result: {
        file: {
          filePath,
          content: text,
          startLine: 1,
          numLines: 6,
          totalLines: 6,
        },
      },
    },
  ];
  assert.equal(grade(...read("/good/compare/SKILL.md")), "verified");
  assert.equal(
    grade(...read("/bad/compare/SKILL.md"), call, result, body(target.path)),
    "conflict",
  );
  assert.equal(
    grade(
      call,
      result,
      body(target.path, "Private rule.\n\n\nARGUMENTS: demo"),
    ),
    "verified",
  );
  assert.equal(grade(call, result, body(target.path)), "verified");
  assert.equal(grade(call, result, body("/other/compare")), "conflict");
  assert.equal(
    grade(call, result, body(target.path, "Private rule.\nforeign")),
    "conflict",
  );
  assert.equal(grade(call, result), "unknown");
  assert.equal(grade(result, body(target.path)), "unknown");
  assert.equal(
    grade(
      call,
      { ...result, tool_use_result: { success: false } },
      body(target.path),
    ),
    "unknown",
  );
});
test("installed files and observed reads are separate and output is private", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "installation-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const installed = join(dir, "local/compare"),
    source = join(dir, "skills/test/compare");
  for (const folder of [source, installed]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), text);
  }
  const run = (...flags: string[]) =>
    spawnSync(
      process.execPath,
      [
        resolve("src/cli.ts"),
        "installation",
        "--repo",
        dir,
        "--installed",
        installed,
        "--skill",
        "compare",
        ...flags,
      ],
      { encoding: "utf8" },
    );
  assert.equal(JSON.parse(run().stdout).status, "installed");
  const trace = join(dir, "trace");
  writeFileSync(trace, log(cat("compare/SKILL.md"), end));
  const args = [
    "--trace",
    trace,
    "--client",
    "codex",
    "--client-path",
    target.path,
    "--cwd",
    target.cwd,
  ];
  const ok = run(...args);
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).status, "verified");
  writeFileSync(join(installed, "SKILL.md"), text + "foreign");
  assert.equal(run(...args).status, 1);
  writeFileSync(trace, "Private rule.");
  const bad = run(...args);
  assert.equal(bad.status, 2);
  assert.doesNotMatch(bad.stdout + bad.stderr + ok.stdout, /Private rule/);
});
