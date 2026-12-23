import assert from "node:assert/strict";
import { test } from "node:test";
import { Answer } from "../src/answer.ts";

type Step = "tool" | [text: string, phase?: string, messageId?: string];

function run(...steps: Step[]): string | undefined {
  const answer = new Answer();
  for (const step of steps) {
    if (step === "tool") answer.tool();
    else answer.push(...step);
  }
  return answer.finish();
}

const cases: [name: string, steps: Step[], expected: string | undefined][] = [
  [
    "includes final and excludes progress",
    [
      ["Looking", "commentary", "a"],
      ["50%", "progress", "b"],
      "tool",
      ["Untagged", undefined, "c"],
      ["Do", "final_answer", "d"],
      ["ne.", "final_answer", "d"],
      ["Bye", "commentary", "e"],
    ],
    "Done.",
  ],
  [
    "keeps an explicit final before a later tool call",
    [["Done.", "final_answer"], "tool", ["Cleanup"]],
    "Done.",
  ],
  [
    "preserves fragments without tools",
    [["Hel"], [""], ["lo,\n"], [" world "]],
    "Hello,\n world ",
  ],
  [
    "uses only untagged text after the last tool",
    [["Checking"], "tool", ["Still checking"], "tool", ["All "], ["good"]],
    "All good",
  ],
  [
    "drops pre-tool text even when the id is reused",
    [["Checking", undefined, "a"], "tool", ["Good", undefined, "a"]],
    "Good",
  ],
  ["returns undefined for no input", [], undefined],
  ["returns undefined for tools only", ["tool", "tool"], undefined],
  [
    "returns undefined for tagged progress only",
    [["Working", "commentary"], "tool", ["50%", "progress"]],
    undefined,
  ],
  [
    "returns undefined when untagged text precedes the last tool",
    [["Checking"], "tool"],
    undefined,
  ],
  [
    "returns undefined for blank text",
    [[""], [" \n", "final_answer"]],
    undefined,
  ],
  ["ignores unknown phases", [["Thinking", "analysis"]], undefined],
  [
    "separates message ids and reassembles interleaved fragments",
    [
      ["On", "final_answer", "a"],
      ["Two", "final_answer", "b"],
      ["e", "final_answer", "a"],
    ],
    "One\n\nTwo",
  ],
  [
    "inherits a final phase by id",
    [
      ["Do", "final_answer", "a"],
      ["ne", undefined, "a"],
    ],
    "Done",
  ],
  [
    "inherits a commentary phase by id",
    [
      ["Work", "commentary", "a"],
      ["ing", undefined, "a"],
    ],
    undefined,
  ],
  [
    "applies a late final phase to the whole message",
    [
      ["Do", undefined, "a"],
      ["ne", "final_answer", "a"],
    ],
    "Done",
  ],
  [
    "keeps conflicting phases apart under one id",
    [
      ["Working", "commentary", "a"],
      ["Done", "final_answer", "a"],
    ],
    "Done",
  ],
];

for (const [name, steps, expected] of cases) {
  test(name, () => assert.equal(run(...steps), expected));
}

test("multiple untagged messages are ambiguous", () =>
  assert.equal(
    run(["progress", undefined, "1"], ["done", undefined, "2"]),
    undefined,
  ));
