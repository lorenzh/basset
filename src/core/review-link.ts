import { createHash } from "node:crypto";
import { context, frozen } from "./planner.ts";
import { activeRules, evidenceIds } from "./rules.ts";
import { checkResult, conform } from "./validate.ts";
import type { Plan, Result } from "./types.ts";

export interface ReviewSelector {
  id: string;
  profile: string;
  attempt: number;
  turn: number;
  check: string;
}
export interface ReviewTarget {
  itemId: string;
  sourceRun: string;
  selector: ReviewSelector;
  creator: { adapter: string; model: string };
  expectedCalibration: string;
}

/** Narrow structural view of @losoft/basset/review. No runtime import of any live adapter. */
export interface ReviewEvidence {
  experimental: true;
  required: false;
  calibration: {
    passed: boolean;
    fingerprint: string | null;
    labels: Record<
      string,
      { anchors: number; correct: number; falseAlarms: number; missed: number; abstained: number }
    >;
  };
  findings: { id: string; status: "pass" | "unclear"; outcome: string | null; evidence: string[] }[];
  blocked?: { code: 2 | 4; reason: string };
}

const digest = /^[0-9a-f]{64}$/;
const session = /^session-[0-9a-f]{64}$/;
const targets = new WeakMap<ReviewTarget, string>();

/**
 * Register the source before a separate, authorized single-item review.
 * This identifier binds the rule, rubric and observed turn, never answer text.
 */
export function prepareReviewTarget(
  plan: Plan,
  result: Result,
  where: ReviewSelector,
  expectedCalibration: string,
): ReviewTarget {
  const { suite, selections } = context(plan);
  const source = { value: result, label: "result", lines: new Map<string, number>() };
  checkResult(conform<Result>("result", source), source);
  const { id, profile, turn, attempt, check } = where;
  const selector = { id, profile, turn, attempt, check };
  const subject = selections.get(id);
  const rule = subject && activeRules(subject)[turn - 1]?.rules.find((rule) => rule.key === check);
  const creator = plan.profiles.find((p) => p.id === profile);
  const listed = result.profiles.find((p) => p.id === profile);
  if (
    !creator ||
    !listed ||
    listed.model !== creator.model ||
    listed.adapter !== creator.adapter ||
    listed.effort !== creator.effort ||
    result.commit !== plan.commit ||
    result.base !== plan.base ||
    !subject ||
    rule?.check.op !== "review" ||
    typeof expectedCalibration !== "string" ||
    !digest.test(expectedCalibration)
  )
    throw new Error("Missing review rule, calibration pin or matching profile");
  const rows = result.rows.filter((r) => r.id === id && r.profile === profile && r.attempt === attempt);
  const matches = rows.filter((r) => r.kind === subject.kind && r.turn === turn && r.check === check);
  const row = matches[0];
  const sessions = row?.evidence.filter((e) => session.test(e)) ?? [];
  if (
    matches.length !== 1 ||
    row.basis !== "review" ||
    row.required ||
    row.source !== "fresh" ||
    row.origin.runId !== result.runId ||
    row.status !== "unclear" ||
    row.supersededBy !== null ||
    sessions.length !== 1 ||
    evidenceIds(row.evidence).length !== row.evidence.length ||
    rows.some((r) => r.status === "blocked")
  )
    throw new Error("Review needs one fresh, unblocked source turn with session evidence");
  const rubric = rule.check.rubric;
  const material = [
    1,
    result.runId,
    subject.kind,
    id,
    profile,
    attempt,
    turn,
    check,
    [...row.evidence].sort(),
    rubric,
    suite.files[rubric],
    expectedCalibration,
  ];
  const itemId = "review-" + createHash("sha256").update(JSON.stringify(material)).digest("hex").slice(0, 40);
  const target = frozen({
    itemId,
    sourceRun: result.runId,
    selector,
    creator: { adapter: creator.adapter, model: creator.model },
    expectedCalibration,
  });
  targets.set(target, sessions[0]);
  return target;
}

/** A caller must authenticate the report and vet the calibration pin independently. */
export function calibratedReview(report: ReviewEvidence, expectedFingerprint: string): boolean {
  if (
    report.experimental !== true ||
    report.required !== false ||
    report.blocked ||
    typeof expectedFingerprint !== "string" ||
    !digest.test(expectedFingerprint) ||
    report.calibration?.passed !== true ||
    report.calibration.fingerprint !== expectedFingerprint
  )
    return false;
  const labels = report.calibration.labels;
  return (
    !!labels &&
    ["met", "violated", "unclear"].every((label) => {
      const tally = labels[label];
      return (
        !!tally &&
        Number.isSafeInteger(tally.anchors) &&
        tally.anchors > 0 &&
        [tally.correct, tally.falseAlarms, tally.missed, tally.abstained].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) &&
        tally.correct + tally.falseAlarms + tally.missed + tally.abstained === tally.anchors
      );
    })
  );
}

/** Check the two independently reviewed sources and their precise citation locations. */
function citations(ids: string[], source: string, creator: string) {
  const sessions = new Set<string>();
  let quoted = false;
  for (const id of ids) {
    if (session.test(id)) {
      if (id === creator || sessions.has(id) || (sessions.size > 0 && !quoted)) return false;
      sessions.add(id);
      quoted = false;
      continue;
    }
    const match = /^([a-z0-9-]+):([1-9]\d*):([1-9]\d*)-([1-9]\d*)$/.exec(id);
    if (
      !sessions.size ||
      !match ||
      match[1] !== source ||
      !match.slice(2).every((v) => Number.isSafeInteger(Number(v))) ||
      Number(match[4]) < Number(match[3])
    )
      return false;
    quoted = true;
  }
  return sessions.size === 2 && quoted;
}

/** Returns a separate optional annotation. The original row, evidence and gate stay unchanged. */
export function evaluateReview(target: ReviewTarget, report?: ReviewEvidence) {
  const creator = targets.get(target);
  if (!creator) throw new Error("Expected the original review target");
  const findings = report?.findings.filter((f) => f.id === target.itemId) ?? [];
  const item = findings[0];
  const calibrated = report && calibratedReview(report, target.expectedCalibration);
  const supported =
    !!calibrated &&
    findings.length === 1 &&
    item.status === "pass" &&
    item.outcome === "met" &&
    Array.isArray(item.evidence) &&
    citations(item.evidence, target.itemId, creator);
  return frozen({
    experimental: true as const,
    required: false as const,
    sourceRun: target.sourceRun,
    itemId: target.itemId,
    selector: target.selector,
    basis: "review" as const,
    status: supported ? ("pass" as const) : ("unclear" as const),
    // Identical citations still belong to separate reading sessions.
    evidence: supported ? [...item.evidence] : [],
    reason: supported
      ? "Calibrated agreement with two cited readings"
      : !calibrated
        ? "Independent calibration missing or unverified"
        : "Unresolved review or incomplete citation binding",
  });
}
