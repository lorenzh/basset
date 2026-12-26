import { developers } from "./developers.mjs";
import { tutorial } from "./tutorial.mjs";
import { guide, walkthrough } from "./guide.mjs";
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
const site = "https://basset.losoft.dev/";
const socialPreview = new URL("social-preview.png", site).href;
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
    120,
    28,
    "Select all 120 cases across 24 skills. A change to prose affects 14 cases across three skills.",
  ],
  [
    "changed",
    3,
    6,
    "Select the three cases for prose, the only skill edited in this example.",
  ],
  [
    "affected",
    14,
    28,
    "Include collie and collie-help because they depend on prose. All 14 selected cases need fresh results.",
  ],
  [
    "failed",
    1,
    1,
    "Retry one failed trial from a previous run with its original agent and reviewer. A negative review alone does not count as a failed check.",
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
  "Test skills with agents that speak the Agent Client Protocol (ACP). Run only what changed, compare answers and share an offline HTML report.";
const base = "basset ";
const setup =
  "npm install -g @losoft/basset\ngit clone https://github.com/lorenzh/collie.git";
const benchmark = base + "benchmark --repo ./collie";
const fixture =
  " --fixture-script ./collie/evals/development/collie-worktrees/make-fixture.sh";
const scopeCards = scopes
  .map(([scope, n, fresh, description]) => {
    const retry = scope === "failed";
    const flags = scope === "all" ? fixture : retry ? "" : " --base HEAD";
    const plans = (retry ? ["retry"] : ["incremental", "full"])
      .map((mode) => {
        const total = retry ? 1 : n * 2;
        const runs = mode === "full" ? total : fresh;
        const baseline =
          mode === "full"
            ? ""
            : " --baseline results/benchmark/run.json --out results/next";
        const command =
          benchmark +
          " --scope " +
          scope +
          flags +
          " --mode " +
          mode +
          baseline +
          " --agents claude,codex --review --dry-run";
        return `<div data-plan="${mode}" ${mode === "full" ? "hidden" : ""}>
      <div class="numbers">${[
        [n, "Cases"],
        [total - runs, "Trials reused"],
        [2 * (total - runs), "Calls saved"],
        [2 * runs, "New calls"],
      ]
        .map(([v, k]) => `<div><strong>${v}</strong>${k}</div>`)
        .join("")}</div>
      <div class="meter" aria-hidden="true"><span style="width:${(100 * runs) / total}%"></span></div>
      ${code(command)}</div>`;
      })
      .join("");
    return `<div class="view" data-id="${scope}" ${scope === "all" ? "" : "hidden"}><p>${description}</p>${plans}</div>`;
  })
  .join("");
const docs = [
  [
    "Do the tests catch real bugs?",
    'Basset can inject a known fault into a copy of the result and check whether the tests catch it. <a href="docs/index.html#behavior">Try the zero-limit example →</a>',
  ],
  [
    "Which agents can I use?",
    "Basset uses ACP over standard input and output. Claude and Codex are the two built-in, tested adapters. For another compatible agent, install its adapter and save the first line below as adapters.json. Replace the example command with yours. Only use trusted commands.",
    '{"local":["my-agent","--acp"]}\n\n' +
      benchmark +
      " --adapters adapters.json --agents local --case collie-prose/2 --dry-run",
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
    "Sign in to Claude and Codex locally. Start with one trusted case in full mode to create a baseline. This example starts up to four sessions. Each agent answers once and reviews the other answer. Only run trusted cases. Temporary folders still share your local profile and permissions.",
    base +
      "eval --repo ./collie --case collie-prose/2 --agents claude,codex --review --mode full --local --max-runs 4 --out results/first",
  ],
  [
    "How do I reuse previous results?",
    "A baseline is a saved run.json. After the first live run, keep the same output directory and omit --mode full. Incremental mode reuses matching trials by default. Try the plan below, then replace --dry-run with --local to run it. Change --cache-key when you switch models or external settings.",
    benchmark +
      " --case collie-prose/2 --agents claude,codex --review --out results/first --dry-run",
  ],
  [
    "What does the reviewer see?",
    "A fresh session receives the task, grading criteria, answer, starting files, file changes and available command output in chronological order. Missing evidence can leave a review undecided. Keep private/reviews.html local. It contains reasons and excerpts from the run.",
  ],
  [
    "How do I test setup twice?",
    'Set <code>"repeat": true</code> on a case to repeat its request in a fresh session in the same workspace. Basset compares the visible project text files after each session. With cross-review, budget two answers and one review per agent. For named fixtures, inspect the builder before supplying <code>--fixture-script</code>. A live builder runs with your permissions.',
  ],
  [
    "What counts as a pass?",
    "Executed means the agent answered. Passed and failed come from deterministic checks. Unknown means required evidence is missing. Incomplete means the session or required review did not finish. Reviews are advisory. Share index.html from the output folder and keep private/ local.",
  ],
  [
    "How do I compare two runs?",
    `Use the first run as your baseline. Comparable trials show regressions and recoveries separately from reviewer opinions. The planner estimates time and tokens from matching cases. Add your own USD rates per million tokens to prices.json using the <a href="${project}/blob/main/examples/prices.example.json">example prices file</a> as a template. Missing data stays unknown.`,
    benchmark +
      " --case collie-prose/2 --agents claude,codex --review --mode full --baseline results/first/run.json --prices prices.json --dry-run",
  ],
  [
    "Can I test automatic activation?",
    "The default profile supplies skill text directly. On Linux, the isolated profile stages files for discovery with a fresh home. It requires Bubblewrap and a trusted local login. Staging alone cannot confirm activation. For the installed Collie plugin, the smoke test records native tool calls and recognized file reads. Those signals show access. They cannot establish whether the instructions were followed.",
    base + "smoke --local claude codex",
  ],
];
function page(
  title,
  description,
  navigation,
  content,
  brand = logo,
  path = "",
) {
  const attribute = (value) => esc(value).replaceAll('"', "&quot;");
  const metadata = [
    ["og:type", "website"],
    ["og:title", title],
    ["og:description", description],
    ["og:url", new URL(path, site).href],
    ["og:image", socialPreview],
    ["og:image:type", "image/png"],
    ["og:image:width", "1280"],
    ["og:image:height", "640"],
    [
      "og:image:alt",
      "Basset – Test skills with real agents. A basset hound follows a trail in the mountains.",
    ],
  ].map(
    ([property, value]) =>
      `<meta property="${property}" content="${attribute(value)}">`,
  );
  metadata.push(
    ...[
      ["twitter:card", "summary_large_image"],
      ["twitter:title", title],
      ["twitter:description", description],
      ["twitter:image", socialPreview],
      [
        "twitter:image:alt",
        "Basset – Test skills with real agents. A basset hound follows a trail in the mountains.",
      ],
    ].map(
      ([name, value]) => `<meta name="${name}" content="${attribute(value)}">`,
    ),
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${attribute(description)}">${metadata.join("")}<link rel="icon" href="${mark}"><style>${style}</style></head>
<body id="top"><a class="skip" href="#main">Skip to content</a>
<header class="wrap">${brand}<nav id="links">${navigation}</nav>
<div class="tools">
<a class="github" aria-label="GitHub" href="${project}">${gh}<span>GitHub</span>${icon('<path d="M5 19 19 5M6 5h13v13"/>')}</a>
<button id="menu" aria-label="Menu" aria-expanded="false" aria-controls="links">${icon('<path d="M2 5h20M2 12h20M2 19h20"/>')}</button></div></header>
<main id="main">${content}</main>
<footer class="wrap">${brand}<a href="${project}/issues">Issues</a><a href="#top">Back to top ↑</a></footer>
<div role="status" id="notice"></div><script>${text("app.js")}</script><!-- Font licenses
${text("fonts/dm-sans-LICENSE.txt").replaceAll("--", "- -")}
${text("fonts/fraunces-LICENSE.txt").replaceAll("--", "- -")}
--></body></html>`;
}
const html = page(
  "Basset · Test agent skills",
  intro,
  `<a href="#planner">Planner</a><a href="#start">Quickstart</a><a href="#actions">GitHub Actions</a><a href="reports/index.html">Reports</a><a href="docs/index.html">Docs</a>`,
  `<section class="wrap hero"><div class="intro">
<a class="version" href="https://www.npmjs.com/package/@losoft/basset"><span></span>npm <i>/</i> v${version}</a>
<h1>Test skills with<br><em>real agents<b>.</b></em></h1>
<p>${intro}</p><div class="actions"><a class="primary" href="#start">${link} ${icon('<path d="M12 3v18m-7-7 7 7 7-7"/>')}</a><a class="textlink" href="docs/index.html">${icon('<path d="M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15"/>')} Read the docs</a></div>
</div><img class="art" src="${trail}" alt="" width="780" height="580"></section>
<section id="planner"><div class="wrap installer"><div><h2>Plan before you run.</h2><p>Choose a scope, then compare a full run with one that reuses a saved baseline. Each new trial uses one answer and one review. Incremental examples assume a previous full run in <code>results/benchmark</code>.</p>
<p class="note">Call estimate · Two clients · <a href="https://github.com/lorenzh/collie/tree/bc6308d">Collie snapshot</a> · No live calls</p></div>
<div class="panel"><div class="scope options" role="group" aria-label="Scope">${scopes.map(([id]) => '<button aria-pressed="' + (id === "all") + '" data-scope="' + id + '">' + id + "</button>").join("")}</div>
<div class="modes" role="group" aria-label="Run mode"><button data-mode="incremental" aria-pressed="true">Incremental</button><button data-mode="full" aria-pressed="false">Full</button></div>
<div aria-live="polite">${scopeCards}</div></div></div></section>
<section id="start"><div class="wrap grid section"><div><small>Quickstart</small><h2>Your first dry run.</h2><p>Try the released CLI on Collie using Linux, npm and Git. No login or API key needed for planning.</p><p>Building from source? The development checkout supports Node.js 22.11.0 and newer.</p><a class="textlink" href="docs/index.html#projects">Create a six-case project ${arrow}</a></div>
<div class="steps"><h3>1. Install Basset and clone Collie</h3>${code(setup)}<h3>2. Validate Collie and generate a plan</h3>${code(base + "validate --repo ./collie\n" + benchmark + fixture + " --mode full --agents claude,codex --review --dry-run")}<p>Open <code>results/benchmark/plan.html</code> in your browser. The plan reads the fixture script without executing it. For your first live run, <a href="#live">start with one case</a>.</p></div></div></section>
<section id="actions" class="wrap grid section">
<div><small>GitHub Actions</small><h2>Plan each pull request.</h2>
<p>See which skills a change affects and how many agent calls to expect. The Marketplace Action uses its own version. This example plans pull requests without API keys or model calls.</p>
<a class="primary" href="https://github.com/marketplace/actions/basset-skill-evaluation">${gh} GitHub Marketplace ${arrow}</a>
<a class="textlink" href="https://github.com/lorenzh/collie/blob/main/.github/workflows/checks.yml">See how Collie pins the commit ${arrow}</a></div>
<div class="steps"><h3>Save as <code>.github/workflows/basset.yml</code></h3>
${code(text("example.yml").trim(), "Copy workflow")}
<p>Open the workflow run and download <code>skill-report</code>. Read <code>plan.html</code> in your browser or use <code>plan.json</code> in another tool.</p></div>
</section>
<section class="wrap grid section" id="docs"><div><small>Documentation</small><h2>Working with Basset.</h2><a class="readme textlink" href="docs/index.html">Developer reference ${arrow}</a><a class="readme textlink" href="reports/index.html">How to read a report ${arrow}</a><a class="readme textlink" href="${project}/releases/tag/v${version}">Release notes ${arrow}</a><a class="readme textlink" href="${project}#readme">README ${arrow}</a></div><div class="questions">${docs.map(([q, a, s]) => (q === "How do I run a live evaluation?" ? '<details id="live"><summary>' : "<details><summary>") + q + "</summary><p>" + a + "</p>" + (s ? code(s.trim()) : "") + "</details>").join("")}</div></section>`,
);
mkdirSync("dist/docs", { recursive: true });
write(
  "dist/docs/index.html",
  page(
    "Skill developer reference · Basset",
    "Build evaluations, configure ACP adapters and run incremental benchmarks.",
    '<a href="../index.html">Home</a><a href="../reports/index.html">Reading reports</a><a href="../index.html#docs">FAQ</a>',
    developers(code, text("example.yml"), version),
    logo.replace("#top", "../index.html"),
    "docs/",
  ),
);
mkdirSync("dist/reports", { recursive: true });
write(
  "dist/reports/index.html",
  page(
    "Reading reports · Basset",
    "Understand Basset results, review evidence and decide what to fix with real Collie trials.",
    '<a href="../index.html">Home</a><a href="../docs/index.html">Documentation</a><a href="#reference">Reference</a>',
    `<section class="wrap guidehero"><small>Basset / Report guide</small><h1>Reading <em>reports<b>.</b></em></h1>
<p>Follow one documentation task from the user’s request to a failed check, a one-line diff and a second run.</p></section>
${tutorial()}
${walkthrough()}
<section id="reports" class="wrap grid section"><div><small>Reference</small><h2 id="reference">From results to decisions.</h2><p>Run the examples with <a href="${project}/tree/v${version}"><u>Basset v${version}</u></a> and <a href="https://github.com/lorenzh/collie/tree/v0.2.0"><u>Collie v0.2.0</u></a>.</p></div><div class="questions">${guide(text("../docs/guide.md"), project, esc, code)}</div></section>`,
    logo.replace("#top", "../index.html"),
    "reports/",
  ),
);
for (const name of ["before", "after"])
  write("dist/reports/" + name + ".html", text("examples/" + name + ".html"));
write("dist/index.html", html);
write("dist/social-preview.png", read("social-preview.png"));
write("dist/.nojekyll", "");
write("dist/dm-sans-LICENSE.txt", text("fonts/dm-sans-LICENSE.txt"));

write("dist/fraunces-LICENSE.txt", text("fonts/fraunces-LICENSE.txt"));
write(
  "dist/de.html",
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Redirecting…</title>
<script>location.replace((location.protocol==='file:'?'index.html':'./')+location.search+location.hash)</script>
<noscript><meta http-equiv="refresh" content="0;url=./"></noscript><a href="./">Continue in English</a></html>`,
);
