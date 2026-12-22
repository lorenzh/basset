import { createRequire } from "node:module";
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

export const agents = { claude: "claude-agent-acp", codex: "codex-acp" };
export type Agent = keyof typeof agents;
export type Event = {
  id: string;
  kind?: string;
  title?: string;
  status?: string;
  rawInput?: unknown;
  content?: unknown;
};
export async function run(
  agent: Agent,
  text: string,
  fixtures: Record<string, string> = {},
) {
  const cwd = await mkdtemp(resolve(tmpdir(), "skill-case-"));
  try {
    for (const [file, body] of Object.entries(fixtures)) {
      const path = resolve(cwd, file);
      if (!path.startsWith(cwd + "/")) throw Error("Invalid fixture");
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    }
  } catch (e) {
    await rm(cwd, { recursive: true, force: true });
    throw e;
  }
  const start = Date.now();
  const child = spawn(
    process.execPath,
    [
      resolve(
        dirname(
          createRequire(import.meta.url).resolve(
            "@agentclientprotocol/" + agents[agent] + "/package.json",
          ),
        ),
        "dist/index.js",
      ),
    ],
    {
      cwd,
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const events = new Map<string, Event>();
  let answer = "",
    model = "",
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
          answer += u.content.text;
        if (u.sessionUpdate === "tool_call" && answer) answer += "\n";
        if (
          u.sessionUpdate === "tool_call" ||
          u.sessionUpdate === "tool_call_update"
        ) {
          const id = u.toolCallId;
          const e = events.get(id) ?? { id };
          for (const key of [
            "kind",
            "status",
            "title",
            "rawInput",
            "content",
          ] as const)
            if (u[key] != null) Object.assign(e, { [key]: u[key] });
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
        clientCapabilities: {},
      });
      version = init.agentInfo?.version ?? "";
      step = "session";
      const session = await c.request("session/new", { cwd, mcpServers: [] });
      model = String(
        session.configOptions?.find((o) => o.category === "model")
          ?.currentValue ?? "",
      );
      step = "prompt";
      const result = await c.request("session/prompt", {
        sessionId: session.sessionId,
        prompt: [{ type: "text", text }],
      });
      return {
        agent,
        model,
        version,
        answer,
        denied,
        events: [...events.values()],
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
    await rm(cwd, { recursive: true, force: true });
  }
}
