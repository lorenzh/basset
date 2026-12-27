import { completedTurn } from "./policy.ts";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  ClientApp,
  ndJsonStream,
  PROTOCOL_VERSION,
  type PromptResponse,
  type SessionConfigOption,
} from "@agentclientprotocol/sdk";
import { capabilities } from "./activation.ts";
import { Answer } from "./answer.ts";
import { recordTool, type Event } from "./tool-events.ts";
import type { AdapterDeclaration } from "./adapters.ts";
import { mismatch, reportedModels, selector, type Setting } from "./binding.ts";

/** Time for the agent to answer session/cancel before its process is killed. */
const CANCEL_MS = 3_000;
/** Time for a killed process tree to release its output pipe. */
const KILL_MS = 5_000;

export type Box = {
  exe: string;
  args: string[];
  /** Follows args unchanged. A list keeps every argument separate. */
  entry: string | readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
};

export type SessionOptions = {
  agent: "claude" | "codex" | "generic";
  /** Required for "generic" and refused for the built-in agents. */
  declaration?: AdapterDeclaration;
  /**
   * Inspects the running box by its host process id, after model and effort are
   * bound and before any prompt. A throw or rejection ends the session.
   */
  verifyBoundary?: (pid: number) => void;
  box: Box;
  hostCwd: string;
  model: string;
  effort: string;
  /** Absolute Unix time in milliseconds for setup and all turns together. */
  deadlineMs: number;
  signal?: AbortSignal;
};

export type Turn = {
  n: number;
  /** ACP stop reason, or "incomplete" if the agent never answered. */
  stop: string;
  answer?: string;
  /** Holds raw tool output. Reduce it before writing any report. */
  events: Event[];
  /** Only ids the adapter reported, never the configured model. */
  models: string[];
  denied: number;
  usage?: unknown;
  cumulativeUsd?: number | null;
  /** Can still grow after the turn. Final once close() has settled. */
  gaps: string[];
};

export type LiveSession = {
  binding: {
    sessionId: string;
    adapterVersion: string;
    model: string;
    effort: string;
  };
  prompt(text: string): Promise<Turn>;
  close(): Promise<void>;
};

export type TransportCode =
  | "sandbox_missing"
  | "spawn_failed"
  | "initialize_failed"
  | "adapter_incompatible"
  | "session_failed"
  | "model_binding"
  | "effort_binding"
  | "model_mismatch"
  | "boundary_unverified"
  | "prompt_failed"
  | "output_limit"
  | "adapter_lost"
  | "deadline"
  | "aborted"
  | "closed"
  | "session_spent"
  | "turn_active"
  | "cleanup_failed";

type Gap =
  | "late_update"
  | "foreign_session"
  | "answer_not_text"
  | "model_usage_missing"
  | "model_report_missing";

/** Carries codes only. Adapter messages may contain private content. */
export class TransportError extends Error {
  readonly code: TransportCode;
  /** JSON-RPC error number, if the adapter sent one. */
  readonly rpc: number | undefined;
  // Private, so logging or serializing the error cannot expose the turn.
  #turn: Turn | undefined;

  constructor(code: TransportCode, rpc?: number, turn?: Turn) {
    super("ACP transport: " + code + (rpc === undefined ? "" : ` (${rpc})`));
    this.name = "TransportError";
    this.code = code;
    this.rpc = rpc;
    this.#turn = turn;
  }

  /** Partial evidence from the interrupted turn. Never a finished result. */
  get turn(): Turn | undefined {
    return this.#turn;
  }
}

/** Evidence collected while a prompt is running. */
type Live = {
  turn: Turn;
  request?: Promise<void>;
  calls: Map<string, Event>;
  denied: Set<string>;
  answer: Answer;
};

/**
 * Starts one sandboxed adapter process with one fresh ACP session. The first
 * failure, cancellation or missed deadline ends both for good.
 */
export async function openSession(o: SessionOptions): Promise<LiveSession> {
  const { agent, box, deadlineMs, declaration, signal, verifyBoundary } = o;
  const wanted = { model: o.model, effort: o.effort };
  // Without an explicit env, spawn would pass on the host environment.
  if (!box?.exe || !box.entry?.length || !box.env)
    throw new TransportError("sandbox_missing");
  if (
    (agent === "generic") !== !!declaration ||
    (declaration && declaration.protocol !== PROTOCOL_VERSION)
  )
    throw new TransportError("adapter_incompatible");
  if (declaration && !declaration.model.values.includes(wanted.model))
    throw new TransportError("model_binding");
  const efforts = declaration?.effort ? declaration.effort.values : ["none"];
  if (declaration && !efforts.includes(wanted.effort))
    throw new TransportError("effort_binding");
  const optionIds = declaration && {
    model: declaration.model.option,
    effort: declaration.effort?.option ?? null,
  };
  if (signal?.aborted) throw new TransportError("aborted");
  if (!(deadlineMs > Date.now())) throw new TransportError("deadline");

  let sessionId = "";
  let bound = false;
  let live: Live | undefined;
  // Receives gaps between turns. The first turn adopts any earlier ones.
  let recent: { gaps: string[] } = { gaps: [] };
  let count = 0;
  const owners = new Map<string, Turn>();
  let ended: TransportError | undefined;
  let cleanup: Promise<boolean> | undefined;
  const halted = Promise.withResolvers<never>();
  halted.promise.catch(() => {});

  const app = new ClientApp()
    .onRequest("session/request_permission", ({ params }) => {
      const id = params.toolCall.toolCallId;
      const current = ours(params.sessionId) && claim("tool:" + id);
      if (current) {
        current.turn.denied++;
        current.denied.add(id);
      }
      return { outcome: { outcome: "cancelled" as const } };
    })
    .onNotification("session/update", ({ params }) => {
      if (!ours(params.sessionId)) return;
      const u = params.update;
      if (u.sessionUpdate === "usage_update" && u.cost && live) {
        const {amount,currency}=u.cost;
        const earlier=live.turn.cumulativeUsd;
        live.turn.cumulativeUsd = currency==="USD" && Number.isFinite(amount) && earlier!==null && amount >= (earlier??0) ? amount : null;
      } else if (u.sessionUpdate === "agent_message_chunk") {
        const current = claim(u.messageId ? "message:" + u.messageId : "");
        if (!current) return;
        if (u.content.type === "text")
          current.answer.push(
            u.content.text,
            messagePhase(u._meta),
            u.messageId ?? undefined,
          );
        else note(current.turn, "answer_not_text");
      } else if (
        u.sessionUpdate === "tool_call" ||
        u.sessionUpdate === "tool_call_update"
      ) {
        const current = claim("tool:" + u.toolCallId);
        if (!current) return;
        if (!current.calls.has(u.toolCallId)) current.answer.tool();
        recordTool(current.calls, u, agent);
      } else if (u.sessionUpdate === "config_option_update" && bound) {
        const wrong = mismatch(u.configOptions, wanted, optionIds);
        if (wrong) end(`${wrong}_binding` as const);
      }
    });

  const child = launch(box, o.hostCwd);
  const released = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  child.once("exit", () => end("adapter_lost"));
  // Writing to a dead adapter must not crash the runner.
  child.stdin.on("error", () => {});
  child.stdout.on("error", () => {});
  let received = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (received > 16 * 1024 * 1024) {
      end("output_limit");
      child.stdout.destroy();
    }
  });
  const connection = app.connect(
    ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ),
  );
  connection.signal.addEventListener("abort", () => end("adapter_lost"));
  const timer = setTimeout(() => end("deadline"), deadlineMs - Date.now());
  const onAbort = () => end("aborted");
  signal?.addEventListener("abort", onAbort, { once: true });

  /** Ends the session once. Later causes never replace the first one. */
  function end(code: TransportCode, cause?: unknown): TransportError {
    if (ended) return ended;
    ended = new TransportError(code, rpcCode(cause));
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    cleanup = shutdown();
    halted.reject(ended);
    return ended;
  }

  /** Cancels a running prompt, then kills. False means output stayed open. */
  async function shutdown(): Promise<boolean> {
    if (live?.request)
      try {
        const cancel = connection.agent.notify("session/cancel", { sessionId });
        await settles(Promise.all([cancel, live.request]), CANCEL_MS);
      } catch {}
    kill(child.pid);
    // Keep the connection reading until every holder of stdout is gone.
    const clean = await settles(released, KILL_MS);
    connection.close();
    return clean;
  }

  /** Runs one request. Any failure or earlier end is thrown as `ended`. */
  async function step<T>(code: TransportCode, work: () => Promise<T>) {
    try {
      const value = await Promise.race([work(), halted.promise]);
      if (!ended) return value;
    } catch (err) {
      end(code, err);
    }
    throw ended;
  }

  function ours(id: string): boolean {
    if (id === sessionId) return true;
    // Before session/new returns, no turn can lose evidence.
    if (sessionId) note(live?.turn ?? recent, "foreign_session");
    return false;
  }

  /**
   * Returns the running turn if this id belongs to it. ACP ids are unique per
   * session, so a known id from an earlier turn is late and leaves only a gap.
   */
  function claim(id: string): Live | undefined {
    const owner = owners.get(id) ?? live?.turn;
    if (live && owner === live.turn) {
      if (id) owners.set(id, live.turn);
      return live;
    }
    note(owner ?? recent, "late_update");
    if (live) note(live.turn, "late_update");
    return undefined;
  }

  async function bind(
    setting: Setting,
    offered: SessionConfigOption[] | null | undefined,
  ): Promise<SessionConfigOption[]> {
    if (optionIds?.[setting] === null) return offered ?? [];
    const code = `${setting}_binding` as const;
    const option = selector(offered, setting, optionIds);
    if (!option) throw end(code);
    const { configOptions } = await step(code, () =>
      connection.agent.request("session/set_config_option", {
        sessionId,
        configId: option.id,
        value: wanted[setting],
      }),
    );
    const applied = selector(configOptions, setting, optionIds);
    if (applied?.currentValue !== wanted[setting]) throw end(code);
    return configOptions;
  }

  function receive(current: Live, result: PromptResponse) {
    const { turn } = current;
    // The agent has answered, so there is nothing left to cancel.
    current.request = undefined;
    turn.stop = result.stopReason;
    // Undeclared counters could be cumulative, so they must not reach a budget.
    if (declaration?.reports.usage !== "none")
      turn.usage = (result as { usage?: unknown }).usage;
    const { models, complete } = reportedModels(result._meta);
    turn.models = models;
    if (!complete)
      note(
        turn,
        agent === "claude" ? "model_usage_missing" : "model_report_missing",
      );
    // A declared lack of reports stays a gap. A foreign model never passes.
    const required = declaration?.reports.models !== "none";
    if ((required && !complete) || models.some((id) => id !== wanted.model))
      end("model_mismatch");
  }

  async function prompt(text: string): Promise<Turn> {
    // Synchronous work between turns can delay the timer past the deadline.
    if (Date.now() >= deadlineMs) end("deadline");
    if (ended) throw new TransportError(ended.code, ended.rpc);
    if (live) throw new TransportError("turn_active");
    const turn: Turn = {
      n: ++count,
      stop: "incomplete",
      events: [],
      models: [],
      denied: 0,
      gaps: count === 1 ? recent.gaps : [],
    };
    const current: Live = {
      turn,
      calls: new Map(),
      denied: new Set(),
      answer: new Answer(),
    };
    live = current;
    recent = turn;
    let failure: TransportError | undefined;
    try {
      await step("prompt_failed", () => {
        current.request = connection.agent
          .request("session/prompt", {
            sessionId,
            prompt: [{ type: "text", text }],
          })
          .then((result) => receive(current, result));
        return current.request;
      });
    } catch (err) {
      failure = err as TransportError;
      // Updates sent while the agent cancels still belong to this turn.
      await cleanup;
    }
    // On success only microtasks ran since the response. The SDK handles each
    // message in its own task, so no later update can slip into this turn.
    live = undefined;
    seal(current);
    if (failure) throw new TransportError(failure.code, failure.rpc, turn);
    // A refusal is an answer. Limits and cancellations leave a broken context.
    if (!completedTurn(turn.stop)) {
      end("session_spent");
      await cleanup;
    }
    return turn;
  }

  async function close(): Promise<void> {
    end("closed");
    if ((await cleanup) === false) throw new TransportError("cleanup_failed");
  }

  try {
    const init = await step("initialize_failed", () =>
      connection.agent.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        // One fixed profile keeps runs with and without a skill comparable.
        clientCapabilities: capabilities(agent),
      }),
    );
    const adapterVersion = init.agentInfo?.version;
    if (init.protocolVersion !== PROTOCOL_VERSION || !adapterVersion)
      throw end("adapter_incompatible");
    if (
      declaration &&
      (init.agentInfo?.name !== declaration.agentInfo.name ||
        adapterVersion !== declaration.agentInfo.version)
    )
      throw end("adapter_incompatible");
    const created = await step("session_failed", () =>
      connection.agent.request("session/new", {
        cwd: box.cwd,
        mcpServers: [],
      }),
    );
    sessionId = created.sessionId;
    // The model decides which effort levels exist, so it comes first.
    const withModel = await bind("model", created.configOptions);
    const withEffort = await bind("effort", withModel);
    if (mismatch(withEffort, wanted, optionIds)) throw end("model_binding");
    bound = true;
    if (verifyBoundary)
      await step("boundary_unverified", async () => {
        try {
          await verifyBoundary(child.pid!);
        } catch {
          // Drop the cause. It may name host paths or look like an RPC error.
          throw Error("boundary");
        }
      });
    return { binding: { sessionId, adapterVersion, ...wanted }, prompt, close };
  } catch (err) {
    const failure = end("session_failed", err);
    // The caller gets no handle here, so a leftover process takes priority.
    if ((await cleanup) === false) throw new TransportError("cleanup_failed");
    throw failure;
  }
}

function launch(box: Box, hostCwd: string) {
  try {
    const child = spawn(box.exe, box.args.concat(box.entry), {
      cwd: hostCwd,
      env: box.env,
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    child.on("error", () => {});
    if (child.pid) return child;
  } catch {}
  throw new TransportError("spawn_failed");
}

/**
 * Kills the process group. Bubblewrap moves the adapter into its own session,
 * so the box needs --die-with-parent and --unshare-pid to end it as well.
 */
function kill(pid: number | undefined) {
  if (pid)
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
}

/** Waits for work to resolve or reject. Resolves false after the time limit. */
async function settles(work: Promise<unknown>, ms: number): Promise<boolean> {
  const limit = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => limit.resolve(false), ms);
  const done = work.then(
    () => true,
    () => true,
  );
  try {
    return await Promise.race([done, limit.promise]);
  } finally {
    clearTimeout(timer);
  }
}

function seal({ turn, calls, denied, answer }: Live) {
  for (const id of denied) {
    const call = calls.get(id);
    if (call) call.blocked = true;
  }
  turn.answer = answer.finish();
  turn.events = [...calls.values()];
}

function note(target: { gaps: string[] }, gap: Gap) {
  if (!target.gaps.includes(gap)) target.gaps.push(gap);
}

function rpcCode(cause: unknown): number | undefined {
  const code = (cause as { code?: unknown } | null | undefined)?.code;
  return typeof code === "number" ? code : undefined;
}

// Both top-level and nested adapter metadata can identify the final reply.
function messagePhase(meta?: Record<string, unknown> | null) {
  if (typeof meta?.phase === "string") return meta.phase;
  const extension = meta?.jetbrains as
    { air?: { phase?: unknown } } | undefined;
  const phase = extension?.air?.phase;
  return typeof phase === "string" ? phase : undefined;
}
