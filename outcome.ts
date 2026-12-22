// outcome.ts
export type Status =
  "executed" | "passed" | "failed" | "unknown" | "incomplete";

type Verdict = "pass" | "fail" | "unknown";

export function outcome(input: {
  completed: boolean;
  check?: Verdict;
  review?: Verdict;
  reviewRequired?: boolean;
}): Status {
  const { completed, check, review, reviewRequired = false } = input;

  if (!completed) return "incomplete";
  if (check === "fail") return "failed";
  if (reviewRequired && review === undefined) return "incomplete";
  if (check === "unknown") return "unknown";

  // An unknown review only matters if it was required or is the only evidence.
  if (review === "unknown" && (reviewRequired || check === undefined))
    return "unknown";

  // Review verdicts are advisory: only a deterministic check can pass a run.
  return check === "pass" ? "passed" : "executed";
}

export function exitCode(statuses: Status[]): 0 | 1 | 2 {
  if (statuses.some((s) => s === "incomplete" || s === "unknown")) return 2;
  return statuses.includes("failed") ? 1 : 0;
}
