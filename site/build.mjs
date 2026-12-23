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
const style = text("style.css").replace(/fonts\/([a-z-]+\.woff2)/g, (path) =>
  asset(path, "font/woff2"),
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
  ],
  [
    "changed",
    28,
    "Only the four skills with local changes to their instructions or tests.",
  ],
  [
    "affected",
    31,
    "Four skills changed. Basset adds collie-help because it loads prose, one of the changed skills.",
  ],
  [
    "failed",
    1,
    "One failed trial in an earlier prototype run. Today, a negative review alone no longer counts as a failed test.",
  ],
];
const code = (s, label = "Copy command") =>
  '<div class="snippet"><button class="copy" aria-label="' +
  label +
  '">' +
  copy +
  "</button><pre><code>" +
  esc(s) +
  "</code></pre></div>";
const link = "Get started";
const intro =
  "Test skills with agents that speak the Agent Client Protocol (ACP). Plan runs in your terminal, compare results and share an offline HTML report.";
const base = "basset ";
const setup =
  "npm install -g @losoft/basset\ngit clone https://github.com/lorenzh/collie.git";
const benchmark = base + "benchmark --repo ./collie";
const scopeCards = scopes
  .map(([scope, n, en]) => {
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
      en +
      '</p><div class="numbers">' +
      [
        [n, "Cases"],
        [trials, "Agent runs"],
        [trials, "Reviews"],
        [trials * 2, "Total calls"],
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
    "Which agents can I use?",
    "Basset uses ACP over standard input and output. Claude and Codex are the two built-in, tested adapters. For another compatible agent, install its adapter and save the first line below as adapters.json. Replace the example command with yours. Only use trusted commands.",
    '{"local":["my-agent","--acp"]}\n\n' +
      benchmark +
      " --adapters adapters.json --agents local --case prose/2 --dry-run",
  ],

  [
    "How do I write a test case?",
    "For skills/rewrite/SKILL.md, add evals/rewrite/evals.json. The agent gets the prompt and skill text. The reviewer gets the expected result separately. These checks look for exact, case-sensitive text.",
    JSON.stringify(
      {
        skill_name: "rewrite",
        evals: [
          {
            id: "preserve-flag",
            prompt: "Shorten this line. Version 1.4 introduces the --csv flag.",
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
    "How do I run a live evaluation?",
    "For this example, sign in to Claude and Codex locally. This example starts up to four sessions. Each agent answers once and reviews the other answer. Only run trusted cases. Temporary folders still share your local profile and permissions.",
    base +
      "eval --repo ./collie --case prose/2 --agents claude,codex --review --local --max-runs 4 --out results/first",
  ],
  [
    "What counts as a pass?",
    "Executed means the agent answered. Passed and failed come from deterministic checks. Unknown means required evidence is missing. Incomplete means the session or required review did not finish. Reviews are advisory. Share index.html from the output folder and keep private/ local.",
  ],
  [
    "How do I compare two runs?",
    `Use the first run as your baseline. Comparable trials show regressions and recoveries separately from reviewer opinions. The planner estimates time and tokens from matching cases. Add your own USD rates per million tokens to prices.json using the <a href="${project}/blob/main/examples/prices.example.json">example prices file</a> as a template. Missing data stays unknown.`,
    benchmark +
      " --case prose/2 --agents claude,codex --review --baseline results/first/run.json --prices prices.json --dry-run",
  ],
  [
    "Can I test automatic activation?",
    "The default profile supplies skill text directly. On Linux, the isolated profile stages files for discovery with a fresh home. It requires Bubblewrap and a trusted local login. Staging alone cannot confirm activation. For the installed Collie plugin, the smoke test records native tool calls and recognized file reads. Those signals show access. They cannot establish whether the instructions were followed.",
    base + "smoke --local claude codex",
  ],
];
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Basset · Test agent skills</title><meta name="description" content="${intro}"><link rel="icon" href="${mark}"><style>${style}</style></head>
<body id="top"><a class="skip" href="#main">Skip to content</a>
<header class="wrap">${logo}<nav id="links"><a href="#planner">Planner</a><a href="#start">Quickstart</a><a href="#actions">GitHub Actions</a><a href="#docs">Docs</a></nav>
<div class="tools">
<a class="github" aria-label="GitHub" href="${project}">${gh}<span>GitHub</span>${icon('<path d="M5 19 19 5M6 5h13v13"/>')}</a>
<button id="menu" aria-label="Menu" aria-expanded="false" aria-controls="links">${icon('<path d="M2 5h20M2 12h20M2 19h20"/>')}</button></div></header>
<main id="main"><section class="wrap hero"><div class="intro">
<a class="version" href="https://www.npmjs.com/package/@losoft/basset"><span></span>npm <i>/</i> v${version}</a>
<h1>Test skills with<br><em>real agents<b>.</b></em></h1>
<p>${intro}</p><div class="actions"><a class="primary" href="#start">${link} ${icon('<path d="M12 3v18m-7-7 7 7 7-7"/>')}</a><a class="textlink" href="#docs">${icon('<path d="M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15"/>')} Read the docs</a></div>
</div><img class="art" src="${trail}" alt="" width="780" height="580"></section>
<section id="planner"><div class="wrap installer"><div><h2>Plan before you run.</h2><p>Compare four scopes with two agents and cross-review.</p>
<p class="note">Example from <a href="https://lorenzh.github.io/collie/">Collie</a> · No live calls</p></div>
<div class="panel"><div class="scope options" role="group" aria-label="Scope">${scopes.map(([id]) => '<button aria-pressed="' + (id === "affected") + '" data-scope="' + id + '">' + id + "</button>").join("")}</div>
<div aria-live="polite">${scopeCards}</div></div></div></section>
<section id="start"><div class="wrap grid section"><div><small>Quickstart</small><h2>Your first dry run.</h2><p>Install the CLI on Linux with Node.js 24.12+ and npm, then try it on Collie with Git. No login or API key needed.</p></div>
<div class="steps"><h3>1. Install Basset and clone Collie</h3>${code(setup)}<h3>2. Validate Collie and generate a plan</h3>${code(base + "validate --repo ./collie\n" + benchmark + " --agents claude,codex --dry-run")}<p>Open <code>results/benchmark/plan.html</code> in your browser.</p></div></div></section>
<section id="actions" class="wrap grid section">
<div><small>GitHub Actions</small><h2>Plan each pull request.</h2>
<p>See which skills a change affects and how many agent calls to expect. This workflow runs without API keys or model calls.</p>
<a class="primary" href="https://github.com/marketplace/actions/basset-skill-evaluation">${gh} GitHub Marketplace ${arrow}</a>
<a class="textlink" href="https://github.com/lorenzh/collie/blob/main/.github/workflows/checks.yml">See how Collie pins the commit ${arrow}</a></div>
<div class="steps"><h3>Save as <code>.github/workflows/basset.yml</code></h3>
${code(text("example.yml").trim(), "Copy workflow")}
<p>Open the workflow run and download <code>skill-report</code>. Read <code>plan.html</code> in your browser or use <code>plan.json</code> in another tool.</p></div>
</section>
<section class="wrap grid section" id="docs"><div><small>Documentation</small><h2>Working with Basset.</h2><a class="readme textlink" href="${project}#readme">README ${arrow}</a></div><div class="questions">${docs.map(([q, a, s]) => "<details><summary>" + q + "</summary><p>" + a + "</p>" + (s ? code(s.trim()) : "") + "</details>").join("")}</div></section></main>
<footer class="wrap">${logo}<a href="${project}/issues">Issues</a><a href="#top">Back to top ↑</a></footer>
<div role="status" id="notice"></div><script>${text("app.js")}</script><!-- Font licenses
${text("fonts/dm-sans-LICENSE.txt").replaceAll("--", "- -")}
${text("fonts/fraunces-LICENSE.txt").replaceAll("--", "- -")}
--></body></html>`;
write("dist/index.html", html);
write("dist/.nojekyll", "");
write("dist/dm-sans-LICENSE.txt", text("fonts/dm-sans-LICENSE.txt"));

write("dist/fraunces-LICENSE.txt", text("fonts/fraunces-LICENSE.txt"));
write(
  "dist/de.html",
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Redirecting…</title>
<script>location.replace((location.protocol==='file:'?'index.html':'./')+location.search+location.hash)</script>
<noscript><meta http-equiv="refresh" content="0;url=./"></noscript><a href="./">Continue in English</a></html>`,
);
