import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  type Stats,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  hold,
  quote,
  settle,
  unbound,
  validateCharge,
  type Balance,
  type BudgetCoordinator,
  type BudgetReservation,
} from "./budget.ts";
import type { Budget } from "./types.ts";

type Entry =
  | { type: "open"; job: string }
  // The record number is the ticket. Limit and share let every reader repeat the decision.
  | { type: "reserve"; job: string; direct: boolean; width: number; limit: number; share: number }
  // Without a ticket, the report counts as usage only. Known is the lower bound for an unknown total.
  | { type: "charge"; job: string; ticket: number | null; tokens: number | null; known: number | null };

/** A reservation with at least one place that has no report yet. */
interface Reservation {
  job: string;
  /** Made by reserve or reserveGroup. The charge method of the class settles only these. */
  direct: boolean;
  share: number;
  open: number;
}

/** Everything here follows from the records. */
interface State {
  id: string;
  budget: Budget;
  balance: Balance;
  /** Listed jobs, and whether each one was claimed. */
  jobs: Map<string, boolean>;
  /** By record number, oldest first. */
  reservations: Map<number, Reservation>;
  /** Number of reports without a total. */
  unknown: number;
  /** The text of every record. Its length is the number of the next free record. */
  records: string[];
}

const VERSION = 2;
const UNAVAILABLE = "Shared budget unavailable";
const RECORD = /^\d{8}\.json$/;

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function validBudget(value: unknown): value is Budget {
  const { sessions, secondsPerSession, tokens, unknown } = fields(value);
  return (
    [sessions, secondsPerSession, tokens].every((n) => Number.isSafeInteger(n) && (n as number) > 0) &&
    (unknown === "stop" || unknown === "warn")
  );
}

function validJobs(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((job) => typeof job === "string" && job !== "") &&
    new Set(value).size === value.length
  );
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isCountOrNull(value: unknown): value is number | null {
  return value === null || isCount(value);
}

/** Writers decide with this rule and readers check every stored reservation against it. */
function offer(state: State, width: number, limit?: number): number | undefined {
  // Same rule as SessionBudget. Without an enforceable token price, "stop" allows no session.
  return state.budget.unknown === "stop" ? undefined : quote(state.balance, width, limit);
}

function oldestDirect(state: State, job: string): number | null {
  for (const [ticket, reservation] of state.reservations)
    if (reservation.direct && reservation.job === job) return ticket;
  return null;
}

function recordPath(directory: string, sequence: number): string {
  return join(directory, String(sequence).padStart(8, "0") + ".json");
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function isPrivate(info: Stats) {
  return process.getuid !== undefined && info.uid === process.getuid() && (info.mode & 0o077) === 0;
}

/** Returns undefined only when the record does not exist. */
function readRecord(directory: string, sequence: number): string | undefined {
  try {
    const fd = openSync(
      recordPath(directory, sequence),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || !isPrivate(info)) throw new Error(UNAVAILABLE);
      return readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

/** Returns false if another process already published this number. */
function publish(directory: string, sequence: number, text: string): boolean {
  const temporary = join(directory, randomUUID() + ".tmp");
  writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
  try {
    // A hard link appears with its full content and never replaces an existing name.
    linkSync(temporary, recordPath(directory, sequence));
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) return false;
    throw error;
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
      // Readers ignore leftover temporary files.
    }
  }
}

function initial(text: string): State {
  const { version, id, sequence, budget, jobs } = fields(JSON.parse(text));
  if (
    version !== VERSION ||
    sequence !== 0 ||
    typeof id !== "string" ||
    id === "" ||
    !validBudget(budget) ||
    !validJobs(jobs)
  )
    throw new Error(UNAVAILABLE);
  return {
    id,
    budget,
    balance: { sessions: budget.sessions, tokens: budget.tokens, known: 0, reserved: 0 },
    jobs: new Map<string, boolean>(jobs.map((job) => [job, false])),
    reservations: new Map<number, Reservation>(),
    unknown: 0,
    records: [text],
  };
}

function applyReservation(state: State, job: string, entry: Record<string, unknown>): void {
  const { direct, width, limit, share } = entry;
  if (
    typeof direct !== "boolean" ||
    !isCount(width) ||
    !isCount(limit) ||
    !isCount(share) ||
    offer(state, width, limit) !== share
  )
    throw new Error(UNAVAILABLE);
  hold(state.balance, width, share);
  state.reservations.set(state.records.length, { job, direct, share, open: width });
}

function applyCharge(state: State, job: string, entry: Record<string, unknown>): void {
  const { ticket, tokens, known } = entry;
  if (!isCountOrNull(ticket) || !isCountOrNull(tokens) || !isCountOrNull(known)) throw new Error(UNAVAILABLE);
  const named = ticket === null ? undefined : state.reservations.get(ticket);
  // An explicit ticket names its own reservation. Any other report must settle the oldest direct one of
  // its job, or none if no direct place is open.
  const expected = named && !named.direct ? ticket : oldestDirect(state, job);
  if (ticket !== expected || (named && named.job !== job)) throw new Error(UNAVAILABLE);
  settle(state.balance, named?.share ?? 0, tokens, known ?? undefined);
  if (tokens === null) state.unknown += 1;
  if (named && ticket !== null) {
    named.open -= 1;
    if (named.open === 0) state.reservations.delete(ticket);
  }
}

/** Books one record. The caller adds its text once the record is known to exist. */
function apply(state: State, text: string): void {
  const { id, sequence, type, job, ...entry } = fields(JSON.parse(text));
  if (id !== state.id || sequence !== state.records.length || typeof job !== "string")
    throw new Error(UNAVAILABLE);
  const claimed = state.jobs.get(job);
  if (type === "open" && claimed === false) state.jobs.set(job, true);
  else if (type === "reserve" && claimed) applyReservation(state, job, entry);
  else if (type === "charge" && claimed) applyCharge(state, job, entry);
  else throw new Error(UNAVAILABLE);
}

function replay(directory: string): State {
  const info = lstatSync(directory);
  if (!info.isDirectory() || !isPrivate(info)) throw new Error(UNAVAILABLE);
  const first = readRecord(directory, 0);
  if (first === undefined) throw new Error(UNAVAILABLE);
  const state = initial(first);
  for (;;) {
    const next = state.records.length;
    let text = readRecord(directory, next);
    if (text === undefined) {
      const later = readdirSync(directory).some(
        (name) => RECORD.test(name) && Number(name.slice(0, 8)) > next,
      );
      if (!later) return state;
      // Numbers are published in order, so this one must exist by now. A second miss is a real gap.
      text = readRecord(directory, next);
      if (text === undefined) throw new Error(UNAVAILABLE);
    }
    apply(state, text);
    state.records.push(text);
  }
}

/**
 * One budget for several local processes of the same user, stored as numbered records that never change.
 * False or undefined means the budget does not cover the request. "Invalid token usage" and "Reservation
 * already settled" record nothing and leave the instance usable. Any other exception from an open instance
 * means coordination failed, and the instance stays closed with all its tickets.
 * See docs/core/shared-budget.md for the limits.
 */
export class SharedSessionBudget implements BudgetCoordinator {
  readonly maxSecondsPerSession: number;
  readonly #directory: string;
  readonly #job: string;
  /** Every record this instance has relied on, starting with the budget and its ID. */
  #seen: readonly string[];
  #closed = false;

  private constructor(directory: string, job: string, state: State) {
    this.maxSecondsPerSession = state.budget.secondsPerSession;
    this.#directory = directory;
    this.#job = job;
    this.#seen = state.records;
  }

  /** Run once, before any job starts. The directory must not exist, its private parent must. */
  static create(directory: string, budget: Budget, jobs: string[]): void {
    if (!validBudget(budget)) throw new Error("Invalid budget");
    if (!validJobs(jobs)) throw new Error("Invalid budget jobs");
    const { sessions, secondsPerSession, tokens, unknown } = budget;
    const record = {
      version: VERSION,
      id: randomUUID(),
      sequence: 0,
      budget: { sessions, secondsPerSession, tokens, unknown },
      jobs,
    };
    let created: string | undefined;
    try {
      const path = resolve(directory);
      mkdirSync(path, { mode: 0o700 });
      created = path;
      if (publish(path, 0, JSON.stringify(record))) return;
    } catch {
      // Reported below. File system errors quote absolute paths.
    }
    if (created !== undefined) {
      try {
        rmdirSync(created);
      } catch {
        // Only an empty directory is removed.
      }
    }
    throw new Error("Shared budget could not be created");
  }

  /** Claims a listed job for good. The claim survives a crash and is never handed out again. */
  static open(directory: string, job: string): SharedSessionBudget {
    let path: string;
    let state: State;
    try {
      path = resolve(directory);
      state = replay(path);
    } catch {
      throw new Error(UNAVAILABLE);
    }
    if (!state.jobs.has(job)) throw new Error("Unknown budget job");
    const budget = new SharedSessionBudget(path, job, state);
    const claimed = budget.#append((current) =>
      current.jobs.get(job) === false ? { type: "open", job } : undefined,
    );
    if (!claimed) throw new Error("Budget job already claimed");
    return budget;
  }

  /**
   * Holds places and tokens for the whole group or nothing. The share is a planning target per session,
   * not a limit on what a running session can use. Places are never returned. Tokens of a place that is
   * never reported stay bound.
   */
  allocate(width: number, maxTokensPerSession = Number.MAX_SAFE_INTEGER): BudgetReservation | undefined {
    const record = this.#hold(width, maxTokensPerSession, false);
    if (!record) return undefined;
    const { sequence: ticket, share } = record;
    const funded = () => {
      const { reservations, balance } = this.#read();
      return reservations.has(ticket) && unbound(balance) >= 0;
    };
    const charge = (tokens: number | null, knownTokens?: number) => {
      const settled = this.#charge(tokens, knownTokens, (state) =>
        state.reservations.has(ticket) ? ticket : undefined,
      );
      if (!settled) throw new Error("Reservation already settled");
    };
    return Object.freeze({
      tokensPerSession: share,
      get funded() {
        return funded();
      },
      charge,
    });
  }

  reserve(width: 1 | 2): boolean {
    // Zero is never affordable, but still reports a damaged log.
    return this.reserveGroup(width === 1 || width === 2 ? width : 0);
  }

  /** Binds the same places and tokens as allocate, but leaves the reports to the charge method below. */
  reserveGroup(width: number): boolean {
    return this.#hold(width, Number.MAX_SAFE_INTEGER, true) !== undefined;
  }

  /** A snapshot. Another process may reserve before the next call. */
  canReserve(width: number): boolean {
    return offer(this.#read(), width) !== undefined;
  }

  /**
   * Settles the oldest direct place of this job, never a ticket. Without such a place, the report counts as
   * usage only. Pass null for an unknown total, with a measured lower bound if there is one. Never estimate.
   */
  charge(tokens: number | null, knownTokens?: number): void {
    this.#charge(tokens, knownTokens, (state) => oldestDirect(state, this.#job));
  }

  get funded(): boolean {
    const { budget, balance } = this.#read();
    return budget.unknown !== "stop" && unbound(balance) > 0;
  }

  get available(): { sessions: number; tokens: number } {
    const { balance } = this.#read();
    return { sessions: balance.sessions, tokens: Math.max(0, unbound(balance)) };
  }

  /** Tokens bound across all jobs, for open places and for the unmeasured part of unknown totals. */
  get reservedTokens(): number {
    return this.#read().balance.reserved;
  }

  /** Missing, unknown and excess usage across all jobs. */
  get residual(): { unreported: number; unknown: number; overrun: number } {
    const { reservations, balance, unknown } = this.#read();
    let unreported = 0;
    for (const { open } of reservations.values()) unreported += open;
    return { unreported, unknown, overrun: Math.max(0, balance.known - balance.tokens) };
  }

  #hold(width: number, limit: number, direct: boolean) {
    const record = this.#append((state) => {
      const share = offer(state, width, limit);
      return share === undefined
        ? undefined
        : { type: "reserve", job: this.#job, direct, width, limit, share };
    });
    return record?.type === "reserve" ? record : undefined;
  }

  /** Returns false if find yields undefined, which means that the place is gone. */
  #charge(
    tokens: number | null,
    knownTokens: number | undefined,
    find: (state: State) => number | null | undefined,
  ): boolean {
    validateCharge(tokens, knownTokens);
    const record = this.#append((state) => {
      const ticket = find(state);
      return ticket === undefined
        ? undefined
        : { type: "charge", job: this.#job, ticket, tokens, known: knownTokens ?? null };
    });
    return record !== undefined;
  }

  #read(): State {
    return this.#guard(() => this.#refresh());
  }

  /** Returns undefined if the decision yields no entry. Decides again whenever another process was faster. */
  #append(decide: (state: State) => Entry | undefined): (Entry & { sequence: number }) | undefined {
    return this.#guard(() => {
      let taken = 0;
      for (;;) {
        const state = this.#refresh();
        const sequence = state.records.length;
        // A number lost to another process must be visible by now, so this loop cannot spin in place.
        if (sequence <= taken) throw new Error(UNAVAILABLE);
        const entry = decide(state);
        if (!entry) return undefined;
        const text = JSON.stringify({ id: state.id, sequence, ...entry });
        // Never publish a record that readers would refuse.
        apply(state, text);
        if (publish(this.#directory, sequence, text)) {
          this.#seen = [...state.records, text];
          return { ...entry, sequence };
        }
        taken = sequence;
      }
    });
  }

  #refresh(): State {
    const state = replay(this.#directory);
    // Records are only ever added. If one is gone or differs, even in a valid way, an open ticket could
    // point to a different reservation.
    if (this.#seen.some((text, sequence) => state.records[sequence] !== text)) throw new Error(UNAVAILABLE);
    this.#seen = state.records;
    return state;
  }

  #guard<T>(work: () => T): T {
    if (!this.#closed) {
      try {
        return work();
      } catch {
        // The original error may quote paths or file content, so it is dropped.
        this.#closed = true;
      }
    }
    throw new Error(UNAVAILABLE);
  }
}
