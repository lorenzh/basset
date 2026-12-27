import { checkMeasurements } from "./measurements.ts";
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import type {
  Comparison,
  Gate,
  GateResult,
  Metric,
  Series,
  SuitePlan,
  SuiteReport,
  TestResult,
} from "./api.ts";
import type { Finding, Status } from "./types.ts";

const validate = new Ajv2020({ strict: true }).compile(
  JSON.parse(
    readFileSync(
      new URL("../../../schema/suite-row.schema.json", import.meta.url),
      "utf8",
    ),
  ),
);
/** The sole boundary shared by loaded and newly observed records. */
export function checkedResult(row: TestResult): TestResult {
  if (
    !validate(row) ||
    !row.findings.length ||
    !Number.isFinite(Date.parse(row.recordedAt)) ||
    statusOf(row.findings) !== row.status
  )
    throw Error("Invalid public suite finding");
  checkMeasurements(row);
  // Legacy reports retain the exact observation semantics they recorded.
  if (row.findings.some((f) => f.activation !== undefined)) {
    const receipt = row.receipts[0];
    const valid =
      row.module === "activation" &&
      row.receipts.length === 1 &&
      receipt.role === "subject" &&
      receipt.session &&
      receipt.profile === row.profile &&
      receipt.turns === 1 &&
      !receipt.reason &&
      row.source !== "plan" &&
      new Set(row.findings.map((f) => f.id)).size === row.findings.length &&
      row.findings.every((f) => {
        if (
          f.basis !== "access" ||
          !f.activation ||
          !/^(?:load|avoid)-./.test(f.id) ||
          f.turn !== 1
        )
          return false;
        const loaded = f.activation === "loaded";
        const matches = loaded === f.id.startsWith("load-");
        return (
          f.status === (matches ? "pass" : "fail") &&
          (loaded
            ? ["skill-content", "skill-native", "skill-path"]
            : ["skill-attempt", "skill-not-loaded"]
          ).includes(f.reason) &&
          f.evidence?.some((e) => /^skill-[a-f0-9]{64}$/.test(e))
        );
      });
    if (!valid) throw Error("Inconsistent activation result");
  }
  return row;
}
export function statusOf(findings: Finding[]): Status {
  if (!findings.length) return "unknown";
  for (const status of [
    "blocked",
    "fail",
    "unknown",
    "skipped",
    "pass",
  ] as const)
    if (findings.some((f) => f.status === status)) return status;
  return "unknown";
}
export const complete = (r: TestResult) =>
  !!r.findings.length &&
  r.findings.every((f) => f.status === "pass" || f.status === "fail");
const known = complete;
const avg = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
function completeMean(values: (number | null)[]) {
  return values.every((v): v is number => v !== null) ? avg(values) : null;
}
function review(row: TestResult) {
  const facts = row.findings.filter((f) => f.basis === "review");
  return completeMean(
    facts.map((f) =>
      f.status === "unknown" || f.status === "blocked"
        ? null
        : (f.score ?? null),
    ),
  );
}
export function measure(rows: TestResult[], metric: Metric): number | null {
  if (!rows.length) return null;
  if (metric === "unknownRate")
    return avg(rows.map((row) => Number(!known(row))));
  if (!rows.every(known)) return null;
  switch (metric) {
    case "passRate":
      return avg(rows.map((row) => Number(row.status === "pass")));
    case "reviewScore":
      return completeMean(rows.map(review));
    case "accessRate":
    case "avoidRate": {
      const binary = rows.every((x) => x.findings.every((f) => f.activation));
      return completeMean(
        rows
          .filter(
            (r) =>
              !binary ||
              r.findings.some((f) =>
                f.id.startsWith(metric === "accessRate" ? "load-" : "avoid-"),
              ),
          )
          .map((r) => {
            const items = r.findings.filter(
              (f) =>
                f.basis === "access" &&
                f.id.startsWith(metric === "accessRate" ? "load-" : "avoid-"),
            );
            return completeMean(
              items.map((f) =>
                f.status === "pass" ? 1 : f.status === "fail" ? 0 : null,
              ),
            );
          }),
      );
    }
    default:
      return completeMean(rows.map((row) => row.usage[metric]));
  }
}
function grouped(rows: TestResult[], key: (r: TestResult) => string) {
  const groups = new Map<string, TestResult[]>();
  for (const row of rows) {
    const id = key(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  return [...groups.values()];
}
export function summarize(rows: TestResult[]): Series[] {
  return grouped(rows, (r) => [r.id, r.profile, r.variant].join("/")).map(
    (group) => {
      const { id, profile, variant } = group[0];
      const complete = group.filter(known);
      const scores = group.map(review).filter((x): x is number => x !== null);
      return {
        id,
        profile,
        variant,
        attempts: group.length,
        completed: complete.length,
        passRate: measure(group, "passRate"),
        reviewScore: measure(group, "reviewScore"),
        reviewRange:
          scores.length === group.length
            ? [Math.min(...scores), Math.max(...scores)]
            : null,
        inconsistent: new Set(complete.map((r) => r.status)).size > 1,
      };
    },
  );
}
export function comparisons(
  rows: TestResult[],
  order?: string[],
): Comparison[] {
  const findings: Comparison[] = [];
  for (const group of grouped(rows, (r) => r.id + "/" + r.profile)) {
    const { id, profile } = group[0];
    if (!profile || group.every((r) => r.source === "plan")) continue;
    // The first attempt records configuration order. Later attempts rotate.
    // An implicit "default" from an unrelated single-arm case has no say.
    const arms = order
      ? order.filter((v) => group.some((r) => r.variant === v))
      : group.filter((r) => r.attempt === 1).map((r) => r.variant);
    const baseline = arms[0];
    const attempts = new Set(group.map((row) => row.attempt));
    for (const variant of arms.slice(1)) {
      const a = group.filter((r) => r.variant === variant);
      const b = group.filter((r) => r.variant === baseline);
      let wins = 0,
        losses = 0,
        tiedPass = 0,
        tiedFail = 0,
        missing = 0;
      for (const i of attempts) {
        const only = (arm: TestResult[]) => {
          const match = arm.filter((r) => r.attempt === i);
          return match.length === 1 ? match[0] : undefined;
        };
        const left = only(a),
          right = only(b);
        if (!left || !right || !known(left) || !known(right)) {
          missing++;
          continue;
        }
        if (left.status === right.status) {
          if (left.status === "pass") tiedPass++;
          else tiedFail++;
        } else if (left.status === "pass") wins++;
        else losses++;
      }
      const pairs = wins + losses + tiedPass + tiedFail;
      const l = measure(a, "reviewScore"),
        r = measure(b, "reviewScore");
      const warning = missing
        ? "incomplete-pair"
        : pairs < 2
          ? "single-pair"
          : tiedPass === pairs
            ? "all-pass"
            : tiedFail === pairs
              ? "all-fail"
              : null;
      findings.push({
        id,
        profile,
        variant,
        baseline,
        pairs,
        missing,
        wins,
        losses,
        tiedPass,
        tiedFail,
        delta: missing || !pairs ? null : (wins - losses) / pairs,
        reviewDelta: missing || l === null || r === null ? null : l - r,
        warning,
      });
    }
  }
  return findings;
}
function pairKey(row: TestResult) {
  return [row.id, row.profile, row.attempt].join("/");
}
export function evaluateGate(gate: Gate, rows: TestResult[]): GateResult {
  const range = rows.filter(
    (r) =>
      (!gate.module || gate.module === r.module) &&
      (!gate.profile || gate.profile === r.profile) &&
      (!gate.test || gate.test === r.id),
  );
  const target = gate.variant
    ? range.filter((r) => r.variant === gate.variant)
    : range;
  const baseline = gate.baseline
    ? range.filter((r) => r.variant === gate.baseline)
    : [];
  const measured = measure(target, gate.metric);
  const reference = measure(baseline, gate.metric);
  const keys = new Set(target.map(pairKey));
  const paired =
    baseline.length === target.length &&
    keys.size === target.length &&
    new Set(baseline.map(pairKey)).size === target.length &&
    baseline.every((t) => keys.has(pairKey(t)));
  const value = gate.baseline
    ? paired && measured !== null && reference !== null
      ? measured - reference
      : null
    : measured;
  const base = { ...gate, measured, reference, value };
  if ([...target, ...baseline].some((r) => r.source === "plan"))
    return { ...base, decision: "planned", reason: "not-run" };
  if (value === null)
    return { ...base, decision: gate.missing, reason: "missing" };
  // A subtraction can lose significant digits before the comparison.
  // Allow a few rounding steps at the scale of the original means. Do not
  // round reported values, integer counts or a strict difference from zero.
  function onBoundary(actual: number, limit: number) {
    if (
      !actual ||
      !limit ||
      !Number.isFinite(actual) ||
      !Number.isFinite(limit)
    )
      return false;
    const operands = [measured ?? actual, reference ?? 0];
    if (operands.every(Number.isSafeInteger)) return false;
    const scale = Math.max(
      Math.abs(actual),
      Math.abs(limit),
      ...operands.map(Math.abs),
    );
    const gap = Math.abs(actual - limit);
    return gap < Math.abs(limit) && gap <= Number.EPSILON * 4 * scale;
  }
  const ok =
    (gate.min === undefined ||
      value >= gate.min ||
      onBoundary(value, gate.min)) &&
    (gate.max === undefined ||
      value <= gate.max ||
      onBoundary(value, gate.max));
  return {
    ...base,
    decision: ok ? "pass" : gate.severity,
    reason: ok ? "within-limit" : "outside-limit",
  };
}
export function finish(
  runId: string,
  plan: SuitePlan,
  tests: TestResult[],
  rules: Gate[],
  order?: string[],
): SuiteReport {
  const series = summarize(tests);
  const pairs = comparisons(tests, order);
  const gates = rules.map((g) => evaluateGate(g, tests));
  const warnings = [...plan.warnings];
  if (series.some((r) => r.inconsistent))
    warnings.push("inconsistent-attempts");
  for (const p of pairs) if (p.warning) warnings.push(p.warning);
  const required: Finding[] = [];
  for (const [i, row] of tests.entries()) {
    if (row.source === "plan") continue;
    for (const f of row.findings) {
      if (f.reason === "project-approval-pending")
        warnings.push("project-approval-pending");
      if (f.evidence?.some((e) => /^project-excluded-[1-9]/.test(e)))
        warnings.push("project-partial");
      if (f.basis === "review") {
        if (f.status !== "pass") warnings.push("review-needs-attention");
      } else if (plan.tests[i].required || f.status === "blocked")
        required.push(f);
      else if (f.status !== "pass") warnings.push("reference-needs-attention");
    }
  }
  const outcome = required.some((r) => r.status === "blocked")
    ? "blocked"
    : required.some((r) => r.status === "fail") ||
        gates.some((g) => g.decision === "block")
      ? "fail"
      : !tests.length ||
          required.some((r) => r.status === "unknown" || r.status === "skipped")
        ? "unknown"
        : gates.some((g) => g.decision === "warn") || warnings.length
          ? "warn"
          : tests.some((r) => r.source === "plan")
            ? "planned"
            : "pass";
  const exit =
    outcome === "blocked"
      ? 4
      : outcome === "fail"
        ? 1
        : outcome === "unknown"
          ? 3
          : 0;
  return {
    version: 1,
    format: "basset-suite",
    runId,
    plan,
    tests,
    series,
    comparisons: pairs,
    gates,
    warnings: [...new Set(warnings)],
    exit,
    outcome,
  };
}
