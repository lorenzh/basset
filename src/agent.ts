import { prepareAssertions, type Assertion } from "./assertions.ts";
import { prepare, type Setup } from "./fixture.ts";
import { capture, snapshot } from "./workspace.ts";
import { collectOutput, observe } from "./activation.ts";
import { sandbox } from "./isolated.ts";
import { Answer } from "./answer.ts";
import { adapters, type Agent, type Command } from "./adapters.ts";
export { agents, type Agent } from "./adapters.ts";
import { once } from "node:events";
import {
  ClientApp,
  ndJsonStream,
  PROTOCOL_VERSION,
} from "@agentclientprotocol/sdk";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { mkdtemp, rm, readdir, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";

// codex-acp exposes message phases through the JetBrains Air extension.
function messagePhase(meta?: Record<string, unknown> | null) {
  if (typeof meta?.phase === "string") return meta.phase;
  const extension = meta?.jetbrains as
    { air?: { phase?: unknown } } | undefined;
  const phase = extension?.air?.phase;
  return typeof phase === "string" ? phase : undefined;
}

export type Event = {
  mcp?: boolean;
  id: string;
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
export async function run(
  agent: Agent,
  text: string,
  fixtures: Record<string, string> = {},
  command: Command | undefined = adapters().get(agent),
  isolated = false,
  originals?: Record<string, string>,
  setup?: Setup,
  repeat = false,
  rules?: Assertion[],
) {
  if (!command) throw Error("Unknown ACP adapter");
  const root = await mkdtemp(resolve(tmpdir(), "skill-case-"));
  let cwd = root;
  let box: ReturnType<typeof sandbox> | undefined;
  try {
    if (setup) {
      if (isolated)
        throw Error("Cannot prepare a local fixture for isolated discovery");
      cwd = prepare(root, setup);
    }
    box = isolated ? sandbox(agent, cwd) : undefined;
    for (const [file, body] of Object.entries(fixtures)) {
      const path = resolve(cwd, file);
      if (!path.startsWith(cwd + "/")) throw Error("Invalid fixture");
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body, { flag: "wx" });
    }
    if (setup && originals) originals = snapshot(cwd);
  } catch (e) {
    await rm(root, { recursive: true, force: true });
    throw e;
  }
  try {
    const inspect = rules ? prepareAssertions(rules, cwd, agent) : undefined;
    const session = async () => {
      const start = Date.now();

      const [exe, ...args] = box ? [box.exe, ...box.args, box.entry] : command;
      const child = spawn(exe, args, {
        cwd,
        env: box?.env,
        detached: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
      const events = new Map<string, Event>();
      const answer = new Answer();
      let model = "",
        version = "",
        denied = 0,
        step = "initialize";
      const timer = setTimeout(() => stop(), 120000);
      function stop() {
        if (child.pid)
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
      }
      try {
        await once(child, "spawn");
        const app = new ClientApp()
          .onRequest("session/request_permission", () => {
            denied++;
            return { outcome: { outcome: "cancelled" as const } };
          })
          .onNotification("session/update", ({ params: { update: u } }) => {
            if (
              u.sessionUpdate === "agent_message_chunk" &&
              u.content.type === "text"
            )
              answer.push(
                u.content.text,
                messagePhase(u._meta),
                u.messageId ?? undefined,
              );
            if (
              u.sessionUpdate === "tool_call" ||
              (u.sessionUpdate === "tool_call_update" &&
                !events.has(u.toolCallId))
            )
              answer.tool();
            if (
              u.sessionUpdate === "tool_call" ||
              u.sessionUpdate === "tool_call_update"
            ) {
              const id = u.toolCallId;
              const e = events.get(id) ?? { id };
              if (u._meta?.is_mcp_tool_call === true) e.mcp = true;
              for (const key of [
                "kind",
                "status",
                "title",
                "rawInput",
                "content",
              ] as const)
                if (u[key] != null) Object.assign(e, { [key]: u[key] });
              if ((isolated || originals || rules) && agent === "codex")
                collectOutput(e, u._meta);
              if ((originals || rules) && e.kind === "execute") {
                const exit = u._meta?.terminal_exit as
                  { terminal_id?: string; exit_code?: number } | undefined;
                const raw = u.rawOutput;
                const result =
                  raw && typeof raw === "object"
                    ? (raw as Record<string, unknown>)
                    : {};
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
          });
        const stream = ndJsonStream(
          Writable.toWeb(child.stdin),
          Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
        );
        return await app.connectWith(stream, async (c) => {
          const init = await c.request("initialize", {
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities:
              agent === "codex"
                ? {
                    _meta: {
                      jetbrains: { air: {} },
                      terminal_output_delta: true,
                    },
                  }
                : {},
          });
          version = init.agentInfo?.version ?? "";
          step = "session";
          const session = await c.request("session/new", {
            cwd: box ? "/work" : cwd,
            mcpServers: [],
          });
          model = String(
            session.configOptions?.find((o) => o.category === "model")
              ?.currentValue ?? "",
          );
          step = "prompt";
          const result = await c.request("session/prompt", {
            sessionId: session.sessionId,
            prompt: [{ type: "text", text }],
          });
          if (agent === "claude") {
            const quota = result._meta?.quota as
              { model_usage?: { model: string }[] } | undefined;
            const ids = quota?.model_usage;
            if (
              ids?.length &&
              ids.every((i) => typeof i.model === "string" && i.model.trim())
            )
              model = [...new Set(ids.map((i) => i.model))].sort().join("+");
            else if (model === "default") model = "";
          }
          const calls = [...events.values()];
          const observations =
            isolated || originals || rules
              ? observe(agent, calls, fixtures, result.stopReason)
              : undefined;
          const workspace = originals
            ? capture(cwd, originals, calls)
            : undefined;
          if (workspace && observations)
            workspace.evidence.skills =
              "Observed tool signals only. Unknown does not prove absence. Content means visible text, not native activation. " +
              JSON.stringify(
                observations.filter((o) => o.signal !== "unknown"),
              );
          const assertions =
            result.stopReason === "end_turn"
              ? inspect?.(calls, observations)
              : undefined;
          for (const call of calls) {
            delete call.output;
            delete call.stdout;
            delete call.stderr;
            delete call.resultText;
          }
          return {
            assertions,
            workspace,
            observations,
            agent,
            implementation: init.agentInfo?.name,
            model,
            version,
            answer: answer.finish() ?? "",
            denied,
            events: calls,
            ms: Date.now() - start,
            stop: result.stopReason,
            usage: (result as { usage?: Record<string, number> }).usage,
            files: (await readdir(cwd)).length,
          };
        });
      } catch (err) {
        throw Error(
          step +
            " failed " +
            (err instanceof Error ? err.message.slice(0, 120) : ""),
        );
      } finally {
        clearTimeout(timer);
        stop();
      }
    };
    const first = await session();
    let repeatChanges: number | undefined;
    let repeatUsage: Record<string, number> | null | undefined;
    if (repeat && first.stop === "end_turn" && first.answer.trim()) {
      const incomplete = () => ({
        ...first,
        stop: "cancelled" as const,
        repeatUsage,
        repeatChanges: undefined,
      });
      let before: Record<string, string>, after: Record<string, string>;
      try {
        before = snapshot(cwd);
      } catch {
        return incomplete();
      }
      const second = await session().catch(() => undefined);
      if (!second)
        return {
          ...first,
          stop: "cancelled" as const,
          repeatUsage: null,
          repeatChanges: undefined,
        };
      first.assertions?.forEach((a, i) => {
        if (
          [
            "command.executed",
            "events.inOrder",
            "skill.visible",
            "skill.loaded",
          ].includes(a.type)
        )
          return;
        const b = second.assertions?.[i];
        if (
          b &&
          (b.verdict === "fail" ||
            (a.verdict === "pass" && b.verdict === "unknown"))
        )
          Object.assign(a, b, { reason: "Repeat: " + b.reason });
      });
      repeatUsage = second.usage ?? null;
      first.ms += second.ms;
      try {
        after = snapshot(cwd);
      } catch {
        return incomplete();
      }
      const changed = [
        ...new Set([...Object.keys(before), ...Object.keys(after)]),
      ].filter((k) => before[k] !== after[k]);
      repeatChanges = changed.length;
      if (second.stop === "end_turn" && second.answer.trim())
        for (const a of first.assertions ?? [])
          if (a.type === "repeat.unchanged") {
            a.verdict = repeatChanges ? "fail" : "pass";
            a.reason = repeatChanges
              ? "Project text changed on repeat"
              : "Same project text on repeat";
          }
      if (first.workspace)
        first.workspace.evidence.repeat =
          "Fresh session, same request and workspace. Compared visible project text files only. " +
          (changed.length
            ? changed.length + " changed on repeat."
            : "Identical on repeat.") +
          " Second session omissions: " +
          second.workspace?.summary.skipped;

      if (second.stop !== "end_turn" || !second.answer.trim())
        first.stop = "cancelled";
    }
    const { workspace, assertions } = first;
    if (workspace && assertions && rules) {
      workspace.evidence.postconditions = JSON.stringify(
        assertions.flatMap((a, i) => {
          const rule = rules[i];
          return "path" in rule
            ? [{ type: a.type, path: rule.path, verdict: a.verdict }]
            : [];
        }),
      );
    }
    return { ...first, repeatUsage, repeatChanges };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
