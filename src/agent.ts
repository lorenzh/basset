import { checkBehavior, type Behavior } from "./behavior.ts";
import { recordTool, type Event } from "./tool-events.ts";
export type { Event } from "./tool-events.ts";

import { prepareAssertions, type Assertion } from "./assertions.ts";
import { prepare, type Setup } from "./fixture.ts";
import { capture, snapshot } from "./workspace.ts";
import {
  observe,
  shadowedSkills,
  hasSkills,
  capabilities,
  capabilityProfile,
} from "./activation.ts";
import { sandbox } from "./isolated.ts";
import { Answer } from "./answer.ts";
import { adapters, type Agent, type Command } from "./adapters.ts";
export { agents, type Agent } from "./adapters.ts";
import { realpathSync } from "node:fs";
import { once } from "node:events";
import {
  ClientApp,
  ndJsonStream,
  PROTOCOL_VERSION,
} from "@agentclientprotocol/sdk";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  lstat,
  mkdtemp,
  rm,
  readdir,
  mkdir,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname, relative } from "node:path";

// codex-acp exposes message phases through the JetBrains Air extension.
function messagePhase(meta?: Record<string, unknown> | null) {
  if (typeof meta?.phase === "string") return meta.phase;
  const extension = meta?.jetbrains as
    { air?: { phase?: unknown } } | undefined;
  const phase = extension?.air?.phase;
  return typeof phase === "string" ? phase : undefined;
}

export class SessionTimeout extends Error {
  constructor(seconds: number) {
    super(`ACP session timed out after ${seconds}s`);
  }
}

export function sessionRunner(value = "120") {
  const seconds = Number(value);
  if (!/^\d+$/.test(value) || seconds < 1 || seconds > 3600)
    throw Error("--timeout-seconds must be an integer from 1 to 3600");
  return { seconds, run: runSession.bind(null, seconds) };
}

export const { run } = sessionRunner();

async function runSession(
  seconds: number,
  agent: Agent,
  text: string,
  fixtures: Record<string, string> = {},
  command: Command | undefined = adapters().get(agent),
  isolated = false,
  originals?: Record<string, string>,
  setup?: Setup,
  repeat = false,
  rules?: Assertion[],
  behavior?: Behavior,
) {
  if (!command) throw Error("Unknown ACP adapter");
  const root = await mkdtemp(resolve(tmpdir(), "skill-case-"));
  let cwd = root;
  let box: ReturnType<typeof sandbox> | undefined;
  try {
    if (setup) cwd = prepare(root, setup, isolated);
    box = isolated
      ? sandbox(agent, root, "/work" + cwd.slice(root.length))
      : undefined;
    for (const [file, body] of Object.entries(fixtures)) {
      const path = resolve(cwd, file);
      if (!path.startsWith(cwd + "/")) throw Error("Invalid fixture");
      // Never follow a builder-provided symlink during host-side staging.
      let parent = cwd;
      for (const part of relative(cwd, dirname(path))
        .split("/")
        .filter(Boolean)) {
        parent = resolve(parent, part);
        try {
          await mkdir(parent);
        } catch (err) {
          if (
            (err as NodeJS.ErrnoException).code !== "EEXIST" ||
            !(await lstat(parent)).isDirectory()
          )
            throw err;
        }
      }
      await writeFile(path, body, { flag: "wx" });
    }
    if (setup && originals) originals = snapshot(cwd);
  } catch (e) {
    await rm(root, { recursive: true, force: true });
    throw e;
  }
  try {
    const staged = hasSkills(fixtures);
    const shadowed = setup ? shadowedSkills(root, cwd, fixtures) : undefined;
    const capability = capabilityProfile(agent, staged);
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
      let activeSession: string | undefined;
      const deniedCalls = new Set<string>();
      let tick = 0;
      const events = new Map<string, Event>();
      const answer = new Answer();
      let model = "",
        version = "",
        denied = 0,
        step = "initialize";
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        stop();
      }, seconds * 1000);
      function stop() {
        if (child.pid)
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
      }
      try {
        await once(child, "spawn");
        const app = new ClientApp()
          .onRequest("session/request_permission", ({ params }) => {
            if (params.sessionId === activeSession)
              deniedCalls.add(params.toolCall.toolCallId);
            denied++;
            return { outcome: { outcome: "cancelled" as const } };
          })
          .onNotification(
            "session/update",
            ({ params: { sessionId, update: u } }) => {
              if (!activeSession || sessionId !== activeSession) return;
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
                u.sessionUpdate === "tool_call_update"
              ) {
                if (!events.has(u.toolCallId)) answer.tool();
                recordTool(
                  events,
                  u,
                  agent,
                  !!(staged || originals || rules),
                  ++tick,
                );
              }
            },
          );
        const stream = ndJsonStream(
          Writable.toWeb(child.stdin),
          Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
        );
        return await app.connectWith(stream, async (c) => {
          const init = await c.request("initialize", {
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities: capabilities(capability),
          });
          version = init.agentInfo?.version ?? "";
          step = "session";
          const session = await c.request("session/new", {
            cwd: box?.cwd ?? cwd,
            mcpServers: [],
          });
          model = String(
            session.configOptions?.find((o) => o.category === "model")
              ?.currentValue ?? "",
          );
          activeSession = session.sessionId;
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
          if (setup && realpathSync(cwd) !== cwd)
            throw Error("Fixture directory changed during execution");
          const calls = [...events.values()];
          for (const call of calls)
            if (deniedCalls.has(call.id)) call.blocked = true;
          const observations =
            staged || isolated || originals || rules
              ? observe(
                  agent,
                  calls,
                  fixtures,
                  result.stopReason,
                  box?.cwd ?? cwd,
                  shadowed,
                )
              : undefined;
          const workspace = originals
            ? capture(cwd, originals, calls)
            : undefined;
          if (workspace && observations)
            workspace.evidence.skills =
              "Observed tool signals only. Partial reads do not establish full access. Unknown does not prove absence. Content means visible text, not native activation. " +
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
            capability,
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
        if (expired) throw new SessionTimeout(seconds);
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
      const second = await session().catch((err) => {
        if (err instanceof SessionTimeout) throw err;
        return undefined;
      });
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
    if (behavior && first.stop === "end_turn" && first.answer.trim())
      first.assertions = [
        ...(first.assertions ?? []),
        ...checkBehavior(cwd, behavior),
      ];
    return { ...first, repeatUsage, repeatChanges };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
