import { isDeepStrictEqual } from "node:util";
import { context } from "../core/planner.ts";
import { request as plannedRequest } from "../core/run.ts";
import type {
  LiveExecutor,
  LiveObservation,
  LiveRequest,
  Plan,
  Profile,
} from "../core/types.ts";

const SLUG = /^(?=.{1,64}$)[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9._-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const RECORD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const FILE_HASH = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const TRUST = ["approved", "main", "scheduled"] as const;
const BOUNDARIES = ["files", "processes", "network", "findings"] as const;
const PROFILE_FIELDS = [
  "id",
  "adapter",
  "model",
  "effort",
  "isolation",
] as const;
const CELL_FIELDS = [
  "id",
  "source",
  "commit",
  "platform",
  "trust",
  "image",
] as const;

/** Trust levels that may run live. Unreviewed pull requests are limited to structure checks. */
export type ProtectedTrust = (typeof TRUST)[number];

/**
 * Areas that need proof of enforcement before a session starts. `network` includes logins and model access,
 * `findings` the limited collection and export of results.
 */
export type ProtectedBoundary = (typeof BOUNDARIES)[number];

/** One live cell of the CI matrix, as assigned by the protected coordinator. */
export interface ProtectedCell {
  /** Unique cell ID in the matrix. */
  id: string;
  /** Repository as `owner/name`. */
  source: string;
  /** Exact lowercase 40-character Git SHA. */
  commit: string;
  /** Complete approved profile. Only `hosted-vm` and `ephemeral-vm` are accepted. */
  profile: Profile;
  /** The trusted job's platform and runtime lane. */
  platform: string;
  trust: ProtectedTrust;
  /** Digest of the runner image as `sha256:<64 lowercase hex digits>`. */
  image: string;
}

/** Slots and cost held by the coordinator for the whole plan before the first session starts. */
export interface ProtectedReservation {
  /** Reservation record. It must fund one executor only, including across parallel jobs. */
  id: string;
  /** Equal to `plan.sessions`. Both arms of every pair are included. */
  sessions: number;
  /** Equal to `plan.budget.tokens`. */
  tokens: number;
  /** Equal to `plan.budget.secondsPerSession` and enforced on the machine itself. */
  secondsPerSession: number;
  /**
   * True only if the provider boundary stops a running turn at the token limit. Required when the plan's budget
   * sets `unknown: "stop"`.
   */
  hardTokenLimit: boolean;
}

/**
 * Approval for one plan in one cell. The coordinator must obtain and authenticate this record independently of the
 * evaluated repository, its configuration and any uploaded artifact.
 */
export interface ProtectedGrant {
  id: string;
  /** The approved cell. Every field must equal the expected cell. */
  cell: ProtectedCell;
  /** Approved case IDs and their plan fingerprints. Lists exactly the cases with planned sessions. */
  cases: Record<string, string>;
  /** End of validity as a UTC timestamp, for example `2030-01-31T12:00:00Z`. */
  expiresAt: string;
  reservation: ProtectedReservation;
  /** Digest (`sha256:<hex>`) of the enforcement evidence that the coordinator verified for each area. */
  boundaries: Record<ProtectedBoundary, string>;
}

/** The three independent records that must agree before anything is dispatched. */
export interface ProtectedBinding {
  expected: ProtectedCell;
  /** The original object returned by `plan()`. Pass the same object to `run()`. */
  plan: Plan;
  grant?: ProtectedGrant;
}

/** One approved session handed to the transport. */
export interface ProtectedOrder {
  /** `<grant>/<case>/<attempt>/<condition>`. Unique per grant and suitable as an idempotency key. */
  id: string;
  /** Grant ID. */
  grant: string;
  /** Reservation ID. */
  reservation: string;
  cell: ProtectedCell;
  /** `request.root` is a path on the coordinator. It is meaningless on the machine and must not be exported. */
  request: LiveRequest;
}

/**
 * The transport's own statement about the environment it used. Build it from control plane data. Never copy it from
 * the session's output, from files on the machine or from the order.
 */
export interface ProtectedReceipt {
  /** ID of the order that produced the observation. */
  order: string;
  /** ID of the grant that was checked when the machine was assigned. */
  grant: string;
  /** Actual source, commit, profile, platform, image and trust level of the runner pool. */
  cell: ProtectedCell;
}

export interface ProtectedReturn {
  observation: LiveObservation;
  /** May be absent only if the session never started and the observation is `blocked` without turns. */
  receipt?: ProtectedReceipt;
}

/**
 * Transport supplied by the trusted coordinator. It must
 *
 * - claim the reservation atomically and refuse an order ID it has seen before,
 * - start the approved image in an environment that shares no runner or cache with another trust level,
 * - give every session a fresh workspace and HOME, including both arms of a pair,
 * - copy only `request.inputs` and verify each SHA-256 before the session starts,
 * - enforce `request.budget` on the machine and keep credentials outside the agent process,
 * - stop the session when `signal` aborts and settle only after it has ended.
 *
 * Reject for technical failures. The error is not reported because it could contain private data.
 */
export type ProtectedDispatch = (
  order: ProtectedOrder,
  signal?: AbortSignal,
) => Promise<ProtectedReturn>;

/** Stable reasons for a session blocked with code 4. They contain no input values. */
export type ProtectedRefusal =
  | "cell-invalid"
  | "isolation-unprotected"
  | "plan-not-live"
  | "commit-mismatch"
  | "profile-mismatch"
  | "grant-missing"
  | "grant-mismatch"
  | "cases-mismatch"
  | "reservation-missing"
  | "reservation-mismatch"
  | "token-limit-unenforced"
  | "boundaries-unproven"
  | "grant-window-too-short"
  | "transport-missing"
  | "request-mismatch"
  | "inputs-unbound"
  | "reservation-in-use"
  | "receipt-missing"
  | "receipt-mismatch";

export interface ProtectedExecutorOptions extends ProtectedBinding {
  /** There is no default transport. Without one, every session stays blocked. */
  dispatch?: ProtectedDispatch;
  /** Trusted clock in milliseconds since the Unix epoch. Defaults to `Date.now`. */
  now?: () => number;
}

function matches(pattern: RegExp, value: unknown): boolean {
  return typeof value === "string" && pattern.test(value);
}

function sameProfile(a: Profile | undefined, b: Profile | undefined): boolean {
  return !!a && !!b && PROFILE_FIELDS.every((name) => a[name] === b[name]);
}

function sameCell(a: ProtectedCell | undefined, b: ProtectedCell): boolean {
  return (
    !!a &&
    CELL_FIELDS.every((name) => a[name] === b[name]) &&
    sameProfile(a.profile, b.profile)
  );
}

function validCell(cell: ProtectedCell | undefined): boolean {
  if (!cell?.profile) return false;
  const { profile } = cell;
  return (
    matches(SLUG, cell.id) &&
    matches(REPOSITORY, cell.source) &&
    matches(COMMIT, cell.commit) &&
    matches(SLUG, cell.platform) &&
    matches(DIGEST, cell.image) &&
    TRUST.some((level) => level === cell.trust) &&
    matches(SLUG, profile.id) &&
    PROFILE_FIELDS.every((name) => matches(/\S/, profile[name]))
  );
}

/** An unreadable timestamp or clock yields NaN, which fails the comparison. */
function coversSessions(
  grant: ProtectedGrant,
  now: number,
  sessions: number,
): boolean {
  const end = matches(UTC, grant.expiresAt)
    ? Date.parse(grant.expiresAt)
    : Number.NaN;
  const needed = sessions * grant.reservation.secondsPerSession * 1000;
  return end > now && end - now >= needed;
}

/**
 * Checks whether a plan, its expected cell and a grant agree. Returns the first refusal or `null`.
 *
 * This function is pure. It starts nothing, reserves nothing and reads no clock, file or environment variable. The
 * validity period must cover all planned sessions one after another at their full time limit.
 *
 * `null` means that the records are consistent. It does not prove that the grant is authentic, that the reservation
 * exists, that the boundaries work or that the plan came from a clean checkout. The coordinator must establish all
 * four. `run()` separately rejects a plan that was not created by `plan()` in the same process.
 *
 * @param now Current time in milliseconds since the Unix epoch, from a trusted clock.
 */
export function checkProtectedPlan(
  binding: ProtectedBinding,
  now: number,
): ProtectedRefusal | null {
  const { expected, plan, grant } = binding;
  if (!validCell(expected)) return "cell-invalid";
  const { isolation } = expected.profile;
  if (isolation !== "hosted-vm" && isolation !== "ephemeral-vm")
    return "isolation-unprotected";

  if (plan.live !== true) return "plan-not-live";
  if (plan.commit !== expected.commit) return "commit-mismatch";
  // One profile per cell. The collector applies the same rule to results.
  if (
    plan.profiles.length !== 1 ||
    !sameProfile(plan.profiles[0], expected.profile)
  )
    return "profile-mismatch";

  if (!grant) return "grant-missing";
  if (!matches(RECORD, grant.id) || !sameCell(grant.cell, expected))
    return "grant-mismatch";

  const { cases, reservation, boundaries } = grant;
  const planned = plan.cases.filter((entry) => entry.sessions > 0);
  if (
    !cases ||
    Object.keys(cases).length !== planned.length ||
    planned.some(
      ({ id, fingerprint }) =>
        !Object.hasOwn(cases, id) || cases[id] !== fingerprint,
    )
  )
    return "cases-mismatch";

  if (!reservation || !matches(RECORD, reservation.id))
    return "reservation-missing";
  if (
    reservation.sessions !== plan.sessions ||
    reservation.tokens !== plan.budget.tokens ||
    reservation.secondsPerSession !== plan.budget.secondsPerSession
  )
    return "reservation-mismatch";
  if (plan.budget.unknown === "stop" && reservation.hardTokenLimit !== true)
    return "token-limit-unenforced";

  if (
    !boundaries ||
    BOUNDARIES.some((area) => !matches(DIGEST, boundaries[area]))
  )
    return "boundaries-unproven";
  return coversSessions(grant, now, plan.sessions)
    ? null
    : "grant-window-too-short";
}

function isProjectPath(path: unknown): boolean {
  return (
    typeof path === "string" &&
    !/[\\\0]|^[A-Za-z]:/.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
  );
}

/** A request must be one of the sessions counted in the approved plan. */
function checkRequest(
  request: LiveRequest,
  plan: Plan,
  profile: Profile,
): ProtectedRefusal | null {
  const planned = plan.cases.find((entry) => entry.id === request.id);
  if (!planned || planned.kind !== request.kind || planned.sessions < 1)
    return "request-mismatch";
  const pair = planned.kind === "effectiveness";
  const attempts = pair ? planned.sessions / 2 : planned.sessions;
  const { attempt, condition, budget, inputs } = request;
  if (
    request.root !== plan.root ||
    !sameProfile(request.profile, profile) ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1 ||
    attempt > attempts ||
    !(condition === "skill" || (pair && condition === "vanilla")) ||
    request.turns.length * planned.sessions !== planned.turns ||
    // A run policy may lower the planned limits but never raise them.
    !(budget.tokens <= plan.budget.tokens) ||
    !(budget.secondsPerSession <= plan.budget.secondsPerSession)
  )
    return "request-mismatch";
  if (
    !inputs ||
    (condition === "skill" && !inputs.length) ||
    inputs.some(
      ({ path, sha256 }) => !isProjectPath(path) || !matches(FILE_HASH, sha256),
    )
  )
    return "inputs-unbound";
  return null;
}

function blocked(code: 4, reason: ProtectedRefusal): LiveObservation;
function blocked(
  code: 2,
  reason: "dispatch-failed" | "observation-missing",
): LiveObservation;
function blocked(code: 2 | 4, reason: string): LiveObservation {
  return { turns: [], blocked: { code, reason } };
}

/**
 * Connects `run()` to an isolated live environment operated by a protected coordinator.
 *
 * Call this only from trusted coordinator code. Never derive the options from project configuration, pull request
 * content or downloaded artifacts. The executor has no transport, login, network access or Git access of its own and
 * never falls back to a local session. It does not provision machines, approve commits or reserve funds.
 *
 * The original frozen plan, copied cell and copied grant are checked on creation. Each session is then checked against the plan
 * and the remaining validity period. The executor dispatches one session at a time and each planned session at most
 * once, even after a failure. This protection ends with the process. The transport must prevent reuse of a grant by
 * another executor or job.
 *
 * Outcomes:
 *
 * - Missing or inconsistent approval, reservation, transport or receipt blocks the session with code 4 and a
 *   {@link ProtectedRefusal}.
 * - A rejected dispatch or a missing observation blocks it with code 2.
 * - An aborted signal rejects with its original reason. The executor waits for the transport to settle first, so a
 *   session that is still shutting down never overlaps with the next one.
 * - A confirmed observation is returned as the same object, including a `blocked` state set by the transport.
 *
 * If the receipt is missing or differs, the observation is withheld and its usage stays unknown, because it cannot be
 * assigned to this session. The receipt is only compared with the expected cell. None of its values are adopted.
 */
export function createProtectedExecutor(
  options: ProtectedExecutorOptions,
): LiveExecutor {
  const { dispatch, now = Date.now } = options;
  const expected = structuredClone(options.expected);
  const plan = options.plan;
  const { selections, environment } = context(plan);
  const grant = structuredClone(options.grant);
  const refusal =
    checkProtectedPlan({ expected, plan, grant }, now()) ??
    (environment?.image !== expected.image ? "grant-mismatch" : null);
  const dispatched = new Set<string>();
  let active = false;

  return async (request, signal) => {
    signal?.throwIfAborted();
    if (refusal) return blocked(4, refusal);
    if (!grant) return blocked(4, "grant-missing");
    if (typeof dispatch !== "function") return blocked(4, "transport-missing");
    const mismatch = checkRequest(request, plan, expected.profile);
    if (mismatch) return blocked(4, mismatch);
    const selected = selections.get(request.id);
    if (!selected || selected.kind === "structure")
      return blocked(4, "request-mismatch");
    const approved = plannedRequest(
      plan,
      selected,
      expected.profile,
      request.attempt,
      request.condition,
    );
    if (
      !isDeepStrictEqual({ ...request, budget: approved.budget }, approved) ||
      request.budget.unknown !== plan.budget.unknown ||
      !Number.isSafeInteger(request.budget.sessions) ||
      request.budget.sessions < 1 ||
      request.budget.sessions > plan.budget.sessions ||
      !Number.isSafeInteger(request.budget.tokens) ||
      request.budget.tokens < 1 ||
      !Number.isSafeInteger(request.budget.secondsPerSession) ||
      request.budget.secondsPerSession < 1
    )
      return blocked(4, "request-mismatch");
    if (!coversSessions(grant, now(), 1))
      return blocked(4, "grant-window-too-short");

    const id = [grant.id, request.id, request.attempt, request.condition].join(
      "/",
    );
    // No await between this check and the claim.
    if (active || dispatched.has(id)) return blocked(4, "reservation-in-use");
    dispatched.add(id);
    active = true;

    let returned: ProtectedReturn;
    try {
      returned = await dispatch(
        {
          id,
          grant: grant.id,
          reservation: grant.reservation.id,
          cell: structuredClone(expected),
          request: structuredClone(request),
        },
        signal,
      );
    } catch {
      signal?.throwIfAborted();
      return blocked(2, "dispatch-failed");
    } finally {
      active = false;
    }

    const observation = returned?.observation;
    if (!Array.isArray(observation?.turns)) {
      signal?.throwIfAborted();
      return blocked(2, "observation-missing");
    }
    // A session that never started has no environment to confirm and claims no evidence.
    if (observation.blocked && !observation.turns.length) return observation;
    const { receipt } = returned;
    if (
      receipt?.order === id &&
      receipt.grant === grant.id &&
      sameCell(receipt.cell, expected)
    )
      return observation;
    signal?.throwIfAborted();
    return blocked(4, receipt ? "receipt-mismatch" : "receipt-missing");
  };
}
