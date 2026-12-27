import type { ResultRow } from "./types.ts";

type Signal = "native" | "content";
type Verdict = "pass" | "fail" | "unknown";

export interface ActivationSummary {
  /** The recorded discovery expectation, which can also require no access. */
  discovery: Verdict | "not-applicable";
  access: Signal | "both" | "unknown" | "not-applicable";
  /** A recorded model turn, not proof of running code or following instructions. */
  execution: "observed" | "unknown" | "not-applicable";
  /** Individual check results by turn, excluding discovery, access and reviews. */
  rules: Record<Verdict, number>;
}

const live = (r: ResultRow) => r.kind !== "structure" && r.basis !== "structure" && r.source !== "plan";
const vanilla = (r: ResultRow) => r.kind === "effectiveness" && r.check.startsWith("vanilla-");
const digest = /^[a-f0-9]{64}$/;

// Bind identifiers on the same row. Never fill gaps from a neighbouring rule or from prose.
function binding(row: ResultRow) {
  const { turn, evidence } = row;
  if (
    !live(row) ||
    !row.profile ||
    !turn ||
    (row.kind !== "conversation" && turn !== 1) ||
    row.supersededBy !== null ||
    row.status === "blocked" ||
    row.status === "skipped" ||
    row.basis === "human" ||
    (row.kind === "effectiveness" && (turn !== 1 || !/^(skill|vanilla)-.+/.test(row.check)))
  )
    return;
  const tags = (prefix: string) =>
    evidence.filter((e) => e.startsWith(prefix)).map((e) => e.slice(prefix.length));
  const one = (prefix: string) => {
    const values = tags(prefix);
    return values.length === 1 && digest.test(values[0]) ? values[0] : undefined;
  };
  const session = one("session-"),
    profile = one("profile-"),
    skill = one("skill-");
  const turns = tags("turn-");
  // A workspace rule may carry the history of the same session through this turn.
  if (
    !session ||
    !profile ||
    !turns.includes(String(turn)) ||
    turns.some((t) => !/^[1-9][0-9]*$/.test(t) || Number(t) > turn) ||
    !one("before-") ||
    !one("after-")
  )
    return;

  const signals = tags("access-");
  if (vanilla(row)) {
    if (signals.length || tags("skill-").length) return;
  } else if (!skill) return;

  const [signal] = signals;
  // A combined workspace history cannot attribute access to a particular turn.
  const access: Signal | undefined =
    turns.length === 1 &&
    signals.length === 1 &&
    !tags("declaration-").length &&
    (signal === "native" || signal === "content")
      ? signal
      : undefined;
  return { session, profile, skill, access };
}

export function confirmedAccess(row: ResultRow): boolean {
  return binding(row)?.access !== undefined;
}

/** The recorded comparison arm has no visible skill or access marker. */
export function observedVanilla(row: ResultRow): boolean {
  return vanilla(row) && !!binding(row);
}

/** Summarize one attempt and arm from a trusted v1 result. Does not change the gate. */
export function activationSummary(rows: readonly ResultRow[]): ActivationSummary {
  const summary: ActivationSummary = {
    discovery: "not-applicable",
    access: "not-applicable",
    execution: "not-applicable",
    rules: { pass: 0, fail: 0, unknown: 0 },
  };
  const items = rows.filter(live);
  if (!items.length) return summary;
  summary.execution = summary.access = "unknown";
  const first = items[0];
  const discovery = items.some((r) => r.kind === "discovery");
  if (discovery) summary.discovery = "unknown";
  const parsed = items.map((row) => ({ row, observed: binding(row) }));
  const keys = new Set(
    parsed.flatMap(({ observed: b }) => (b ? [[b.session, b.profile, b.skill].join("/")] : [])),
  );
  const consistent =
    keys.size === 1 &&
    items.every(
      (r) =>
        r.id === first.id &&
        r.kind === first.kind &&
        r.profile === first.profile &&
        r.attempt === first.attempt &&
        r.origin.runId === first.origin.runId &&
        r.source === first.source &&
        vanilla(r) === vanilla(first),
    );
  const signals = new Set<Signal>();
  for (const { row, observed } of parsed) {
    if (!discovery && row.turn !== null && (row.basis === "observation" || row.basis === "policy")) {
      if (consistent && observed && (row.status === "pass" || row.status === "fail"))
        summary.rules[row.status]++;
      else summary.rules.unknown++;
    }
    if (!consistent || !observed) continue;
    summary.execution = "observed";
    if (vanilla(row)) summary.access = "not-applicable";
    const access = observed.access;
    if (!access) continue;
    signals.add(access);
    summary.access = signals.size > 1 ? "both" : access;
    if (
      discovery &&
      items.length === 1 &&
      row.check === "access" &&
      row.basis === "protocol" &&
      (row.status === "pass" || row.status === "fail")
    )
      summary.discovery = row.status;
  }
  return summary;
}
