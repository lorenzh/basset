import type { ClientCapabilities } from "@agentclientprotocol/sdk";
import type { Event } from "./tool-events.ts";
import { resolve } from "node:path";

type Access = "native" | "content" | "partial" | "unknown";

export function capabilities(agent: string): ClientCapabilities {
  return agent === "codex" ? { _meta: { terminal_output_delta: true } } : {};
}

const entry = /^(\.claude|\.agents)\/skills\/([a-z0-9_-]+)\/SKILL\.md$/i;
// Claude Read prefixes each line with a 1-based line number and a tab.
// Reject gaps and offsets rather than assembling evidence from distinct reads.
function decodeRead(text: string) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (!lines.every((line, i) => line.startsWith(i + 1 + "\t"))) return;
  return lines.map((line) => line.slice(line.indexOf("\t") + 1)).join("\n");
}

// The live workspace starts empty with one validated skill registration.
// Only a completed turn can reach this point. It may still be a refusal.
export function observe(
  agent: string,
  events: Event[],
  path: string,
  source: string,
  cwd: string,
): Access {
  const match = entry.exec(path);
  const prefix = agent === "claude" ? ".claude" : ".agents";
  if (
    !match ||
    match[1] !== prefix ||
    (agent !== "codex" && agent !== "claude")
  )
    return "unknown";
  const skill = match[2];
  const body = source.replace(/\r?\n$/, "");
  const valid = /^---\r?\n/.test(body) && /\n---\r?\n\s*\S/.test(body);
  let best: Access = "unknown";
  for (const e of events) {
    if (
      e.mcp ||
      e.blocked ||
      e.status !== "completed" ||
      (e.exitCode !== undefined && e.exitCode !== 0)
    )
      continue;
    const input = e.rawInput as
      { skill?: unknown; file_path?: unknown } | undefined;
    if (
      agent === "claude" &&
      e.name === "Skill" &&
      e.kind === "other" &&
      e.title === "Load skill: " + skill &&
      input?.skill === skill
    )
      return "native";
    if (
      !valid ||
      best === "content" ||
      !["read", "execute"].includes(e.kind ?? "")
    )
      continue;
    const matches = (value: unknown) =>
      typeof value === "string" && resolve(cwd, value) === resolve(cwd, path);
    let output: string | undefined;
    const target =
      agent === "claude"
        ? matches(input?.file_path)
        : e.locations?.some(matches);
    const read =
      agent === "claude" && e.kind === "read" && e.name === "Read" && target;
    const shell =
      agent === "claude" && e.kind === "execute" && e.name === "Bash";
    if (read && e.resultText) output = decodeRead(e.resultText);
    else if (shell) output = e.resultText ?? undefined;
    else if (agent === "codex" && e.name === "exec_command")
      output = e.output ?? undefined;
    if (!output) continue;
    if (read ? output.replace(/\r?\n$/, "") === body : output.includes(body)) {
      best = "content";
    } else if (
      (target || shell) &&
      output.startsWith("---\n") &&
      body.startsWith(output) &&
      output.length < body.length &&
      output.split("\n").includes("name: " + skill)
    ) {
      best = "partial";
    }
  }
  // A compound command may fail after printing all the text. Keep a
  // diagnostic without giving credit for that access.
  if (
    best === "unknown" &&
    valid &&
    events.some(
      (e) =>
        !e.mcp &&
        (e.status === "failed" ||
          (e.exitCode !== undefined && e.exitCode !== 0)) &&
        (agent === "codex"
          ? e.name === "exec_command" && e.output?.includes(body)
          : e.name === "Bash" && e.resultText?.includes(body)),
    )
  )
    return "partial";
  return best;
}
