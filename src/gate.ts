import type { Row } from "./plan.ts";

export type Policy = {
  minPassRate: number;
  minCoverage: number;
  criticalCases?: string[];
  maxCriticalFailures?: number;
  failOnRegression?: boolean;
  reportOnly?: boolean;
};

export function policy(value: unknown): Policy {
  const keys = [
    "minPassRate",
    "minCoverage",
    "criticalCases",
    "maxCriticalFailures",
    "failOnRegression",
    "reportOnly",
  ];
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw Error("Invalid gate configuration");
  const p = value as Policy;
  for (const n of [p.minPassRate, p.minCoverage])
    if (!Number.isFinite(n) || n < 0 || n > 100)
      throw Error("Expected gate percentages between 0 and 100");
  for (const b of [p.reportOnly, p.failOnRegression])
    if (b !== undefined && typeof b !== "boolean")
      throw Error("Invalid gate flag");
  if (
    p.criticalCases !== undefined &&
    (!Array.isArray(p.criticalCases) ||
      p.criticalCases.some(
        (c) => typeof c !== "string" || !/^[-\w]+\/[.\w-]+$/.test(c),
      ))
  )
    throw Error("Expected critical case IDs");
  if (
    p.maxCriticalFailures !== undefined &&
    (!p.criticalCases?.length ||
      !Number.isSafeInteger(p.maxCriticalFailures) ||
      p.maxCriticalFailures < 0)
  )
    throw Error(
      "A critical failure limit needs critical cases and a nonnegative integer",
    );
  return p;
}

function verdict(row: Row) {
  if (
    row.inputsComplete !== true ||
    row.status === "unknown" ||
    row.status === "incomplete"
  )
    return;
  if (row.status === "failed" || row.check?.verdict === "fail") return false;
  if (row.status !== "passed" && row.status !== "executed") return;
  if (row.judge)
    return typeof row.review?.pass === "boolean" ? row.review.pass : undefined;
  return row.check?.verdict === "pass" ? true : undefined;
}

export function evaluateGate(rows: Row[], p: Policy, uncovered: string[] = []) {
  if (
    rows.some(
      (r) =>
        typeof r?.agent !== "string" ||
        !r.agent ||
        typeof r.key !== "string" ||
        !["unknown", "incomplete", "passed", "executed", "failed"].includes(
          r.status,
        ),
    )
  )
    throw Error("Invalid gate trial");
  const critical = new Set(p.criticalCases);
  const groups = Array.from(
    Map.groupBy(rows, (r) => r.agent),
    ([agent, trials]) => {
      let passed = 0,
        failed = 0,
        criticalFailures = 0,
        regressions = 0,
        compared = 0;
      for (const trial of trials) {
        const criticalAssertion = trial.assertions?.some(
          (a) => a.critical && a.verdict === "fail",
        );
        if (criticalAssertion) criticalFailures++;
        const result = verdict(trial);
        if (result === undefined) continue;
        if (result) passed++;
        else {
          failed++;
          if (!criticalAssertion && critical.has(trial.key)) criticalFailures++;
        }
        if (
          trial.delta?.checks ||
          trial.delta?.quality != null ||
          trial.source === "reused"
        )
          compared++;
        if (
          trial.reusedRegression ||
          trial.delta?.checks === "regression" ||
          trial.delta?.quality === -1
        )
          regressions++;
      }
      const decided = passed + failed;
      const passRate = decided ? (passed * 100) / decided : null;
      const coverage = (decided * 100) / trials.length;
      const gaps: string[] = [],
        violations: string[] = [];
      if (
        trials.some((r) =>
          r.assertions?.some((a) => a.critical && a.verdict === "unknown"),
        )
      )
        gaps.push("Critical assertion undecided");
      if (trials.some((r) => critical.has(r.key) && verdict(r) === undefined))
        gaps.push("Critical case undecided");
      if (trials.some((r) => r.status === "incomplete"))
        gaps.push("Interrupted trial");
      if (!decided) gaps.push("No decisions");
      if (coverage < p.minCoverage) gaps.push("Insufficient coverage");
      if (p.failOnRegression && compared < decided)
        gaps.push("Missing comparable baseline");
      if (passRate !== null && passRate < p.minPassRate)
        violations.push("Pass rate below minimum");
      if (criticalFailures > (p.maxCriticalFailures ?? 0))
        violations.push("Critical failure limit exceeded");
      if (p.failOnRegression && regressions)
        violations.push("Regression detected");
      return {
        agent,
        passed,
        failed,
        unknown: trials.length - decided,
        passRate,
        coverage,
        criticalFailures,
        regressions,
        compared,
        gaps,
        violations,
      };
    },
  );
  const code =
    !groups.length || uncovered.length || groups.some((g) => g.gaps.length)
      ? 2
      : groups.some((g) => g.violations.length)
        ? 1
        : 0;
  return {
    policy: p,
    groups,
    code,
    status: ["passed", "failed", "incomplete"][code],
  };
}

export function enforce(
  result: ReturnType<typeof evaluateGate>,
  base: number,
  rows: Row[],
) {
  // Reporting cannot weaken existing checks or conceal interrupted sessions.
  return result.policy.reportOnly
    ? base
    : Math.max(rows.some((r) => r.status === "failed") ? 1 : 0, result.code);
}
