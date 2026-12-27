export interface CommandSpec {
  argv: string[];
  timeoutSeconds?: number;
}
export type Project = (
  | { type: "empty" }
  | { type: "fixture"; path: string }
  | { type: "repo"; path: string; commit: string; files?: string[] }
) & { setup?: CommandSpec[] };
type TextRule = { op: "equals" | "contains" | "absent"; value: string };
export type Assertion = { id: string } & (
  | ({ type: "answer" } & TextRule)
  | ({ type: "file"; path: string } & (
      | TextRule
      | { op: "exists" | "missing" | "created" | "changed" | "unchanged" }
    ))
  | { type: "directory"; path: string; op: "exists" | "missing" | "created" }
  | ({ type: "command" } & CommandSpec)
);
export type Activation = { load?: string[]; avoid?: string[] };
export interface SkillActivation {
  name: string;
  state: "native" | "content" | "path" | "attempt" | "unknown";
  complete: boolean;
  digest: string;
}
export interface CommandResult {
  id: string;
  exit: number | null;
  durationMs: number;
  outputHash: string;
  reason: string;
}
export interface PreparedWorkspace {
  files: { path: string; sha256: string; text: string }[];
  setup: CommandSpec[];
  checks: Extract<Assertion, { type: "command" }>[];
}
export interface Material {
  skills: string[];
  inputs: { path: string; sha256: string }[];
  workspace: PreparedWorkspace;
  files: string[];
  dependencies: string[];
}
export type { Finding } from "../core/suite/types.ts";
