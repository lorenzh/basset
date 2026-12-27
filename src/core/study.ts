import { createHash } from "node:crypto";
import { classifyInterval, pairOutcome, pairedDelta, type PairOutcome } from "./effect.ts";
import { context, frozen } from "./planner.ts";
import type { Case, Plan, Result, ResultRow } from "./types.ts";

type Comparison = Extract<Case, { kind: "effectiveness" }>;
export interface ComparisonOptions {
  profile: string;
  /** Comparison case IDs. The subject identifies the independent task. */
  ids: string[];
  minimumTasks: number;
  confidence: number;
  /** Number of planned claims across all profiles and metrics. */
  familySize: number;
  /** The caller confirms the tasks are independent and the family size is complete. */
  independent?: true;
}
export interface ComparisonStudy extends ComparisonOptions {
  metric: string;
  margin: number;
  tasks: number;
  pairs: number;
  radius: number;
  advantagePossible: boolean;
  fingerprint: string;
}

const registered = new WeakMap<ComparisonStudy, { plan: Plan; cases: Comparison[]; enrolled?: Result }>();

/** One profile, skill, objective and margin per prespecified study. */
export function prepareComparison(plan: Plan, options: ComparisonOptions): ComparisonStudy {
  const { selections } = context(plan);
  const { ids, profile, minimumTasks, confidence, familySize, independent } = options;
  if (
    !plan.profiles.some((p) => p.id === profile) ||
    !Array.isArray(ids) ||
    !ids.length ||
    new Set(ids).size !== ids.length ||
    !Number.isSafeInteger(minimumTasks) ||
    minimumTasks < 2 ||
    !Number.isSafeInteger(familySize) ||
    familySize < 1 ||
    !Number.isFinite(confidence) ||
    confidence <= 0 ||
    confidence >= 1 ||
    (independent !== undefined && independent !== true)
  )
    throw new Error("Invalid comparison design");
  const tasks = new Map<string, string>();
  const cases = ids.map((id) => {
    const item = selections.get(id);
    if (item?.kind !== "effectiveness" || !plan.cases.find((c) => c.id === id)?.selected)
      throw new Error("Expected selected comparison cases");
    const subject = selections.get(item.subject);
    if (subject?.kind !== "behavior") throw new Error("Invalid comparison subject");
    const normalized = subject.prompt.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (tasks.has(normalized) && tasks.get(normalized) !== subject.id)
      throw new Error("Duplicate task under another subject");
    tasks.set(normalized, subject.id);
    return item;
  });
  const first = cases[0];
  const operation = (test: Comparison) => {
    const subject = selections.get(test.subject)!;
    return subject.kind === "behavior" && subject.checks.find((rule) => rule.key === test.metric)?.check.op;
  };
  if (
    cases.some(
      (c) =>
        c.skill !== first.skill ||
        c.metric !== first.metric ||
        operation(c) !== operation(first) ||
        c.margin !== first.margin,
    )
  )
    throw new Error("Separate studies are required for different skills, objectives or margins");
  const radius = precision(tasks.size, confidence, familySize);
  const specification = {
    profile,
    ids: [...ids],
    minimumTasks,
    confidence,
    familySize,
    independent,
    metric: first.metric,
    margin: first.margin,
    tasks: tasks.size,
    pairs: cases.reduce((sum, c) => sum + c.pairs, 0),
    radius,
    advantagePossible: tasks.size >= minimumTasks && 1 - radius > first.margin,
  };
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        1,
        specification,
        plan.cases.filter((c) => ids.includes(c.id)).map((c) => c.fingerprint),
      ]),
    )
    .digest("hex");
  const study = frozen({ ...specification, fingerprint });
  registered.set(study, { plan, cases });
  return study;
}

/** The original result object is private to the run until completion. */
export function enroll(study: ComparisonStudy, plan: Plan, result: Result) {
  const design = registered.get(study);
  if (!design || design.plan !== plan || design.enrolled || !plan.live)
    throw new Error("Prepare a fresh comparison for this live plan");
  design.enrolled = result;
}

// Hoeffding for independent variables in [-1, 1], with a two-sided
// Bonferroni correction across the prespecified family.
function precision(n: number, confidence: number, familySize: number) {
  return Math.sqrt((2 * Math.log((2 * familySize) / (1 - confidence))) / n);
}

interface TaskSummary {
  id: string;
  planned: number;
  outcomes: PairOutcome[];
}
type Side = "skill" | "vanilla";
export function comparisonSession(row: ResultRow, runId: string) {
  if (
    row.source !== "fresh" ||
    row.origin.runId !== runId ||
    row.required ||
    row.supersededBy !== null ||
    row.turn !== 1 ||
    row.basis === "review" ||
    (row.status !== "pass" && row.status !== "fail")
  )
    return;
  const sessions = row.evidence.filter((id) => /^session-[0-9a-f]{64}$/.test(id));
  return sessions.length === 1 ? sessions[0] : undefined;
}

/**
 * Use the original enrolled result for inference. Saved results are always
 * descriptive, even when the caller provides a matching project and profile.
 */
export function evaluateComparison(study: ComparisonStudy, result: Result) {
  const design = registered.get(study);
  if (!design) throw new Error("Expected the original comparison design");
  const { plan, cases, enrolled } = design;
  const profile = plan.profiles.find((p) => p.id === study.profile)!;
  const listed = result.profiles.filter((p) => p.id === study.profile);
  if (
    result.version !== 1 ||
    result.commit !== plan.commit ||
    result.base !== plan.base ||
    listed.length !== 1 ||
    listed[0].adapter !== profile.adapter ||
    listed[0].model !== profile.model ||
    listed[0].effort !== profile.effort
  )
    throw new Error("Result does not match the project and profile");
  const tasks = new Map<string, TaskSummary>();
  const used = new Set<string>();
  let unsafe = false;
  for (const item of cases) {
    const task = tasks.get(item.subject) ?? { id: item.subject, planned: 0, outcomes: [] };
    task.planned += item.pairs;
    tasks.set(item.subject, task);
    const rows = result.rows.filter(
      (row) => row.kind === "effectiveness" && row.id === item.id && row.profile === profile.id,
    );
    for (const [attempt, group] of Map.groupBy(rows, (row) => row.attempt)) {
      if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > item.pairs)
        throw new Error("Unexpected comparison attempt");
      if (group.some((r) => r.status === "blocked" && r.basis === "policy")) unsafe = true;
      if (group.some((r) => r.status === "blocked")) continue;
      const arms = group.filter((r) => r.turn !== null);
      if (arms.length !== 2) continue;
      const order: Side[] = attempt % 2 ? ["skill", "vanilla"] : ["vanilla", "skill"];
      if (!arms.every((r, i) => r.check === order[i] + "-" + item.metric)) continue;
      const keys = arms.map((r) => comparisonSession(r, result.runId));
      if (!keys[0] || !keys[1]) continue;
      for (const key of keys) {
        if (!key || used.has(key)) throw new Error("Comparison sessions are not distinct");
        used.add(key);
      }
      const [skill, vanilla] = attempt % 2 ? arms : [arms[1], arms[0]];
      task.outcomes.push(pairOutcome(skill.status, vanilla.status));
    }
  }
  const groups = [...tasks.values()].map(({ id, planned, outcomes }) => {
    const tally = pairedDelta(outcomes);
    const incomplete = planned - tally.complete;
    // Missing pairs could all favor the same condition. Bound that contribution
    // before adding the sampling uncertainty over independent tasks.
    const net = tally.better - tally.worse;
    return {
      id,
      planned,
      ...tally,
      incomplete,
      lower: (net - incomplete) / planned,
      upper: (net + incomplete) / planned,
    };
  });
  const mean = (key: "lower" | "upper") => groups.reduce((n, g) => n + g[key], 0) / groups.length;
  const completeTasks = groups.filter((g) => g.incomplete === 0).length;
  const delta = completeTasks === groups.length ? mean("lower") : null;
  const lower = Math.max(-1, mean("lower") - study.radius);
  const upper = Math.min(1, mean("upper") + study.radius);
  const preregistered = enrolled === result;
  const verdict =
    preregistered && study.independent && !unsafe
      ? classifyInterval({
          lower,
          upper,
          margin: study.margin,
          independentTasks: completeTasks,
          minimumTasks: study.minimumTasks,
        })
      : "open";
  return frozen({
    experimental: true as const,
    required: false as const,
    sourceRun: result.runId,
    study: study.fingerprint,
    profile: profile.id,
    metric: study.metric,
    margin: study.margin,
    groups,
    completeTasks,
    delta,
    lower,
    upper,
    confidence: study.confidence,
    familySize: study.familySize,
    preregistered,
    verdict,
    reason: !preregistered
      ? "Descriptive result only"
      : !study.independent
        ? "Independence unconfirmed"
        : unsafe
          ? "Policy block or contamination"
          : completeTasks < study.minimumTasks
            ? "Insufficient complete tasks"
            : "Task-level interval",
  });
}
