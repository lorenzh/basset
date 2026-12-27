import { ruleFor, type Perturbation } from "../core/suite/perturbation.ts";
import type { Assertion, Project } from "../checks/types.ts";
import {
  label,
  parseAssertions,
  parseProject,
  pathName,
  record,
  requireCheck,
  strings,
} from "../checks/parse.ts";
import type { BaseCase, Criterion, Estimate } from "../core/suite/types.ts";

export interface Milestone {
  id: string;
  request: string;
  perturbation?: Perturbation;
  /** Only facts in this milestone may be disclosed in response to a question. */
  background?: string[];
}
export interface ScenarioCase extends BaseCase {
  kind: "scenario";
  /** A captured project can start with the first request verbatim. */
  situation?: string;
  captureProject?: true;
  projectCriteria?: Criterion[];
  persona: string;
  milestones: Milestone[];
  maxTurns: number;
  project?: Project;
  assertions?: Assertion[];
  criteria?: Criterion[];
  reviewFiles?: string[];
}

function text(value: unknown, limit: number) {
  requireCheck(
    typeof value === "string" &&
      value.trim() &&
      value.length <= limit &&
      value.isWellFormed() &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),
    "invalid-scenario-text",
  );
}

function identified<T extends { id: string }>(items: T[], max: number) {
  requireCheck(items.length > 0 && items.length <= max, "invalid-item-count");
  requireCheck(new Set(items.map((item) => label(item.id))).size === items.length, "duplicate-item-id");
}

export function parseCriteria(value: unknown): Criterion[] {
  requireCheck(Array.isArray(value), "invalid-criteria");
  for (const item of value) {
    const x = record(item, ["id", "description", "source"]);
    text(x.description, 1200);
    requireCheck(
      x.source === undefined || x.source === "answer" || x.source === "file",
      "invalid-criterion-source",
    );
  }
  identified(value, 12);
  return value;
}

export function parseReviewFiles(value: unknown): string[] {
  return strings(value, 8).map(pathName);
}

export function parseScenario(value: unknown): ScenarioCase {
  const x = record(value, [
    "id",
    "kind",
    "skill",
    "dependsOn",
    "project",
    "situation",
    "captureProject",
    "projectCriteria",
    "persona",
    "milestones",
    "maxTurns",
    "assertions",
    "criteria",
    "reviewFiles",
  ]);
  label(x.id);
  pathName(x.skill);
  if (x.dependsOn !== undefined) strings(x.dependsOn, 512).forEach(pathName);
  requireCheck(x.kind === "scenario" && Array.isArray(x.milestones), "invalid-scenario");
  requireCheck(x.captureProject === undefined || x.captureProject === true, "invalid-capture");
  if (!x.captureProject || x.situation !== undefined) text(x.situation, 8000);
  text(x.persona, 2000);
  let perturbed=false;
  for (const [i,item] of x.milestones.entries()) {
    const m = record(item, ["id", "request", "background","perturbation"]);
    if(m.perturbation!==undefined){
      requireCheck(x.captureProject && i>0 && !perturbed,"perturbation-needs-one-later-project-stage");
      ruleFor(m.perturbation);
      perturbed=true;
    }
    text(m.request, 8000);
    if (m.background !== undefined) strings(m.background, 12).forEach((s) => text(s, 2000));
  }
  identified(x.milestones, 12);
  requireCheck(
    typeof x.maxTurns === "number" &&
      Number.isInteger(x.maxTurns) &&
      x.maxTurns >= x.milestones.length &&
      x.maxTurns <= 24,
    "invalid-turn-limit",
  );
  const project = x.project === undefined ? undefined : parseProject(x.project);
  if (x.captureProject) {
    requireCheck(!project || (project.type === "empty" && !project.setup), "capture-needs-empty-project");
    requireCheck(x.criteria === undefined && x.reviewFiles === undefined, "capture-review-must-be-separate");
  }
  const deferred = x.projectCriteria === undefined ? [] : parseCriteria(x.projectCriteria);
  requireCheck(
    !deferred.length || (x.captureProject && deferred.every((item) => item.source === "file")),
    "invalid-project-criteria",
  );
  const assertions = x.assertions === undefined ? [] : parseAssertions(x.assertions);
  const criteria = x.criteria === undefined ? [] : parseCriteria(x.criteria);
  const checks = [...assertions, ...criteria, ...deferred];
  requireCheck(checks.length || x.captureProject, "missing-outcome");
  if (checks.length) identified(checks, 76);
  requireCheck(!checks.some((c) => /^dialogue\./.test(c.id)), "reserved-dialogue-id");
  requireCheck(
    !criteria.some((c) => c.source === "file") || x.reviewFiles !== undefined,
    "missing-review-files",
  );
  if (x.reviewFiles !== undefined) {
    requireCheck(criteria.length, "review-files-without-criteria");
    parseReviewFiles(x.reviewFiles);
  }
  return value as ScenarioCase;
}

export function estimateScenario(test: ScenarioCase): Estimate {
  const judge = test.criteria?.length ? 1 : 0;
  return {
    sessions: 2 + judge,
    minTurns: 2 * test.milestones.length + judge,
    maxTurns: 2 * test.maxTurns + judge,
  };
}
