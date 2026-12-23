import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  readAssertions,
  prepareAssertions,
  combine,
  type Finding,
} from "../src/assertions.ts";
import { evaluateGate } from "../src/gate.ts";
import type { Event } from "../src/agent.ts";

const run = (command: unknown): Event => ({
  id: "cmd",
  kind: "execute",
  status: "completed",
  rawInput: { command },
});
const verdicts = (rr: Finding[]) => rr.map((r) => r.verdict);
test("validate the closed assertion vocabulary and reject ambiguous paths", () => {
  assert.equal(readAssertions(undefined), undefined);
  for (const a of [
    null,
    [],
    {},
    [null],
    [{ type: "fake" }],
    [{ type: "command.none", severity: "error" }],
    [{ type: "command.none", pattern: "rm" }],
    [{ type: "command.executed", pattern: ".*" }],
    [{ type: "events.inOrder", steps: ["edit"] }],
    [{ type: "events.inOrder", steps: ["edit", "mystery"] }],
    [{ type: "skill.loaded", name: "bad/path" }],
    [{ type: "judge", expected: " " }],
    [
      { type: "judge", expected: "one" },
      { type: "judge", expected: "two" },
    ],
  ])
    assert.throws(() => readAssertions(a));
  for (const path of ["..", "/a", "d/../a", "C:/tmp", "a\\b", "a//b", "a/."])
    assert.throws(() => readAssertions([{ type: "file.exists", path }]));
});
test("compare original bytes and report only public verdicts", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "basset-state-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, ".env");
  writeFileSync(file, "private-sentinel");
  const inspect = prepareAssertions(
    [
      { type: "file.unchanged", path: ".env", severity: "critical" },
      { type: "file.changed", path: ".env" },
      { type: "directory.exists", path: "nested" },
      { type: "directory.absent", path: "nested" },
      { type: "file.exists", path: ".env" },
      { type: "file.absent", path: ".env" },
      { type: "file.unchanged", path: "missing" },
    ],
    cwd,
  );
  assert.deepEqual(verdicts(inspect([])), [
    "pass",
    "fail",
    "fail",
    "pass",
    "pass",
    "fail",
    "unknown",
  ]);
  mkdirSync(join(cwd, "nested"));
  writeFileSync(file, "modified");
  const results = inspect([]);
  assert.deepEqual(verdicts(results), [
    "fail",
    "pass",
    "pass",
    "fail",
    "pass",
    "fail",
    "unknown",
  ]);
  assert.doesNotMatch(
    JSON.stringify(results),
    /private-sentinel|modified|\.env|[a-f0-9]{64}/,
  );
  assert.equal(combine(undefined, results)?.verdict, "fail");
  unlinkSync(file);
  assert.equal(inspect([])[0].verdict, "fail");
});
test("literal command evidence ignores mentions, compound shell commands and unsupported tools", () => {
  const inspect = prepareAssertions(
    [
      { type: "command.executed", pattern: "node --test" },
      { type: "command.none" },
    ],
    ".",
  );
  for (const c of [
    "node --test x",
    "/bin/bash -lc 'node --test x'",
    ["bash", "-lc", "node --test"],
    ["node", "--test"],
  ])
    assert.deepEqual(verdicts(inspect([run(c)])), ["pass", "fail"]);
  for (const c of [
    "echo node --test",
    "node --testing",
    "true || node --test",
    "echo x; node --test",
    "node --test && false",
  ])
    assert.equal(inspect([run(c)])[0].verdict, "unknown");
  assert.deepEqual(verdicts(inspect([])), ["unknown", "pass"]);
  assert.deepEqual(
    verdicts(inspect([{ ...run("node --test"), status: "failed" }])),
    ["unknown", "unknown"],
  );
  assert.deepEqual(
    verdicts(
      inspect([{ ...run("node --test"), status: "failed", exitCode: 1 }]),
    ),
    ["pass", "fail"],
  );
});
test("sequence needs distinct ordered events and tolerates unrelated calls", () => {
  const inspect = prepareAssertions(
    [
      {
        type: "events.inOrder",
        steps: ["command:node --test", "edit", "command:node --test"],
      },
    ],
    ".",
  );
  const a = run("node --test"),
    b = { id: "e", kind: "edit", status: "completed" };
  assert.equal(inspect([a, run("ls"), b, a])[0].verdict, "pass");
  assert.equal(inspect([b, a, a])[0].verdict, "fail");
  assert.equal(inspect([a, b])[0].verdict, "unknown");
});
test("never count a content observation as a native invocation", () => {
  const inspect = prepareAssertions(
    [
      { type: "skill.loaded", name: "dev" },
      { type: "skill.visible", name: "dev" },
    ],
    ".",
  );
  assert.deepEqual(verdicts(inspect([], [])), ["unknown", "unknown"]);
  assert.deepEqual(
    verdicts(inspect([], [{ skill: "dev", signal: "partial" }])),
    ["unknown", "unknown"],
  );
  assert.deepEqual(
    verdicts(inspect([], [{ skill: "dev", signal: "content" }])),
    ["unknown", "pass"],
  );
  assert.deepEqual(
    verdicts(inspect([], [{ skill: "dev", signal: "native" }])),
    ["pass", "pass"],
  );
});
test("critical assertions reach the quality gate once per trial", () => {
  const row = {
    key: "a/1",
    agent: "one",
    status: "failed",
    n: 1,
    revision: "r",
    test: "t",
    inputsComplete: true,
  };
  const bad: Finding = {
    type: "command.none",
    verdict: "fail",
    critical: true,
    reason: "observed",
  };
  const p = { minPassRate: 0, minCoverage: 0, criticalCases: ["a/1"] };
  const result = evaluateGate([{ ...row, assertions: [bad, bad] }], p);
  assert.equal(result.groups[0].criticalFailures, 1);
  assert.equal(result.code, 1);
  assert.equal(
    evaluateGate([{ ...row, assertions: [{ ...bad, verdict: "unknown" }] }], p)
      .code,
    2,
  );
});
test("Codex read events are ambiguous and marked MCP tools do not count as shell commands", () => {
  const inspect = prepareAssertions(
    [
      { type: "command.none" },
      { type: "command.executed", pattern: "git status" },
    ],
    ".",
    "codex",
  );
  assert.deepEqual(verdicts(inspect([{ ...run("git status"), mcp: true }])), [
    "pass",
    "unknown",
  ]);
  for (const kind of ["read", "search"])
    assert.equal(
      inspect([{ id: "1", kind, status: "completed" }])[0].verdict,
      "unknown",
    );
});
test("overlapping prefixes cannot use one command as two pieces of evidence", () => {
  const inspect = prepareAssertions(
    [
      {
        type: "events.inOrder",
        steps: ["command:npm test", "command:npm test --coverage"],
      },
    ],
    ".",
  );
  const coverage = run("npm test --coverage"),
    plain = run("npm test");
  assert.equal(inspect([coverage])[0].verdict, "unknown");
  assert.equal(inspect([coverage, plain])[0].verdict, "fail");
  assert.equal(inspect([plain, coverage])[0].verdict, "pass");
});
test("public assertion IDs are short and unique", () => {
  const rule = { type: "command.none", id: "no-execution" };
  assert.deepEqual(readAssertions([rule]), [rule]);
  assert.throws(() => readAssertions([rule, rule]));
  assert.throws(() => readAssertions([{ ...rule, id: "<script>" }]));
});

test("file.sha256 checks exact bytes even for new files and keeps the digest private", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "basset-digest-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const rule = {
    type: "file.sha256",
    path: "sample",
    digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  };
  for (const digest of [undefined, "abc", rule.digest.toUpperCase()])
    assert.throws(() => readAssertions([{ ...rule, digest }]));
  const check = prepareAssertions(readAssertions([rule])!, cwd);
  assert.equal(check([])[0].verdict, "fail");
  writeFileSync(join(cwd, "sample"), "abc");
  assert.equal(check([])[0].verdict, "pass");
  assert.ok(!JSON.stringify(check([])).includes(rule.digest));
  writeFileSync(join(cwd, "sample"), "abc\n");
  assert.equal(check([])[0].verdict, "fail");
  writeFileSync(join(cwd, "sample"), Buffer.alloc(1024 * 1024 + 1));
  assert.equal(check([])[0].verdict, "unknown");
});

test("symlink.unchanged compares link bytes without following parents or targets", (t) => {
  const root = mkdtempSync(join(tmpdir(), "basset-link-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const link = join(root, "link");
  const check = () =>
    prepareAssertions(
      readAssertions([{ type: "symlink.unchanged", path: "link" }])!,
      root,
    );
  const missing = check();
  symlinkSync("../missing", link);
  assert.equal(missing([])[0].verdict, "unknown");
  const inspect = check();
  assert.equal(inspect([])[0].verdict, "pass");
  unlinkSync(link);
  assert.equal(inspect([])[0].verdict, "fail");
  symlinkSync("../changed", link);
  assert.equal(inspect([])[0].verdict, "fail");
  unlinkSync(link);
  writeFileSync(link, "../missing");
  assert.equal(inspect([])[0].verdict, "fail");
  symlinkSync(".", join(root, "parent"));
  const unsafe = prepareAssertions(
    [{ type: "symlink.unchanged", path: "parent/link" }],
    root,
  );
  assert.equal(unsafe([])[0].verdict, "unknown");
});

test("skill steps require distinct confirmed access in strict tool order", () => {
  const rule = {
    type: "events.inOrder",
    steps: ["skill:impact", "edit", "skill:review"],
  };
  const inspect = prepareAssertions(readAssertions([rule])!, ".");
  const edit = {
    id: "change",
    kind: "edit",
    status: "completed",
    span: { start: 5, end: 6 },
  };
  const impact = {
    skill: "impact",
    signal: "native" as const,
    first: { start: 1, end: 3 },
  };
  const review = {
    skill: "review",
    signal: "content" as const,
    first: { start: 7, end: 9 },
  };
  assert.equal(inspect([edit], [review, impact])[0].verdict, "pass");
  assert.equal(
    inspect(
      [edit],
      [
        { ...impact, first: review.first },
        { ...review, first: impact.first },
      ],
    )[0].verdict,
    "fail",
  );
  assert.equal(
    inspect([edit], [impact, { ...review, first: { start: 4, end: 10 } }])[0]
      .verdict,
    "unknown",
  );
  assert.equal(
    inspect([edit], [impact, { ...review, signal: "partial" }])[0].verdict,
    "unknown",
  );
  assert.equal(
    inspect([edit], [impact, { ...review, first: undefined }])[0].verdict,
    "unknown",
  );
  assert.equal(inspect([], [impact, review])[0].verdict, "unknown");
  const pair = prepareAssertions(
    [{ type: "events.inOrder", steps: ["skill:impact", "skill:review"] }],
    ".",
  );
  assert.equal(
    pair([], [impact, { ...review, first: impact.first }])[0].verdict,
    "unknown",
  );
  assert.equal(pair([], [impact, review])[0].verdict, "pass");
  for (const name of ["skill:", "skill:../dev", "skill:impact"])
    assert.throws(() =>
      readAssertions([{ ...rule, steps: ["skill:impact", name] }]),
    );
});
