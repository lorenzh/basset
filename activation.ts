import type { Event } from "./agent.ts";
export type Signal = "native" | "content" | "unknown";
export type Observation = { skill: string; signal: Signal };

export function observe(
  agent: string,
  events: Event[],
  files: Record<string, string>,
  stop: string,
): Observation[] {
  const prefix = agent === "claude" ? ".claude" : ".agents";
  const staged = Object.entries(files).flatMap(([path, body]) => {
    const [, dir, skill] =
      /^(\.claude|\.agents)\/skills\/([a-z0-9_-]+)\/SKILL\.md$/i.exec(path) ??
      [];
    return dir === prefix ? [{ skill, body }] : [];
  });
  return staged.map(({ skill, body }) => {
    let signal: Signal = "unknown";
    if (stop === "end_turn")
      for (const e of events) {
        if (e.status !== "completed") continue;
        if (
          agent === "claude" &&
          e.kind === "other" &&
          e.title === "Load skill: " + skill &&
          (e.rawInput as { skill?: unknown } | undefined)?.skill === skill
        ) {
          signal = "native";
          break;
        }
        // Terminal output is evidence of visibility, not of a native invocation.
        if (
          agent === "codex" &&
          (e.kind === "read" || e.kind === "execute") &&
          e.output &&
          /^---\r?\n/.test(body) &&
          /\n---\r?\n\s*\S/.test(body) &&
          staged.filter((s) => s.body.includes(body)).length === 1 &&
          e.output.includes(body)
        )
          signal = "content";
      }
    return { skill, signal };
  });
}

export function collectOutput(
  e: Event,
  meta: Record<string, unknown> | null | undefined,
) {
  const chunk = meta?.terminal_output_delta as
    { terminal_id?: unknown; data?: unknown } | undefined;
  if (
    chunk?.terminal_id !== e.id ||
    typeof chunk.data !== "string" ||
    e.output === null
  )
    return;
  // Stop collecting oversized streams. Never persist output or join calls.
  const prior = e.output ?? "";
  e.output =
    Buffer.byteLength(prior) + Buffer.byteLength(chunk.data) > 524288
      ? null
      : prior + chunk.data;
}
