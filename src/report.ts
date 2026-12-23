import { reportGuide } from "./report-guide.ts";
type Result = {
  agent: string;
  status: string;
  model?: string;
  version?: string;
  ms?: number;
  files?: number;
  denied?: number;
  usage?: Record<string, number>;
  review?: { agent: string; ms: number; pass: boolean[] };
  missing?: string[];
  evidence?: {
    status: string;
    skill?: string;
    method: string;
    version?: string;
  }[];
};
type Data = {
  at: string;
  task: { question: string; rubric: string[] };
  runs: Result[];
};
const esc = (x: unknown) =>
  String(x ?? "–")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const num = (n?: number) => (n == null ? "–" : n.toLocaleString("en-US"));
const time = (n?: number) =>
  n == null ? "–" : num(Math.round(n / 10) / 100) + " s";
export function render({ at, task, runs }: Data) {
  const cards = runs
    .map((r) => {
      const ok = r.status === "observed";
      const label = ok
        ? "Access observed"
        : r.status === "failed"
          ? "Files left behind"
          : r.status === "unknown"
            ? "Access unconfirmed"
            : "Incomplete";
      return `<article><header><b>${esc(r.agent)}</b><span class="${ok ? "ok" : "warn"}">${label}</span></header>
 <small>${esc(r.model)} · ACP ${esc(r.version)}</small>
 <section><div><strong>${time(r.ms)}</strong>Runtime</div><div><strong>${num(r.usage?.totalTokens)}</strong>Tokens including cache</div></section>
 <h2>Skill access</h2>
 ${(r.evidence ?? []).map((e) => `<p>${esc(e.skill ?? "Other action")} ${esc(e.version ?? "")} · ${esc(e.method)} · ${esc(e.status)}</p>`).join("") || "No signals"}
 ${r.missing?.length ? "<p>Unconfirmed · " + esc(r.missing.join(", ")) + "</p>" : ""}
 <h2>Review</h2>
 ${r.review ? task.rubric.map((c, i) => "<p>" + (r.review!.pass[i] ? "✓ " : "✗ ") + esc(c) + "</p>").join("") + "<small>Reviewed by " + esc(r.review.agent) + " · " + time(r.review.ms) + "</small>" : "No review available"}
 <details><summary>Metrics</summary>
 <p>Input ${num(r.usage?.inputTokens)} · Output ${num(r.usage?.outputTokens)}</p>
 <p>Cache reads ${num(r.usage?.cachedReadTokens)} · Cache writes ${num(r.usage?.cachedWriteTokens)}</p>
 <p>Items in test directory ${num(r.files)} · Denied requests ${num(r.denied)}</p></details></article>`;
    })
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Collie · Basset</title>
 <style>*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:5vw 4vw;background:#f4f4ef;color:#173b3b;font:16px/1.5 system-ui;overflow-wrap:anywhere}
 main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(345px,100%),1fr));gap:18px;margin:26px 0}
 h1{font-size:clamp(34px,5vw,56px);letter-spacing:-.05em;line-height:1.04;margin:22px 0}
 h2,summary{font-size:16px;margin:22px 0 8px}article{background:white;border-radius:20px;padding:clamp(16px,3vw,30px);border:1px solid #d8ded8}
 header,section{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
 b{font-size:25px;text-transform:capitalize}small,footer,section{color:#496768;font-size:14px}
 span{border-radius:20px;padding:5px 12px;font-size:13px;font-weight:650}.ok{background:#d6f5e5}.warn{background:#fff0ca;color:#774000}
 section{margin-top:20px;padding:16px 0;border-block:1px solid #dde6df}strong{display:block;color:#164e4a;font-size:26px}p{margin:5px 0}summary{cursor:pointer;color:#006658}</style>
 <body><small>BASSET　 /　 LOCAL　 ·　 ${esc(at)}</small><h1>Collie &amp; Prose</h1>${reportGuide}<p>${esc(task.question)}</p><main>${cards}</main>
 <footer>Local profile with installed plugins. Access alone cannot prove the agent followed the instructions. Agents report token usage differently. Costs are unknown. Review metrics are separate.</footer></body></html>`;
}
