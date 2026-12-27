import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { release } from "../project.mjs";
import { pages as guides } from "./guides.mjs";
import { pages as references } from "./reference.mjs";

const sections = {
  "Getting Started":
    "introduction installation quick-start test-your-first-skill project-structure",
  "Core Concepts":
    "how-basset-works agents-and-acp isolation skills-and-stacks evidence-and-evaluation",
  "Test Modules": "structure activation behavior scenario",
  "Writing Tests":
    "test-discovery assertions fixtures criteria multi-step-scenarios regression-testing writing-effective-tests",
  Configuration:
    "basset-json agent-profiles roles variants budgets quality-gates reporters",
  Benchmarking:
    "comparing-skills vanilla-vs-guided baselines repeated-runs incremental-testing",
  Reports: "reading-reports metrics understanding-results custom-reporters",
  "CI/CD":
    "github-actions authentication artifacts-and-caching pull-request-checks",
  Reference:
    "cli configuration-schema test-schema node-api exit-codes environment-variables",
  Resources: "examples troubleshooting migration changelog",
};

const project = "https://github.com/lorenzh/basset";
const npm = "https://www.npmjs.com/package/@losoft/basset";
const canonical = "https://basset.losoft.dev/";
const icon = (key) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
const paths = {
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6",
  right: "M5 12h14m-6-6 6 6-6 6",
  left: "M19 12H5m6-6-6 6 6 6",
  down: "m6 9 6 6 6-6",
  external: "M7 17 17 7M7 7h10v10",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  copy: "M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2v-9a2 2 0 0 1 1-2ZM15 5V3H4a1 1 0 0 0-1 1v11h2",
  close: "m6 6 12 12M6 18 18 6",
  menu: "M3 5h18M3 12h18M3 19h18",
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  start: "M12 6c-3-2-6-2-10-2v15q5-1 10 1 5-2 10-1V4q-5 0-10 2v14",
  layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  pen: "M13 6 3 16v5h5L21 8l-5-5-3 3 5 5M13 21h8",
  fields: "M3 6h6m4 0h8M3 18h8m4 0h6M3 12h11m4 0h3M9 4v4M15 16v4M14 10v4",
  chart: "M4 20V4m0 16h17M8 16v-5m5 5V6m5 10V9",
  file: "M5 3h10l4 4v14H5zM9 11h6M9 15h6M14 3v5h5",
  git: "M6 3v12m12-6v2a4 4 0 0 1-4 4H6m3 3a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  code: "M7 7 2 12l5 5M17 7l5 5-5 5M14 4l-4 16",
  library: "M4 4v16M9 4v16M14 5l5 15",
};
const groupIcons = [
  "start",
  "layers",
  "grid",
  "pen",
  "fields",
  "chart",
  "file",
  "git",
  "code",
  "library",
];
const escape = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const decode = (s) =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
const plain = (s) =>
  decode(
    s
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
const read = (file) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
const docPath = (slug) =>
  slug === "introduction" ? "docs/" : "docs/" + slug + "/";

function collect() {
  const sources = [...guides(), ...references()];
  const book = [];
  for (const [group, list] of Object.entries(sections)) {
    for (const slug of list.split(" ")) {
      const match = sources.filter((item) => item.slug === slug);
      assert.equal(match.length, 1, "Missing or duplicate chapter " + slug);
      const { title, label = title, summary, html } = match[0];
      assert.equal(match[0].group, group, slug);
      for (const value of [title, label, summary, html])
        assert(value?.trim(), "Empty field in " + slug);
      assert.doesNotMatch(
        html,
        /<\/?(?:h1|script|form|style|iframe|object|base|embed|input|template)\b|\son\w+=/i,
        slug,
      );
      for (const [, value] of html.matchAll(
        /<code class="language-json">([\s\S]*?)<\/code>/g,
      )) {
        try {
          JSON.parse(decode(value));
        } catch {
          throw Error("Invalid JSON example in " + slug);
        }
      }
      const heads = [];
      const body = html.replace(
        /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g,
        (_, level, attrs, heading) => {
          const name = plain(heading);
          const id =
            / id="([^"]+)"/.exec(attrs)?.[1] ||
            name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "");
          assert(
            /^[a-zA-Z0-9_.:-]+$/.test(id),
            "Invalid heading id in " + slug,
          );
          heads.push({ level, id, name });
          return `<h${level} id="${id}" tabindex="-1">${heading}<a class="permalink" href="#${id}" aria-label="Link to ${escape(name)}">${icon("link")}</a></h${level}>`;
        },
      );
      book.push({ title, slug, label, group, summary, body, heads });
    }
  }
  assert.equal(book.length, sources.length, "Unlisted chapters");
  return book;
}

// Index the actual readable text by section. No network request is needed on file: URLs.
function searchIndex(book) {
  return book.map(({ title, slug, group, summary, body, heads }) => {
    const clean = body.replace(
      /<details><summary>Pattern<\/summary>[\s\S]*?<\/details>/g,
      "",
    );
    const parts = clean.split(/(?=<h[23]\s)/);
    if (parts[0]?.startsWith("<h")) parts.unshift("");
    const fields = parts.flatMap((part, pos) =>
      Array.from(
        part.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g),
        ([, attrs, content]) => {
          const id = /\bid="([^"]+)"/.exec(attrs)?.[1];
          const field = /\bdata-field="([^"]+)"/.exec(attrs)?.[1];
          return id && field
            ? [id, decode(field), plain(content), heads[pos - 1]?.name]
            : null;
        },
      ).filter(Boolean),
    );
    // Project-specific lists share their row definitions with the regular lists.
    // Index their full spelling and retain the actual table's fragment.
    const projectFields = fields.flatMap(([id, field, content, scope]) => {
      if (!/^(?:gates|criteria)\[\]\./.test(field)) return [];
      const alias = "project" + field[0].toUpperCase() + field.slice(1);
      if (fields.some(([, name]) => name === alias)) return [];
      return [[id, alias, content.replace(field, alias), scope]];
    });
    return {
      title,
      slug,
      group,
      parts: parts
        .map((part, index) => {
          const h = heads[index - 1];
          return [
            h?.id ?? "",
            h?.name ?? title,
            plain((index ? "" : summary + " ") + part),
          ];
        })
        .concat(fields, projectFields),
    };
  });
}
function block(lang, content) {
  const name = lang
    ? ({
        js: "JavaScript",
        json: "JSON",
        sh: "Shell",
        bash: "Bash",
        ts: "TypeScript",
        yaml: "YAML",
      }[lang] ?? lang)
    : "Example";
  return `<div class="snippet"><div class="language"><span>${escape(name)}</span><button type="button" class="clip enhanced">${icon("copy")}Copy</button></div><pre tabindex="0" role="region" aria-label="${escape(name)} example"><code>${content}</code></pre></div>`;
}
function table(markup) {
  // Retain the native headings in the accessibility tree when stacking cells on a phone.
  const columns = [
    ...markup.split("</thead>")[0].matchAll(/<th\b[^>]*>(.*?)<\/th>/g),
  ].map((m) => escape(plain(m[1])));
  const html = markup.replace(/<tbody>([\s\S]*?)<\/tbody>/, (_, body) => {
    return (
      "<tbody>" +
      body.replace(/<tr([^>]*)>([\s\S]*?)<\/tr>/g, (_, attrs, row) => {
        let n = 0;
        const cells = row.replace(/<(td|th)([^>]*)>/g, (_, tag, attrs) => {
          const title = columns[n++];
          return (
            "<" +
            tag +
            attrs +
            ">" +
            (title && columns.length > 2
              ? '<span aria-hidden="true" class="cell-label">' +
                title +
                "</span>"
              : "")
          );
        });
        return "<tr" + attrs + ">" + cells + "</tr>";
      }) +
      "</tbody>"
    );
  });
  return '<div class="table-wrap">' + html + "</div>";
}
function renderer(book, { base = "", single = false, active }) {
  const path = (slug, id = "") =>
    single
      ? "#" + slug + (id ? "--" + id : "")
      : base + docPath(slug) + "index.html" + (id ? "#" + id : "");
  const asset = (file) =>
    single
      ? "data:" +
        (file.endsWith(".woff2") ? "font/woff2" : "image/webp") +
        ";base64," +
        readFileSync(file).toString("base64")
      : base + file;
  function localize(markup, slug) {
    return markup.replace(/ (id|href)="([^"]+)"/g, (original, key, value) => {
      if (key === "id") return single ? ` id="${slug}--${value}"` : original;
      if (value.startsWith("#"))
        return single ? ` href="${path(slug, value.slice(1))}"` : original;
      const match = /^(?:@|\/docs\/)([a-z0-9-]*)\/?(?:#([\w.:-]+))?$/.exec(
        value,
      );
      if (!match) return original;
      return ` href="${path(match[1] || "introduction", match[2])}"`;
    });
  }
  const link = (slug, label) =>
    `<a data-page="${slug}" href="${path(slug)}"${active === slug ? ' aria-current="page"' : ""}>${escape(label)}</a>`;
  const side = Object.keys(sections)
    .map(
      (group, i) =>
        `<details class="nav-group" open><summary>${icon(groupIcons[i])}<span>${group}</span>${icon("down")}</summary><ul>${book
          .filter((p) => p.group === group)
          .map((p) => `<li>${link(p.slug, p.label)}</li>`)
          .join("")}</ul></details>`,
    )
    .join("\n");
  function chapter(page, legacy = "") {
    const { slug, title, group, summary, heads } = page;
    const index = book.indexOf(page);
    const prev = book[index - 1],
      next = book[index + 1];
    const toc = heads.filter((h) => h.level === "2" || heads.length < 10);
    const tocLinks = toc
      .map(
        (h) =>
          `<li class="level-${h.level}"><a href="${single ? path(slug, h.id) : "#" + h.id}">${escape(h.name)}</a></li>`,
      )
      .join("");
    const head = `<div class="trail"><a href="${path("introduction")}">Docs</a><span aria-hidden="true">/</span>${group}</div>
    <div class="lead${index === 0 ? " welcome" : ""}"><div><h1>${escape(title)}</h1><p class="summary">${escape(summary)}</p>
    ${index === 0 ? `<div class="first"><a class="primary" href="${path("installation")}">Install Basset ${icon("right")}</a><a href="${path("test-your-first-skill")}">Test your skill</a></div>` : ""}</div>
    ${index === 0 ? `<img width="200" src="${asset("brand/basset.webp")}" alt="">` : ""}</div>`;
    const content = page.body
      .replace(
        /<pre>\s*<code(?: class="language-([\w-]+)")?>([\s\S]*?)<\/code>\s*<\/pre>/g,
        (_, lang, value) => block(lang, value),
      )
      .replace(/<table\b[^>]*>[\s\S]*?<\/table>/g, table);
    const adjacent = `<nav class="step" aria-label="Reading order">
     ${prev ? `<a rel="prev" href="${path(prev.slug)}">${icon("left")}<span><small>Previous</small>${escape(prev.label)}</span></a>` : ""}
     ${next ? `<a rel="next" href="${path(next.slug)}"><span><small>Next</small>${escape(next.label)}</span>${icon("right")}</a>` : ""}
    </nav>`;
    return `<article id="${single ? slug : "article"}" class="chapter" tabindex="-1" data-slug="${slug}">
      <div class="reading">${head}
      ${tocLinks ? `<details class="outline-small"><summary>On this page ${icon("down")}</summary><ul>${tocLinks}</ul></details>` : ""}
      <div class="prose">${localize(content + legacy, slug)}</div>
      ${adjacent}</div>
      <aside class="outline">${tocLinks ? `<nav aria-label="On this page"><h2>On this page</h2><ul>${tocLinks}</ul></nav>` : ""}
      <a href="${path("troubleshooting")}">Troubleshooting ${icon("right")}</a>
      <a href="${project}/issues">Report an issue ${icon("external")}</a></aside>
    </article>`;
  }
  return { chapter, asset, path, side };
}

// The pre-RC2 project tutorial stays available to old links and CLI users.
function earlier(demo, report) {
  function contents(markup) {
    return markup
      .slice(markup.indexOf("</h1>") + 5, markup.indexOf("</article>"))
      .replace(
        /<div class="code"><pre[^>]*><code>([\s\S]*?)<\/code><\/pre>.*?<\/button><\/div>/g,
        (_, value) => block("", value),
      )
      .replace(
        /href="\.\.\/(?:docs|reports)\/index\.html(?:#([\w-]+))?"/g,
        (_, target) => `href="#${target || "reports"}"`,
      );
  }
  return `<details class="earlier"><summary>Earlier project format · <code>basset init</code></summary>
  <p>These commands and exit codes apply to the original project format. Use a separate directory for an RC2 suite.</p>
  ${contents(demo)}
  ${contents(report).replace(/<section class="section"><h2>Try a JSON suite<\/h2>[\s\S]*?<\/section>/, "")}
  </details>`;
}

function html(book, index, { page, folder, single = false, legacy }) {
  const base = "../".repeat(folder.split("/").filter(Boolean).length);
  const { path, chapter, side, asset } = renderer(book, {
    base,
    single,
    active: page.slug,
  });
  const canonicalURL = canonical + docPath(page.slug);
  const alias =
    folder === "docs/"
      ? ["setup", "projects", "cases", "live"]
      : folder === "reports/"
        ? ["reports", "gate", "sharing"]
        : [];
  const main = (single ? book : [page])
    .map((p) => chapter(p, p.slug === "migration" ? legacy : ""))
    .join("\n");
  const metadata = JSON.stringify(index).replaceAll("<", "\\u003c");
  const css = single
    ? `<style>${read("manual/docs.css").replace(/url\(fonts\/([\w-]+\.woff2)\)/g, (_, name) => `url(${asset("fonts/" + name)})`)}</style>`
    : `<link rel="icon" href="${base}brand/icon.png"><link rel="stylesheet" href="${base}docs.css">`;
  const scripts = single
    ? `<script>window.bassetIndex=${metadata};</script><script>${read("manual/docs.js")}</script>`
    : `<script src="${base}docs-index.js"></script><script src="${base}docs.js"></script>`;
  const license = (name, label) =>
    single
      ? `<details><summary>${label}</summary><pre>${escape(read("dist/" + name))}</pre></details>`
      : `<a href="${base + name}">${label}</a>`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(page.title)} · Basset Docs</title>
<meta name="basset-version" content="${release.version}">
<meta name="basset-dist-tag" content="${release.distTag}">
<meta name="description" content="${escape(page.summary)}">
<link rel="canonical" href="${canonicalURL}">
<meta property="og:url" content="${canonicalURL}"><meta property="og:title" content="${escape(page.title)} · Basset Docs">
<meta property="og:description" content="${escape(page.summary)}">
<meta property="og:image" content="${canonical}social-preview.png">
<script>try{const theme=localStorage.getItem('basset-color');if(theme==="dark"||theme==="light")document.documentElement.dataset.theme=theme;}catch{}</script>
${css}
</head>
<body data-base="${base}" data-format="${single ? "single" : "site"}">
<a class="skip" href="#content">Skip to content</a>
<header><div class="bar">
<a class="logo" href="${single ? path("introduction") : base + "index.html"}"><img width="38" height="38" alt="" src="${asset("brand/basset-logo.webp")}">Basset</a>
<a class="brand-docs" href="${path("introduction")}">Docs</a>
<button id="search-launch" class="enhanced" aria-label="Search documentation" aria-keyshortcuts="Control+k Meta+k">${icon("search")}<span>Search docs</span><kbd>Ctrl K</kbd></button>
<details id="release-picker"><summary aria-label="Choose a version, current ${release.version}"><span data-short="${release.distTag === "rc" ? "RC" + release.version.split(".").at(-1) : "Stable"}">${release.version}</span>${icon("down")}</summary><div>
<strong>Documentation</strong>
<a aria-current="true" href="${path("introduction")}">${release.version} · Current</a>
<a href="${path("migration")}">Migration guide</a>
<strong>Earlier versions on npm</strong>
<a href="${npm}/v/1.0.0-rc.1">1.0.0-rc.1 ${icon("external")}</a>
<a href="${npm}/v/${release.stable}">${release.stable} · Stable ${icon("external")}</a>
</div></details>
<a class="github" href="${project}">GitHub ${icon("external")}</a>
<button class="mini enhanced" id="theme" aria-label="Switch theme" title="Switch theme">${icon("moon")}${icon("sun")}</button>
<button class="mini enhanced" id="open-menu" aria-label="Open documentation menu" aria-controls="drawer" aria-expanded="false">${icon("menu")}</button>
<a class="without" href="#chapters">Contents</a>
</div></header>
<div class="layout">
<aside id="rail"><nav id="chapters" aria-label="Documentation" tabindex="-1">${side}</nav></aside>
<main id="content" tabindex="-1">
${alias.map((id) => `<a id="${id}" class="old" href="${path("migration", id)}">Continue to this section of the earlier project guide ${icon("right")}</a>`).join("")}
${main}
<footer>
<nav aria-label="Project links"><a href="${project}/blob/main/docs/release-candidate.md">Release candidate ${release.version}</a>
<a href="${npm}">npm</a><a href="${project}">GitHub</a>
<a href="https://losoft.dev/imprint/">Imprint</a><a href="https://losoft.dev/privacy/">Privacy</a></nav>
<div class="legal">By <a href="https://losoft.dev/">Lorenz Hilpert</a> · ${license("LICENSE.txt", release.license)} · Fonts ${license("onest-LICENSE.txt", "Onest")} ${license("jetbrains-mono-LICENSE.txt", "JetBrains Mono")}</div>
</footer></main>
</div>
<dialog id="drawer" aria-labelledby="menu-label"><div class="dialog-row"><strong id="menu-label">Documentation</strong><button class="mini" aria-label="Close menu">${icon("close")}</button></div></dialog>
<dialog id="finder" aria-label="Search documentation">
<div class="dialog-row">${icon("search")}<input type="text" inputmode="search" aria-label="Search pages and sections" placeholder="Search pages and sections" autocomplete="off" spellcheck="false"><button class="mini" aria-label="Close search">${icon("close")}</button></div>
<div id="matches" role="status"></div>
<div id="results"></div>
<div class="shortcuts"><span><kbd>↑</kbd> <kbd>↓</kbd> Select</span><span><kbd>Enter</kbd> Open</span><span><kbd>Esc</kbd> Close</span></div>
</dialog><div class="sr" id="announce" role="status"></div>
${scripts}
</body></html>`;
}

export function buildManual(demo, report) {
  const book = collect();
  const index = searchIndex(book);
  const legacy = earlier(demo, report);
  const write = (file, value) => writeFileSync("dist/" + file, value);
  write("docs.js", read("manual/docs.js"));
  write("docs.css", read("manual/docs.css"));
  write("docs-index.js", "window.bassetIndex=" + JSON.stringify(index) + ";\n");
  for (const page of book) {
    const paths = [docPath(page.slug)];
    if (page.slug === "introduction") paths.push("docs/introduction/");
    if (page.slug === "reading-reports") paths.push("reports/");
    for (const folder of paths) {
      mkdirSync("dist/" + folder, { recursive: true });
      write(folder + "index.html", html(book, index, { page, folder, legacy }));
    }
  }
  // An opt-in local build keeps the standalone preview out of Pages deployments.
  if (process.argv.includes("--portable"))
    write(
      "Preview.html",
      html(book, index, { page: book[0], folder: "", single: true, legacy }),
    );
  console.log("Generated " + book.length + " documentation chapters");
}
