import { activationSummary, confirmedAccess, observedVanilla } from "./activation-summary.ts";
import { comparisonSession } from "./study.ts";
import type { Plan, Result, ResultRow, RunEvent } from "./types.ts";

export interface ComparisonSummary {
  id: string;
  profile: string;
  metric: string | null;
  complete: number;
  unresolved: number;
  bothPassed: number;
  bothFailed: number;
  skillOnly: number;
  vanillaOnly: number;
  confirmedAccess: number;
}

const groupKey = (row: ResultRow) => JSON.stringify([row.id, row.profile]);
const tag = (row: ResultRow, prefix: string) => row.evidence.find((e) => e.startsWith(prefix));

/** Counts recorded attempts. The planned total cannot be recovered from a partial report. */
export function comparisonSummaries(result: Pick<Result, "runId" | "rows">): ComparisonSummary[] {
  const arms = result.rows.filter(
    (r) =>
      r.kind === "effectiveness" &&
      r.profile !== null &&
      r.source !== "plan" &&
      !(r.turn === null && r.check === "comparison" && r.status === "unclear"),
  );
  const sessions = new Map<string, number>();
  // A session referenced elsewhere in the result cannot be a fresh comparison arm.
  for (const row of result.rows)
    for (const id of row.evidence)
      if (id.startsWith("session-")) sessions.set(id, (sessions.get(id) ?? 0) + 1);
  const summaries: ComparisonSummary[] = [];
  for (const rows of Map.groupBy(arms, groupKey).values()) {
    const attempts = Map.groupBy(rows, (r) => r.attempt);
    // Attempt numbers are one-based. Count internal gaps without expanding a sparse sequence.
    const expected = rows.reduce((last, row) => Math.max(last, row.attempt), attempts.size);
    const turns = rows.filter((r) => r.turn !== null);
    const metrics = new Set(turns.map((r) => r.check.replace(/^(skill|vanilla)-/, "")));
    const profiles = new Set(turns.map((r) => tag(r, "profile-")).filter(Boolean));
    const skills = new Set(turns.map((r) => tag(r, "skill-")).filter(Boolean));
    const metric = metrics.size === 1 ? metrics.values().next().value || null : null;
    const tally: ComparisonSummary = {
      id: rows[0].id,
      profile: rows[0].profile!,
      metric,
      complete: 0,
      unresolved: expected,
      bothPassed: 0,
      bothFailed: 0,
      skillOnly: 0,
      vanillaOnly: 0,
      confirmedAccess: 0,
    };
    summaries.push(tally);
    if (!metric || profiles.size !== 1 || skills.size !== 1) continue;
    for (const [attempt, pair] of attempts) {
      if (!Number.isSafeInteger(attempt) || attempt < 1 || pair.length !== 2) continue;
      const [skill, vanilla] = attempt % 2 ? pair : [pair[1], pair[0]];
      if (skill.check !== "skill-" + metric || vanilla.check !== "vanilla-" + metric) continue;
      if (
        !pair.every((r) => {
          const session = comparisonSession(r, result.runId);
          return r.basis === "observation" && session && sessions.get(session) === 1;
        })
      )
        continue;
      if (activationSummary([skill]).execution !== "observed" || !observedVanilla(vanilla)) continue;
      tally.complete++;
      tally.unresolved--;
      if (confirmedAccess(skill)) tally.confirmedAccess++;
      if (skill.status === vanilla.status) {
        if (skill.status === "pass") tally.bothPassed++;
        else tally.bothFailed++;
      } else if (skill.status === "pass") tally.skillOnly++;
      else tally.vanillaOnly++;
    }
  }
  return summaries;
}

/** One provisional note after both scheduled orders, while more pairs remain. */
export function comparisonProgress(plan: Pick<Plan, "cases" | "profiles">) {
  const eligible = new Map(
    plan.cases
      .filter((c) => c.kind === "effectiveness" && c.selected && c.sessions > 4 * plan.profiles.length)
      .map((c) => [c.id, c.sessions / (2 * plan.profiles.length)]),
  );
  const pending = new Map<string, ResultRow[]>();
  return (event: Pick<RunEvent, "runId" | "row">): string | undefined => {
    const row = event.row;
    if (!row || row.kind !== "effectiveness" || !eligible.has(row.id) || row.attempt > 2) return;
    const key = groupKey(row);
    const rows = pending.get(key) ?? [];
    if (rows.length >= 4) return;
    rows.push(row);
    pending.set(key, rows);
    if (rows.length !== 4 || rows.some((r, i) => r.attempt !== (i < 2 ? 1 : 2))) return;
    const [summary] = comparisonSummaries({ runId: event.runId, rows });
    if (summary?.complete !== 2 || (summary.bothPassed !== 2 && summary.bothFailed !== 2)) return;
    const outcome = summary.bothPassed ? "passed" : "failed";
    return `Early comparison · ${summary.id} / ${summary.profile} / ${summary.metric} · Both arms ${outcome} in the first 2 of ${eligible.get(row.id)} planned pairs. The run continues.`;
  };
}
