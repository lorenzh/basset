import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { activeRules, evidenceIds } from "./rules.ts";
import { checkResult, conform } from "./validate.ts";
import { loadSuite } from "./load.ts";
import type {
  Budget,
  Case,
  Format,
  Plan,
  PlannedCase,
  PlanOptions,
  Policy,
  Profile,
  Result,
  ResultRow,
  Snapshot,
  Suite,
} from "./types.ts";

interface Context {
  environment?: PlanOptions["environment"];
  suite: Suite;
  previous?: string;
  policy: Policy;
  selections: Map<string, Case>;
  reused: Map<string, ResultRow[]>;
  reusable: boolean;
  markers: Record<string, string[]>;
  rework: Result["rework"];
}
const internals = new WeakMap<Plan, Context>();

export function context(plan: Plan): Context {
  const value = internals.get(plan);
  if (!value) throw new Error("Run the original plan returned by plan()");
  return value;
}

export function frozen<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}

function hash(data: unknown): string {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

function git(root: string, ...args: string[]) {
  // Avoid inherited Git directory overrides, pagers and external diff drivers.
  return execFileSync("git", ["--no-pager", "-c", "core.fsmonitor=false", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_LAZY_FETCH: "1",
    },
    maxBuffer: 8 * 1024 * 1024,
  });
}

function outsideGit(root: string) {
  let folder = realpathSync(root);
  for (;;) {
    try {
      // A repository or linked worktree may have an unreadable or broken HEAD.
      // In either case an unavailable comparison must remain conservative.
      lstatSync(join(folder, ".git"));
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }
    const parent = dirname(folder);
    if (folder === parent) return true;
    folder = parent;
  }
}

export function revisions(suite: Pick<Suite, "root" | "files"> & { config: { baseline: string } }, options: PlanOptions) {
  const { root } = suite;
  let commit = "tree-" + hash(suite.files);
  let base: string | null = null;
  let paths = options.changedFiles;
  try {
    commit = git(root, "rev-parse", "--verify", "HEAD^{commit}").trim();
    const ref = options.baseline ?? suite.config.baseline;
    const target = git(root, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
    base = git(root, "merge-base", target, commit).trim();
    if (!paths && options.scope !== "full") {
      const flags = ["--relative", "--no-renames", "--no-ext-diff", "--no-textconv", "--name-only", "-z"];
      // Keep staged and unstaged paths separately, even when they cancel out.
      const tracked = new Set(git(root, "ls-files", "-z", "--cached", "--", ".").split("\0"));
      paths = [
        git(root, "diff", ...flags, base, commit, "--", "."),
        git(root, "diff", ...flags, "--cached", commit, "--", "."),
        git(root, "diff", ...flags, "--", "."),
        git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", "."),
      ].flatMap((s) => s.split("\0").filter(Boolean));
      // Git omits ignored dependencies, so compare the actual input graph as well.
      for (const path of Object.keys(suite.files)) if (!tracked.has(path)) paths.push(path);
    }
  } catch {
    // Only an authenticated caller-supplied snapshot on the identical project
    // tree can establish an empty diff without version control. Reuse still
    // requires every case's own fingerprint, coverage and age checks below.
    if (
      !paths &&
      commit.startsWith("tree-") &&
      options.cache?.result?.commit === commit &&
      options.cache.result.base === null &&
      outsideGit(root)
    )
      paths = [];
  }
  if (paths && paths.some((p) => !p || isAbsolute(p) || p.includes("\0") || p.split(/[\\/]/).includes("..")))
    throw new Error("Changed paths must be relative to the project root");
  return {
    commit,
    base,
    changed: paths && new Set(paths.map((p) => p.replaceAll("\\", "/").replace(/^\.\//, ""))),
  };
}

function positive(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid " + name);
  return value;
}

export function limits(budget: Budget, policy: Policy = {}): Budget {
  function cap(n: number, limit: number | undefined, name: string) {
    return Math.min(positive(n, name), positive(limit ?? n, name));
  }
  return {
    ...budget,
    sessions: cap(budget.sessions, policy.maxSessions, "session budget"),
    secondsPerSession: cap(budget.secondsPerSession, policy.maxSecondsPerSession, "session timeout"),
    tokens: cap(budget.tokens, policy.maxTokens, "token budget"),
  };
}

function filter(ids: string[] | undefined, candidates: { id: string }[], label: string) {
  if (!ids) return;
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !candidates.some((c) => c.id === id))
  )
    throw new Error("Unknown, duplicate or empty " + label + " selection");
  return new Set(ids);
}

function projected(test: Case, profiles: Profile[]) {
  if (test.kind === "structure") return { sessions: 0, turns: 0 };
  const n = test.kind === "effectiveness" ? test.pairs * 2 : test.repeat;
  const sessions = positive(n * profiles.length, "session count");
  return {
    sessions,
    turns: positive(sessions * (test.kind === "conversation" ? test.turns.length : 1), "turn count"),
  };
}

function select(suite: Suite, options: PlanOptions, changed?: Set<string>) {
  const chosen = new Map<string, string>();
  const ids = filter(options.ids, suite.cases, "case");
  const uncertain = changed?.size && !!suite.dynamic.length && !ids;
  // A deleted outside file may have vanished from the current graph. If Git
  // cannot be reconciled with an earlier graph, include every case.
  const unknown =
    changed &&
    !options.changedFiles &&
    !options.cache &&
    [...changed].some((path) => !Object.hasOwn(suite.files, path));
  for (const test of suite.cases) {
    if (test.kind === "structure") chosen.set(test.id, "Complete structure check");
    else if (ids) {
      if (ids.has(test.id)) chosen.set(test.id, "Explicit case");
    } else if (options.scope === "full") chosen.set(test.id, "Full selection");
    else if (!changed) chosen.set(test.id, "Comparison unavailable");
    else if (uncertain) chosen.set(test.id, "Dynamic dependency");
    else if (unknown) chosen.set(test.id, "Incomplete previous dependency graph");
    else {
      const dependencies = new Set([
        suite.configPath,
        ...suite.dependencies[test.id],
        ...(options.cache?.dependencies[test.id] ?? []),
      ]);
      if (
        [...changed].some(
          (p) =>
            dependencies.has(p) ||
            p === test.skill ||
            p.startsWith(test.skill + "/") ||
            test.dependsOn.some((d) => p === d || p.startsWith(d + "/")),
        )
      )
        chosen.set(test.id, "Changed input");
    }
  }
  // Subjects are behavior cases. Explicit --id does not pull in unrelated comparisons.
  for (const test of suite.cases)
    if (test.kind === "effectiveness") {
      if (!ids && chosen.has(test.subject)) chosen.set(test.id, "Changed comparison subject");
      if (chosen.has(test.id) && !chosen.has(test.subject)) chosen.set(test.subject, "Comparison subject");
    }
  return chosen;
}

export function reuseRows(cache: Snapshot, test: Case, profiles: Profile[], days: number) {
  if (test.kind === "effectiveness" || test.kind === "structure") return;
  const candidates = cache.result.rows.filter(
    (r) => r.id === test.id && r.kind === test.kind && r.supersededBy === null,
  );
  const age = Date.now();
  if (
    !candidates.length ||
    cache.result.exit !== 0 ||
    !profiles.every((p) => candidates.some((r) => r.profile === p.id))
  )
    return;
  const steps = activeRules(test);
  const expected = steps.reduce((n, step) => n + step.rules.length, 0) * profiles.length * test.repeat;
  if (!Number.isSafeInteger(expected) || candidates.length !== expected) return;
  const unique = new Set<string>();
  for (const row of candidates) {
    const rule = row.turn && steps[row.turn - 1]?.rules.find((rule) => rule.key === row.check);
    if (
      !rule ||
      rule.check.op === "review" ||
      row.required !== (test.required !== false && rule.required !== false) ||
      row.attempt > test.repeat ||
      row.basis !== (rule.check.op === "access" ? "protocol" : "observation") ||
      evidenceIds(row.evidence).length !== row.evidence.length ||
      (row.source === "fresh" && row.origin.runId !== cache.result.runId)
    )
      return;
    unique.add(JSON.stringify([row.profile, row.attempt, row.turn, row.check]));
    const time = Date.parse(row.origin.recordedAt);
    if (
      !Number.isFinite(time) ||
      time > age ||
      age - time > days * 86_400_000 ||
      row.status !== "pass" ||
      row.source === "plan" ||
      !row.evidence.length ||
      !profiles.some((p) => p.id === row.profile) ||
      row.turn === null
    )
      return;
  }
  if (unique.size !== expected) return;
  return candidates.map((row) => ({ ...row, source: "reused" as const }));
}

function validatePrior(result: Result) {
  const source = { label: "previous", lines: new Map<string, number>(), value: result };
  checkResult(conform<Result>("result", source), source);
}

const formats = new Set<Format>(["console", "html", "json", "junit", "ndjson"]);
export async function plan(input: PlanOptions): Promise<Plan> {
  const options = structuredClone(input);
  const suite = await loadSuite(options.root, options.config);
  const config = suite.config;
  const policy = options.policy ?? {};
  const budget = limits(config.budget, policy);
  if (options.repeat !== undefined) positive(options.repeat, "repeat");
  const scope = options.scope ?? "affected";
  if (scope !== "affected" && scope !== "full") throw new Error("Invalid scope");
  if (options.live !== undefined && typeof options.live !== "boolean") throw new Error("Invalid live option");
  const live = options.live === true;
  const { commit, base, changed } = revisions(suite, options);
  const profileIds = filter(options.profiles, config.profiles, "profile");
  const profiles = config.profiles.filter((p) => !profileIds || profileIds.has(p.id));
  const requiredReporters = [...new Set(policy.requiredReporters ?? [])];
  const reporters = [...new Set([...(options.reporters ?? config.reporters), ...requiredReporters])];
  if (!reporters.length || reporters.some((f) => !formats.has(f)))
    throw new Error("Invalid reporter selection");
  if (options.previous) validatePrior(options.previous);
  if (options.cache) {
    if (options.cache.version !== 1 || !options.cache.fingerprints || !options.cache.dependencies)
      throw new Error("Invalid snapshot");
    validatePrior(options.cache.result);
    for (const entries of Object.values(options.cache.dependencies))
      if (!Array.isArray(entries) || entries.some((p) => typeof p !== "string"))
        throw new Error("Invalid dependency graph");
  }
  const rework = options.rework ?? [];
  const previous = options.previous?.runId ?? options.cache?.result.runId;
  if (rework.length) {
    const original = options.previous ?? options.cache?.result;
    if (!original || rework.some((entry) => entry.sourceRun !== previous))
      throw new Error("Rework requires its source run");
    validatePrior({ ...original, rework });
  }
  const markers = options.privateMarkers ?? {};
  for (const [id, list] of Object.entries(markers)) {
    if (
      !suite.cases.some((test) => test.id === id && test.kind === "effectiveness") ||
      !Array.isArray(list) ||
      list.some((m) => typeof m !== "string" || !m.trim())
    )
      throw new Error("Invalid private comparison marker");
  }
  const chosen = select(suite, options, changed);
  const selections = new Map<string, Case>();
  const reused = new Map<string, ResultRow[]>();
  const environment = options.environment;
  const reusable = [environment?.image, environment?.adapterRuntime, environment?.evaluator].every(
    (s) => typeof s === "string" && s.trim(),
  );

  const warnings: string[] = [];
  if (!changed && scope === "affected" && !options.ids)
    warnings.push("Comparison unavailable. Planning the entire suite.");
  if (options.changedFiles && changed && [...changed].some((p) => !Object.hasOwn(suite.files, p)))
    warnings.push(
      "Some supplied paths are outside the current input graph. Include removed files and both sides of renames, or choose full scope.",
    );
  if (options.cache && !reusable) warnings.push("Unverified runtime identity. Reuse disabled.");
  if (suite.findings.length)
    warnings.push("Structure violations block the affected cases. Required violations block live execution.");
  const cases: PlannedCase[] = suite.cases.map((original) => {
    const test = "repeat" in original && options.repeat ? { ...original, repeat: options.repeat } : original;
    selections.set(test.id, test);
    const files = [...new Set([suite.configPath, ...suite.dependencies[test.id]])].sort();
    const fingerprint = hash([
      1,
      test,
      files.map((p) => [p, suite.files[p]]),
      profiles,
      process.versions.node,
      environment,
      policy,
      budget,
      options.repeat ?? null,
      markers[test.id] ?? null,
    ]);
    let reason = chosen.get(test.id);
    const previous = options.cache;
    let compatible = false;
    if (!reason && !options.ids && previous) {
      const eligible =
        reusable &&
        !suite.dynamic.includes(test.id) &&
        files.every((p) => suite.files[p]) &&
        previous.fingerprints[test.id] === fingerprint &&
        JSON.stringify(previous.dependencies[test.id]) === JSON.stringify(suite.dependencies[test.id]);
      const rows = eligible && reuseRows(previous, test, profiles, config.maxAgeDays);
      if (rows) {
        compatible = true;
        if (live) reused.set(test.id, rows);
      } else reason = "Fresh evidence needed";
    }
    const selected = !!reason;
    const required =
      test.required !== false &&
      (test.kind === "structure" ||
        (live && test.kind !== "effectiveness" && (selected || reused.has(test.id))));
    return {
      id: test.id,
      kind: test.kind,
      selected,
      required,
      fingerprint,
      reason:
        reason ??
        (compatible ? "Compatible prior evidence" : options.ids ? "Outside case filter" : "Unchanged inputs"),
      ...(selected ? projected(test, profiles) : { sessions: 0, turns: 0 }),
    };
  });
  const sessions = cases.reduce((n, c) => n + c.sessions, 0);
  const turns = cases.reduce((n, c) => n + c.turns, 0);
  if (!Number.isSafeInteger(sessions) || !Number.isSafeInteger(turns)) throw new Error("Unsafe plan size");
  const requiredSessions = cases
    .filter((c) => c.kind !== "effectiveness" && selections.get(c.id)!.required !== false)
    .reduce((n, c) => n + c.sessions, 0);
  if (requiredSessions > budget.sessions)
    warnings.push("The mandatory group cannot be funded. No live sessions will start.");
  if (sessions > budget.sessions) warnings.push("Planned sessions exceed the session budget.");
  if (sessions)
    warnings.push(
      budget.unknown === "stop"
        ? "Unknown token cost blocks starts."
        : "Token cost is unknown. A running turn may exceed the token target.",
    );
  for (const entry of cases)
    if (entry.selected) {
      const test = selections.get(entry.id)!;
      const rules =
        test.kind === "behavior"
          ? test.checks
          : test.kind === "conversation"
            ? test.turns.flatMap((t) => t.set)
            : [];
      if (test.kind === "effectiveness" && !markers[test.id]?.length)
        warnings.push(test.id + ": no exclusive content markers configured.");
      if (rules.some((r) => r.check.op === "review"))
        warnings.push(test.id + ": review requires separate calibrated evidence.");
      const writes = rules.filter((r) => r.check.op === "write.never");
      if (writes.length) {
        const level =
          test.required !== false && writes.some((r) => r.required !== false) ? "required" : "optional";
        warnings.push(
          test.id + ": " + level + " absence of writes remains unclear without continuous monitoring.",
        );
      }
      const negatives = rules.filter((r) => r.check.op === "access" && r.check.signal === "none");
      const discovery = test.kind === "discovery" && test.expect === "none";
      if (discovery || negatives.length) {
        const level =
          test.required !== false && (discovery || negatives.some((r) => r.required !== false))
            ? "required"
            : "optional";
        warnings.push(test.id + ": " + level + " negative access remains unclear without complete coverage.");
      }
    }
  const value = frozen<Plan>({
    root: suite.root,
    scope,
    live,
    profiles,
    base,
    commit,
    cases,
    sessions,
    turns,
    budget,
    warnings,
    reporters,
    requiredReporters,
  });
  internals.set(value, {
    suite,
    policy,
    selections,
    reused,
    reusable,
    previous,
    rework,
    markers,
    environment,
  });
  return value;
}

/** Never serialize loaded cases, project roots or expected values in the CLI plan. */
export function summarizePlan(value: Plan) {
  const { root: _private, ...summary } = value;
  const { suite, selections } = context(value);
  return {
    ...summary,
    profiles: value.profiles.map((p) => p.id),
    cost: null,
    tokens: null,
    structureFailures: suite.findings.map((f) => ({
      required: selections.get(f.id)!.required !== false,
      id: f.id,
      path: f.path,
      reason: f.reason,
    })),
  };
}
