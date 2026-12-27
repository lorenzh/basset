import {claimPdf,type PendingPdf} from "../core/suite/archive.ts";
import {usdChange} from "../core/suite/measurements.ts";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { observe, attemptedLoad, recordedRead } from "./activation.ts";
import { setupProject, finishProject } from "../workspace/run.ts";
import type {
  LiveExecutor,
  LiveObservation,
  LiveRequest,
  TurnObservation,
} from "../core/types.ts";
import { LayoutError, type Perturbation } from "../core/suite/perturbation.ts";
import { digest, stage, snapshot, applyLayout } from "./files.ts";
import { adapter, policy, completedTurn } from "./policy.ts";
import { localBox, registeredBox } from "./isolation.ts";
import {
  AdapterError,
  describeAdapter,
  prepareAdapter,
  type RegisteredAdapter,
} from "./adapters.ts";
import { verifyBoundary, type BoundaryReport } from "./boundary.ts";
export {
  registerAdapter,
  treeDigest,
  type AdapterDeclaration,
  type AdapterInstallation,
  type RegisteredAdapter,
} from "./adapters.ts";
export type { BoundaryReport } from "./boundary.ts";
import { broker } from "./network.ts";
import {
  openSession,
  TransportError,
  type LiveSession,
  type Turn,
} from "./transport.ts";

export interface LiveOptions {
  /** Internal single-run authority for a reviewed manual GitHub workflow. */
  workflow?: object;
  allowLive?: boolean;
  trusted?: boolean;
  useLogin?: boolean;
  adapters?: readonly RegisteredAdapter[];
  onTrace?: (trace: LiveTrace) => void;
}

/** A bounded continuation supplied by the runner. Test files cannot supply callbacks. */
export interface SessionOptions {
  maxTurns: number;
  roleOnly?: boolean;
  captureProject?: boolean;
  keepSources?: boolean;
  privateExercise?:boolean;
  perturbation?(): Perturbation | undefined;
  onLayoutFailure?(reason: string): void;
  recordIntent?(turn: number, evidence: string[]): void;
  next(turn: TurnObservation): Promise<string | null>;
}

async function continuation(
  control: SessionOptions,
  turn: TurnObservation,
  deadlineMs: number,
  signal?: AbortSignal,
) {
  const expiry = AbortSignal.timeout(Math.max(1, deadlineMs - Date.now()));
  const stop = signal ? AbortSignal.any([signal, expiry]) : expiry;
  stop.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const cancel = () => aborted.reject(new Error("dialogue-ended"));
  stop.addEventListener("abort", cancel, { once: true });
  try {
    const prompt = await Promise.race([
      control.next(structuredClone(turn)),
      aborted.promise,
    ]);
    stop.throwIfAborted();
    if (prompt === null) return null;
    if (
      turn.turn >= control.maxTurns ||
      !prompt.trim() ||
      Buffer.byteLength(prompt) > 524288
    )
      throw Error("invalid-continuation");
    return prompt;
  } finally {
    stop.removeEventListener("abort", cancel);
  }
}

export interface LiveTrace {
  session: string;
  profile: string;
  turn: number;
  adapter: string;
  model: string;
  effort: string;
  reported: boolean;
  refused: boolean;
  tools: number;
  denied: number;
  gaps: string[];
  usage: ReturnType<typeof usage>;
  elapsedMs: number;
  promptMs: number;
  traffic: {
    allowed: number;
    denied: number;
    failed: number;
    providerDenied: number;
    otherDenied: number;
  };
  boundary: BoundaryReport;
  runtime?: { declaration: string; tree: string };
  interrupted?: string;
}

function usage(raw: unknown) {
  function count(key: string) {
    const n = (raw as Record<string, unknown> | undefined)?.[key];
    return typeof n === "number" && Number.isSafeInteger(n) && n >= 0
      ? n
      : null;
  }
  // ACP prompt results are per-turn deltas. Cache and reasoning counters
  // have provider-specific inclusion rules; never add them to totalTokens.
  return {
    total: count("totalTokens"),
    input: count("inputTokens"),
    output: count("outputTokens"),
    cacheRead: count("cachedReadTokens"),
    cacheWrite: count("cachedWriteTokens"),
    reasoning: count("thoughtTokens"),
    usd: null as number | null,
  };
}

/**
 * Adds up completed turns. `known` is a lower bound, undefined before the first
 * measurement. `exact` is null as soon as one turn has no usable total.
 */
function spent(turns: readonly Turn[]) {
  const max = Number.MAX_SAFE_INTEGER;
  let known: number | undefined;
  let complete = true;
  for (const turn of turns) {
    const raw = (turn.usage as Record<string, unknown> | undefined)
      ?.totalTokens;
    // usage() drops a counter beyond the safe range. Here it has to count, so
    // the capped bound exhausts any budget instead of passing as unknown.
    const total =
      typeof raw === "number" && raw > max ? raw : usage(turn.usage).total;
    if (total === null) {
      complete = false;
      continue;
    }
    const sum = (known ?? 0) + total;
    if (sum > max) complete = false;
    known = Math.min(sum, max);
  }
  return { known, exact: complete && known !== undefined ? known : null };
}

function unstable(turn: Turn) {
  return (
    turn.gaps.includes("late_update") || turn.gaps.includes("foreign_session")
  );
}

function failure(error: unknown, stage: string) {
  if (error instanceof AdapterError) return error.code;
  if (!(error instanceof TransportError)) return stage;
  return (
    error.code.replaceAll("_", "-") +
    (error.rpc ? "-rpc-" + Math.abs(error.rpc) : "")
  );
}

/** No inherited host execution, automatic trust, or implicit login. */
export function createLiveExecutor(
  options: LiveOptions = {},
  dialogue?: SessionOptions,
): LiveExecutor {
  const hold=claimPdf(dialogue);
  const control = dialogue && { ...dialogue };
  const permissions = { ...options };
  const registry = new Map<string, RegisteredAdapter>();
  for (const handle of options.adapters ?? []) {
    describeAdapter(handle); // Reject structural copies before looking at properties.
    if (registry.has(handle.adapter)) throw Error("duplicate-adapter");
    registry.set(handle.adapter, handle);
  }
  return async (input, signal) => {
    const request = structuredClone(input);
    const handle = registry.get(request.profile?.adapter);
    const denied = policy(permissions, request, signal, !!handle);
    if (denied) return denied;
    if (
      control &&
      (request.turns.length !== 1 ||
        typeof control.next !== "function" ||
        !Number.isSafeInteger(control.maxTurns) ||
        control.maxTurns < 1 ||
        control.maxTurns > 24 ||
        (control.perturbation &&
          (!control.keepSources || !control.recordIntent)) ||
        (control.privateExercise && !control.keepSources) ||
        (control.keepSources &&
          (!control.captureProject || handle !== undefined)) ||
        (control.captureProject &&
          (control.roleOnly ||
            !request.workspace ||
            request.workspace.files.length ||
            request.workspace.setup.length ||
            permissions.workflow ||
            process.env.CI ||
            process.env.GITHUB_ACTIONS)) ||
        (control.roleOnly &&
          (request.condition !== "vanilla" ||
            request.inputs?.length ||
            request.workspace ||
            request.instructions ||
            request.skills?.length ||
            request.turns[0].files.length)))
    )
      return {
        turns: [],
        tokens: null,
        blocked: { code: 2, reason: "invalid-dialogue" },
      };
    const { profile, budget } = request;
    const declaration = handle ? describeAdapter(handle) : undefined;
    const agent = handle ? "generic" : adapter(profile)!;
    const staging = declaration
      ? declaration.skills === ".claude"
        ? "claude"
        : "codex"
      : adapter(profile)!;
    const started = performance.now();
    const elapsed = () => Math.floor(performance.now() - started);
    const deadlineMs = Date.now() + budget.secondsPerSession * 1000;
    const out: LiveObservation = { turns: [], tokens: null };
    const observed: Turn[] = [];
    const completed: Turn[] = [];
    // False while a prompt or the process may still consume unmeasured tokens.
    let settled = true;
    const traces: LiveTrace[] = [];
    let temp: string | undefined;
    let finalHash: string | undefined;
    let network: Awaited<ReturnType<typeof broker>> | undefined;
    let session: LiveSession | undefined;
    let step = "workspace-unavailable";
    try {
      temp = mkdtempSync(join(tmpdir(), "basset-session-"));
      const work = join(temp, "work"),
        socket = join(temp, "network.sock");
      mkdirSync(work, { mode: 0o700 });
      step = "invalid-material";
      const staged = stage(request, staging, work);
      if (request.workspace) {
        step = "workspace-setup";
        setupProject(work, request.workspace, deadlineMs);
      }
      const initial = snapshot(work, [
        ...new Set(request.turns.flatMap((turn) => turn.files)),
      ]);
      step = "isolation-unavailable";
      let box;
      if (handle && declaration) {
        step = "adapter-unavailable";
        const timeout = AbortSignal.timeout(
          Math.max(1, deadlineMs - Date.now()),
        );
        const launch = await prepareAdapter(
          handle,
          signal ? AbortSignal.any([signal, timeout]) : timeout,
        );
        box = registeredBox(launch, work, budget.secondsPerSession);
      } else {
        const builtin = adapter(profile)!;
        box = localBox(
          builtin,
          profile,
          work,
          socket,
          budget.secondsPerSession,
        );
        network = await broker(socket, builtin);
      }
      let boundary: BoundaryReport | undefined;
      step = "session-unavailable";
      session = await openSession({
        agent,
        declaration,
        verifyBoundary: (pid: number) => {
          boundary = verifyBoundary(pid, budget.secondsPerSession);
        },
        box,
        hostCwd: work,
        model: profile.model,
        effort: profile.effort,
        deadlineMs,
        signal,
      });
      step = "boundary-unverified";
      if (!boundary) throw Error();
      const verified: BoundaryReport = boundary;
      const { adapterVersion, sessionId } = session.binding;
      step = "adapter-binding";
      if (
        !sessionId.trim() ||
        adapterVersion !==
          (declaration?.agentInfo.version ?? profile.adapter.split("@")[1])
      )
        throw Error();
      const sessionKey = "session-" + digest(sessionId);
      const profileKey =
        "profile-" +
        digest(
          JSON.stringify([
            profile.adapter,
            profile.model,
            profile.effort,
            profile.isolation,
            ...(handle ? [handle.fingerprint] : []),
          ]),
        );
      let priorUsd: number | null = 0;
      let promptStart: number;
      const trace = (turn: Turn, interrupted?: string) => {
        const promptMs=Math.round(performance.now()-promptStart);
        const metrics = usage(turn.usage);
        // ACP cost is cumulative. A missing boundary invalidates both adjacent deltas.
        const end=turn.cumulativeUsd??null;
        if(!interrupted)metrics.usd=usdChange(priorUsd,end);
        priorUsd=end;
        traces.push({
          session: sessionKey,
          profile: profileKey,
          turn: turn.n,
          adapter: profile.adapter,
          model: profile.model,
          effort: profile.effort,
          reported: turn.models.includes(profile.model),
          refused: turn.stop === "refusal",
          tools: turn.events.length,
          denied: turn.denied,
          gaps: turn.gaps,
          usage: metrics,
          elapsedMs: elapsed(),
          promptMs,
          traffic: network
            ? { ...network.traffic }
            : {
                allowed: 0,
                denied: 0,
                failed: 0,
                providerDenied: 0,
                otherDenied: 0,
              },
          boundary: verified,
          ...(handle && declaration
            ? {
                runtime: {
                  declaration: handle.fingerprint,
                  tree: declaration.sha256,
                },
              }
            : {}),
          interrupted,
        });
        return metrics;
      };
      let before = initial;
      let changed = false;
      let layoutEvidence: string[] = [];
      for (const task of request.turns) {
        step = "turn-incomplete";
        settled = false;
        promptStart=performance.now();
        const turn = await session
          .prompt(task.prompt)
          .catch((error: unknown) => {
            if (error instanceof TransportError) {
              if (error.turn) trace(error.turn, error.code);
              else settled = true; // Refused before anything was sent.
            }
            throw error;
          });
        observed.push(turn);
        const metrics = trace(turn);
        if (
          !completedTurn(turn.stop) ||
          unstable(turn) ||
          turn.n !== out.turns.length + 1
        )
          throw Error();
        // Count the paid turn before the workspace checks, which can fail.
        completed.push(turn);
        settled = true;
        step = "workspace-unverified";
        const pending:PendingPdf[]|undefined=hold?[]:undefined;
        const after = snapshot(
          work,
          task.files,
          request.workspace ? staged : undefined,
          control?.captureProject,
          control?.keepSources,
          undefined,
          control?.privateExercise,
          pending,
        );
        if(hold&&pending){
          step="private-archive-failed";
          hold(turn.n,pending);
          step="workspace-unverified";
        }
        const unchanged = before.hash === after.hash;
        const access: TurnObservation["access"] = [];
        const evidence = [
          sessionKey,
          profileKey,
          "turn-" + turn.n,
          "before-" + before.hash,
          "after-" + after.hash,
          ...layoutEvidence,
        ];
        if (turn.stop === "refusal") evidence.push("model-refusal");
        const installed = Object.keys(staged).filter((p) =>
          p.endsWith("/SKILL.md"),
        );
        const activation: NonNullable<TurnObservation["activation"]> = [];
        finalHash = after.hash;
        if (request.condition === "vanilla" && request.skill) {
          const name = basename(request.skill);
          const nominal = turn.events.some(
            (e) =>
              e.name === "Skill" &&
              (request.skills !== undefined ||
                (e.rawInput as { skill?: unknown } | undefined)?.skill ===
                  name) &&
              e.status === "completed" &&
              !e.blocked,
          );
          if (nominal || after.registrations.size > 0) {
            step = "vanilla-contamination";
            throw Error();
          }
        }
        if (handle) {
          evidence.push(
            "declaration-" + handle.fingerprint,
            "access-incomplete",
          );
        }
        for (const entry of installed) {
          const name = entry.split("/").at(-2)!;
          const relevant = turn.events.filter(
            (e) =>
              e.name === "Skill" ||
              e.name === "Read" ||
              JSON.stringify([e.rawInput, e.locations]).includes(entry),
          );
          const seen = handle
            ? "unknown"
            : observe(agent, relevant, entry, staged[entry], box.cwd);
          const hash = digest(staged[entry]);
          evidence.push("skill-" + hash);
          const attempt = !handle && attemptedLoad(turn.events, entry, box.cwd);
          const moduleCheck =
            request.skills !== undefined && request.kind === "discovery";
          const state =
            seen === "native" || seen === "content"
              ? seen
              : moduleCheck &&
                  !handle &&
                  recordedRead(agent, turn.events, entry, box.cwd)
                ? "path"
                : seen === "partial" || attempt
                  ? "attempt"
                  : "unknown";
          activation.push({ name, state, digest: hash, complete: false });
          if (state === "native" || state === "content") {
            access.push(state);
            evidence.push("access-" + state);
          } else if (state === "path") evidence.push("access-path");
          else if (state === "attempt") evidence.push("access-incomplete");
        }
        // A failed edit is still an attempt. A clean final snapshot cannot
        // establish the absence of writes between observations.
        const attempted = turn.events.some((e) =>
          ["edit", "delete", "move"].includes(e.kind ?? ""),
        );
        const answer = turn.gaps.includes("answer_not_text")
          ? null
          : (turn.answer ?? null);
        out.turns.push({
          turn: turn.n,
          answer,
          access,
          accessComplete: false,
          ...(request.skills === undefined
            ? {}
            : {
                activation,
                directories: after.directories,
                beforeFiles: initial.files,
                beforeDirectories: initial.directories,
              }),
          unchanged,
          wrote: attempted || !unchanged ? true : null,
          files: after.files,
          ...(after.project ? { project: after.project } : {}),
          evidence,
          tokens: metrics.total,
          usage: metrics,
          elapsedMs: traces.at(-1)!.elapsedMs,
        });
        before = after;
        layoutEvidence = [];
        if (control) {
          step = "dialogue-interrupted";
          if (turn.stop !== "end_turn") throw Error();
          if (
            control.roleOnly &&
            (turn.events.length || turn.denied || !unchanged)
          )
            throw Error();
          const prompt = await continuation(
            control,
            out.turns.at(-1)!,
            deadlineMs,
            signal,
          );
          if (prompt !== null) {
            const fixture = control.perturbation?.();
            if (fixture) {
              step = "layout-perturbation-failed";
              if (changed || !control.recordIntent || signal?.aborted)
                throw Error();
              let result: ReturnType<typeof applyLayout>;
              try {
                result = applyLayout(
                  work,
                  task.files,
                  staged,
                  after,
                  fixture,
                  (proof) => control.recordIntent!(turn.n, proof),
                );
              } catch (error) {
                if (!control.onLayoutFailure) throw error;
                // Stop the dialogue between turns. Both providers must close
                // normally before the sealed prefix may become usable.
                control.onLayoutFailure(
                  error instanceof LayoutError
                    ? error.code
                    : "layout-internal-failure",
                );
                finalHash = undefined;
                break;
              }
              changed = true;
              before = result.after;
              layoutEvidence = result.receipt;
            }
            request.turns.push({ prompt, files: task.files });
          }
        }
        if (
          (spent(completed).known ?? 0) >= budget.tokens &&
          out.turns.length < request.turns.length
        ) {
          step = "token-budget-spent";
          throw Error();
        }
      }
    } catch (error) {
      const policyBlock =
        error instanceof AdapterError
          ? error.code !== "aborted"
          : error instanceof TransportError
            ? error.code === "sandbox_missing" ||
              error.code === "spawn_failed" ||
              error.code === "boundary_unverified"
            : [
                "isolation-unavailable",
                "adapter-unavailable",
                "boundary-unverified",
                "workspace-unavailable",
                "token-budget-spent",
              ].includes(step);
      out.blocked = { code: policyBlock ? 4 : 2, reason: failure(error, step) };
    } finally {
      try {
        await session?.close();
      } catch {
        settled = false;
        out.blocked = { code: 2, reason: "cleanup-failed" };
      }
      network?.close();
      if (temp && !out.blocked && finalHash && request.workspace) {
        try {
          out.commandResults = finishProject(
            join(temp, "work"),
            request.workspace,
            finalHash,
            deadlineMs,
            signal,
          );
        } catch {
          out.blocked = { code: 2, reason: "workspace-finalization" };
        }
      }
      try {
        if (temp) rmSync(temp, { recursive: true, force: true });
      } catch {
        out.blocked = { code: 2, reason: "cleanup-failed" };
      }
    }
    const gap = observed.findIndex(unstable);
    if (gap >= 0) {
      out.turns.splice(gap);
      out.blocked = { code: 2, reason: "session-continuity" };
      completed.splice(gap);
      settled = false;
    }
    // Gaps are final only after close(). An interrupted turn can report a zero
    // or a partial count, so its numbers stay in the trace and never add here.
    const { known, exact } = spent(completed);
    out.tokens = settled ? exact : null;
    if (out.tokens === null && known !== undefined) out.knownTokens = known;
    try {
      for (const trace of traces) permissions.onTrace?.(structuredClone(trace));
    } catch {
      // A failing report hook must not erase the already incurred usage.
      out.blocked = { code: 2, reason: "trace-failed" };
    }
    return out;
  };
}
