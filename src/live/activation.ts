import type { ClientCapabilities } from "@agentclientprotocol/sdk";
import { splitFrontmatter } from "../checks/document.ts";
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

// A completed read can be recorded without returning the document text.
// This evidence applies only to the suite Activation module. In particular,
// a file name in a shell command, a search hit or a tool title is not a read.
export function registeredPath(
  path: string,
  cwd: string,
  target: unknown,
): boolean {
  return (
    typeof target === "string" &&
    entry.test(path) &&
    resolve(cwd, target) === resolve(cwd, path)
  );
}

export function recordedRead(
  agent: string,
  events: Event[],
  path: string,
  cwd: string,
): boolean {
  const match = entry.exec(path);
  if (!match || match[1] !== (agent === "claude" ? ".claude" : ".agents"))
    return false;
  return events.some((event) => {
    if (
      event.mcp ||
      event.blocked ||
      event.kind !== "read" ||
      event.status !== "completed" ||
      (event.exitCode !== undefined && event.exitCode !== 0)
    )
      return false;
    const input = event.rawInput as { file_path?: unknown } | undefined;
    const locations = event.locations ?? [];
    if (locations.some((p) => !registeredPath(path, cwd, p))) return false;
    if (agent === "claude" && event.name === "Read")
      return registeredPath(path, cwd, input?.file_path);
    if (agent === "codex" && event.name === "read_file")
      return registeredPath(
        path,
        cwd,
        input?.file_path ?? (locations.length === 1 ? locations[0] : undefined),
      );
    return false;
  });
}

/** A targeted request may fail or return only part of the document. */
export function attemptedLoad(
  events: Event[],
  path: string,
  cwd: string,
): boolean {
  const match = entry.exec(path);
  if (!match) return false;
  return events.some((e) => {
    if (e.mcp) return false;
    const input = e.rawInput as
      { skill?: unknown; file_path?: unknown } | undefined;
    if (e.name === "Skill") return input?.skill === match[2];
    const matches = (p: unknown) =>
      typeof p === "string" && resolve(cwd, p) === resolve(cwd, path);
    if (e.name === "Read") return matches(input?.file_path);
    return e.kind === "read" && !!e.locations?.some(matches);
  });
}

// Observe one validated registration at a time, independently of other skills.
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
  const split = splitFrontmatter(source);
  const valid = typeof split !== "string" && !!split.body.trim();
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
      /^\uFEFF?---[ \t]*\r?\n/.test(output) &&
      body.startsWith(output) &&
      output.length < body.length &&
      output.split(/\r?\n/).includes("name: " + skill)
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
