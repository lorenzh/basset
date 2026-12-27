import type {
  Budget,
  Profile,
  LiveRequest,
  LiveObservation,
  TurnObservation,
} from "../types.ts";
import type { ChecksCase } from "../../checks/index.ts";
import type { ScenarioCase } from "../../scenario/index.ts";
import type { SessionOptions } from "../../live/index.ts";
import type { Material } from "../../checks/types.ts";
export type { Material };
export interface Variant {
  id: string;
  skills: string[];
  required?: boolean;
  instructions?: string;
}
export type TestCase = ChecksCase | ScenarioCase;
export interface Criterion {
  id: string;
  description: string;
  source?: "answer" | "file";
}
export interface BaseCase {
  id: string;
  skill: string;
  dependsOn?: string[];
}
export type Status = "pass" | "fail" | "unknown" | "blocked" | "skipped";
export interface Finding {
  id: string;
  status: Status;
  basis:
    "structure" | "access" | "observation" | "protocol" | "review" | "policy";
  reason: string;
  activation?: "loaded" | "not-loaded";
  turn?: number;
  score?: number;
  verdict?: "met" | "partial" | "unmet" | "unclear";
  evidence?: string[];
}
export interface Task<T extends TestCase = TestCase> {
  root: string;
  test: T;
  variant: Variant;
  profile: Profile | null;
  attempt: number;
  coordinator?: Profile;
  judge?: Profile;
  material: Material;
  neutralLabels?: string[];
  instructions?: { path: string; sha256: string };
}
export interface Runtime {
  budget: Budget;
  signal?: AbortSignal;
  stage?(turn:number,milestone:string):void;
  checkpoint?(milestone: string, turn: TurnObservation): void;
  saveProject?(milestone: string, turn: TurnObservation): string;
  session(
    role: "subject" | "coordinator" | "judge",
    request: LiveRequest,
    options?: SessionOptions,
  ): Promise<LiveObservation>;
}
export interface Estimate {
  sessions: number;
  minTurns: number;
  maxTurns: number;
}
