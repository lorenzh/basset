import type { Job, Row, Usage } from "./plan.ts";
type Rates = Record<
  string,
  { input: number; output: number; read: number; write: number }
>;
export function cost(
  usage: Usage | undefined,
  model: string | undefined,
  rates: Rates,
) {
  const rate = model && rates[model];
  if (!usage || !rate) return;
  const pairs = [
    [usage.inputTokens, rate.input],
    [usage.outputTokens, rate.output],
    [usage.cachedReadTokens, rate.read],
    [usage.cachedWriteTokens, rate.write],
  ];
  if (pairs.flat().some((n) => !Number.isFinite(n) || n < 0)) return;
  return pairs.reduce((sum, [n, p]) => sum + n * p, 0) / 1e6;
}
export function estimate(
  jobs: Job[],
  history: Row[],
  review: boolean | ((task: Job["task"]) => boolean),
  rates: Rates,
  regrade = new Set<Job>(),
  saved = false,
) {
  let tokens = 0,
    ms = 0,
    usd = 0,
    known = 0,
    priced = 0;
  let calls = 0,
    reviews = 0;
  for (const j of jobs) {
    const samples = history.filter(
      (r) =>
        r.key === j.task.key &&
        (saved ? r.n === j.n : r.test === j.task.test) &&
        r.agent === j.agent &&
        (saved || ["executed", "passed", "failed"].includes(r.status)),
    );
    const reviewed = typeof review === "function" ? review(j.task) : review;
    for (const judge of reviewed ? [false, true] : [false]) {
      if (regrade.has(j) && judge === saved) continue;
      const units = !judge && j.task.repeat ? 2 : 1;
      calls += units;
      if (judge) reviews++;
      const records = samples
        .map((r) => (judge ? r.review : r))
        .filter(
          (r) => !!r && r.ms != null && Number.isFinite(r.usage?.totalTokens),
        )
        .filter((r) => r !== undefined);
      if (!records.length) continue;
      known += units;
      let subtotal = 0;
      for (const r of records) {
        tokens += r.usage!.totalTokens / records.length;
        ms += r.ms! / records.length;
        subtotal += (cost(r.usage, r.model, rates) ?? NaN) / records.length;
      }
      if (units === 2)
        for (const r of samples) {
          if (!r.repeatUsage) {
            known--;
            subtotal = NaN;
            break;
          }
          tokens += r.repeatUsage.totalTokens / samples.length;
          subtotal +=
            (cost(r.repeatUsage, r.model, rates) ?? NaN) / samples.length;
        }
      if (Number.isFinite(subtotal)) {
        usd += subtotal;
        priced += units;
      }
    }
  }
  return {
    calls,
    reviews,
    known,
    priced,
    tokens: known === calls ? Math.round(tokens) : null,
    seconds: known === calls ? Math.round(ms / 100) / 10 : null,
    usd: priced === calls ? Number(usd.toFixed(6)) : null,
  };
}
export function answerTokens(r: Row) {
  const first = r.usage?.totalTokens;
  const second = r.repeatUsage === undefined ? 0 : r.repeatUsage?.totalTokens;
  return first != null && second != null ? first + second : undefined;
}
export function compare(r: Row, previous: Row[]) {
  const old = previous.find(
    (p) => p.agent === r.agent && p.key === r.key && p.n === r.n,
  );
  if (!old) {
    r.note = "No matching trial";
    return;
  }
  const checksOnly =
    r.status === "failed" &&
    r.check?.verdict === "fail" &&
    old.check?.verdict === "pass" &&
    old.status === "passed" &&
    !r.review;
  if (
    ![r, old].every(
      (p) =>
        p.inputsComplete === true &&
        p.model?.trim() &&
        p.model !== "default" &&
        p.version?.trim() &&
        p.adapter &&
        p.profile &&
        p.delivery &&
        p.requested?.length &&
        p.requested.every((id) => p.staged?.includes(id)) &&
        (checksOnly ||
          !p.judge ||
          (p.review?.adapter &&
            p.review.model?.trim() &&
            p.review.model !== "default" &&
            p.review.version?.trim())),
    ) ||
    old.profile !== r.profile ||
    old.delivery !== r.delivery ||
    old.adapter !== r.adapter ||
    (!checksOnly && old.review?.adapter !== r.review?.adapter) ||
    old.test !== r.test ||
    old.model !== r.model ||
    old.version !== r.version ||
    old.judge !== r.judge ||
    (!checksOnly && old.review?.model !== r.review?.model) ||
    (!checksOnly && old.review?.version !== r.review?.version) ||
    ![r, old].every(
      (p) =>
        ["executed", "passed", "failed"].includes(p.status) && p.ms != null,
    )
  ) {
    r.note = "Incompatible or incomplete";
    return;
  }
  const decisive = (p: Row) =>
    (p.status === "passed" && p.check?.verdict === "pass") ||
    (p.status === "failed" && p.check?.verdict === "fail");
  const current = answerTokens(r),
    previousTokens = answerTokens(old);
  r.delta = {
    checks:
      decisive(old) && decisive(r)
        ? old.status === r.status
          ? "unchanged"
          : r.status === "failed"
            ? "regression"
            : "recovery"
        : undefined,
    ms: r.ms! - old.ms!,
    tokens:
      current != null && previousTokens != null
        ? current - previousTokens
        : undefined,
    quality:
      r.review?.pass !== undefined && old.review?.pass !== undefined
        ? Number(r.review.pass) - Number(old.review.pass)
        : undefined,
  };
  r.note = old.revision === r.revision ? "Same skill" : "Skill changed";
}

// Count only sessions attempted in this run. Regraded rows retain the original
// answer's usage as evidence, but only their reviewer can spend new tokens.
export function measuredUsage(rows: Row[]) {
  let calls = 0,
    known = 0,
    reviews = 0,
    tokens = 0;
  function add(usage?: Usage) {
    calls++;
    const value = usage?.totalTokens;
    if (value !== undefined && Number.isSafeInteger(value) && value >= 0) {
      known++;
      tokens += value;
    }
  }
  for (const row of rows) {
    if (row.source === "reused") continue;
    if (row.source !== "regrade" && row.measuredAt) add(row.usage);
    if (row.source !== "regrade" && row.repeatUsage !== undefined)
      add(row.repeatUsage ?? undefined);
    if (row.reviewStarted || row.review) {
      reviews++;
      add(row.review?.usage);
    }
  }
  return {
    calls,
    reviews,
    known,
    tokens: known === calls ? tokens : null,
    reportedTokens: tokens,
  };
}
