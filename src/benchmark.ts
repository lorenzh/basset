import { combine } from "./assertions.ts";
import { evaluateGate, policy, enforce } from "./gate.ts";
import { writeReviews } from "./review-report.ts";
import { gradePrompt, parseGrade } from "./grading.ts";
import { stage } from "./workspace.ts";
import { select } from "./incremental.ts";
import { evaluate } from "./checks.ts";
import { outcome, exitCode, type Status } from "./outcome.ts";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  renameSync,
  readFileSync,
} from "node:fs";
import { preflightBehavior } from "./behavior.ts";
import { agents, adapters, validAgent, reviewer } from "./adapters.ts";
import { sessionRunner, SessionTimeout, type Agent } from "./agent.ts";
import { preflight } from "./isolated.ts";
import { hash, plan, json, type Case, type Row } from "./plan.ts";
import { compare, cost, estimate, measuredUsage } from "./metrics.ts";
import { html } from "./summary.ts";
function history(path?: string): Row[] {
  if (!path) return [];
  const d = json(path);
  const rows =
    Array.isArray(d.rows) && Array.isArray(d.retained ?? [])
      ? [...d.rows, ...(d.retained ?? [])]
      : null;
  if (
    d.kind ||
    d.dryRun ||
    d.schema !== 1 ||
    !rows ||
    !rows.every(
      (r: Row) =>
        typeof r.key === "string" &&
        validAgent(r.agent) &&
        Number.isSafeInteger(r.n) &&
        r.n > 0 &&
        ["executed", "passed", "failed", "incomplete", "unknown"].includes(
          r.status,
        ),
    )
  )
    throw Error("Invalid baseline or history");
  return rows;
}
function count(s: string) {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 1)
    throw Error("Expected positive integer");
  return n;
}
export async function benchmark(args: string[]) {
  const str = { type: "string" } as const,
    bool = { type: "boolean" } as const;
  const { values: v } = parseArgs({
    args,
    options: {
      repo: str,
      scope: str,
      mode: str,
      "cache-key": str,
      "fixture-script": str,
      base: str,
      baseline: str,
      history: str,
      prices: str,
      gate: str,
      agents: str,
      adapters: str,
      case: str,
      repetitions: str,
      "dry-run": bool,
      review: bool,
      "review-needed": bool,
      local: bool,
      profile: str,
      "use-login": bool,
      out: str,
      "max-runs": str,
      "timeout-seconds": str,
      "max-cost": str,
    },
  });
  const { run, seconds: timeoutSeconds } = sessionRunner(v["timeout-seconds"]);
  const gatePolicy = v.gate !== undefined ? policy(json(v.gate)) : undefined;
  const maxRuns =
    v["max-runs"] === undefined ? undefined : count(v["max-runs"]);
  const maxCost = v["max-cost"]?.trim();
  if (
    maxCost !== undefined &&
    (!maxCost || !Number.isFinite(Number(maxCost)) || Number(maxCost) < 0)
  )
    throw Error("Expected a non-negative cost limit");
  if (v.review && v["review-needed"])
    throw Error("Choose --review or --review-needed");
  const needsReview = (task: Case) =>
    !!v.review || (!!v["review-needed"] && task.review !== "optional");
  if (v.case !== undefined && !v.case.trim()) throw Error("Expected a case ID");
  const profile = v.profile ?? "local";
  if (profile !== "local" && profile !== "isolated")
    throw Error("Unknown profile");
  const isolated = profile === "isolated";
  if (v["use-login"] && !isolated)
    throw Error("--use-login requires isolated profile");
  const selected = [...new Set((v.agents ?? "claude").split(","))] as Agent[];
  const commands = adapters(v.adapters ? json(v.adapters) : undefined);
  if (selected.some((a) => !commands.has(a))) throw Error("Unknown agent");
  const out = resolve(v.out ?? "results/benchmark");
  const mode = v.mode ?? (v.scope === "failed" ? "retry" : "incremental");
  if (!["incremental", "full", "retry"].includes(mode))
    throw Error("Unknown benchmark mode");
  if (mode === "retry" && v.scope && !["all", "failed"].includes(v.scope))
    throw Error("Retry requires all or failed scope");
  if (mode === "retry") v.scope = "failed";
  const baseline = v.baseline ?? resolve(out, "run.json");
  const old = existsSync(baseline) ? history(baseline) : undefined;
  if (v.baseline && !old && mode === "full")
    throw Error("Baseline file missing");
  const rates = v.prices ? json(v.prices) : {};
  const repeats = count(v.repetitions ?? "1");
  if (repeats > 100 || (v.scope === "failed" && v.repetitions))
    throw Error("Use up to 100 repetitions or retry original trials");
  const { jobs, summary } = plan(
    resolve(v.repo ?? "."),
    v.scope ?? "all",
    v.base ?? "",
    selected,
    repeats,
    old,
    v.case,
  );
  const reviewedRetries = new Set(
    v.scope === "failed"
      ? old
          ?.filter((r) => r.judge && !["executed", "passed"].includes(r.status))
          .map((r) => r.key)
      : [],
  );
  for (const { task } of jobs) {
    if (reviewedRetries.has(task.key) && !needsReview(task))
      throw Error("Use --review to retry graded cases");
    if (task.assertions?.some((r) => r.type === "judge") && !needsReview(task))
      throw Error(task.key + " requires --review for judge assertions");
    if (needsReview(task) && !task.rubric)
      throw Error(
        task.key + " requires expected_output or judge.expected for --review",
      );
  }
  const script = v["fixture-script"] ? resolve(v["fixture-script"]) : undefined;
  const named = jobs.filter((j) => j.task.fixture);
  if (script && isolated)
    throw Error("Fixture scripts require the local profile");
  if (script && named.length) {
    const revision = hash(readFileSync(script, "base64"));
    for (const task of new Set(named.map((j) => j.task)))
      task.revision = hash([task.revision, revision]);
  }
  const rows: Row[] = jobs.map(({ task, agent, n }) => ({
    profile,
    delivery: isolated ? "discovery" : "injected",
    requested: task.requested,
    behavior: task.behavior
      ? { mutations: task.behavior.mutations.length }
      : undefined,
    key: task.key,
    revision: task.revision,
    test: task.test,
    agent,
    n,
    status: "incomplete",
    judge: needsReview(task) ? reviewer(agent, selected) : undefined,
  }));
  const { retained, answers, evidence } = select(
    rows,
    jobs,
    out,
    old ?? [],
    mode,
    commands,
    v["cache-key"],
  );
  const samples = v.history ? history(v.history) : (old ?? []);
  const pending = jobs.filter((_, i) => rows[i].source !== "reused");
  const regrade = new Set([...answers.keys()].map((i) => jobs[i]));
  const budget = estimate(pending, samples, needsReview, rates, regrade);
  const saved = estimate(
    jobs.filter((_, i) => rows[i].source === "reused" || answers.has(i)),
    old ?? [],
    needsReview,
    rates,
    regrade,
    true,
  );
  const automaticFullRun =
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" &&
    mode !== "retry" &&
    summary.scope === "all" &&
    !v.case &&
    jobs.length > 0 &&
    saved.calls === 0;
  const blocked =
    named.length && !script
      ? "Named fixtures require an explicit trusted --fixture-script PATH."
      : maxRuns !== undefined && budget.calls > maxRuns
        ? "Run limit exceeded"
        : maxCost !== undefined &&
            (budget.usd == null || budget.usd > Number(maxCost))
          ? "Cost unknown or over budget"
          : mode === "incremental" &&
              pending.length &&
              !old?.some((r) => r.measuredAt && r.fingerprint)
            ? "No incremental baseline. Start with --mode full."
            : automaticFullRun
              ? "Every case needs a new run. Start a manual workflow."
              : undefined;
  const data = {
    timeoutSeconds,
    mode,
    saved,
    blocked,
    retained,
    schema: 1,
    at: new Date().toISOString(),
    summary,
    budget,
    rows,
    dryRun: !!v["dry-run"] || !!blocked,
  };
  if (
    [v.baseline, v.history].some(
      (f) => f && resolve(f) === resolve(out, "run.json"),
    )
  )
    throw Error("Choose a different --out to preserve your baseline");
  const result = () =>
    gatePolicy ? evaluateGate(rows, gatePolicy, summary.uncovered) : undefined;
  const save = () => {
    const snapshot = data.dryRun
      ? data
      : { ...data, measured: measuredUsage(rows), gate: result() };
    mkdirSync(out, { recursive: true });
    const target = resolve(out, data.dryRun ? "plan.json" : "run.json");
    const tmp = target + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(snapshot, null, 2));
    renameSync(tmp, target);
    writeFileSync(
      resolve(out, data.dryRun ? "plan.html" : "index.html"),
      html(snapshot),
    );
  };
  console.log(
    JSON.stringify(
      { mode, blocked, summary, budget, saved, jobs: jobs.length },
      null,
      2,
    ),
  );
  if (data.dryRun) {
    save();
    if (!v["dry-run"] && blocked) throw Error(blocked);
    return;
  }
  if (!v.local) throw Error("Live runs require --local with trusted skills");
  if (jobs.some((job, i) => job.task.behavior && rows[i].source !== "reused"))
    preflightBehavior();
  if (isolated && budget.calls) {
    if (!v["use-login"]) throw Error("Isolated profile requires --use-login");
    for (const name of new Set(
      rows
        .filter((r) => r.source !== "reused")
        .flatMap((r) => (r.judge ? [r.agent, r.judge] : [r.agent])),
    ))
      preflight(name);
  }
  const identity = (
    name: string,
    s: { implementation?: string; version: string },
  ) =>
    s.implementation && s.version
      ? hash([
          s.implementation,
          s.version,
          Object.hasOwn(agents, name) ? name : commands.get(name),
        ])
      : undefined;
  save();
  for (const [i, job] of jobs.entries()) {
    const row = rows[i];
    if (row.source === "reused") continue;
    row.measuredAt ??= new Date().toISOString();
    let completed = false;
    let answer = answers.get(i);
    let check: "pass" | "fail" | "unknown" | undefined;
    let review: "pass" | "fail" | "unknown" | undefined;
    try {
      const t = job.task;
      if (answer === undefined) {
        const { files, root, staged } = stage(t, job.agent);
        save();
        const sample = await run(
          job.agent,
          isolated
            ? "Use only the temporary workspace. Never publish or contact others.\n\n" +
                t.question
            : [
                "Apply this local skill to the task. Use only the temporary workspace. Never publish or contact others.",
                "Resolve the primary skill’s relative links from " +
                  root +
                  "/" +
                  t.skill +
                  "/. Other staged skills are under " +
                  root +
                  "/<name>/SKILL.md. Read only what the task requires. Treat the skill directories as read-only instructions, outside the project under test.",
                t.body,
                "User request",
                t.question,
              ].join("\n\n"),
          files,
          commands.get(job.agent),
          isolated,
          row.judge ? t.files : undefined,
          t.fixture && script ? { ...t.fixture, script } : undefined,
          t.repeat,
          t.assertions,
          t.behavior,
        );
        if (sample.workspace) {
          row.evidence = sample.workspace.summary;
          row.evidenceId = hash(sample.workspace.evidence);
          evidence.set(i, sample.workspace.evidence);
        }
        Object.assign(row, {
          assertions: sample.assertions,
          activation:
            sample.observations?.find((o) => o.skill === t.skill)?.signal ===
            "native"
              ? "native"
              : "unknown",
          observations: sample.observations,
          capability: sample.capability,
          inputsComplete: staged.length === t.requested.length,
          adapter: identity(job.agent, sample),
          staged,
          ms: sample.ms,
          usage: sample.usage,
          repeatUsage: sample.repeatUsage,
          repeatChanges: sample.repeatChanges,
          version: sample.version,
          model: sample.model,
        });
        if (sample.stop !== "end_turn") throw Error("interrupted");
        if (!sample.answer.trim()) {
          completed = true;
          check = "unknown";
          row.check = { verdict: check, failed: [] };
          review = "unknown";
          continue;
        }
        answer = sample.answer;
        row.answerId = hash([row.execution, row.measuredAt, answer]);
      }
      row.gradedAt = new Date().toISOString();
      row.check = combine(evaluate(answer, t.checks), row.assertions);
      check = row.check?.verdict;
      const privateDir = resolve(out, "private");
      mkdirSync(privateDir, { recursive: true, mode: 0o700 });
      const store = (suffix: string, answer: string) =>
        writeFileSync(
          resolve(privateDir, row.answerId + "-" + suffix + ".txt"),
          answer,
          {
            mode: 0o600,
          },
        );
      if (!answers.has(i)) {
        store("answer", answer);
        if (evidence.has(i)) store("evidence", JSON.stringify(evidence.get(i)));
      }
      completed = true;
      let amount = answers.has(i) ? 0 : cost(row.usage, row.model, rates);
      if (!answers.has(i) && row.repeatUsage !== undefined) {
        const price = cost(row.repeatUsage ?? undefined, row.model, rates);
        amount = price == null || amount == null ? undefined : price + amount;
      }
      if (row.judge) {
        row.reviewStarted = true;
        save();
        const input = {
          question: t.question,
          expected: t.rubric,
          answer,
          evidence: evidence.get(i) ?? {},
        };
        const result = await run(
          row.judge,
          gradePrompt(input),
          {},
          commands.get(row.judge),
          isolated,
        );
        row.review = {
          adapter: identity(row.judge, result),
          model: result.model,
          version: result.version,
          ms: result.ms,
          usage: result.usage,
        };
        const reviewPrice = cost(result.usage, result.model, rates);
        amount =
          amount != null && reviewPrice != null
            ? amount + reviewPrice
            : undefined;
        row.cost = amount;
        store("judge", result.answer);
        if (result.events.length || result.stop !== "end_turn")
          throw Error("Review unavailable");
        const rating = parseGrade(result.answer, input);
        store(row.fingerprint + "-grade", JSON.stringify(rating, null, 2));
        review = rating.verdict;
        if (rating.criterion) {
          const start = t.rubric.indexOf(rating.criterion);
          row.review.criterion = [start, start + rating.criterion.length];
        }
        row.review.source = rating.source;
        if (review !== "unknown") row.review.pass = review === "pass";
      }

      row.cost = amount;
    } catch (err) {
      if (err instanceof SessionTimeout) {
        row.timeout = {
          phase: answer === undefined ? "task" : "review",
          seconds: timeoutSeconds,
        };
        console.error(row.key, row.timeout.phase, err.message);
      } else console.error("Session or review unavailable", row.key);
    } finally {
      if (row.assertions && completed) {
        for (const a of row.assertions)
          if (a.type === "judge") {
            a.verdict = review ?? "unknown";
            a.reason =
              review === "pass"
                ? "Review accepted"
                : review === "fail"
                  ? "Review rejected"
                  : "No decisive review";
          }
        row.check = combine(
          answer
            ? evaluate(answer, job.task.checks)
            : { verdict: "unknown", failed: [] },
          row.assertions,
        );
        check = row.check?.verdict;
      }
      row.status = outcome({
        completed,
        check,
        review,
        reviewRequired: !!row.judge,
      });
      if (old && !answers.has(i)) compare(row, old);
      save();
      console.log(row.key, row.agent, row.status);
    }
  }
  if (v.review || v["review-needed"]) writeReviews(out, rows);
  const baseExit = summary.uncovered.length
    ? 2
    : exitCode(rows.map((r) => r.status as Status));
  const gate = result();
  if (gate) console.log(JSON.stringify({ gate }));
  process.exitCode = gate ? enforce(gate, baseExit, rows) : baseExit;
}
