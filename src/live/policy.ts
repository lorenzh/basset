import { authorizedWorkflow } from "../core/suite/github.ts";
import type { LiveObservation, LiveRequest, Profile } from "../core/types.ts";
import type { LiveOptions } from "./index.ts";
import type { Agent } from "./isolation.ts";
import type {
  Anchor,
  Authored,
  Excerpt,
  Mode,
  ReviewInput,
  Verdict,
} from "./review.ts";

type Blocked = NonNullable<LiveObservation["blocked"]>;
type Task = Pick<Anchor, "id" | "text" | "reference">;
const MAX_TEXT = 8_000;

export const packages = {
  claude: "claude-agent-acp@0.119.2",
  codex: "codex-acp@2.17.0",
};
export function adapter(profile: Profile): Agent | undefined {
  return (["codex", "claude"] as const).find(
    (agent) => packages[agent] === profile.adapter,
  );
}

function blocked(reason: string, code: 2 | 4 = 4): LiveObservation {
  return { turns: [], tokens: null, blocked: { code, reason } };
}

export function policy(
  o: LiveOptions,
  request: LiveRequest,
  signal?: AbortSignal,
  registered = false,
) {
  if (
    o.allowLive !== true ||
    o.trusted !== true ||
    (!registered && o.useLogin !== true)
  )
    return blocked("live-permission-required");
  if (signal?.aborted) return blocked("aborted", 2);
  const { profile, turns, budget } = request;
  if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    !process.getuid?.() ||
    profile.isolation !== "local-box" ||
    ((process.env.CI || process.env.GITHUB_ACTIONS) && !authorizedWorkflow(o.workflow))
  )
    return blocked("unsupported-isolation");
  if (
    (!registered && !adapter(profile)) ||
    typeof profile.model !== "string" ||
    typeof profile.effort !== "string" ||
    !(
      registered
        ? /^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,95}$/
        : /^[a-z0-9][a-z0-9.-]{0,95}$/
    ).test(profile.model) ||
    !(
      registered
        ? /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/
        : /^(?:low|medium|high|xhigh|max)$/
    ).test(profile.effort)
  )
    return blocked("invalid-profile", 2);
  if (
    !Number.isSafeInteger(budget.secondsPerSession) ||
    budget.secondsPerSession < 1 ||
    budget.secondsPerSession > 3600 ||
    ![budget.sessions, budget.tokens].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    )
  )
    return blocked("invalid-budget", 2);
  if (budget.unknown !== "warn") return blocked("unbounded-provider-cost");
  if (
    !turns.length ||
    turns.some(
      (turn) => !turn.prompt.trim() || Buffer.byteLength(turn.prompt) > 524288,
    )
  )
    return blocked("invalid-turn", 2);
}

/** Labels the anchors must cover before a mode counts as calibrated. */
export const labels: Record<Mode, readonly Verdict[]> = {
  single: ["met", "violated", "unclear"],
  compare: ["better", "worse", "tie"],
};

/** Finds problems before any session starts. Reasons never contain content. */
export function checkReview(input: ReviewInput): Blocked | undefined {
  const { mode, rubric, reviewer, anchors, limits, items, budgets } = input;
  const no = (reason: string, code: 2 | 4 = 2): Blocked => ({ code, reason });
  if (!Object.hasOwn(labels, mode)) return no("invalid-mode");

  const tasks: Task[] = [...anchors, ...items];
  const excerpts = tasks.flatMap(parts);
  const released = [rubric, ...excerpts];
  if (released.some((r) => r.sanitized !== true || r.shareable !== true))
    return no("text-not-released", 4);
  if (
    released.some((r) => !readable(r.text, MAX_TEXT)) ||
    excerpts.some(
      ({ source, firstLine = 1 }) =>
        typeof source !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(source) ||
        /[\t\r\n]/.test(source) ||
        !Number.isSafeInteger(firstLine) ||
        firstLine < 1,
    )
  )
    return no("invalid-excerpt");
  if (
    tasks.some(
      ({ text, reference }) =>
        (mode === "compare") !== !!reference ||
        text.source === reference?.source,
    )
  )
    return no("invalid-pairing");
  if (new Set(tasks.map((t) => t.id)).size !== tasks.length)
    return no("duplicate-id");

  const own = provider(reviewer);
  const creators = items.flatMap(({ text, reference }) =>
    reference ? [text.creator, reference.creator] : [text.creator],
  );
  if (
    !own ||
    creators.some(
      (c) =>
        !provider(c) ||
        provider(c) === own ||
        !c.model?.trim() ||
        c.model === reviewer.model,
    )
  )
    return no("reviewer-not-independent");

  const { minPerLabel, maxFalseAlarms, maxMissed, maxAbstained } = limits;
  if (
    !Number.isSafeInteger(minPerLabel) ||
    minPerLabel < 1 ||
    [maxFalseAlarms, maxMissed, maxAbstained].some(
      (n) => !(Number.isFinite(n) && n >= 0 && n < 1),
    )
  )
    return no("invalid-limits");
  if (
    anchors.some(
      (a) =>
        a.humanChecked !== true ||
        !a.why?.trim() ||
        !labels[mode].includes(a.expected),
    )
  )
    return no("invalid-anchor");
  // Both orders are read anyway, so a mirrored pair adds no new anchor.
  const distinct = new Set(
    anchors.map((a) =>
      JSON.stringify(
        parts(a)
          .map((e) => e.text)
          .sort(),
      ),
    ),
  );
  if (distinct.size !== anchors.length) return no("duplicate-anchor");
  if (
    items.some((t) =>
      distinct.has(
        JSON.stringify(
          parts(t)
            .map((e) => e.text)
            .sort(),
        ),
      ),
    )
  )
    return no("item-is-anchor");
  if (
    input.uncalibratedProbe !== undefined &&
    (input.uncalibratedProbe !== true || anchors.length || !items.length)
  )
    return no("invalid-probe");
  if (
    !input.uncalibratedProbe &&
    labels[mode].some(
      (label) =>
        anchors.filter((a) => a.expected === label).length < minPerLabel,
    )
  )
    return no("too-few-anchors");

  for (const { sessions, tokens, secondsPerSession, unknown } of [
    budgets.calibration,
    budgets.review,
  ]) {
    if (
      secondsPerSession > 3600 ||
      ![sessions, tokens, secondsPerSession].every(
        (n) => Number.isSafeInteger(n) && n > 0,
      )
    )
      return no("invalid-budget");
    if (unknown !== "warn") return no("unbounded-provider-cost", 4);
  }
  if (budgets.review.sessions < items.length * 2)
    return no("review-budget-too-small", 4);
  if (budgets.calibration.sessions < anchors.length * 2)
    return no("calibration-budget-too-small", 4);
}

function parts({ text, reference }: Task) {
  return reference ? [text, reference] : [text];
}
/** Rejects control characters and separators that would hide a line break. */
export function readable(text: string, max: number): boolean {
  return (
    typeof text === "string" &&
    !!text.trim() &&
    text.length <= max &&
    !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f\x85\u2028\u2029]/.test(text)
  );
}

function provider(profile?: Authored["creator"]): string | undefined {
  return /^(claude-agent|codex)-acp(?:@|$)/.exec(profile?.adapter ?? "")?.[1];
}

// ACP distinguishes a model's refusal from cancellation or a provider limit.
export function completedTurn(reason: string) {
  return reason === "end_turn" || reason === "refusal";
}
