import { randomUUID } from "node:crypto";
import { SerialBudget, allocateRunBudget, type BudgetReservation } from "./budget.ts";
import { enroll } from "./study.ts";
import { pairedDelta, pairOutcome, type PairOutcome } from "./effect.ts";
import { gate } from "./gate.ts";
import { context, frozen, limits } from "./planner.ts";
import { activeRules, evidenceIds, judge } from "./rules.ts";
import type {
  Case,
  LiveObservation,
  LiveRequest,
  Plan,
  Profile,
  Result,
  ResultRow,
  Run,
  RunEvent,
  RunOptions,
  Snapshot,
  TurnObservation,
} from "./types.ts";

type Finding = Pick<ResultRow, "status" | "basis" | "reason" | "evidence">;
type LiveCase = Exclude<Case, { kind: "structure" }>;
type Condition = LiveRequest["condition"];

function blocked(code: 2 | 4, reason: string): Finding {
  return { status: "blocked", basis: code === 4 ? "policy" : "protocol", reason, evidence: [] };
}

function countTokens(value: number | null | undefined) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function request(
  plan: Plan,
  test: LiveCase,
  profile: Profile,
  attempt: number,
  condition: Condition,
): LiveRequest {
  const { suite, selections } = context(plan);
  const subject = test.kind === "effectiveness" ? selections.get(test.subject)! : test;
  const steps = activeRules(subject);
  return {
    root: plan.root,
    id: test.id,
    kind: test.kind,
    profile: { ...profile },
    attempt,
    condition,
    skill: test.skill,
    inputs: (condition === "vanilla" ? suite.sharedInputs[test.id] : suite.inputs[test.id]).map((path) => ({
      path,
      sha256: suite.files[path],
    })),
    turns: steps.map((step) => ({
      prompt: step.prompt,
      files: [...new Set(step.rules.flatMap((r) => (r.check.op === "file.eq" ? [r.check.path] : [])))],
    })),
    budget: { ...plan.budget },
  };
}

function assess(test: LiveCase, subject: Case, observed: LiveObservation, condition: Condition) {
  const findings: { turn: number; key: string; mandatory: boolean; verdict: Finding }[] = [];
  const timeline = activeRules(subject);
  const history: TurnObservation[] = [];
  let broken = false;
  // No positional fallback: unknown, duplicate or reordered turns must not be joined.
  const invalid = observed.turns.length > timeline.length || observed.turns.some((t, i) => t.turn !== i + 1);
  timeline.forEach((step, i) => {
    const seen = observed.turns[i];
    if (invalid || !seen) broken = true;
    if (seen) history.push(seen);
    for (const rule of step.rules) {
      if (test.kind === "effectiveness" && rule.key !== test.metric) continue;
      let verdict: Finding;
      if (broken)
        verdict = blocked(
          observed.blocked?.code ?? 2,
          invalid ? "Unassignable turn sequence" : "Session did not complete this turn",
        );
      else verdict = judge(rule, history, step.from.get(rule.key)!);
      findings.push({
        turn: i + 1,
        key: test.kind === "effectiveness" ? condition + "-" + rule.key : rule.key,
        mandatory: rule.required !== false && rule.check.op !== "review",
        verdict,
      });
    }
  });
  return findings;
}

const completed = new WeakMap<Result, Plan>();
export function snapshot(plan: Plan, result: Result): Snapshot {
  const { suite, reusable } = context(plan);
  if (!reusable || !plan.live || result.exit !== 0 || completed.get(result) !== plan)
    throw new Error("Snapshot requires a completed successful live run with a pinned environment");
  return frozen({
    version: 1 as const,
    result,
    dependencies: structuredClone(suite.dependencies),
    fingerprints: Object.fromEntries(
      plan.cases.filter((c) => !suite.dynamic.includes(c.id)).map((c) => [c.id, c.fingerprint]),
    ),
  });
}

/** A run emits only public evidence records. There is no event or answer replay. */
export async function run(plan: Plan, options: RunOptions = {}): Promise<Run> {
  const { suite, policy, selections, reused, previous, rework, markers } = context(plan);
  const id = randomUUID();
  const events: RunEvent[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  function send(event: Pick<RunEvent, "type" | "row" | "exit" | "usage">) {
    const seq = events.length + 1;
    events.push(frozen({ runId: id, seq, eventId: id + "-" + seq, ...event }));
    wake?.();
  }
  async function* stream() {
    let n = 0;
    while (!closed || n < events.length) {
      if (n < events.length) yield events[n++];
      else
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
    }
  }
  const result: Result = {
    version: 1,
    runId: id,
    previousRun: previous ?? null,
    base: plan.base,
    commit: plan.commit,
    profiles: plan.profiles.map(({ isolation: _, ...p }) => p),
    rework: structuredClone(rework),
    rows: [],
    exit: 0,
  };
  if (options.study) enroll(options.study, plan, result);
  function add(row: ResultRow) {
    result.rows.push(row);
    send({ type: "row", row });
  }
  const origin = () => ({ runId: id, recordedAt: new Date().toISOString() });
  const budget = limits(plan.budget, options.policy);
  let coordinatorFailed = false;
  const shared = options.coordinator;
  function access<T>(operation: () => T, fallback: T): T {
    if (coordinatorFailed) return fallback;
    try {
      return operation();
    } catch {
      coordinatorFailed = true;
      return fallback;
    }
  }
  if (shared && plan.live) {
    const cap = access(() => shared.maxSecondsPerSession, undefined);
    if (cap !== undefined)
      budget.secondsPerSession = limits(budget, { maxSecondsPerSession: cap }).secondsPerSession;
  }
  const ledger = new SerialBudget(budget);
  const permitted = policy.allowLive !== false && options.policy?.allowLive !== false;

  function hold(count: number, paired = false) {
    return access(() => allocateRunBudget(ledger, shared, count, paired), undefined);
  }
  async function execute(
    test: LiveCase,
    profile: Profile,
    attempt: number,
    condition: Condition,
    reservation: BudgetReservation,
  ) {
    const subject = test.kind === "effectiveness" ? selections.get(test.subject)! : test;
    const base = {
      id: test.id,
      kind: test.kind,
      profile: profile.id,
      attempt,
      required: test.required !== false && test.kind !== "effectiveness",
      supersededBy: null,
      source: "fresh" as const,
    };
    const payload = request(plan, test, profile, attempt, condition);
    if (!access(() => reservation.funded, false) || options.signal?.aborted || coordinatorFailed) {
      add({
        ...base,
        origin: origin(),
        turn: null,
        check: condition + "-session",
        tokens: null,
        ...blocked(
          coordinatorFailed || options.signal?.aborted ? 2 : 4,
          coordinatorFailed
            ? "Budget coordination failed"
            : options.signal?.aborted
              ? "Run cancelled"
              : "Token budget exhausted",
        ),
      });
      return "blocked";
    }
    payload.budget = { ...budget, tokens: reservation.tokensPerSession };
    const timer = AbortSignal.timeout(Math.min(2147483647, budget.secondsPerSession * 1000));
    const signal = options.signal ? AbortSignal.any([options.signal, timer]) : timer;
    let observed: LiveObservation;
    try {
      signal.throwIfAborted();
      observed = await options.executor!(payload, signal);
    } catch {
      observed = { turns: [], blocked: { code: 2, reason: "Session execution failed" } };
    }
    const tokenCount = countTokens(observed.tokens);
    const minimum = tokenCount === null ? (countTokens(observed.knownTokens) ?? undefined) : undefined;
    access(() => reservation.charge(tokenCount, minimum), undefined);
    if (coordinatorFailed) {
      // Preserve observations from an already billed session, then stop.
      add({
        ...base,
        origin: origin(),
        turn: null,
        check: condition + "-accounting",
        tokens: null,
        ...blocked(2, "Budget accounting failed"),
      });
    }
    if (
      !Array.isArray(observed.turns) ||
      observed.turns.some((t, i) => !t || t.turn !== i + 1) ||
      observed.turns.length > payload.turns.length
    ) {
      add({
        ...base,
        origin: origin(),
        turn: null,
        check: condition + "-session",
        tokens: tokenCount,
        ...blocked(2, "Unassignable turn sequence"),
      });
      return "blocked";
    }
    for (const turn of observed.turns)
      if (turn.usage || turn.elapsedMs !== undefined) {
        const usage = turn.usage;
        const usd = usage?.usd;
        send({
          type: "usage",
          usage: {
            id: test.id,
            profile: profile.id,
            attempt,
            condition,
            turn: turn.turn,
            evidence: evidenceIds(turn.evidence),
            elapsedMs:
              typeof turn.elapsedMs === "number" && turn.elapsedMs >= 0
                ? countTokens(Math.round(turn.elapsedMs))
                : null,
            total: countTokens(usage?.total),
            input: countTokens(usage?.input),
            output: countTokens(usage?.output),
            cacheRead: countTokens(usage?.cacheRead),
            cacheWrite: countTokens(usage?.cacheWrite),
            reasoning: countTokens(usage?.reasoning),
            usd: typeof usd === "number" && Number.isFinite(usd) && usd >= 0 ? usd : null,
          },
        });
      }
    if (
      condition === "vanilla" &&
      observed.turns.some(
        (turn) =>
          turn.access?.length || (markers[test.id] ?? []).some((marker) => turn.answer?.includes(marker)),
      )
    ) {
      add({
        ...base,
        origin: origin(),
        turn: null,
        check: "vanilla-integrity",
        tokens: tokenCount,
        ...blocked(4, "Comparison arm contaminated"),
      });
      return "blocked";
    }
    if (signal.aborted || observed.blocked) {
      const code = signal.aborted ? 2 : (observed.blocked?.code ?? 2);
      const reason = signal.aborted
        ? "Session cancelled or timed out"
        : code === 4
          ? "Execution policy blocked this session"
          : "Session interrupted or binding unavailable";
      const detail = observed.blocked?.reason;
      const label =
        typeof detail === "string" && /^[a-z][a-z0-9-]{0,62}$/.test(detail) ? " (" + detail + ")" : "";
      add({
        ...base,
        origin: origin(),
        turn: null,
        check: condition + "-session",
        tokens: tokenCount,
        ...blocked(code, reason + label),
      });
      if (signal.aborted && !observed.blocked) return "blocked";
    }
    const findings = assess(test, subject, observed, condition);
    for (const [index, f] of findings.entries()) {
      add({
        ...base,
        origin: origin(),
        turn: f.turn,
        check: f.key,
        required: base.required && f.mandatory,
        tokens: index === 0 && !observed.blocked && !signal.aborted ? tokenCount : null,
        ...f.verdict,
      });
    }
    if (observed.blocked || signal.aborted || coordinatorFailed) return "blocked";
    return findings[0]?.verdict.status;
  }

  async function work() {
    send({ type: "start" });
    const mandatory = plan.cases.filter((c) => c.required).reduce((n, c) => n + c.sessions, 0);
    const structuralBlock = suite.findings.some((f) => selections.get(f.id)?.required !== false);
    const shouldReserve = mandatory > 0 && !structuralBlock && permitted && !options.signal?.aborted;
    const requiredGroup = shouldReserve && options.executor ? hold(mandatory) : undefined;
    const funded =
      !shouldReserve ||
      (options.executor
        ? !!requiredGroup
        : ledger.canReserve(mandatory) && (!shared || access(() => shared.canReserve(mandatory), false)));
    const ordered = plan.cases.toSorted((a, b) => Number(b.required) - Number(a.required));
    for (const entry of ordered) {
      const test = selections.get(entry.id)!;
      const defaults = {
        id: test.id,
        kind: test.kind,
        profile: null,
        turn: null,
        attempt: 1,
        required: entry.required,
        origin: origin(),
        supersededBy: null,
        tokens: null,
        evidence: [],
      };
      const defects = suite.findings.filter((f) => f.id === test.id);
      if (test.kind === "structure" || defects.length) {
        if (defects.length) {
          defects.forEach((finding, i) =>
            add({
              ...defaults,
              kind: "structure",
              required: test.required !== false,
              check: "structure-" + (i + 1),
              status: "fail",
              source: "fresh",
              basis: "structure",
              reason: finding.reason,
              evidence: [finding.path],
            }),
          );
        } else if (test.kind === "structure")
          add({
            ...defaults,
            check: "structure",
            status: "pass",
            source: "fresh",
            basis: "structure",
            reason: "All required files are present",
            evidence: [...new Set(test.require)],
          });
        continue;
      }
      const cached = reused.get(test.id);
      if (cached) {
        if (!permitted || (options.policy && JSON.stringify(options.policy) !== JSON.stringify(policy))) {
          add({
            ...defaults,
            check: "reuse",
            source: "plan",
            ...blocked(4, "Run policy differs from the planned reuse policy"),
          });
        } else cached.forEach(add);
        continue;
      }
      if (!plan.live || !entry.selected || structuralBlock) {
        add({
          ...defaults,
          check: "selection",
          status: "skipped",
          source: "plan",
          basis: "policy",
          reason: !entry.selected
            ? entry.reason
            : structuralBlock
              ? "Structure check failed"
              : "Live execution not requested",
        });
        continue;
      }
      for (const profile of plan.profiles) {
        const pair = test.kind === "effectiveness";
        const outcomes: PairOutcome[] = [];
        const attempts = pair ? test.pairs : test.repeat;
        for (let attempt = 1; attempt <= attempts; attempt++) {
          const width = pair ? 2 : 1;
          let reservation = entry.required ? requiredGroup : undefined;
          let refused: Finding | undefined;
          if (!permitted) refused = blocked(4, "Live execution prohibited by policy");
          else if (options.signal?.aborted) refused = blocked(2, "Run cancelled");
          else {
            if (funded && !entry.required && options.executor) reservation = hold(width, pair);
            if (!funded || !ledger.funded || (options.executor && !reservation))
              refused = blocked(
                4,
                budget.unknown === "stop"
                  ? "No enforceable token price"
                  : shared
                    ? "Reservation refused by budget limits or pricing policy"
                    : "Insufficient session or token budget",
              );
            else if (!options.executor) refused = blocked(2, "No session executor configured");
          }
          if (coordinatorFailed) refused = blocked(2, "Budget coordination failed");
          if (refused) {
            add({
              ...defaults,
              profile: profile.id,
              attempt,
              check: "reservation",
              source: "fresh",
              ...refused,
            });
            if (pair) outcomes.push("incomplete");
            break;
          }
          if (!pair) {
            await execute(test, profile, attempt, "skill", reservation!);
            continue;
          }
          const [a, b]: Condition[] = attempt % 2 ? ["skill", "vanilla"] : ["vanilla", "skill"];
          const first = await execute(test, profile, attempt, a, reservation!);
          const second = await execute(test, profile, attempt, b, reservation!);
          const [skill, vanilla] = a === "skill" ? [first, second] : [second, first];
          outcomes.push(pairOutcome(skill, vanilla));
        }
        if (pair) {
          const summary = pairedDelta(outcomes);
          summary.incomplete += attempts - outcomes.length;
          add({
            ...defaults,
            profile: profile.id,
            check: "comparison",
            status: "unclear",
            source: "fresh",
            basis: "observation",
            reason:
              "One independent task; descriptive only. " +
              JSON.stringify({ margin: test.margin, ...summary }),
          });
        }
      }
    }
    const groups = Map.groupBy(
      result.rows.filter((r) => r.turn !== null && r.kind !== "effectiveness"),
      (r) => JSON.stringify([r.id, r.kind, r.profile, r.turn, r.check]),
    );
    for (const group of groups.values()) {
      if (!group.some((r) => r.status === "pass") || !group.some((r) => r.status === "fail")) continue;
      const row = group.at(-1)!;
      add({
        ...row,
        check: "stability-" + row.check,
        status: "unclear",
        reason: "Inconsistent attempts for " + row.check,
        evidence: [...new Set(group.flatMap((r) => r.evidence))],
        tokens: null,
        origin: origin(),
      });
    }
    result.exit = gate(result.rows);
    send({ type: "finish", exit: result.exit });
    completed.set(result, plan);
    return frozen(result);
  }
  return {
    events: stream(),
    result: work().finally(() => {
      closed = true;
      wake?.();
    }),
  };
}
