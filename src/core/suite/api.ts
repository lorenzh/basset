import type {
  Budget,
  Profile,
  ExitCode,
  LiveRequest,
  LiveObservation,
} from "../types.ts";
import type { Estimate, Finding, Status, TestCase, Variant } from "./types.ts";

export type Module = TestCase["kind"];
export type Mode = "full" | "affected" | "incremental";
export type Builtin =
  "console" | "html" | "json" | "junit" | "ndjson" | "github";
export interface Extension {
  package: string;
  options?: Record<string, unknown>;
}
export type Reporter = Builtin | Extension;
export type Metric =
  | "passRate"
  | "accessRate"
  | "avoidRate"
  | "reviewScore"
  | "unknownRate"
  | "tokens"
  | "cacheRead"
  | "durationMs"
  | "turns"
  | "costUsd";
export type Severity = "warn" | "block";
export interface Gate {
  id: string;
  metric: Metric;
  min?: number;
  max?: number;
  severity: Severity;
  missing: Severity;
  variant?: string;
  baseline?: string;
  test?: string;
  module?: Module;
  profile?: string;
}
export interface SuiteConfig {
  format: "v1";
  version: 1;
  tests?: string[];
  include?: string[];
  exclude?: string[];
  profiles?: Profile[];
  variants?: (Variant | (Omit<Variant, "skills"> & { skillsFrom: string }))[];
  roles?: { subject: string; coordinator?: string; judge?: string };
  coordinator?: string;
  judge?: string;
  attempts?: number;
  baseline?: string;
  maxAgeDays?: number;
  budget?: Budget;
  reporters?: Reporter[];
  gates?: Gate[];
  projectGates?: Gate[];
}
export interface SuiteOptions {
  root: string;
  config?: string;
  mode?: Mode;
  base?: string;
  changed?: string[];
  ids?: string[];
  modules?: string[];
  scenarios?: string[];
  skills?: string[];
  profiles?: string[];
  variants?: string[];
  repeat?: number;
  live?: boolean;
  trusted?: boolean;
  useLogin?: boolean;
  dryRun?: boolean;
  reporters?: Reporter[];
  trustReporters?: boolean;
  out?: string;
  snapshot?: string;
  snapshotSha256?: string;
  saveSnapshot?: string;
  projectOut?: string;
  keepProjectSources?: boolean;
  privateExercise?: boolean;
  archivePdf?: string;
  allowPerturbation?: boolean;
  environment?: { image: string; adapterRuntime: string; evaluator: string };
  signal?: AbortSignal;
  /** Private local evidence. This includes raw prompts, answers and workspace files. Never forwarded to reporters. */
  onObservation?: (data: {
    role: Receipt["role"];
    request: LiveRequest;
    result: LiveObservation;
  }) => void;
}
export interface Coordinates {
  id: string;
  module: Module;
  profile: string | null;
  variant: string;
  attempt: number;
}
export interface PlannedTest extends Coordinates {
  fingerprint: string;
  instructionsSha256?: string;
  captureProject?: true;
  skillCount?: number;
  perturbationSha256?: string;
  required: boolean;
  source: "fresh" | "reused" | "plan";
  judge: string | null;
  coordinator: string | null;
  estimate: Estimate;
}
export interface SuitePlan {
  projectReview?: string;
  reviewSelection?: { sha256: string; included: number; excluded: number };
  presetProfiles?: string[];
  version: 1;
  mode: Mode;
  commit: string;
  base: string | null;
  live: boolean;
  tests: PlannedTest[];
  estimate: Estimate;
  budget: Budget;
  warnings: string[];
  profiles?: Profile[];
  projection?: { maxSessionSeconds: number; tokens: null; costUsd: null };
}
export interface Usage extends Measurements {
  sessions: number;
}
export interface Measurements {
  turns: number;
  tokens: number | null;
  cacheRead: number | null;
  durationMs: number | null;
  costUsd: number | null;
}
export interface StageMetric extends Measurements {
  milestone: string;
  role: "subject" | "coordinator";
}
export interface Receipt extends Partial<Measurements> {
  role: "subject" | "coordinator" | "judge";
  profile: string;
  session: string | null;
  turns: number;
  tokens: number | null;
  reported: boolean;
  reason?: string;
}
export interface TestResult extends Coordinates {
  receipts: Receipt[];
  stages?: StageMetric[];
  source: PlannedTest["source"];
  status: Status;
  findings: Finding[];
  usage: Usage;
  recordedAt: string;
  runId: string;
}
export interface Comparison {
  id: string;
  profile: string;
  variant: string;
  baseline: string;
  pairs: number;
  missing: number;
  wins: number;
  losses: number;
  tiedPass: number;
  tiedFail: number;
  delta: number | null;
  reviewDelta: number | null;
  warning: string | null;
}
export interface Series {
  id: string;
  profile: string | null;
  variant: string;
  attempts: number;
  completed: number;
  passRate: number | null;
  reviewScore: number | null;
  reviewRange: [number, number] | null;
  inconsistent: boolean;
}
export interface GateResult extends Gate {
  measured: number | null;
  reference: number | null;
  value: number | null;
  decision: "pass" | "warn" | "block" | "planned";
  reason: "within-limit" | "outside-limit" | "missing" | "not-run";
}
export interface SuiteReport {
  version: 1;
  format: "basset-suite";
  runId: string;
  plan: SuitePlan;
  tests: TestResult[];
  series: Series[];
  comparisons: Comparison[];
  gates: GateResult[];
  warnings: string[];
  exit: ExitCode;
  outcome: "pass" | "fail" | "warn" | "unknown" | "blocked" | "planned";
}
export type ReporterEvent =
  | { version: 1; type: "runStarted"; runId: string; plan: SuitePlan }
  | { version: 1; type: "testCompleted"; runId: string; test: TestResult }
  | { version: 1; type: "runCompleted"; runId: string; report: SuiteReport };
export type ReporterHandler = (
  event: ReporterEvent,
  options: Readonly<Record<string, unknown>>,
) => string | void | Promise<string | void>;
/** A reporter returns text. The parent owns the output path and all gate decisions. */
export function defineReporter(handle: ReporterHandler): ReporterHandler {
  return handle;
}
