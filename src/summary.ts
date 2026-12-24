import { describeAccess } from "./activation.ts";
import { reportGuide } from "./report-guide.ts";
import { answerTokens } from "./metrics.ts";
import type { Row } from "./plan.ts";
import type { estimate, measuredUsage } from "./metrics.ts";
type Summary = {
  gate?: ReturnType<typeof import("./gate.ts").evaluateGate>;
  at: string;
  mode?: string;
  measured?: ReturnType<typeof measuredUsage>;
  saved?: ReturnType<typeof estimate>;
  blocked?: string;
  rows: Row[];
  dryRun: boolean;
  budget: ReturnType<typeof estimate>;
  summary: {
    scope: string;
    from: string;
    discovered: number;
    reasons: Record<string, string>;
    deleted: string[];
    uncovered: string[];
  };
};
const esc = (x: unknown) =>
  String(x ?? "–")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const num = (x?: number | null) =>
  x == null ? "–" : x.toLocaleString("en-US", { maximumFractionDigits: 2 });
const usd = (x?: number | null) => (x == null ? "Unknown" : "$" + x.toFixed(4));
const delta = (x?: number) => (x == null ? "–" : (x > 0 ? "+" : "") + num(x));
const count = (n: number, label: string) =>
  num(n) + " " + label + (n === 1 ? "" : "s");
export function html(d: Summary) {
  const { summary: s, budget: b, rows } = d;
  const heading = d.dryRun ? "Dry run" : "Benchmark";
  const body = rows
    .map(
      (
        r,
      ) => `<tr><td><b>${esc(r.key)}</b> · #${num(r.n)}<br>${esc(r.agent)} ${esc(r.model ?? "")}<br>${esc(r.profile)} · ${esc(r.delivery)}${r.capability ? " · " + esc(r.capability) + " " + esc(r.version) : ""}<br>Requested · ${esc(r.requested?.join(", "))}<br>Staged · ${esc(r.staged?.join(", "))}${r.observations?.map((o) => "<br>" + esc(describeAccess(o))).join("") ?? ""}</td>
 <td>${d.dryRun && r.source !== "reused" ? "Planned" : r.status === "executed" ? "Executed" : esc(r.status)}${r.timeout ? "<br>" + esc(r.timeout.phase) + " timed out after " + esc(String(r.timeout.seconds)) + "s" : ""}<br><small>${r.source === "reused" ? "Reused" : r.source === "regrade" ? "Regrade · answer from" : d.dryRun ? esc(r.source) : r.measuredAt ? "New measurement" : "Pending"} ${esc(r.measuredAt)}</small><br>${esc(r.check?.verdict)} ${esc(r.check?.failed.join(", "))}<br><small>${r.judge ? "Review · " + esc(r.judge) + (r.review?.pass === undefined ? " · Unrated" : r.review.pass ? " ✓" : " ✗") : "No review"}</small>
 ${r.behavior ? "<br><small>Independent Node check · " + count(r.behavior.mutations, "mutation") + "</small>" : ""}
 ${r.assertions?.map((a, i) => "<br><small>" + (i + 1) + ". " + (a.id ? esc(a.id) + " · " : "") + esc(a.type) + (a.critical ? " · critical" : "") + " · <b>" + esc(a.verdict) + "</b> · " + esc(a.reason) + "</small>").join("") ?? ""}
 <br><small>${r.evidence ? num(r.evidence.changes) + " file changes · " + num(r.evidence.commands) + " commands · " + num(r.evidence.skipped) + " omissions" : ""}
 ${r.review?.source ? " · Cited " + esc(r.review.source) : ""}
 ${r.review?.criterion ? " · Rubric [" + num(r.review.criterion[0]) + ", " + num(r.review.criterion[1]) + ")" : ""}</small></td>
 <td>${num(answerTokens(r))}<br>${r.ms == null ? "–" : num(r.ms) + " ms"}</td><td>${usd(r.cost)}</td>
 <td>${esc(r.delta?.checks)}<br>${esc(r.note)}${r.delta ? "<br>" + delta(r.delta.tokens) + " Tokens · " + delta(r.delta.ms) + " ms<br>Review outcome · " + (r.delta.quality === undefined ? "–" : r.delta.quality === 0 ? "unchanged" : r.delta.quality > 0 ? "improved" : "declined") : ""}</td></tr>`,
    )
    .join("");
  const current = rows.filter((r) => r.source !== "reused");
  const m = d.measured;
  const measured =
    !d.dryRun && m
      ? `<section><span><strong>${num(m.tokens)}</strong>Measured tokens</span><span><strong>${num(m.calls - m.reviews)} + ${num(m.reviews)}</strong>Tests + reviews attempted</span><span><strong>${num(m.known)} / ${num(m.calls)}</strong>Calls reporting tokens</span></section>${m.tokens == null ? "Incomplete usage · " + num(m.reportedTokens) + " tokens reported so far" : ""}`
      : "";
  const complete = current.every((r) => r.cost != null);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>${heading} · Basset</title>
 <style>*{box-sizing:border-box}body{max-width:1080px;padding:4vw;margin:auto;background:#f4f4ef;color:#143e3d;font:16px/1.5 system-ui}h1{font-size:clamp(34px,6vw,58px);letter-spacing:-.05em;line-height:1.1;margin:20px 0}section,div,details{background:white;border-radius:16px;padding:20px;margin:18px 0}section{display:flex;flex-wrap:wrap;gap:22px;justify-content:space-between}strong{display:block;font-size:26px}small,footer{color:#486765}div{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{text-align:left;padding:12px;border-bottom:1px solid #d9e1df;font-size:14px}td:first-child,td:nth-child(2){min-width:16rem;max-width:24rem;white-space:normal;overflow-wrap:anywhere}summary{cursor:pointer}code{overflow-wrap:anywhere}</style>
 <body><small>BASSET　 /　 ${esc(d.at)}</small><h1>${heading} · ${esc(s.scope)}</h1>${reportGuide}
 ${s.from ? "Base commit <code>" + esc(s.from.slice(0, 12)) + "</code> · " : ""}${count(s.discovered, "skill")} found · ${count(new Set(rows.map((r) => r.key)).size, "case")} selected
 ${d.mode ? "<p>Mode · " + esc(d.mode) + "</p>" : ""}
 ${d.blocked ? "<strong>" + esc(d.blocked) + "</strong>" : ""}
 ${measured}
 ${
   d.gate
     ? `<div><strong>Quality gate · ${esc(d.gate.status)}${d.gate.policy.reportOnly ? " (report only)" : ""}</strong>Minimum pass rate ${num(d.gate.policy.minPassRate)}% · minimum coverage ${num(d.gate.policy.minCoverage)}%
 ${d.gate.groups.map((g) => `<p>${esc(g.agent)} · ${num(g.passed)} passed · ${num(g.failed)} failed · ${num(g.unknown)} undecided · Pass rate ${num(g.passRate)}% · Coverage ${num(g.coverage)}% · ${num(g.criticalFailures)} critical failures · ${num(g.regressions)} regressions<br>${esc([...g.gaps, ...g.violations].join(" · "))}</p>`).join("")}</div>`
     : ""
 }
 ${d.saved ? "<p>Reused " + num(rows.length - current.length) + " trials · " + count(d.saved.calls, "call") + " saved · Estimated savings from reuse " + num(d.saved.tokens) + " tokens · " + num(d.saved.seconds) + " s · " + usd(d.saved.usd) + "</p>" : ""}
 <section><span><strong>${b.calls - b.reviews} + ${b.reviews}</strong>Planned tests + reviews</span><span><strong>${num(b.tokens)}</strong>Estimated tokens</span><span><strong>${b.seconds == null ? "–" : num(b.seconds) + " s"}</strong>Estimated time</span><span><strong>${usd(b.usd)}</strong>Estimated cost</span></section>
 Historical data for ${num(b.known)} of ${count(b.calls, "call")} · Pricing for ${num(b.priced)} of ${num(b.calls)}
 ${!d.dryRun && complete ? " · Cost based on measured tokens " + usd(current.reduce((a, r) => a + r.cost!, 0)) : ""}
 <details><summary>Selected skills before case filtering</summary>${Object.entries(
   s.reasons,
 )
   .map(([k, v]) => esc(k) + " · " + esc(v))
   .join("<br>")}</details>
 ${s.deleted.length ? "Removed · " + esc(s.deleted.join(", ")) : ""}
 ${s.uncovered.length ? "No test cases · " + esc(s.uncovered.join(", ")) : ""}
 <div>${body ? "<table><thead><tr><th>Case / agent</th><th>Status</th><th>Test run</th><th>USD incl. review</th><th>vs. baseline</th></tr></thead><tbody>" + body + "</tbody></table>" : "No matching cases."}</div>
 <footer>Cost estimates use the rates you supply. Measured tokens include new calls only, including reviewers and cache reads where reported. Each row shows runtime and tokens for the test alone. Totals include reviews and exclude reused trials. Reused rows show historical measurements. Injected instructions are supplied in the prompt. Native means a completed invocation. Content means the complete skill text was visible. First access ranges count tool updates. Overlapping calls cannot prove order. Partial reads and failed calls cannot satisfy access checks. An unknown signal means there is no reliable evidence of access. Access alone cannot prove the agent followed the instructions. Reviews are advisory unless required by a judge assertion or a quality gate. Read local reasons and excerpts in private/reviews.html. Activity records stay in the private folder. Rubric ranges are zero-based. Staged skills may not have been read. Row status includes explicit assertions. Gate scores are reported separately.</footer></body></html>`;
}
