import type { Budget } from "./types.ts";

/** One atomic group. Charge exactly once for each completed session. */
export interface BudgetReservation {
  readonly tokensPerSession: number;
  readonly funded: boolean;
  charge(tokens: number | null, knownTokens?: number): void;
}

/** Undefined allocation means insufficient permission or funds. Exceptions mean coordination failed. */
export interface BudgetCoordinator {
  readonly available: { sessions: number; tokens: number };
  readonly funded: boolean;
  readonly maxSecondsPerSession?: number;
  canReserve(width: number): boolean;
  allocate(width: number, maxTokensPerSession?: number): BudgetReservation | undefined;
}

export interface Balance {
  sessions: number;
  tokens: number;
  known: number;
  reserved: number;
}
function count(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

export function unbound(b: Balance) {
  return b.tokens - b.known - b.reserved;
}
export function quote(b: Balance, width: number, max = Number.MAX_SAFE_INTEGER): number | undefined {
  if (!count(width) || !width || width > b.sessions || !count(max) || max === 0) return;
  const free = unbound(b);
  if (free < width) return;
  const share = Math.min(max, Math.max(1, Math.floor(free / b.sessions)));
  return share <= Math.floor(free / width) ? share : undefined;
}

export function hold(b: Balance, width: number, share: number) {
  if (quote(b, width, share) !== share) throw new Error("Invalid reservation");
  b.sessions -= width;
  b.reserved += width * share;
}

export function validateCharge(tokens: number | null, knownTokens?: number) {
  if (
    tokens === null
      ? knownTokens !== undefined && !count(knownTokens)
      : !count(tokens) || knownTokens !== undefined
  )
    throw new Error("Invalid token usage");
}

export function settle(b: Balance, share: number, tokens: number | null, knownTokens?: number) {
  validateCharge(tokens, knownTokens);
  if (!count(share) || share > b.reserved) throw new Error("Invalid reservation");
  const actual = tokens ?? knownTokens ?? 0;
  b.known = Math.min(Number.MAX_SAFE_INTEGER, b.known + actual);
  // A lower bound is not a refund. Keep the unmeasured part of the share bound.
  b.reserved -= tokens === null ? Math.min(share, actual) : share;
}

function check(budget: Budget) {
  if (
    !budget ||
    (budget.unknown !== "stop" && budget.unknown !== "warn") ||
    ![budget.sessions, budget.tokens, budget.secondsPerSession].every((n) => count(n) && n > 0)
  )
    throw new Error("Invalid budget");
}

/** Private serial allowance for a single run. Slots here never compete between processes. */
export class SerialBudget {
  readonly maxSecondsPerSession: number;
  #left: number;
  #tokens: number;
  #held = 0;
  #stop: boolean;
  constructor(budget: Budget) {
    check(budget);
    this.maxSecondsPerSession = budget.secondsPerSession;
    this.#left = budget.sessions;
    this.#tokens = budget.tokens;
    this.#stop = budget.unknown === "stop";
  }
  reserve(width: 1 | 2) {
    return (width === 1 || width === 2) && this.reserveGroup(width);
  }
  reserveGroup(width: number, share = 0) {
    if (!this.canReserve(width) || !count(share) || share > Math.floor(this.available.tokens / width))
      return false;
    this.#held += width * share;
    this.#left -= width;
    return true;
  }
  canReserve(width: number) {
    return count(width) && width > 0 && this.#left >= width && this.funded && this.available.tokens >= width;
  }
  get funded() {
    // Already held work can use exactly the covered amount, even with no free balance.
    return !this.#stop && this.#tokens > 0 && this.#tokens >= this.#held;
  }
  get available() {
    return { sessions: this.#left, tokens: Math.max(0, this.#tokens - this.#held) };
  }
  charge(tokens: number | null, knownTokens?: number, heldTokens = 0) {
    validateCharge(tokens, knownTokens);
    if (!count(heldTokens) || heldTokens > this.#held) throw new Error("Invalid reservation");
    this.#held -= heldTokens;
    this.#tokens = Math.max(0, this.#tokens - (tokens ?? Math.max(heldTokens, knownTokens ?? 0)));
  }
}

/** Bind the group's shared allowance before touching any local slots.
 * A local serial run has no competing jobs. Leave the entire remainder
 * available for its next ordinary session, and split pairs evenly. */
export function allocateRunBudget(
  local: SerialBudget,
  shared: BudgetCoordinator | undefined,
  width: number,
  paired = false,
): BudgetReservation | undefined {
  if (!local.canReserve(width)) return;
  const cap = Math.floor(local.available.tokens / width);
  const grant = shared?.allocate(width, cap);
  if (shared && grant === undefined) return;
  const share = grant ? grant.tokensPerSession : paired ? cap : undefined;
  if (
    shared &&
    (!grant ||
      !share ||
      !Number.isSafeInteger(share) ||
      share < 1 ||
      share > cap ||
      typeof grant.funded !== "boolean" ||
      typeof grant.charge !== "function")
  )
    throw new Error("Invalid budget reservation");
  if (!local.reserveGroup(width, share)) throw new Error("Local reservation failed");
  let left = width;
  return Object.freeze({
    get tokensPerSession() {
      return share ?? local.available.tokens;
    },
    get funded() {
      return (
        left > 0 &&
        local.funded &&
        (share !== undefined || local.available.tokens > 0) &&
        (!grant || grant.funded === true)
      );
    },
    charge(tokens: number | null, knownTokens?: number) {
      if (!left) throw new Error("Reservation already settled");
      local.charge(tokens, knownTokens, share);
      left--;
      grant?.charge(tokens, knownTokens);
    },
  });
}

/** Shared within one process. Independent tickets may finish in any order. */
export class SessionBudget implements BudgetCoordinator {
  readonly maxSecondsPerSession: number;
  readonly #stop: boolean;
  readonly #balance: Balance;
  readonly #direct: { ticket: BudgetReservation; left: number }[] = [];
  constructor(budget: Budget) {
    check(budget);
    this.maxSecondsPerSession = budget.secondsPerSession;
    this.#stop = budget.unknown === "stop";
    this.#balance = { sessions: budget.sessions, tokens: budget.tokens, known: 0, reserved: 0 };
  }
  get funded() {
    return !this.#stop && unbound(this.#balance) > 0;
  }
  get available() {
    return { sessions: this.#balance.sessions, tokens: Math.max(0, unbound(this.#balance)) };
  }
  get reservedTokens() {
    return this.#balance.reserved;
  }
  canReserve(width: number) {
    return this.funded && quote(this.#balance, width) !== undefined;
  }
  allocate(width: number, maxTokensPerSession?: number): BudgetReservation | undefined {
    const b = this.#balance;
    const share = quote(b, width, maxTokensPerSession);
    if (this.#stop || share === undefined) return;
    hold(b, width, share);
    let remaining = width;
    return Object.freeze({
      tokensPerSession: share,
      get funded() {
        return remaining > 0 && unbound(b) >= 0;
      },
      charge(tokens: number | null, knownTokens?: number) {
        if (!remaining) throw new Error("Reservation already settled");
        settle(b, share, tokens, knownTokens);
        remaining--;
      },
    });
  }
  reserve(width: 1 | 2) {
    return (width === 1 || width === 2) && this.reserveGroup(width);
  }
  reserveGroup(width: number) {
    const ticket = this.allocate(width);
    if (!ticket) return false;
    this.#direct.push({ ticket, left: width });
    return true;
  }
  charge(tokens: number | null, knownTokens?: number): void {
    const first = this.#direct[0];
    if (!first) {
      settle(this.#balance, 0, tokens, knownTokens);
      return;
    }
    first.ticket.charge(tokens, knownTokens);
    if (--first.left === 0) this.#direct.shift();
  }
}

export interface Usage {
  id: string;
  stream: string;
  mode: "delta" | "cumulative";
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  auxiliary: number;
  dollars?: number;
}

/** Aggregate only non-overlapping counters in a provider-defined stream. */
export function usageTotals(records: readonly Usage[]) {
  const categories = ["input", "output", "cacheRead", "cacheWrite", "auxiliary"] as const;
  const totals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    auxiliary: 0,
    dollars: records.length ? (0 as number | null) : null,
  };
  const last = new Map<string, Usage>();
  const seen = new Map<string, Usage>();
  for (const row of records) {
    if (!row.stream || !row.id || !["cumulative", "delta"].includes(row.mode))
      throw new Error("Invalid usage identity");
    const id = JSON.stringify([row.stream, row.id]);
    const prior = seen.get(id);
    if (prior) {
      if (
        row.mode !== prior.mode ||
        row.dollars !== prior.dollars ||
        categories.some((k) => row[k] !== prior[k])
      )
        throw new Error("Conflicting usage update");
      continue;
    }
    const previous = last.get(row.stream);
    if (previous && previous.mode !== row.mode) throw new Error("Mixed usage modes");
    const base = row.mode === "cumulative" ? previous : undefined;
    for (const k of categories) {
      const delta = row[k] - (base?.[k] ?? 0);
      if (!Number.isSafeInteger(row[k]) || delta < 0 || !Number.isSafeInteger(totals[k] + delta))
        throw new Error("Invalid usage counter");
      totals[k] += delta;
    }
    if (row.dollars === undefined) totals.dollars = null;
    else {
      const change = row.dollars - (base?.dollars ?? 0);
      if (!Number.isFinite(change) || change < 0) throw new Error("Invalid usage cost");
      if (totals.dollars !== null) totals.dollars += change;
    }
    seen.set(id, row);
    last.set(row.stream, row);
  }
  return totals;
}
