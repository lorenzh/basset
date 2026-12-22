import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
mkdirSync("dist", { recursive: true });
const text = (p) => read(p, "utf8");
const asset = (file, mime) =>
  "data:" + mime + ";base64," + read(file).toString("base64");
const mark = asset("mark.svg", "image/svg+xml");
const trail = asset("trail.svg", "image/svg+xml");
const style = text("style.css").replace(
  "FONT_DATA",
  asset("fonts/dm-sans.woff2", "font/woff2"),
);
const version = JSON.parse(text("../package.json")).version;
const project = "https://github.com/lorenzh/basset";
const icon = (path) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">' +
  path +
  "</svg>";
const arrow = icon('<path d="M4 12h16m-7-7 7 7-7 7"/>');
const gh = icon(
  '<path fill="currentColor" stroke="none" d="M12 .7a11.5 11.5 0 0 0-3.63 22.41c.58.1.79-.25.79-.56v-2.16c-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.7.08-.7.08-.7 1.15.09 1.76 1.18 1.76 1.18 1.02 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.25.45-2.29 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.16 1.18a11 11 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.12 3.05a4.5 4.5 0 0 1 1.18 3.09c0 4.42-2.68 5.39-5.25 5.68.42.36.78 1.05.78 2.13v3.18c0 .31.21.67.79.56A11.5 11.5 0 0 0 12 .7Z"/>',
);
const copy = icon(
  '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5V3H3v13h2"/>',
);
const logo =
  '<a class="brand" href="#top"><img width="44" height="42" src="' +
  mark +
  '" alt="">Basset</a>';
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const scopes = [
  [
    "all",
    108,
    "All 108 cases across 24 skills. Use this for a full check before a release.",
    "Alle 108 Fälle aus 24 Skills. Damit prüfst du vor einem Release das ganze Projekt.",
  ],
  [
    "changed",
    28,
    "Only the four skills with local changes to their instructions or tests.",
    "Nur die vier Skills, deren Anweisungen oder Tests lokal geändert wurden.",
  ],
  [
    "affected",
    31,
    "Four skills changed. Basset adds collie-help because it loads prose, one of the changed skills.",
    "Vier Skills haben sich geändert. Basset ergänzt collie-help, weil dieser Skill die geänderten prose-Regeln lädt.",
  ],
  [
    "failed",
    1,
    "One failed trial in an earlier prototype run. Today, a negative review alone no longer counts as a failed test.",
    "Ein fehlgeschlagener Versuch aus einem früheren Prototyp-Lauf. Ein negatives Review allein gilt heute nicht mehr als Testfehler.",
  ],
];
for (const de of [false, true]) {
  const t = (en, ger) => (de ? ger : en);
  const lang = t("en", "de");
  const file = t("index.html", "de.html");
  const code = (s) =>
    '<div class="snippet"><button class="copy" aria-label="' +
    t("Copy command", "Befehl kopieren") +
    '">' +
    copy +
    "</button><pre><code>" +
    esc(s) +
    "</code></pre></div>";
  const link = t("Get started", "Loslegen");
  const plan = t("Try the planner", "Planer testen");
  const intro = t(
    "Basset is a CLI for testing agent skills with Claude and Codex. Plan your runs, compare results and share an offline HTML report.",
    "Mit Basset testest du Skills für Claude und Codex im Terminal. Plane Läufe, vergleiche Ergebnisse und teile den HTML-Bericht offline.",
  );
  const base = "node dist/cli.js ";
  const setup =
    "git clone https://github.com/lorenzh/collie.git\ngit clone https://github.com/lorenzh/basset.git\ncd basset\nnpm ci\nnpm run build";
  const benchmark = base + "benchmark --repo ../collie";
  const scopeCards = scopes
    .map(([scope, n, en, ger]) => {
      const trials = scope === "failed" ? 1 : n * 2;
      const flags = ["changed", "affected"].includes(scope)
        ? " --base HEAD"
        : scope === "failed"
          ? " --baseline results/first/run.json"
          : "";
      return (
        '<div class="view" data-id="' +
        scope +
        '" ' +
        (scope === "affected" ? "" : "hidden") +
        "><p>" +
        t(en, ger) +
        '</p><div class="numbers">' +
        [
          [n, t("Cases", "Fälle")],
          [trials, t("Agent runs", "Testläufe")],
          [trials, "Reviews"],
          [trials * 2, t("Total calls", "Aufrufe")],
        ]
          .map(([v, k]) => "<div><strong>" + v + "</strong>" + k + "</div>")
          .join("") +
        "</div>" +
        code(
          benchmark +
            " --scope " +
            scope +
            flags +
            " --agents claude,codex --review --dry-run",
        ) +
        "</div>"
      );
    })
    .join("");
  const docs = [
    [
      t("How do I write a test case?", "Wie schreibe ich einen Testfall?"),
      t(
        "For skills/rewrite/SKILL.md, add evals/rewrite/evals.json. The agent gets the prompt and skill text. The reviewer gets the expected result separately. These checks look for exact, case-sensitive text.",
        "Für skills/rewrite/SKILL.md legst du evals/rewrite/evals.json an. Der Agent bekommt Aufgabe und Skilltext. Die Erwartung erhält der Reviewer separat. Die Prüfungen beachten Groß- und Kleinschreibung.",
      ),
      JSON.stringify(
        {
          skill_name: "rewrite",
          evals: [
            {
              id: "preserve-flag",
              prompt:
                "Shorten this line. Version 1.4 introduces the --csv flag.",
              expected_output: "Shorter text preserving version and flag.",
              checks: { contains: ["1.4", "--csv"], excludes: ["--json"] },
              files: [],
            },
          ],
        },
        null,
        2,
      ),
    ],
    [
      t(
        "How do I run a live evaluation?",
        "Wie starte ich einen echten Testlauf?",
      ),
      t(
        "Sign in to Claude and Codex locally. This example starts up to four sessions. Each agent answers once and reviews the other answer. Only run trusted cases. Temporary folders still share your local profile and permissions.",
        "Melde dich lokal bei Claude und Codex an. Beide antworten einmal und prüfen die jeweils andere Antwort. So entstehen bis zu vier Sitzungen. Nutze nur vertrauenswürdige Fälle. Die temporären Ordner teilen sich dein lokales Profil und deine Berechtigungen.",
      ),
      base +
        "eval --repo ../collie --case prose/2 --agents claude,codex --review --local --max-runs 4 --out results/first",
    ],
    [
      t("What counts as a pass?", "Wann gilt ein Test als bestanden?"),
      t(
        "Executed means the agent answered. Passed and failed come from deterministic checks. Unknown means required evidence is missing. Incomplete means the session or required review did not finish. Reviews are advisory. Share index.html from the output folder and keep private/ local.",
        "Executed bedeutet, dass der Agent geantwortet hat. Passed und failed ergeben sich aus festen Prüfregeln. Bei unknown fehlen Belege, bei incomplete blieb ein Lauf oder Review unvollständig. Reviews sind Empfehlungen. Teile index.html aus dem Ergebnisordner und behalte private/ lokal.",
      ),
    ],
    [
      t("How do I compare two runs?", "Wie vergleiche ich zwei Läufe?"),
      t(
        "Use the first run as your baseline. The planner estimates time and tokens from matching cases. Add your own USD rates per million tokens to prices.json using prices.example.json as a template. Missing data stays unknown.",
        "Der erste Lauf bildet die Vergleichsbasis. Der Planer schätzt Zeit und Tokens aus passenden Fällen. Nutze prices.example.json als Vorlage für eigene Preise in USD pro Million Tokens in prices.json. Fehlende Werte bleiben offen.",
      ),
      benchmark +
        " --case prose/2 --agents claude,codex --review --baseline results/first/run.json --prices prices.json --dry-run",
    ],
    [
      t(
        "Can I test automatic activation?",
        "Kann ich die automatische Aktivierung testen?",
      ),
      t(
        "The benchmark supplies the local skill text directly. For the installed Collie plugin, the smoke test records native tool calls and recognized file reads. Those signals show access. They cannot establish whether the instructions were followed.",
        "Der Benchmark übergibt den lokalen Skilltext direkt. Beim installierten Collie-Plugin erfasst der Smoke-Test Skill-Aufrufe und erkannte Dateizugriffe. Ob der Agent die Anweisungen befolgt hat, musst du getrennt prüfen.",
      ),
      base + "smoke --local claude codex",
    ],
    [
      t("How do I use GitHub Actions?", "Wie nutze ich GitHub Actions?"),
      t(
        "Save the workflow in .github/workflows/basset.yml in your skills repository. It uploads the plan as HTML and JSON without starting agents. Pin the action to a reviewed commit for production.",
        "Speichere den Workflow im Skills-Repo unter .github/workflows/basset.yml. Er lädt den Plan als HTML und JSON hoch, ohne Agenten zu starten. Nutze für den produktiven Einsatz einen geprüften Commit der Action.",
      ),
      text("example.yml"),
    ],
  ];
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Basset · ${t("Test agent skills", "Agent Skills testen")}</title><meta name="description" content="${intro}"><link rel="icon" href="${mark}"><style>${style}</style></head>
<body id="top"><a class="skip" href="#main">${t("Skip to content", "Zum Inhalt")}</a>
<div class="sky"><header class="wrap">${logo}<nav><a href="#planner">${t("Planner", "Planer")}</a><a href="#start">${t("Quickstart", "Schnellstart")}</a><a href="#docs">${t("Docs", "Doku")}</a></nav>
<a class="lang" href="${t("de.html", "index.html")}" lang="${t("de", "en")}" aria-label="${t("Deutsch", "English")}">${icon('<circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/>')}${t("DE", "EN")}</a>
<a class="git" aria-label="GitHub" href="${project}">${gh} GitHub</a></header>
</div><main id="main"><div class="sky"><div class="wrap hero"><div class="pitch">
<a class="version" href="${project}/blob/main/package.json">v${version} <span>·</span> ${t("Source preview", "Vorabversion")}</a>
<h1>${t("Test your skills<br>with <em>real agents.</em>", "Teste Skills mit<br><em>echten Agenten.</em>")}</h1>
<p>${intro}</p><div class="actions"><a class="primary" href="#start">${link} ${arrow}</a><a href="#planner">${icon('<path d="m4 6 6 6-6 6m9 0h7"/>')}${plan}</a></div>
</div><img class="trail" src="${trail}" alt="" width="760" height="510"></div></div>
<section class="wrap section grid" id="planner"><div><small>${t("Interactive example", "Interaktives Beispiel")}</small><h2>${t("Plan before <br>you run.", "Erst planen, <br>dann testen.")}</h2><p>${t("Choose which skills to test. See how many calls each scope would make with two agents and cross-review.", "Wähle den Testumfang. Du siehst, wie viele Aufrufe zwei Agenten mit gegenseitigem Review benötigen.")}</p>
<p class="note">${t("Based on a local", "Beispiel aus einem lokalen")} <a href="https://github.com/lorenzh/collie">Collie</a>${t(" snapshot. No agents run here.", "-Stand. Hier starten keine Agenten.")}</p></div>
<div class="panel"><div class="scope" role="group" aria-label="${t("Scope", "Testumfang")}">${scopes.map(([id]) => '<button aria-pressed="' + (id === "affected") + '" data-scope="' + id + '">' + id + "</button>").join("")}</div>
<div aria-live="polite">${scopeCards}</div></div></section>
<section id="start"><div class="wrap grid section"><div><small>${t("Quickstart", "Schnellstart")}</small><h2>${t("Your first dry run.", "Dein erster Testplan.")}</h2><p>${t("Build Basset from source on Linux with Git, Node.js 24.12+ and npm. Use Collie as a sample project. No login or API key needed.", "Baue Basset unter Linux mit Git, Node.js ab 24.12 und npm. Als Testprojekt dient Collie. Dafür brauchst du weder Anmeldung noch API-Schlüssel.")}</p></div>
<div class="steps"><h3>1. ${t("Clone both projects and build Basset", "Beide Projekte klonen und Basset bauen")}</h3>${code(setup)}<h3>2. ${t("Validate Collie and generate a plan", "Collie prüfen und einen Plan erzeugen")}</h3>${code(base + "validate --repo ../collie\n" + benchmark + " --agents claude,codex --dry-run")}<p>${t("Open", "Öffne")} <code>results/benchmark/plan.html</code> ${t("in your browser.", "im Browser.")}</p></div></div></section>
<section class="wrap grid section" id="docs"><div><small>${t("Documentation", "Dokumentation")}</small><h2>${t("Working with Basset.", "Basset im Einsatz.")}</h2><a class="readme" href="${project}#readme">README ${arrow}</a></div><div>${docs.map(([q, a, s]) => "<details><summary>" + q + "</summary><p>" + a + "</p>" + (s ? code(s.trim()) : "") + "</details>").join("")}</div></section></main>
<footer class="wrap">${logo}<a href="${project}/issues">Issues</a><a href="#top">${t("Back to top", "Nach oben")} ↑</a></footer>
<div role="status" id="notice"></div><script>${text("app.js")}</script><!-- DM Sans license
${text("fonts/dm-sans-LICENSE.txt").replaceAll("--", "- -")}
--></body></html>`;
  write("dist/" + file, html);
}
write("dist/.nojekyll", "");
write("dist/dm-sans-LICENSE.txt", text("fonts/dm-sans-LICENSE.txt"));
