import { buildManual } from "./manual/layout.mjs";
import { developers } from "./developers.mjs";
import { reports } from "./guide.mjs";
import { forecasts, projectCommands, release, setup } from "./project.mjs";
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
  readdirSync,
  cpSync,
  rmSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const project = "https://github.com/lorenzh/basset";
const site = "https://basset.losoft.dev/";
const symbols = {
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H4a1 1 0 0 0-1 1v11h2"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  github:
    '<path fill="currentColor" stroke="none" d="M12 .7a11.5 11.5 0 0 0-3.63 22.41c.58.1.79-.25.79-.55v-2.14c-3.2.69-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.69 1.25 3.34.95.1-.74.4-1.25.73-1.53-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.12-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.24 2.76.12 3.05.74.8 1.18 1.83 1.18 3.09 0 4.42-2.7 5.4-5.27 5.68.42.36.78 1.06.78 2.14v3.15c0 .31.21.66.8.55A11.5 11.5 0 0 0 12 .7Z"/>',
};
const icon = (name) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${symbols[name]}</svg>`;
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const code = (s, label = "Copy commands") =>
  `<div class="code"><pre tabindex="0" role="region" aria-label="${label.replace(/^Copy (.)/, (_, c) => c.toUpperCase())}"><code>${esc(s)}</code></pre><button class="copy" type="button" aria-label="${label}">${icon("copy")}<span>Copy</span></button></div>`;

// A run from 2026-12-23 with Basset 0.x: Collie’s skill for documentation, with
// a wrong instruction added on purpose. Its report is site/examples/before.html
// in the tag v0.8.0.
const run = {
  prompt:
    "Write a short README for someone who has never exported a report. They should be able to try it straight away using the example.",
  results: [
    [
      "Claude Code",
      "Failed",
      "Wrote the README, but it also changed the program. That had to stay as it was.",
    ],
    ["Codex", "Passed", "Wrote the README and left the program alone."],
  ],
};
const tests = [
  [
    "Does it open the skill?",
    "Write one request that fits your skill and one that doesn’t. Basset checks if the agent opens it for the first and leaves it alone for the second.",
  ],
  [
    "Is the answer right?",
    "You write down what the answer has to be, what has to be in it, or what must not be in it.",
  ],
  [
    "Does it leave your files alone?",
    "Basset compares the folder before and after the task. If something has changed, the check fails.",
  ],
  [
    "Can you change your mind?",
    "First the screwdriver, then the laser meter, then nothing at all. That’s one conversation, and every message has its own checks.",
  ],
];
const questions = [
  [
    "Which agents can I test with?",
    "Claude and Codex, with your own login. For another agent you have to register an adapter in TypeScript, and only local models work that way.",
  ],
  [
    "Does it cost anything?",
    "Planning and checking files is free, because no agent starts. A live run uses your own account with the provider. Basset shows you the number of sessions before, but it can’t tell you the price.",
  ],
  [
    "How do I start real agents?",
    'You need Linux on x64 and three extra flags, so it can’t happen by accident. Start with one case and one agent. <a href="docs/agents-and-acp/index.html">What to check before</a>',
  ],
  [
    "What does “pass” mean?",
    "The check you wrote was fine. It doesn’t say that the whole answer is good. If Basset couldn’t see enough, the result is “unclear”, not “pass”.",
  ],
  [
    "Can it tell me if my skill helps?",
    "It can run the same task with and without the skill and show you both. That’s experimental, and one task doesn’t tell you much. For my own skills I used many different tasks.",
  ],
  [
    `I still have ${release.stable}. What now?`,
    `Nothing breaks, <code>npm install @losoft/basset</code> still gives you ${release.stable}. The new version has other commands and can’t read your old cases. <a href="docs/migration/index.html">Try both side by side</a>`,
  ],
];
const others = [
  [
    "collie",
    "Collie",
    "Your guide for software projects. Say what you want to build, and it picks the right skill.",
    562,
    820,
  ],
  [
    "taube",
    "Taube",
    "Use one harness to run the others. Claude Code can ask Codex for a review, for example.",
    329,
    400,
  ],
  [
    "seal",
    "Seal",
    "An MCP server that lets your AI agent slice, print and calibrate on your 3D printer.",
    664,
    820,
  ],
];
const family = (base) => `<nav class="p-family" aria-label="Projects by Lorenz Hilpert"><a href="https://losoft.dev/">losoft.dev</a><ul>
${["Collie", "Basset", "Taube", "Seal"]
  .map((name) => {
    const id = name.toLowerCase();
    const own = name === "Basset";
    return `<li><a href="${own ? base + "index.html" : `https://${id}.losoft.dev/`}"${own ? ' aria-current="true"' : ""}><img src="${base}brand/${id}-logo.webp" alt="" width="22" height="22">${name}</a></li>`;
  })
  .join("\n")}
</ul></nav>`;

const home = `<div class="p-hero"><div class="p-wrap">
<div><h1>Find out whether a skill works.</h1>
<p class="p-lead">Basset gives a real agent a task and checks what it does. Did it open the skill? Is the answer right? Did it leave your files alone?</p>
<div class="p-actions"><a class="p-button is-main" href="docs/installation/index.html">Get started</a><a class="p-button" href="docs/index.html">Documentation</a></div></div>
<div class="p-stage"><img class="p-animal" src="brand/basset.webp" alt="Basset, a basset hound folded from paper, with a magnifying glass" width="WIDTH" height="HEIGHT">
<div class="p-card"><p class="p-bubble">${run.prompt}</p>
<ul class="p-steps">${run.results.map(([who, result, did]) => `<li><b>${who}</b><span>${result}</span><p>${did}</p></li>`).join("")}</ul>
<p class="p-source">I’d hidden a wrong instruction in the skill. Claude Code followed it, and Basset noticed. Tested with an earlier version of Basset.</p></div></div>
</div></div>
<section class="p-wrap section story"><h2>Does the agent even use it?</h2>
<p>I write skills for my coding agents. A skill that nobody opens is useless, and you can’t tell from the answer. Maybe the agent read it, or maybe it came up with the same thing by itself.</p>
<p>So I built Basset. It starts a real agent in a fresh session, gives it a task and writes down what happens.</p></section>
<section class="p-wrap section" id="results"><h2>My agents didn’t</h2><div class="result">
<div><p>I asked Claude Code and Codex which of my 24 skills fits a request. They were right every time. Then I gave them real work, and they rarely opened one.</p>
<p>A short rule in the project changed that. It isn’t free: both together used 86% more tokens. And every request ran only once, so the numbers will move.</p>
<p><a href="https://losoft.dev/notes/basset-does-the-agent-use-the-skill/">Read the whole test</a></p></div>
<table><caption>Requests where the agent opened the right skill, tested with an earlier version of Basset</caption><thead><tr><th scope="col">Agent</th><th scope="col">Without the rule</th><th scope="col">With the rule</th></tr></thead>
<tbody><tr><th scope="row">Claude Code</th><td>4 of 11</td><td>10 of 11</td></tr><tr><th scope="row">Codex</th><td>2 of 11</td><td>11 of 11</td></tr></tbody></table></div></section>
<section class="p-wrap section" id="tests"><h2>What you can test</h2>
<div class="facts">${tests.map(([title, does]) => `<article class="fact"><h3>${title}</h3><p>${does}</p></article>`).join("")}</div>
<p class="after"><a href="docs/index.html#cases">See the earlier project examples</a></p></section>
<section class="p-wrap section" id="start"><h2>Try the earlier demo without an agent</h2>
<p class="intro">You need Node.js 22.11 or newer, npm and Bash. No agent starts here, so you don’t need a login and it costs nothing. This example uses the earlier project format with release candidate ${release.version}. For a new JSON suite, <a href="docs/installation/index.html">start with Installation</a>.</p>
<div class="text"><h3>Install it into a temporary folder</h3>${code(setup, "Copy installation and demo setup")}
<h3>Create the sample project and see the plan</h3>${code(projectCommands.init + "\n" + projectCommands.plan, "Copy the first two commands")}
<p>The sample skill writes return slips for a workshop that lends tools. The plan shows what a complete run would take: 40 sessions with two agents.</p>
<p><a href="docs/index.html#projects">What to do next</a></p></div></section>
<section class="p-wrap section" id="planner"><h2>You don’t have to run everything</h2>
<p class="intro">A session is one conversation with an agent. Pick what you want to know, and see how many it takes in the sample project.</p>
<div class="pills options" hidden role="group" aria-label="What to run">${forecasts.map(({ label }, i) => `<button type="button" aria-pressed="${!i}">${label}</button>`).join("")}</div>
${forecasts.map(({ label, command, sessions, turns, description }) => `<div class="command plan"><strong>${label}</strong><p class="count"><b>${sessions}</b> ${sessions === 1 ? "session" : "sessions"}, <b>${turns}</b> messages</p><p>${description}</p>${code(command, "Copy command: " + label)}</div>`).join("")}</section>
<section class="p-wrap section" id="docs"><h2>Questions</h2><div class="questions">${questions.map(([q, a]) => `<details><summary>${q}</summary><p class="answer">${a}</p></details>`).join("")}</div></section>`;

const size = (file) => {
  // Lossy WebP with alpha: the canvas size is in the VP8X header.
  const data = read(file);
  if (data.toString("latin1", 12, 16) !== "VP8X") throw Error("Unexpected image " + file);
  return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
};
const [width, height] = size("brand/basset.webp");

function page({ title, info, content, path = "" }) {
  const base = path ? "../" : "";
  const start = path ? "../index.html" : "";
  const canonical = site + path;
  const attribute = (value) => esc(value).replaceAll('"', "&quot;");
  const current = (id) => (path === id ? ' aria-current="page"' : "");
  const alt =
    "Basset, a basset hound folded from paper, next to the words: Find out whether a skill works.";
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="basset-version" content="${release.version}">
<meta name="basset-dist-tag" content="${release.distTag}">
<meta name="description" content="${attribute(info)}">
<meta name="theme-color" content="#e8f1fd" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0e1a34" media="(prefers-color-scheme: dark)">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website"><meta property="og:url" content="${canonical}">
<meta property="og:title" content="${attribute(title)}"><meta property="og:description" content="${attribute(info)}">
<meta property="og:image" content="${site}social-preview.png"><meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1280"><meta property="og:image:height" content="640"><meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${base}brand/icon.png"><link rel="apple-touch-icon" href="${base}brand/apple-touch-icon.png">
<link rel="stylesheet" href="${base}base.css"><link rel="stylesheet" href="${base}style.css"><script defer src="${base}app.js"></script></head>
<body id="top"><a class="skip" href="#main">Skip to content</a>
${family(base)}
<header class="head"><div class="p-wrap"><a class="brand" href="${start}#top"><img src="${base}brand/basset-logo.webp" alt="" width="36" height="36">Basset</a>
<nav id="links" aria-label="Basset"><a href="${start}#tests">What it tests</a><a href="docs/installation/index.html">Get started</a><a href="${base}reports/index.html"${current("reports/")}>Reports</a><a href="${base}docs/index.html"${current("docs/")}>Docs</a></nav>
<a class="icon-link" href="${project}" aria-label="Basset on GitHub">${icon("github")}</a>
<button id="menu" type="button" aria-label="Menu" aria-expanded="false" aria-controls="links">${icon("menu")}</button></div></header>
<main id="main">${content}
<section class="p-wrap p-more" aria-labelledby="more"><h2 id="more">My other projects</h2><div class="p-more-grid">
${others.map(([id, name, does, w, h]) => `<a class="p-project ${id}" href="https://${id}.losoft.dev/"><img src="${base}brand/${id}.webp" alt="" loading="lazy" width="${w}" height="${h}"><span><strong>${name}</strong><span>${does}</span></span></a>`).join("\n")}
</div></section></main>
<footer class="p-footer"><div class="p-wrap">
<nav aria-label="More about Basset"><a href="${project}/blob/main/docs/release-candidate.md">Release candidate ${release.version}</a><a href="https://www.npmjs.com/package/@losoft/basset">npm</a><a href="${project}/issues">Issues</a><a href="${project}">GitHub</a></nav>
<nav aria-label="Legal"><a href="https://losoft.dev/imprint/">Imprint</a><a href="https://losoft.dev/privacy/">Privacy</a></nav>
<p>By <a href="https://losoft.dev/">Lorenz Hilpert</a>. Open source under the <a href="${base}LICENSE.txt">${release.license}</a> license. Fonts: <a href="${base}onest-LICENSE.txt">Onest</a> and <a href="${base}jetbrains-mono-LICENSE.txt">JetBrains Mono</a>.</p></div></footer>
<div id="status" role="status" aria-live="polite"></div></body></html>`;
}

rmSync("dist", { recursive: true, force: true });
for (const folder of ["docs", "reports"])
  mkdirSync("dist/" + folder, { recursive: true });
for (const asset of [
  "brand",
  "fonts",
  "release.json",
  "social-preview.png",
  "base.css",
  "style.css",
  "app.js",
])
  cpSync(asset, "dist/" + asset, { recursive: true });
write(
  "dist/index.html",
  page({
    title: "Basset: find out whether a skill works",
    info: "Basset gives a real agent a task and checks what it does. Did it open the skill? Is the answer right? Did it leave your files alone?",
    content: home.replace("WIDTH", width).replace("HEIGHT", height),
  }),
);
cpSync("../LICENSE", "dist/LICENSE.txt");
for (const font of ["onest", "jetbrains-mono"])
  cpSync(`fonts/${font}-LICENSE.txt`, `dist/${font}-LICENSE.txt`);
write("dist/.nojekyll", "");

buildManual(developers(code), reports(code));

// Some pages have two paths, so the sitemap takes the canonical links.
const addresses = new Set(
  readdirSync("dist", { recursive: true })
    .filter((file) => file.endsWith("index.html"))
    .sort()
    .map(
      (file) =>
        read("dist/" + file, "utf8").match(/rel="canonical" href="([^"]+)"/)[1],
    ),
);
write(
  "dist/sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...addresses].map((address) => `<url><loc>${address}</loc></url>`).join("\n")}
</urlset>
`,
);
write(
  "dist/robots.txt",
  `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`,
);
