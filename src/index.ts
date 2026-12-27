export type * from "./core/types.ts";
export { loadSuite, loadResult } from "./core/load.ts";
export { plan, summarizePlan } from "./core/planner.ts";
export { run, snapshot } from "./core/run.ts";
export { exportReports, openReporters, type ReporterHook, type ReporterQueues } from "./core/reporters.ts";
export { gate, combineExit, matrixGate, type MatrixCell, type CellResult } from "./core/gate.ts";
export { activeRules, type Step } from "./core/rules.ts";
export {
  SessionBudget,
  type BudgetCoordinator,
  type BudgetReservation,
  usageTotals,
  type Usage,
} from "./core/budget.ts";
export { pairedDelta, classifyInterval, type PairOutcome } from "./core/effect.ts";

export {
  prepareComparison,
  evaluateComparison,
  type ComparisonStudy,
  type ComparisonOptions,
} from "./core/study.ts";
export {
  prepareReviewTarget,
  calibratedReview,
  evaluateReview,
  type ReviewEvidence,
  type ReviewSelector,
  type ReviewTarget,
} from "./core/review-link.ts";
export { SharedSessionBudget } from "./core/shared-budget.ts";
export { comparisonSummaries, type ComparisonSummary } from "./core/comparison-summary.ts";
export { activationSummary, type ActivationSummary } from "./core/activation-summary.ts";
