/** Binary paired outcomes. Repetitions of one subject are not independent tasks. */
export type PairOutcome = "better" | "worse" | "tie" | "incomplete";
export function pairedDelta(pairs: readonly PairOutcome[]) {
  const count = { better: 0, worse: 0, tie: 0, incomplete: 0 };
  for (const pair of pairs) {
    if (!Object.hasOwn(count, pair)) throw new Error("Invalid pair outcome");
    count[pair]++;
  }
  const complete = pairs.length - count.incomplete;
  return { ...count, complete, delta: complete ? (count.better - count.worse) / complete : null };
}

/** Classification of a pre-agreed task-level interval supplied by an experiment. */
export function classifyInterval(options: {
  lower: number;
  upper: number;
  margin: number;
  independentTasks: number;
  minimumTasks: number;
}) {
  const { lower, upper, margin, independentTasks, minimumTasks } = options;
  if (
    ![lower, upper, margin].every(Number.isFinite) ||
    lower < -1 ||
    upper > 1 ||
    lower > upper ||
    margin < 0 ||
    margin > 1 ||
    !Number.isSafeInteger(independentTasks) ||
    independentTasks < 0 ||
    !Number.isSafeInteger(minimumTasks) ||
    minimumTasks < 2
  )
    throw new Error("Invalid task interval or sample size");
  if (independentTasks < minimumTasks) return "open";
  if (lower > margin) return "advantage";
  if (upper < -margin) return "practical-disadvantage";
  if (upper < 0) return "disadvantage";
  return "open";
}

export function pairOutcome(skill: string | undefined, vanilla: string | undefined): PairOutcome {
  if ((skill !== "pass" && skill !== "fail") || (vanilla !== "pass" && vanilla !== "fail"))
    return "incomplete";
  return skill === vanilla ? "tie" : skill === "pass" ? "better" : "worse";
}
