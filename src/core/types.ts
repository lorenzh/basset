import type {PreparedWorkspace, SkillActivation, CommandResult} from "../checks/types.ts";
/** Portable version 1 input. The public schemas live in schema/. */
export type Format = "console" | "html" | "json" | "junit" | "ndjson";
export type Access = "loaded" | "native" | "content" | "none";
export type Check =
  | { op: "answer.eq" | "answer.contains" | "answer.absent"; text: string }
  | { op: "file.eq"; path: string; text: string }
  | { op: "workspace.unchanged" | "write.never" }
  | { op: "access"; signal: Access }
  | { op: "review"; rubric: string };
export type Rule = { key: string; check: Check; required?: boolean };
export type Turn = { prompt: string; set: Rule[]; drop: string[] };
export type Case = {
  id: string;
  skill: string;
  dependsOn: string[];
  required?: boolean;
} & (
  | { kind: "structure"; require: string[] }
  | { kind: "discovery"; prompt: string; expect: Access; repeat: number }
  | { kind: "behavior"; prompt: string; checks: Rule[]; repeat: number }
  | { kind: "conversation"; turns: Turn[]; repeat: number }
  | {
      kind: "effectiveness";
      subject: string;
      metric: string;
      pairs: number;
      margin: number;
      order: "balanced";
    }
);
export interface Budget {
  sessions: number;
  secondsPerSession: number;
  tokens: number;
  unknown: "stop" | "warn";
}
export interface Profile {
  id: string;
  adapter: string;
  model: string;
  effort: string;
  isolation: "local-box" | "hosted-vm" | "ephemeral-vm";
}
export interface Config {
  version: 1;
  tests: string[];
  profiles: Profile[];
  reporters: Format[];
  baseline: string;
  maxAgeDays: number;
  budget: Budget;
}
export type StructureFinding = { id: string; path: string; reason: string };
export interface Suite {
  configPath: string;
  inputs: Record<string, string[]>;
  /** Explicitly declared, public project files. Both comparison arms receive these. */
  sharedInputs: Record<string, string[]>;
  files: Record<string, string>;
  findings: StructureFinding[];
  root: string;
  config: Config;
  cases: Case[];
  dependencies: Record<string, string[]>;
  dynamic: string[];
}
export type ExitCode = 0 | 1 | 2 | 3 | 4;
export type Status = "pass" | "fail" | "unclear" | "blocked" | "skipped";
export interface ResultRow {
  id: string;
  kind: Case["kind"];
  profile: string | null;
  attempt: number;
  check: string;
  required: boolean;
  supersededBy: number | null;
  origin: { runId: string; recordedAt: string };
  turn: number | null;
  status: Status;
  source: "fresh" | "reused" | "plan";
  basis: "structure" | "observation" | "protocol" | "review" | "policy" | "human";
  reason: string;
  evidence: string[];
  tokens: number | null;
}
export interface Result {
  version: 1;
  runId: string;
  previousRun: string | null;
  profiles: Omit<Profile, "isolation">[];
  rework: {
    id: string;
    reason: string;
    minutes: number;
    files: string[];
    actions: string[];
    sourceRun: string;
  }[];
  base: string | null;
  commit: string;
  rows: ResultRow[];
  exit: ExitCode;
}

/** One isolated session. No checks, expected answers or rubrics cross this boundary. */
export interface LiveRequest {
  root: string;
  id: string;
  kind: Exclude<Case["kind"], "structure">;
  profile: Profile;
  attempt: number;
  condition: "skill" | "vanilla";
  skill: string;
  skills?: string[];
  workspace?: PreparedWorkspace;
  instructions?: { path: string; sha256: string };
  inputs?: { path: string; sha256: string }[];
  turns: { prompt: string; files: string[] }[];
  budget: Budget;
}
export interface TurnUsage {
  total: number | null;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
  usd: number | null;
}
export interface TurnObservation {
  /** Private, explicitly requested source snapshots. Not supplied to reporters. */
  project?: import("../live/source-policy.ts").SourceCapture;
  activation?: SkillActivation[];
  directories?: string[];
  beforeFiles?: Record<string, string | null | undefined>;
  beforeDirectories?: string[];
  /** Non-overlapping per-turn deltas. Components may be subsets of total. */
  usage?: TurnUsage;
  /** Monotonic time since the start of this session. */
  elapsedMs?: number;
  turn: number;
  answer?: string | null;
  access?: Exclude<Access, "none">[];
  accessComplete?: boolean;
  unchanged?: boolean | null;
  wrote?: boolean | null;
  files?: Record<string, string | null | undefined>;
  evidence: string[];
  tokens?: number | null;
}
export interface LiveObservation {
  commandResults?: CommandResult[];
  turns: TurnObservation[];
  blocked?: { code: 2 | 4; reason: string };
  /** Reliable session total. Null when any part is unknown. */
  tokens?: number | null;
  /** Non-overlapping known lower bound only when the total is unknown. */
  knownTokens?: number;
}
export type LiveExecutor = (request: LiveRequest, signal?: AbortSignal) => Promise<LiveObservation>;
export interface Policy {
  requiredReporters?: Format[];
  allowLive?: boolean;
  maxSessions?: number;
  maxTokens?: number;
  maxSecondsPerSession?: number;
}
export interface PlanOptions {
  root: string;
  config?: string;
  baseline?: string;
  scope?: "affected" | "full";
  ids?: string[];
  profiles?: string[];
  repeat?: number;
  live?: boolean;
  changedFiles?: string[];
  reporters?: Format[];
  policy?: Policy;
  /** Previous run and human rework linking that run to this one. */
  previous?: Result;
  rework?: Result["rework"];
  /** Private, case-specific indicators that a vanilla comparison was contaminated. */
  privateMarkers?: Record<string, string[]>;
  cache?: Snapshot;
  environment?: { image: string; adapterRuntime: string; evaluator: string };
}
export interface Snapshot {
  version: 1;
  result: Result;
  fingerprints: Record<string, string>;
  dependencies: Record<string, string[]>;
}
export interface PlannedCase {
  id: string;
  kind: Case["kind"];
  selected: boolean;
  reason: string;
  required: boolean;
  sessions: number;
  turns: number;
  fingerprint: string;
}
export interface Plan {
  root: string;
  scope: "affected" | "full";
  live: boolean;
  base: string | null;
  commit: string;
  profiles: Profile[];
  cases: PlannedCase[];
  sessions: number;
  turns: number;
  budget: Budget;
  warnings: string[];
  reporters: Format[];
  requiredReporters: Format[];
}
export interface RunOptions {
  study?: import("./study.ts").ComparisonStudy;
  coordinator?: import("./budget.ts").BudgetCoordinator;
  executor?: LiveExecutor;
  policy?: Policy;
  signal?: AbortSignal;
}
export interface RunEvent {
  runId: string;
  seq: number;
  eventId: string;
  type: "start" | "row" | "usage" | "finish";
  usage?: TurnUsage & {
    id: string;
    profile: string;
    attempt: number;
    condition: LiveRequest["condition"];
    turn: number;
    evidence: string[];
    elapsedMs: number | null;
  };
  row?: ResultRow;
  exit?: ExitCode;
}
export interface Run {
  events: AsyncIterable<RunEvent>;
  result: Promise<Result>;
}
export interface ReportOptions {
  formats: Format[];
  out: string;
  events?: RunEvent[];
  required?: Format[];
}
export interface ReportSummary {
  requiredFailed: boolean;
  errors: string[];
  console?: string;
  files: string[];
}
