import type { Row } from "./plan.ts";
import type { estimate } from "./metrics.ts";
type Summary = {
  at: string;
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
  x == null ? "–" : x.toLocaleString("de-DE", { maximumFractionDigits: 2 });
const usd = (x?: number | null) => (x == null ? "offen" : "$" + x.toFixed(4));
const delta = (x?: number) => (x == null ? "–" : (x > 0 ? "+" : "") + num(x));
export function html(d: Summary) {
  const { summary: s, budget: b, rows } = d;
  const heading = d.dryRun ? "Ausführungsplan" : "Benchmark";
  const body = rows
    .map(
      (
        r,
      ) => `<tr><td><b>${esc(r.key)}</b> · #${num(r.n)}<br>${esc(r.agent)} ${esc(r.model ?? "")}<br>${esc(r.profile)} · ${esc(r.delivery)}<br>Geplant · ${esc(r.requested?.join(", "))}<br>Bereitgestellt · ${esc(r.staged?.join(", "))}${r.observations?.map((o) => "<br>" + esc(o.skill) + " · " + esc(o.signal)).join("") ?? ""}</td>
 <td>${d.dryRun ? "Geplant" : r.status === "executed" ? "Ausgeführt" : esc(r.status)}<br>${esc(r.check?.verdict)} ${esc(r.check?.failed.join(", "))}<br><small>${r.judge ? "Review · " + esc(r.judge) + (r.review ? (r.review.pass ? " ✓" : " ✗") : "") : "Ohne Review"}</small></td>
 <td>${num(r.usage?.totalTokens)}<br>${num(r.ms)} ms</td><td>${usd(r.cost)}</td>
 <td>${esc(r.delta?.checks)}<br>${esc(r.note)}${r.delta ? "<br>" + delta(r.delta.tokens) + " Tokens · " + delta(r.delta.ms) + " ms<br>Urteil " + (r.delta.quality === undefined ? "–" : r.delta.quality === 0 ? "gleich" : r.delta.quality > 0 ? "verbessert" : "verschlechtert") : ""}</td></tr>`,
    )
    .join("");
  const complete = rows.every((r) => r.cost != null);
  return `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>${heading} · Basset</title>
 <style>*{box-sizing:border-box}body{max-width:1080px;padding:4vw;margin:auto;background:#f4f4ef;color:#143e3d;font:16px/1.5 system-ui}h1{font-size:clamp(34px,6vw,58px);letter-spacing:-.05em;line-height:1.1;margin:20px 0}section,div,details{background:white;border-radius:16px;padding:20px;margin:18px 0}section{display:flex;flex-wrap:wrap;gap:22px;justify-content:space-between}strong{display:block;font-size:26px}small,footer{color:#486765}div{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{text-align:left;padding:12px;border-bottom:1px solid #d9e1df;font-size:14px}summary{cursor:pointer}code{overflow-wrap:anywhere}</style>
 <body><small>BASSET　 /　 ${esc(d.at)}</small><h1>${heading} · ${esc(s.scope)}</h1>
 ${s.from ? "Git-Basis <code>" + esc(s.from.slice(0, 12)) + "</code> · " : ""}${s.discovered} Skills gefunden · ${new Set(rows.map((r) => r.key)).size} Fälle ausgewählt
 <section><span><strong>${rows.length} + ${b.reviews}</strong>Tests + Reviews</span><span><strong>${num(b.tokens)}</strong>Tokens geplant</span><span><strong>${num(b.seconds)} s</strong>Zeit geplant</span><span><strong>${usd(b.usd)}</strong>Kosten geplant</span></section>
 Messdaten für ${b.known} von ${b.calls} Aufrufen · Preise für ${b.priced} von ${b.calls}
 ${!d.dryRun && complete ? " · Hochrechnung mit gemessenen Tokens " + usd(rows.reduce((a, r) => a + r.cost!, 0)) : ""}
 <details><summary>Auswahl vor Fallfilter</summary>${Object.entries(s.reasons)
   .map(([k, v]) => esc(k) + " · " + esc(v))
   .join("<br>")}</details>
 ${s.deleted.length ? "Entfernt · " + esc(s.deleted.join(", ")) : ""}
 ${s.uncovered.length ? "Ohne Testfall · " + esc(s.uncovered.join(", ")) : ""}
 <div>${body ? "<table><thead><tr><th>Fall / Agent</th><th>Status</th><th>Testlauf</th><th>USD inkl. Review</th><th>Zur Baseline</th></tr></thead><tbody>" + body + "</tbody></table>" : "Keine passenden Fälle."}</div>
 <footer>Kosten sind Modellrechnungen mit den angegebenen Tarifen. Die Laufzeit und Tokenzahl je Zeile betreffen nur den Test. Gesamtplanung inkl. Reviews. native = Skill-Aufruf bestätigt, content = vollständiger Text in der Werkzeugausgabe, unknown = kein sicherer Nachweis. Diese Signale belegen keine Befolgung. Reviews sind beratend. Nur konfigurierte Prüfungen entscheiden über bestanden oder fehlgeschlagen.</footer></body></html>`;
}
