import type { ClientCapabilities } from "@agentclientprotocol/sdk";
import type { Event } from "./tool-events.ts";
import { resolve } from "node:path";

export type Signal = "native" | "content" | "partial" | "unknown";
export type Observation = {
  skill: string;
  signal: Signal;
  route?: "skill" | "read" | "shell" | "terminal";
};

export function capabilityProfile(agent: string, staged: boolean) {
  if (agent === "codex") return staged ? "codex-stream" : "codex-air";
  return agent === "claude" ? "claude" : "generic";
}

export function capabilities(
  profile: ReturnType<typeof capabilityProfile>,
): ClientCapabilities {
  if (profile === "codex-stream")
    return { _meta: { terminal_output_delta: true } };
  if (profile === "codex-air")
    return { _meta: { terminal_output_delta: true, jetbrains: { air: {} } } };
  return {};
}

const entry = /^(\.claude|\.agents)\/skills\/([a-z0-9_-]+)\/SKILL\.md$/i;
export function hasSkills(files: Record<string, string>) {
  return Object.keys(files).some((path) => entry.test(path));
}

// Claude Read prefixes each line with a 1-based line number and a tab.
// Reject gaps and offsets rather than assembling evidence from distinct reads.
function decodeRead(text: string) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (!lines.every((line, i) => line.startsWith(i + 1 + "\t"))) return;
  return lines.map((line) => line.slice(line.indexOf("\t") + 1)).join("\n");
}

export function observe(
  agent: string,
  events: Event[],
  files: Record<string, string>,
  stop: string,
  cwd?: string,
): Observation[] {
  const prefix = agent === "claude" ? ".claude" : ".agents";
  const staged = Object.entries(files).flatMap(([path, text]) => {
    const [, dir, skill] = entry.exec(path) ?? [];
    return dir === prefix
      ? [{ skill, path, body: text.replace(/\r?\n$/, "") }]
      : [];
  });
  const complete =
    stop === "end_turn"
      ? events.filter(
          (e) =>
            !e.mcp &&
            !e.blocked &&
            e.status === "completed" &&
            (e.exitCode === undefined || e.exitCode === 0),
        )
      : [];
  return staged.map(({ skill, path, body }): Observation => {
    const unknown: Observation = { skill, signal: "unknown" };
    if (agent !== "codex" && agent !== "claude") return unknown;
    const unique =
      /^---\r?\n/.test(body) &&
      /\n---\r?\n\s*\S/.test(body) &&
      staged.filter((s) => s.body.includes(body)).length === 1;
    let best = unknown;
    for (const e of complete) {
      const input = e.rawInput as
        { skill?: unknown; file_path?: unknown } | undefined;
      if (
        agent === "claude" &&
        e.name === "Skill" &&
        e.kind === "other" &&
        e.title === "Load skill: " + skill &&
        input?.skill === skill
      )
        return { skill, signal: "native", route: "skill" };
      if (
        !unique ||
        best.signal === "content" ||
        !["read", "execute"].includes(e.kind ?? "")
      )
        continue;
      const matches = (value: unknown) =>
        typeof value === "string" &&
        (value === path ||
          (!!cwd && resolve(cwd, value) === resolve(cwd, path)));
      let output: string | undefined, route: Observation["route"];
      const target =
        agent === "claude"
          ? matches(input?.file_path)
          : e.locations?.some(matches);
      if (agent === "claude") {
        if (!e.resultText) continue;
        if (e.kind === "read" && e.name === "Read" && target) {
          output = decodeRead(e.resultText);
          route = "read";
        } else if (e.kind === "execute" && e.name === "Bash") {
          output = e.resultText;
          route = "shell";
        }
      } else if (e.name === "exec_command") {
        output = e.output ?? undefined;
        route = "terminal";
      }
      if (!output) continue;
      if (
        route === "read"
          ? output.replace(/\r?\n$/, "") === body
          : output.includes(body)
      ) {
        best = { skill, signal: "content", route };
      } else if (
        (target || route === "shell") &&
        output.startsWith("---\n") &&
        body.startsWith(output) &&
        output.length < body.length &&
        output.split("\n").includes("name: " + skill) &&
        staged.filter((s) => s.body.startsWith(output!)).length === 1
      ) {
        best = { skill, signal: "partial", route };
      }
    }
    return best;
  });
}

export function describeAccess(o: Observation) {
  return o.skill + " · " + o.signal + (o.route ? " via " + o.route : "");
}
