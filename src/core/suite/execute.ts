import { scopePdf } from "./archive.ts";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { runCheck, type ChecksCase } from "../../checks/index.ts";
import { saveProject, saveCheckpoint } from "./capture.ts";
import {
  blindProject,
  runScenario,
  type ScenarioCase,
} from "../../scenario/index.ts";
import type {
  Budget,
  LiveObservation,
  LiveRequest,
  Profile,
} from "../types.ts";
import type { LiveTrace } from "../../live/index.ts";
import { total, measures, groupStages } from "./measurements.ts";
import { SerialBudget } from "../budget.ts";
import { frozen } from "../planner.ts";
import { hash, type Work } from "./plan.ts";
import { checkedResult, comparisons, finish, statusOf } from "./results.ts";
import type {
  Gate,
  Receipt,
  StageMetric,
  SuitePlan,
  SuiteOptions,
  TestResult,
  Usage,
} from "./api.ts";
import type { Finding, Runtime, Task } from "./types.ts";

function denied(reason: string): LiveObservation {
  return { turns: [], tokens: null, blocked: { code: 4, reason } };
}
function sum(a: number | null, b?: number | null) {
  return a !== null && b != null && Number.isSafeInteger(a + b) ? a + b : null;
}
function identity(profile: Profile) {
  return (
    "profile-" +
    hash([profile.adapter, profile.model, profile.effort, profile.isolation])
  );
}
function evidence(
  result: LiveObservation,
  traces: LiveTrace[],
  request: LiveRequest,
  seen: Set<string>,
) {
  const session = traces[0]?.session;
  if (!session || !/^session-[a-f0-9]{64}$/.test(session) || seen.has(session))
    return;
  seen.add(session);
  const profile = identity(request.profile);
  if (!result.turns.length || result.turns.length !== traces.length) return;
  for (const [i, t] of result.turns.entries()) {
    const trace = traces[i];
    const same =
      trace.session === session &&
      trace.profile === profile &&
      trace.model === request.profile.model &&
      trace.turn === i + 1;
    if (
      !same ||
      t.turn !== i + 1 ||
      !t.evidence.includes(session) ||
      !t.evidence.includes(profile) ||
      !t.evidence.includes("turn-" + (i + 1))
    )
      return;
    if (
      !t.evidence.some((e) => /^before-[a-f0-9]{64}$/.test(e)) ||
      !t.evidence.some((e) => /^after-[a-f0-9]{64}$/.test(e))
    )
      return;
    if (request.condition === "vanilla") {
      if (
        t.evidence.some((e) => /^(?:skill|access)-/.test(e)) ||
        t.activation?.length
      )
        return;
    } else if (!t.evidence.some((e) => /^skill-[a-f0-9]{64}$/.test(e))) return;
  }
  return session;
}
function ledger(
  unit: Work,
  budget: Budget,
  account: SerialBudget,
  seen: Set<string>,
  signal?: AbortSignal,
  observe?: SuiteOptions["onObservation"],
  workflow?: object,
) {
  const { task, item } = unit;
  const usage: Usage = {
    sessions: 0,
    turns: 0,
    tokens: 0,
    cacheRead: 0,
    durationMs: null,
    costUsd: null,
  };
  const receipts: Receipt[] = [];
  const stages: StageMetric[] = [];
  const stageMap = new Map<number, string>();
  const roles = new Set<string>();
  const width = item.source === "fresh" ? item.estimate.sessions : 0;
  const share = width ? Math.floor(account.available.tokens / width) : 0;
  const funded =
    !width || (budget.unknown === "warn" && account.reserveGroup(width, share));
  let closed = false;
  const runtime: Runtime = {
    budget,
    signal,
    stage(turn, milestone) {
      stageMap.set(turn, milestone);
    },
    async session(role, request, options) {
      const profile = role === "subject" ? task.profile : task[role];
      if (
        !funded ||
        !account.funded ||
        closed ||
        signal?.aborted ||
        roles.size >= width ||
        roles.has(role)
      )
        return denied("reservation-unavailable");
      if (
        !profile ||
        identity(request.profile) !== identity(profile) ||
        profile.id !== request.profile.id
      )
        return denied("profile-mismatch");
      if (role !== "subject" && !options?.roleOnly)
        return denied("role-boundary");
      roles.add(role);
      const traces: LiveTrace[] = [];
      const { createLiveExecutor } = await import("../../live/index.ts");
      const execute = createLiveExecutor(
        {
          allowLive: true,
          trusted: true,
          useLogin: true,
          workflow,
          onTrace: (t) => traces.push(t),
        },
        options?.captureProject && unit.keepSources && role === "subject"
          ? scopePdf(
              {
                ...options,
                keepSources: true,
                privateExercise: unit.privateExercise,
                ...(item.perturbationSha256 && unit.projectOut
                  ? {
                      recordIntent(turn: number, evidence: string[]) {
                        if (
                          !evidence.includes(
                            "perturbation-rule-" + item.perturbationSha256,
                          )
                        )
                          throw Error("Unplanned change");
                        writeFileSync(
                          join(unit.projectOut!, ".layout-intent.json"),
                          JSON.stringify({ turn, evidence }),
                          { mode: 0o600, flag: "wx", flush: true },
                        );
                      },
                    }
                  : {}),
              },
              unit.archivePdf,
              unit.binding,
            )
          : options,
      );
      const result = await execute(
        {
          ...request,
          ...(role === "subject" && task.instructions
            ? { instructions: task.instructions }
            : {}),
          budget: { ...budget, sessions: 1, tokens: share },
        },
        signal,
      ).catch(() => denied("session-failed"));
      account.charge(result.tokens ?? null, result.knownTokens, share);
      usage.sessions++;
      usage.turns += traces.length;
      usage.tokens = sum(usage.tokens, result.tokens);
      const bound = evidence(result, traces, request, seen);
      const confirmed = bound && !result.blocked;
      const metrics = measures(traces);
      if (confirmed && role !== "judge" && task.test.kind === "scenario") {
        stages.push(...groupStages(traces, role, stageMap));
      }
      if (observe) {
        const failed = () =>
          console.error("Private observation callback failed");
        try {
          void Promise.resolve(
            observe(structuredClone({ role, request, result })),
          ).catch(failed);
        } catch {
          failed();
        }
      }
      receipts.push({
        role,
        profile: profile.id,
        session: bound?.slice(8) ?? null,
        turns: traces.length,
        durationMs: confirmed ? metrics.durationMs : null,
        cacheRead: confirmed ? metrics.cacheRead : null,
        costUsd: confirmed ? metrics.costUsd : null,
        tokens: result.tokens ?? null,
        reported: !!traces.length && traces.every((t) => t.reported),
        ...(result.blocked ? { reason: result.blocked.reason } : {}),
      });
      if (signal?.aborted || closed) return denied("cancelled");
      if (result.blocked) return result;
      if (!bound) return denied("unconfirmed-session");
      if (unit.review && bound.slice(8) === unit.review.manifest.session)
        return denied("review-session-reused");
      return result;
    },
  };
  return {
    runtime,
    usage,
    receipts,
    stages,
    funded,
    close() {
      closed = true;
      if (receipts.length) {
        usage.cacheRead = total(receipts.map((r) => r.cacheRead));
        usage.costUsd = total(
          receipts.map((r) => r.costUsd),
          true,
        );
      }
      if (funded)
        for (let i = roles.size; i < width; i++)
          account.charge(0, undefined, share);
    },
  };
}

function policy(status: "blocked" | "skipped", reason: string): Finding[] {
  return [{ id: "execution", basis: "policy", reason, status }];
}
async function inspect(
  runId: string,
  unit: Work,
  budget: Budget,
  account: SerialBudget,
  seen: Set<string>,
  signal?: AbortSignal,
  observe?: SuiteOptions["onObservation"],
  workflow?: object,
): Promise<TestResult> {
  const { task, item, cached } = unit;
  if (item.source === "reused" && cached)
    return { ...cached, source: "reused" };
  const { id, module, profile, variant, attempt, source } = item;
  const start = performance.now();
  const record = ledger(unit, budget, account, seen, signal, observe, workflow);
  if (unit.item.captureProject && unit.projectOut && unit.binding) {
    const pending = new Map<string, () => void>();
    if ((item.perturbationSha256 || unit.privateExercise) && unit.keepSources) {
      record.runtime.checkpoint = (milestone, turn) => {
        if (signal?.aborted || !turn.project)
          throw Error("Unconfirmed milestone");
        pending.set(
          milestone,
          saveCheckpoint(unit.projectOut!, milestone, turn.project),
        );
      };
    }
    record.runtime.saveProject = (milestone, turn) => {
      const subject = record.receipts.find((r) => r.role === "subject");
      if (
        !subject?.session ||
        subject.reason ||
        subject.turns < turn.turn ||
        signal?.aborted
      )
        throw Error("Unbound project");
      const manifest = saveProject(
        unit.projectOut!,
        unit.item,
        runId,
        unit.binding!,
        subject.session,
        milestone,
        turn,
      );
      pending.get(milestone)?.();
      return manifest;
    };
  }
  let findings: Finding[];
  try {
    if (signal?.aborted) findings = policy("blocked", "cancelled");
    else if (source === "plan") findings = policy("skipped", "planned-only");
    else if (!record.funded)
      findings = policy(
        "blocked",
        budget.unknown === "stop"
          ? "unbounded-provider-cost"
          : "budget-exhausted",
      );
    else if (unit.review) {
      findings = await blindProject(
        task as Task<ScenarioCase>,
        record.runtime,
        unit.review.files,
        unit.review.excluded,
        unit.review.approved,
      );
      if (
        record.receipts.length !== 1 ||
        !record.receipts[0].session ||
        record.receipts[0].reason ||
        findings.some((f) => f.reason === "review-interrupted")
      )
        findings = policy("blocked", "project-review-interrupted");
      else if (unit.review.selection)
        findings.push({
          id: "dialogue.reviewScope",
          basis: "policy",
          status: "unknown",
          reason: "partial-project-review",
        });
    } else if (task.test.kind === "scenario")
      findings = await runScenario(task as Task<ScenarioCase>, record.runtime);
    else findings = await runCheck(task as Task<ChecksCase>, record.runtime);
    if (signal?.aborted) findings = policy("blocked", "cancelled");
  } catch {
    findings = policy("blocked", "incomplete-execution");
  } finally {
    record.close();
  }
  const { usage, receipts } = record;
  if (source === "fresh")
    usage.durationMs = Math.round(performance.now() - start);
  if (source === "plan") {
    usage.tokens = null;
    usage.cacheRead = null;
  }
  return checkedResult({
    id,
    module,
    profile,
    variant,
    attempt,
    source,
    runId,
    usage,
    receipts,
    ...(record.stages.length ? { stages: record.stages } : {}),
    findings,
    status: statusOf(findings),
    recordedAt: new Date().toISOString(),
  });
}
export async function executePlan(
  plan: SuitePlan,
  work: Work[],
  gates: Gate[],
  order: string[],
  signal?: AbortSignal,
  progress?: (message: string) => void,
  observe?: SuiteOptions["onObservation"],
  workflow?: object,
) {
  const runId = randomUUID();
  const account = new SerialBudget(plan.budget);
  const seen = new Set<string>();
  const tests: TestResult[] = [];
  const notified = new Set<string>();
  for (const unit of work) {
    const row = await inspect(
      runId,
      unit,
      plan.budget,
      account,
      seen,
      signal,
      observe,
      workflow,
    );
    tests.push(row);
    if (
      progress &&
      row.source === "fresh" &&
      order.length > 1 &&
      row.attempt >= 2
    ) {
      const group = tests.filter(
        (t) => t.id === row.id && t.profile === row.profile,
      );
      if (
        !work
          .slice(tests.length)
          .some(
            (t) =>
              t.item.id === row.id &&
              t.item.profile === row.profile &&
              t.item.attempt > row.attempt,
          )
      )
        continue;
      for (const c of comparisons(group, order)) {
        const key = [c.id, c.profile, c.variant].join("/");
        if (c.pairs < 2 || c.missing || !c.warning || notified.has(key))
          continue;
        notified.add(key);
        progress(
          [
            c.id,
            c.profile,
            c.variant,
            "vs",
            c.baseline,
            c.warning,
            "after",
            c.pairs,
            "pairs. Continuing all planned attempts.",
          ].join(" "),
        );
      }
    }
  }
  return frozen(finish(runId, plan, tests, gates, order));
}
