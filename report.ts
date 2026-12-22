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
const num = (n?: number) => (n == null ? "–" : n.toLocaleString("de-DE"));
const time = (n?: number) =>
  n == null ? "–" : num(Math.round(n / 10) / 100) + " s";
export function render({ at, task, runs }: Data) {
  const cards = runs
    .map((r) => {
      const ok = r.status === "observed";
      const label = ok
        ? "Zugriffe belegt"
        : r.status === "failed"
          ? "Dateien hinterlassen"
          : r.status === "unknown"
            ? "Nachweis offen"
            : "Unvollständig";
      return `<article><header><b>${esc(r.agent)}</b><span class="${ok ? "ok" : "warn"}">${label}</span></header>
 <small>${esc(r.model)} · ACP ${esc(r.version)}</small>
 <section><div><strong>${time(r.ms)}</strong>Laufzeit</div><div><strong>${num(r.usage?.totalTokens)}</strong>Tokens inkl. Cache</div></section>
 <h2>Skill-Zugriffe</h2>
 ${(r.evidence ?? []).map((e) => `<p>${esc(e.skill ?? "Weitere Aktion")} ${esc(e.version ?? "")} · ${esc(e.method)} · ${esc(e.status)}</p>`).join("") || "Keine Signale"}
 ${r.missing?.length ? "<p>Ungeklärt · " + esc(r.missing.join(", ")) + "</p>" : ""}
 <h2>Bewertung</h2>
 ${r.review ? task.rubric.map((c, i) => "<p>" + (r.review!.pass[i] ? "✓ " : "✗ ") + esc(c) + "</p>").join("") + "<small>Geprüft von " + esc(r.review.agent) + " · " + time(r.review.ms) + "</small>" : "Keine Bewertung verfügbar"}
 <details><summary>Messwerte</summary>
 <p>Eingabe ${num(r.usage?.inputTokens)} · Ausgabe ${num(r.usage?.outputTokens)}</p>
 <p>Cache gelesen ${num(r.usage?.cachedReadTokens)} · geschrieben ${num(r.usage?.cachedWriteTokens)}</p>
 <p>Einträge im Testordner ${num(r.files)} · abgelehnte Anfragen ${num(r.denied)}</p></details></article>`;
    })
    .join("");
  return `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Collie · Basset</title>
 <style>*{box-sizing:border-box}body{margin:auto;max-width:1060px;padding:5vw 4vw;background:#f4f4ef;color:#173b3b;font:16px/1.5 system-ui;overflow-wrap:anywhere}
 main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(345px,100%),1fr));gap:18px;margin:26px 0}
 h1{font-size:clamp(34px,5vw,56px);letter-spacing:-.05em;line-height:1.04;margin:22px 0}
 h2,summary{font-size:16px;margin:22px 0 8px}article{background:white;border-radius:20px;padding:clamp(16px,3vw,30px);border:1px solid #d8ded8}
 header,section{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
 b{font-size:25px;text-transform:capitalize}small,footer,section{color:#496768;font-size:14px}
 span{border-radius:20px;padding:5px 12px;font-size:13px;font-weight:650}.ok{background:#d6f5e5}.warn{background:#fff0ca;color:#774000}
 section{margin-top:20px;padding:16px 0;border-block:1px solid #dde6df}strong{display:block;color:#164e4a;font-size:26px}p{margin:5px 0}summary{cursor:pointer;color:#006658}</style>
 <body><small>BASSET　 /　 LOKAL　 ·　 ${esc(at)}</small><h1>Collie &amp; Prose</h1><p>${esc(task.question)}</p><main>${cards}</main>
 <footer>Lokales Profil mit vorhandenen Plugins. Ein erfolgreicher Zugriff belegt keine inhaltliche Befolgung. Agenten melden Tokens unterschiedlich. Kosten unbekannt. Das Review wird separat gemessen.</footer></body></html>`;
}
