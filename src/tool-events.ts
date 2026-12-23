import type { SessionUpdate } from "@agentclientprotocol/sdk";
export type Event = {
  mcp?: boolean;
  name?: string;
  locations?: string[];
  blocked?: boolean;
  id: string;
  span?: { start: number; end: number };
  kind?: string;
  title?: string;
  status?: string;
  rawInput?: unknown;
  content?: unknown;
  output?: string | null;
  stdout?: string | null;
  stderr?: string | null;
  resultText?: string | null;
  exitCode?: number;
};
// Merge one tool call within a single ACP session. Keep unsuccessful and
// ambiguous calls for diagnostics, but never trust them as access evidence.
export function recordTool(
  events: Map<string, Event>,
  u: Extract<
    SessionUpdate,
    { sessionUpdate: "tool_call" | "tool_call_update" }
  >,
  agent: string,
  capture: boolean,
  tick: number,
) {
  const id = u.toolCallId;
  const e = events.get(id) ?? { id };
  if (u.sessionUpdate === "tool_call") e.span = { start: tick, end: tick };
  if (e.span) e.span.end = tick;
  const toolName = (u as { name?: unknown }).name;
  const name = typeof toolName === "string" ? toolName : undefined;
  if (name && e.name && name !== e.name) e.blocked = true;
  if (name) e.name = name;
  if (u.locations) e.locations = u.locations.map((l) => l.path);
  if (
    u.status === "failed" ||
    (events.has(id) && u.sessionUpdate === "tool_call")
  )
    e.blocked = true;

  if (u._meta?.is_mcp_tool_call === true) e.mcp = true;
  for (const key of ["kind", "status", "title", "rawInput", "content"] as const)
    if (u[key] != null) Object.assign(e, { [key]: u[key] });
  if (capture && agent === "codex") collectOutput(e, u._meta);
  if (capture && (e.kind === "execute" || e.kind === "read")) {
    const exit = u._meta?.terminal_exit as
      { terminal_id?: string; exit_code?: number } | undefined;
    const raw =
      e.kind === "execute" || agent === "claude" ? u.rawOutput : undefined;
    const result =
      raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const code =
      (exit?.terminal_id === id ? exit.exit_code : undefined) ??
      result.exit_code ??
      result.exitCode;
    if (typeof code === "number" && Number.isSafeInteger(code))
      e.exitCode = code;
    // Keep final results distinct from streamed terminal evidence.
    // Some adapters send a shorter summary after the last delta.
    for (const key of ["stdout", "stderr"] as const) {
      const value = result[key];
      if (typeof value === "string")
        e[key] = Buffer.byteLength(value) > 524288 ? null : value;
    }
    if (typeof raw === "string" && raw)
      e.resultText = Buffer.byteLength(raw) > 524288 ? null : raw;
  }
  events.set(id, e);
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
