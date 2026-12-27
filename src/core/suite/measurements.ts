import type { Measurements, StageMetric, TestResult } from "./api.ts";
import type { LiveTrace } from "../../live/index.ts";

export function usdChange(prior: number | null, current: number | null) {
  return prior !== null &&
    current !== null &&
    Number.isFinite(current) &&
    prior >= 0 &&
    current >= prior
    ? current - prior
    : null;
}
// Token components are observational. Do not add cache reads to total tokens.
export function total(values: (number | null | undefined)[], decimal = false) {
  let n = 0;
  if (!values.length) return null;
  for (const v of values) {
    if (v == null || !Number.isFinite(v) || v < 0) return null;
    n += v;
    if (decimal ? !Number.isFinite(n) : !Number.isSafeInteger(n)) return null;
  }
  return n;
}
export function measures(traces: LiveTrace[]): Measurements {
  return {
    turns: traces.length,
    tokens: total(traces.map((t) => t.usage.total)),
    cacheRead: total(traces.map((t) => t.usage.cacheRead)),
    durationMs: total(traces.map((t) => t.promptMs)),
    costUsd: total(
      traces.map((t) => t.usage.usd),
      true,
    ),
  };
}
export function groupStages(
  traces: LiveTrace[],
  role: StageMetric["role"],
  stages: Map<number, string>,
): StageMetric[] {
  const groups = new Map<string, LiveTrace[]>();
  for (const trace of traces) {
    const milestone = stages.get(trace.turn);
    if (!milestone) return [];
    const items = groups.get(milestone) ?? [];
    items.push(trace);
    groups.set(milestone, items);
  }
  return [...groups].map(([milestone, items]) => ({
    milestone,
    role,
    ...measures(items),
  }));
}
function verify(
  parts: Partial<Measurements>[],
  all: Partial<Measurements>,
  duration = false,
) {
  for (const metric of [
    "turns",
    "tokens",
    "cacheRead",
    "costUsd",
    "durationMs",
  ] as const) {
    if (!duration && metric === "durationMs") continue;
    const value = total(
      parts.map((p) => p[metric]),
      metric === "costUsd",
    );
    const expected = all[metric];
    if (value === expected) continue;
    if (
      metric === "costUsd" &&
      value !== null &&
      expected != null &&
      Math.abs(value - expected) <=
        Number.EPSILON * 64 * Math.max(value, expected)
    )
      continue;
    throw Error("Inconsistent role or stage usage");
  }
}
export function checkMeasurements(row: TestResult) {
  const { stages, receipts, usage } = row;
  const modern = receipts.some(
    (r) =>
      r.durationMs !== undefined ||
      r.cacheRead !== undefined ||
      r.costUsd !== undefined,
  );
  if (!modern && !stages) return; // Reports predating per-role measurements.
  if (
    row.source === "plan" ||
    !modern ||
    receipts.length !== usage.sessions ||
    new Set(receipts.map((r) => r.role)).size !== receipts.length ||
    receipts.some(
      (r) =>
        r.durationMs === undefined ||
        r.cacheRead === undefined ||
        r.costUsd === undefined,
    )
  )
    throw Error("Invalid role measurements");
  verify(receipts, usage);
  if (!stages) return;
  if (
    row.module !== "scenario" ||
    stages.some(
      (s) =>
        !s.turns ||
        s.durationMs === null ||
        !receipts.some((r) => r.role === s.role && r.session && !r.reason),
    )
  )
    throw Error("Invalid milestone measurements");
  for (const r of receipts) {
    const parts = stages.filter((s) => s.role === r.role);
    if (!parts.length) continue;
    if (new Set(parts.map((s) => s.milestone)).size !== parts.length)
      throw Error("Duplicate milestone measurements");
    verify(parts, r, true);
  }
}
