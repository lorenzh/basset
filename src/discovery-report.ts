import { describeAccess } from "./activation.ts";
import { reportGuide } from "./report-guide.ts";
import type { Report } from "./discovery.ts";
export function aggregate(data: Report) {
  return [...new Set(data.rows.map((r) => r.agent))].map((agent) => {
    const rows = data.rows.filter((r) => r.agent === agent);
    const statuses: Record<string, number> = Object.create(null);
    const pairs = new Map<string, number>();
    for (const r of rows) {
      statuses[r.status] = (statuses[r.status] ?? 0) + 1;
      const others =
        data.mode === "descriptions"
          ? [r.alternative, ...(r.status === "other" ? [r.primary] : [])]
          : (r.extra ?? []);
      for (const target of r.expected)
        for (const other of others) {
          if (!other || other === target) continue;
          const pair = target + " → " + other;
          pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
        }
    }
    return {
      agent,
      statuses,
      pairs: Object.fromEntries(pairs),
      tokens: rows.every((r) => Number.isFinite(r.tokens))
        ? rows.reduce((n, r) => n + r.tokens!, 0)
        : null,
    };
  });
}
const esc = (x: unknown) =>
  String(x ?? "–")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const counts = (items: Record<string, number>) =>
  Object.entries(items)
    .map(([key, n]) => esc(key) + " × " + esc(n))
    .join(" · ") || "–";
export function discoveryHtml(data: Report) {
  const selection = data.mode === "descriptions";
  const cards = aggregate(data)
    .map(
      (s) =>
        `<article><h2>${esc(s.agent)}</h2><p>${counts(s.statuses)}</p><b>${selection ? "Alternative or different choice" : "Unexpected access"}</b><p>${counts(s.pairs)}</p>${esc(s.tokens)} tokens</article>`,
    )
    .join("");
  const rows = data.rows
    .map((r) => {
      const details = selection
        ? [r.primary, r.alternative]
        : [
            [
              ...(r.observed ?? []),
              ...(r.partial ?? []),
              ...(r.diagnostics ?? []),
            ]
              .sort(
                (a, b) =>
                  (a.first?.start ?? Infinity) - (b.first?.start ?? Infinity),
              )
              .map(describeAccess)
              .join(", "),
            r.missing?.join(", ") || undefined,
            r.extra?.join(", ") || undefined,
          ];
      return (
        "<tr>" +
        [
          [r.agent, r.capability, r.version].filter(Boolean).join(" · "),
          r.id + " #" + r.n,
          r.expected.join(", ") || "none",
          r.allow?.join(", "),
          ...details,
          r.reason ? r.status + " · " + r.reason : r.status,
          r.tokens,
          r.ms,
        ]
          .map((x) => "<td>" + esc(x ?? "–") + "</td>")
          .join("") +
        "</tr>"
      );
    })
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>Basset · Discovery</title>
<style>body{font:16px/1.5 system-ui;background:#f4f4ef;color:#143e3d;margin:5%}section{overflow:auto}div{display:flex;flex-wrap:wrap;gap:1rem;margin:1.5rem 0}article{flex:1 1 260px;padding:1.2rem;background:white;border-radius:1rem}h2{margin:0}td,th{padding:.75rem;text-align:left;border-bottom:1px solid #ddd}table{background:white;border-collapse:collapse;width:100%}th{color:white;background:#143e3d}</style>
<small>BASSET / ${data.dryRun ? "PLAN" : "DISCOVERY"}</small><h1>${selection ? "Description choices" : "Automatic discovery"}</h1>${reportGuide}
<p>${esc(data.inventory.length)} skills · ${esc(data.rows.length)} trials · inventory ${esc(data.revision.slice(0, 12))}</p>
<p>${selection ? "Models chose from names and descriptions. An alternative is a possible overlap, not an observed skill call." : "Native calls and full text in tool output show access. First access ranges show tool updates in this session. Overlapping ranges cannot prove order. Partial reads and failed calls do not count as hits. Unconfirmed lists expected skills without full evidence. Unknown means at least one expected signal was missing. A quiet control cannot prove absence."}</p>
<div>${cards}</div><section><table><thead><tr><th>Agent</th><th>Case</th><th>Expected</th><th>Allowed</th>${selection ? "<th>Choice</th><th>Alternative</th>" : "<th>Observed</th><th>Unconfirmed</th><th>Extra</th>"}<th>Result</th><th>Tokens</th><th>ms</th></tr></thead><tbody>${rows}</tbody></table></section></html>`;
}
