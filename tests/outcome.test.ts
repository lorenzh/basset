// outcome.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { exitCode, outcome, type Status } from "../src/outcome.ts";

const outcomes: [string, Parameters<typeof outcome>[0], Status][] = [
  [
    "incomplete session beats a passing check",
    { completed: false, check: "pass", review: "pass" },
    "incomplete",
  ],
  [
    "incomplete session beats a failing check",
    { completed: false, check: "fail" },
    "incomplete",
  ],

  ["no evidence is executed, not passed", { completed: true }, "executed"],
  ["check pass", { completed: true, check: "pass" }, "passed"],
  ["check fail", { completed: true, check: "fail" }, "failed"],
  ["check unknown", { completed: true, check: "unknown" }, "unknown"],

  [
    "review pass alone is advisory",
    { completed: true, review: "pass" },
    "executed",
  ],
  [
    "review fail alone is advisory",
    { completed: true, review: "fail" },
    "executed",
  ],
  ["review unknown alone", { completed: true, review: "unknown" }, "unknown"],
  [
    "required review pass alone is still advisory",
    { completed: true, review: "pass", reviewRequired: true },
    "executed",
  ],

  [
    "check pass, review fail",
    { completed: true, check: "pass", review: "fail" },
    "passed",
  ],
  [
    "check pass, required review fail",
    { completed: true, check: "pass", review: "fail", reviewRequired: true },
    "passed",
  ],
  [
    "check fail, review pass",
    { completed: true, check: "fail", review: "pass" },
    "failed",
  ],
  [
    "review cannot resolve an unknown check",
    { completed: true, check: "unknown", review: "pass" },
    "unknown",
  ],

  [
    "check pass, optional review unknown",
    { completed: true, check: "pass", review: "unknown" },
    "passed",
  ],
  [
    "check pass, required review unknown",
    { completed: true, check: "pass", review: "unknown", reviewRequired: true },
    "unknown",
  ],
  [
    "check fail, required review unknown",
    { completed: true, check: "fail", review: "unknown", reviewRequired: true },
    "failed",
  ],

  [
    "required review missing, no check",
    { completed: true, reviewRequired: true },
    "incomplete",
  ],
  [
    "required review missing, check pass",
    { completed: true, check: "pass", reviewRequired: true },
    "incomplete",
  ],
  [
    "required review missing, check unknown",
    { completed: true, check: "unknown", reviewRequired: true },
    "incomplete",
  ],
  [
    "required review missing, check fail",
    { completed: true, check: "fail", reviewRequired: true },
    "failed",
  ],
];

for (const [name, input, expected] of outcomes) {
  test(`outcome: ${name}`, () => assert.equal(outcome(input), expected));
}

const exitCodes: [Status[], 0 | 1 | 2][] = [
  [[], 0],
  [["executed", "passed"], 0],
  [["passed", "failed"], 1],
  [["unknown"], 2],
  [["incomplete"], 2],
  [["failed", "unknown"], 2],
  [["incomplete", "failed"], 2],
];

for (const [statuses, expected] of exitCodes) {
  test(`exitCode: [${statuses.join(", ")}] is ${expected}`, () => {
    assert.equal(exitCode(statuses), expected);
  });
}
