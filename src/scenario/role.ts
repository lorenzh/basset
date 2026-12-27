import { createHash } from "node:crypto";
import { parseJson } from "../core/validate.ts";
import type { LiveObservation, LiveRequest, Profile, TurnObservation } from "../core/types.ts";
import type { Runtime, Task } from "../core/suite/types.ts";

export function hash(text: string | Uint8Array) {
  return createHash("sha256").update(text).digest("hex");
}

/** Decode the whole message. JSON.parse alone silently overwrites duplicate keys. */
export function decode(message?: string | null): unknown {
  if (!message || message.length > 32768 || !message.isWellFormed()) throw Error("role-output");
  return parseJson(Buffer.from(message), "role-output").value;
}

/**
 * Roles receive plain, approved exercise text only. Remove source labels and common identity
 * markers. This cannot make arbitrary private material fit for external review.
 */
export function neutralize(
  task: Pick<Task, "test" | "profile" | "coordinator" | "judge" | "neutralLabels">,
  text: string,
  kind: "message" | "source" | "label" = "message",
) {
  if (
    !text.isWellFormed() ||
    text.length > (kind === "message" ? 65536:256*1024) ||
    /\x00|-----BEGIN [^\n]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-)[A-Za-z0-9_-]{16,}/i.test(text) ||
    (kind !== "label" && (kind === "message"
      ? /(?:password|authorization|access[_-]?token|api[_-]?key)\s*[:=]\s*\S{5,}/i
      : /(?:password|authorization|access[_-]?token|api[_-]?key)["']?\s*[:=]\s*["'\x60][^"'\x60\r\n]{5,}["'\x60]/i
    ).test(text))
  )
    throw Error("unreleased-material");
  const labels = [
    task.test.skill,
    ...("reviewFiles" in task.test ? (task.test.reviewFiles ?? []) : []),
    ...(task.neutralLabels ?? []),
    ...[task.profile, task.coordinator, task.judge].flatMap((p) => (p ? [p.id, p.model, p.adapter] : [])),
  ].flatMap((id) => [id, id.split("/").at(-1)!]);
  const ordered = [...new Set(labels.filter((l) => l.length >= 2))].sort((a, b) => b.length - a.length);
  const mask = (value: string, id: string) => {
    const literal = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return value.replace(new RegExp("(?<![\\w-])" + literal + "(?![\\w-])", "gi"), "[redacted]");
  };
  let value = ordered
    .filter((id) => id.includes("/"))
    .reduce(mask, text)
    .replace(
      /\b(?:anthropic|openai|codex|gpt|astra|claude|opus|sonnet|haiku|gemini|collie)(?:[._-][a-z0-9][a-z0-9_.-]*| \d[\w.-]*)?\b/gi,
      "[redacted]",
    )
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[redacted]")
    .replace(/(?:\/home\/|\/Users\/|[a-z]:\\Users\\)[^\s/\\]+/gi, "[redacted]");
  value = ordered.filter((id) => !id.includes("/")).reduce(mask, value);
  return value;
}

/** Never forward a test object, project, skill list, host path or grading data to a role. */
export function emptyRoom(profile: Profile, runtime: Runtime, prompt: string): LiveRequest {
  return {
    id: "reader",
    root: ".",
    skill: "",
    attempt: 1,
    kind: "conversation",
    inputs: [],
    condition: "vanilla",
    budget: runtime.budget,
    profile,
    turns: [{ prompt, files: [] }],
  };
}

/**
 * A single outstanding question and an explicit close. The coordinator waits for
 * the next request, never for a subject callback. A failed launch/transport also
 * settles ask(), so there is no second waiter when an ACP process exits early.
 */
export function coordinator(runtime: Runtime, profile: Profile, maxTurns: number) {
  let session: Promise<LiveObservation> | undefined;
  let reply: ReturnType<typeof Promise.withResolvers<TurnObservation | undefined>>;
  let prompt: ReturnType<typeof Promise.withResolvers<string | null>> | undefined;
  let closed = false;
  return {
    async ask(text: string) {
      if (closed || (session && !prompt)) return;
      reply = Promise.withResolvers<TurnObservation | undefined>();
      if (!session) {
        session = runtime
          .session("coordinator", emptyRoom(profile, runtime, text), {
            maxTurns,
            roleOnly: true,
            async next(turn) {
              if (closed) return null;
              prompt = Promise.withResolvers<string | null>();
              reply.resolve(turn);
              return prompt.promise;
            },
          })
          .catch(() => ({
            turns: [],
            tokens: null,
            blocked: { code: 2 as const, reason: "coordinator-error" },
          }))
          .finally(() => {
            closed = true;
            reply.resolve(undefined);
          });
      } else {
        prompt!.resolve(text);
        prompt = undefined;
      }
      return reply.promise;
    },
    close() {
      closed = true;
      prompt?.resolve(null);
      return session;
    },
  };
}
