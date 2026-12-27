import type {
  BaseCase,
  Criterion,
  Task,
  Finding,
  Runtime,
  Estimate,
} from "../core/suite/types.ts";
import type { Activation, Assertion, Project } from "./types.ts";
import { checkBehavior, checkActivation } from "./behavior.ts";
import { checkStructure } from "./structure.ts";
import {
  record,
  label,
  strings,
  pathName,
  requireCheck,
  parseProject,
  parseAssertions,
  parseActivation,
} from "./parse.ts";
import {
  parseCriteria,
  parseReviewFiles,
  blindReview,
} from "../scenario/index.ts";
export * from "./types.ts";
export { checkStructure, checkActivation, checkBehavior };
export { parseAssertions, parseProject } from "./parse.ts";
export type ChecksCase = BaseCase &
  (
    | { kind: "structure" }
    | {
        kind: "activation";
        prompt: string;
        expect: Activation;
        available?: string[];
        project?: Project;
      }
    | {
        kind: "behavior";
        prompt: string;
        project?: Project;
        assertions?: Assertion[];
        criteria?: Criterion[];
        reviewFiles?: string[];
      }
  );
export function parseCheck(value: unknown): ChecksCase {
  const basic = ["id", "kind", "skill", "dependsOn"];
  const x = record(value, [
    ...basic,
    "prompt",
    "project",
    "expect",
    "available",
    "assertions",
    "criteria",
    "reviewFiles",
  ]);
  label(x.id);
  const skill = pathName(x.skill);
  if (x.dependsOn !== undefined) strings(x.dependsOn, 512).forEach(pathName);
  if (x.kind === "structure") record(value, basic);
  else {
    requireCheck(
      typeof x.prompt === "string" &&
        x.prompt.trim().length &&
        x.prompt.length <= 65536,
      "invalid-check-prompt",
    );
    if (x.project !== undefined) parseProject(x.project);
    if (x.kind === "activation") {
      record(value, [...basic, "prompt", "project", "expect", "available"]);
      const available = x.available === undefined ? [] : strings(x.available);
      parseActivation(x.expect, [skill, ...available]);
    } else {
      requireCheck(x.kind === "behavior", "invalid-check-kind");
      record(value, [
        ...basic,
        "prompt",
        "project",
        "assertions",
        "criteria",
        "reviewFiles",
      ]);
      const rules =
        x.assertions === undefined ? [] : parseAssertions(x.assertions);
      const criteria =
        x.criteria === undefined ? [] : parseCriteria(x.criteria);
      requireCheck(rules.length + criteria.length > 0, "empty-check");
      requireCheck(
        new Set([...rules, ...criteria].map((c) => c.id)).size ===
          rules.length + criteria.length,
        "duplicate-check-id",
      );
      requireCheck(
        !criteria.some((criterion) => criterion.source === "file") ||
          x.reviewFiles !== undefined,
        "missing-review-files",
      );
      if (x.reviewFiles !== undefined) {
        requireCheck(criteria.length > 0, "review-files-without-criteria");
        parseReviewFiles(x.reviewFiles);
      }
    }
  }
  return value as ChecksCase;
}
export function estimateCheck(test: ChecksCase): Estimate {
  const count =
    test.kind === "structure"
      ? 0
      : test.kind === "behavior" && test.criteria?.length
        ? 2
        : 1;
  return { sessions: count, minTurns: count, maxTurns: count };
}
export async function runCheck(
  task: Task<ChecksCase>,
  runtime: Runtime,
): Promise<Finding[]> {
  const { root, test, material, profile } = task;
  if (test.kind === "structure") return checkStructure(root, test.skill);
  requireCheck(profile, "missing-check-profile");
  const session = await runtime.session("subject", {
    root,
    profile,
    id: test.id,
    attempt: task.attempt,
    condition: material.skills.length ? "skill" : "vanilla",
    kind: test.kind === "activation" ? "discovery" : "behavior",
    skill: material.skills[0] ?? test.skill,
    skills: material.skills,
    inputs: material.inputs,
    workspace: material.workspace,
    budget: runtime.budget,
    turns: [
      {
        prompt: test.prompt,
        files: [
          ...new Set([
            ...material.files,
            ...(test.kind === "behavior" ? (test.reviewFiles ?? []) : []),
          ]),
        ],
      },
    ],
  });
  if (test.kind === "activation")
    return checkActivation(test.expect, session, material);
  if (session.blocked || session.turns.length !== 1)
    return [
      {
        id: "execution",
        status: session.blocked ? "blocked" : "unknown",
        basis: "protocol",
        reason: session.blocked?.reason ?? "missing-turn",
      },
    ];
  const rows = checkBehavior(test.assertions ?? [], session);
  if (test.criteria?.length)
    rows.push(...(await blindReview(task, runtime, session, [test.prompt])));
  return rows;
}
