import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { developers } from "./developers.mjs";
import { reports } from "./guide.mjs";
import { forecasts, release } from "./project.mjs";

const here = (file) => new URL(file, import.meta.url);
const read = (file) => readFileSync(here(file), "utf8");
const data = (file, mime) =>
  `data:${mime};base64,${readFileSync(here(file)).toString("base64")}`;
const style = read("style.css").replace(/fonts\/[a-z-]+\.woff2/g, (file) =>
  data(file, "font/woff2"),
);
const logo = data("mark.svg", "image/svg+xml");
const artwork = data("trail.svg", "image/svg+xml");

function code(source, label = "Copy command") {
  const safe = source.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<div class="snippet"><pre><code>${safe}</code></pre>
    <div><button hidden aria-label="${label}">Copy</button><span role="status"></span></div></div>`;
}

const home = `<section class="hero">
  <div>
    <p class="eyebrow">Release candidate ${release.version} · Project format 1</p>
    <h1>Test skills with <em>real agents</em><span>.</span></h1>
    <p>Check a skill’s files, plan a conversation and find out which answers meet your rules. Start offline with the six included cases.</p>
    <div class="actions"><a class="primary" href="docs/index.html#setup">Get started <span aria-hidden="true">→</span></a>
    <a href="#planner">Explore the plan ↓</a></div>
  </div>
  <img src="${artwork}" alt="A basset hound follows a butterfly on a mountain trail." width="780" height="580">
</section>
<section class="planner" id="planner" data-choices>
  <p class="eyebrow">Starter project</p>
  <h2>How much work would a run take?</h2>
  <p>Choose a scope for the workshop’s return slip skill. These forecasts use the files created by <code>basset init</code>. A preview starts no sessions and makes no price estimate.</p>
  <div class="choices" hidden>${forecasts.map((item, i) =>
    `<button aria-controls="plan-${i}">${item.label}</button>`).join("")}</div>
  <div role="status" class="sr"></div>
  ${forecasts.map(({ label, command, sessions, turns, description }, i) => `
    <article id="plan-${i}"><h3>${label}</h3>
      <p class="counts"><strong>${sessions}</strong> session${sessions === 1 ? "" : "s"} <strong>${turns}</strong> turns</p>
      <p>${description}</p>${code(command, "Copy " + label.toLowerCase() + " command")}
    </article>`).join("")}
  <p><a href="docs/index.html#cases">See how the cases work →</a></p>
</section>
<section class="overview" id="evidence">
  <p class="eyebrow">Reading the evidence</p>
  <h2>What did the check prove?</h2>
  <div class="columns">
    <article><h3>Files</h3><p>A structure check catches missing references and invalid definitions. It leaves agent behavior untested.</p><a href="docs/index.html#projects">Check a project →</a></article>
    <article><h3>Responses</h3><p>A live run can test answers across corrections and cancellations. It requires a trusted project, an isolated adapter and explicit permission to use your login.</p><a href="docs/index.html#live">Before going live →</a></article>
    <article><h3>Findings</h3><p>The offline HTML report separates failures from missing evidence. You can export other formats from a saved result without calling a model.</p><a href="reports/index.html">Read a report →</a></article>
  </div>
</section>`;

const base = "https://basset.losoft.dev/";
const preview = base + "social-preview.png";
const pages = [
  ["", "Overview", "Test skills with real agents. Plan the work offline before starting a session.", home],
  ["docs/", "Developer guide", "Create a project, write cases and use the Basset JavaScript API.", developers(code)],
  ["reports/", "Read reports", "Interpret findings, check exit codes and export saved results.", reports(code)],
];
for (const [dir, title, summary, content] of pages) {
  const prefix = dir ? "../" : "";
  const start = dir ? "../index.html" : "#top";
  const nav = pages.map(([route, name]) =>
    `<a href="${prefix}${route}index.html"${dir === route ? ' aria-current="page"' : ""}>${name}</a>`,
  ).join("");
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Basset</title>
<meta name="basset-version" content="${release.version}">
<meta name="basset-dist-tag" content="${release.distTag}">
<meta name="description" content="${summary}">
<meta property="og:title" content="${title} · Basset">
<meta property="og:description" content="${summary}">
<meta property="og:url" content="${base}${dir}">
<meta property="og:image" content="${preview}">
<meta name="twitter:image" content="${preview}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${logo}"><style>${style}</style></head>
<body id="top"><a class="skip" href="#main">Skip to content</a>
<header><a class="brand" href="${start}"><img width="44" height="41" src="${logo}" alt="">Basset</a>
<nav aria-label="Site">${nav}</nav></header>
<main id="main">${content}</main>
<footer>
  <span>Basset ${release.version} · <a href="${prefix}LICENSE.txt">${release.license}</a></span>
  <span>Font licenses · <a href="${prefix}dm-sans-LICENSE.txt">DM Sans</a> · <a href="${prefix}fraunces-LICENSE.txt">Fraunces</a></span>
  <a href="https://losoft.dev/imprint/">Imprint</a>
  <a href="https://losoft.dev/privacy/">Privacy</a>
  <a href="#top">Back to top ↑</a>
</footer>
<script>${read("app.js")}</script></body></html>`;
  mkdirSync(here("dist/" + dir), { recursive: true });
  writeFileSync(here("dist/" + dir + "index.html"), html);
}
for (const file of ["release.json", "social-preview.png", "fonts/dm-sans-LICENSE.txt", "fonts/fraunces-LICENSE.txt"])
  writeFileSync(here("dist/" + file.split("/").at(-1)), readFileSync(here(file)));
writeFileSync(here("dist/LICENSE.txt"), readFileSync(here("../LICENSE")));
writeFileSync(here("dist/.nojekyll"), "");
