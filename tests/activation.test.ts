import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOutput } from "../src/tool-events.ts";
import { observe } from "../src/activation.ts";
import type { Event } from "../src/agent.ts";

const body = "---\nname: prose\n---\nPrivate instructions";
const claude = { ".claude/skills/prose/SKILL.md": body };
const codex = { ".agents/skills/prose/SKILL.md": body };
const native = {
  name: "Skill",
  id: "a",
  kind: "other",
  status: "completed",
  title: "Load skill: prose",
  rawInput: { skill: "prose" },
};
const read = {
  name: "exec_command",
  id: "b",
  kind: "execute",
  status: "completed",
  title: "cat .agents/skills/prose/SKILL.md",
  output: body,
};
test("Claude requires a matching native skill input, label and completion", () => {
  const signal = (event: Event) =>
    observe("claude", [event], claude, "end_turn")[0].signal;
  assert.equal(signal(native), "native");
  for (const change of [
    { title: "Load skill: prose2" },
    { rawInput: undefined },
    { kind: "execute" },
    { rawInput: { skill: "other" } },
    { status: "failed" },
    { status: "pending" },
  ])
    assert.equal(signal({ ...native, ...change }), "unknown");
});
test("Codex output deltas support combined commands without parsing shell text", () => {
  const event: Event = { ...read, output: undefined };
  const push = (id: string, data: string) =>
    collectOutput(event, { terminal_output_delta: { terminal_id: id, data } });
  push("b", "listing\n" + body.slice(0, 12));
  push("other", "unrelated");
  push("b", body.slice(12) + "next command output");
  const proof = observe("codex", [event], codex, "end_turn");
  assert.deepEqual(proof, [
    { skill: "prose", signal: "content", route: "terminal" },
  ]);
  assert.doesNotMatch(JSON.stringify(proof), /Private|cat|SKILL.md/);
});
test("failed, partial, unrelated and interrupted events cannot prove activation", () => {
  for (const event of [
    { ...read, output: undefined },
    { ...read, status: "failed" },
    { ...read, output: body.slice(0, -1) },
    native,
  ]) {
    assert.equal(
      observe("codex", [event], codex, "end_turn")[0].signal,
      "unknown",
    );
  }
  assert.equal(
    observe("codex", [read], codex, "cancelled")[0].signal,
    "unknown",
  );
  assert.equal(
    observe("claude", [native], claude, "cancelled")[0].signal,
    "unknown",
  );
  assert.deepEqual(observe("codex", [read], {}, "end_turn"), []);
  assert.equal(
    observe("custom", [read], codex, "end_turn")[0].signal,
    "unknown",
  );
});
test("duplicate bodies and separate tool calls remain ambiguous", () => {
  const files = { ...codex, ".agents/skills/copy/SKILL.md": body };
  assert.ok(
    observe("codex", [read], files, "end_turn").every(
      (o) => o.signal === "unknown",
    ),
  );
  assert.equal(
    observe(
      "codex",
      [
        { ...read, output: body.slice(0, 4) },
        { ...read, id: "c", output: body.slice(4) },
      ],
      codex,
      "end_turn",
    )[0].signal,
    "unknown",
  );
});
test("oversized tool output is discarded even if followed by a matching chunk", () => {
  const event: Event = { ...read };
  for (const data of ["ä".repeat(262145), body])
    collectOutput(event, { terminal_output_delta: { terminal_id: "b", data } });
  assert.equal(event.output, null);
});

test("Claude distinguishes tool identity, complete numbered reads and partial text", () => {
  const file_path = ".claude/skills/prose/SKILL.md";
  const numbered = body
    .split("\n")
    .map((s, i) => i + 1 + "\t" + s)
    .join("\n");
  const event: Event = {
    id: "r",
    kind: "read",
    name: "Read",
    status: "completed",
    rawInput: { file_path: "/work/" + file_path },
    resultText: numbered,
  };
  const probe = (...events: Event[]) =>
    observe("claude", events, claude, "end_turn", "/work")[0];
  assert.deepEqual(probe(event), {
    skill: "prose",
    signal: "content",
    route: "read",
  });
  const shell = { ...event, name: "Bash", kind: "execute", resultText: body };
  assert.equal(probe(shell).route, "shell");
  assert.equal(probe(shell, native).signal, "native");
  assert.equal(
    probe({ ...event, resultText: "1\t---\n2\tname: prose" }).signal,
    "partial",
  );
  for (const bad of [
    { rawInput: { file_path: "/wrong/" + file_path } },
    { resultText: numbered.replace("2\t", "9\t") },
    { name: "mcp__reader" },
    { mcp: true },
    { blocked: true },
    { exitCode: 1 },
    { resultText: null },
  ]) {
    assert.equal(probe({ ...event, ...bad }).signal, "unknown");
  }
  for (const change of [
    { name: "mcp__Skill" },
    { mcp: true },
    { blocked: true },
  ])
    assert.equal(probe({ ...native, ...change }).signal, "unknown");
  assert.equal(
    probe({ ...shell, resultText: "---\nname: prose\n" }).signal,
    "partial",
  );
  assert.equal(probe({ ...shell, resultText: "prose" }).signal, "unknown");
});

test("Codex read location alone never confirms access, partial content cannot satisfy visibility", () => {
  const probe = (e: Event) =>
    observe("codex", [e], codex, "end_turn")[0].signal;
  const path = {
    ...read,
    kind: "read",
    locations: [".agents/skills/prose/SKILL.md"],
  };
  assert.equal(probe({ ...path, output: undefined }), "unknown");
  assert.equal(probe({ ...path, output: "---\nname: prose\n" }), "partial");
  for (const bad of [
    { mcp: true },
    { name: "mcp__read" },
    { blocked: true },
    { exitCode: 1 },
  ])
    assert.equal(probe({ ...path, ...bad }), "unknown");
});

test("first full access survives later native activation and excludes partial reads", () => {
  const file_path = Object.keys(claude)[0];
  const shell = {
    id: "shell",
    name: "Bash",
    kind: "execute",
    status: "completed",
    resultText: body,
    span: { start: 4, end: 7 },
  };
  const earlier = {
    ...shell,
    id: "early",
    resultText: "---\nname: prose\n",
    span: { start: 1, end: 3 },
  };
  const [access] = observe(
    "claude",
    [earlier, shell, { ...native, span: { start: 9, end: 11 } }],
    { [file_path]: body },
    "end_turn",
  );
  assert.equal(access.signal, "native");
  assert.deepEqual(access.first, shell.span);
});

test("failed compound output stays diagnostic even with a complete skill", () => {
  const failed = { ...read, status: "failed", blocked: true, exitCode: 128 };
  const probe = (e: Event) => observe("codex", [e], codex, "end_turn")[0];
  assert.deepEqual(probe(failed), {
    skill: "prose",
    signal: "unknown",
    diagnostic: "failed-output",
  });
  assert.equal(probe({ ...failed, mcp: true }).diagnostic, undefined);
  assert.equal(
    probe({ ...failed, output: "cat SKILL.md" }).diagnostic,
    undefined,
  );
  assert.equal(
    observe("codex", [failed, read], codex, "end_turn")[0].signal,
    "content",
  );
});

test("a same-name parent makes native calls ambiguous without losing verified reads", () => {
  const shadowed = new Set(["prose"]);
  const signals = (events: Event[]) =>
    observe("claude", events, claude, "end_turn", "/work/project", shadowed)[0];
  assert.equal(signals([native]).signal, "unknown");
  assert.equal(signals([native]).diagnostic, "ambiguous-provider");
  const read: Event = {
    id: "read",
    name: "Read",
    kind: "read",
    status: "completed",
    rawInput: { file_path: "/work/project/.claude/skills/prose/SKILL.md" },
    resultText: body
      .split("\n")
      .map((s, i) => i + 1 + "\t" + s)
      .join("\n"),
  };
  assert.equal(signals([native, read]).signal, "content");
});
