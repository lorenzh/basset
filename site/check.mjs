import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  forecasts,
  projectCommands,
  projectScript,
  release,
  setup,
} from "./project.mjs";

const root = new URL("dist/", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
assert.deepEqual(release, {
  name: "@losoft/basset",
  version: "1.0.0-rc.2",
  distTag: "rc",
  stable: "0.8.0",
  license: "MIT",
});
const licenses = new Map([
  ["LICENSE.txt", "../LICENSE"],
  ["onest-LICENSE.txt", "fonts/onest-LICENSE.txt"],
  ["jetbrains-mono-LICENSE.txt", "fonts/jetbrains-mono-LICENSE.txt"],
]);
const assets = ["base.css", "style.css", "app.js", "release.json"];
for (const [file, source] of [
  ...licenses,
  ...assets.map((name) => [name, name]),
  ["docs.js", "manual/docs.js"],
  ["docs.css", "manual/docs.css"],
]) {
  assert.deepEqual(
    readFileSync(new URL(file, root)),
    readFileSync(new URL(source, import.meta.url)),
    file,
  );
}
const pages = new Map();
const index = JSON.parse(
  read("docs-index.js")
    .replace(/^window.bassetIndex=/, "")
    .replace(/;\s*$/, ""),
);
assert.equal(index.length, 51);
assert.equal(new Set(index.map((p) => p.group)).size, 10);
for (const file of readdirSync(root, { recursive: true }).filter((x) =>
  x.endsWith(".html"),
)) {
  const html = read(file).replace(
    /<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/g,
    "",
  );
  const ids = [...html.matchAll(/<[^<>]+\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(
    new Set(ids).size,
    ids.length,
    file + " duplicate id " + ids.find((id, i) => ids.indexOf(id) !== i),
  );
  pages.set(file, { html, ids: new Set(ids) });
}
assert.equal(pages.size, 54 + Number(pages.has("Preview.html")));
const legal = new Map([
  ["https://losoft.dev/imprint/", "Imprint"],
  ["https://losoft.dev/privacy/", "Privacy"],
]);
const outside = [
  "https://losoft.dev/",
  "https://collie.losoft.dev/",
  "https://taube.losoft.dev/",
  "https://seal.losoft.dev/",
  "https://github.com/lorenzh/basset",
  "https://www.npmjs.com/package/@losoft/basset",
  "https://www.npmjs.com/package/@losoft/basset/v/1.0.0-rc.2",
  "https://www.npmjs.com/package/@losoft/basset/v/1.0.0-rc.1",
  "https://www.npmjs.com/package/@losoft/basset/v/0.8.0",
];
let links = 0;
for (const [file, { html, ids }] of pages) {
  const portable = file === "Preview.html";
  assert.match(html, /<html lang="en">/);
  assert.equal(
    (html.match(/<h1>/g) ?? []).length,
    portable ? index.length : 1,
    file,
  );
  if (file === "index.html")
    assert.doesNotMatch(html, /Development (checkout|only)/i);
  assert(!/<(?:h[1-6]|title)>Development (checkout|only)/i.test(html), file);
  assert(
    html.includes(`<meta name="basset-version" content="${release.version}">`),
  );
  assert(
    html.includes(`<meta name="basset-dist-tag" content="${release.distTag}">`),
  );
  assert(html.includes(`Release candidate ${release.version}`));
  if (!portable) {
    assert(html.includes(`LICENSE.txt">${release.license}</a>`));
    for (const name of licenses.keys()) assert(html.includes(name));
  } else {
    for (const name of licenses.keys())
      assert(
        html.includes(read(name).split("\n")[0].replaceAll('"', "&quot;")),
      );
    assert.doesNotMatch(
      read(file),
      /<(?:link rel="stylesheet"|script [^>]*src=)|url\(fonts\//,
    );
  }
  assert.doesNotMatch(html, /src="https?:|\/home\/|\/Users\/|>undefined</);
  const original = read(file);
  for (const [, asset] of original.matchAll(
    /<(?:img|script|link rel="(?:icon|stylesheet|apple-touch-icon|preload)")[^>]*(?:src|href)="([^"]+)"/g,
  )) {
    if (portable) {
      assert(asset.startsWith("data:image/webp;base64,"));
      continue;
    }
    const resolved = new URL(asset, new URL(file, root));
    assert(resolved.href.startsWith(root.href));
    assert(readFileSync(resolved).length, asset);
  }
  assert.doesNotMatch(
    html,
    /basset (eval|benchmark|validate|gate|smoke)\b|npm install -g/,
  );
  if (file === "index.html") assert.doesNotMatch(html, /basset-action@/);
  for (const [target, label] of legal) {
    assert.equal(html.split(`href="${target}"`).length, 2, file);
    assert(html.includes(`<a href="${target}">${label}</a>`));
  }
  for (const [, target] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
    links++;
    if (
      legal.has(target) ||
      outside.includes(target) ||
      target.startsWith("https://github.com/lorenzh/basset/") ||
      target.startsWith("https://losoft.dev/notes/")
    )
      continue;
    if (portable) assert(target.startsWith("#"), "Portable " + target);
    const url = new URL(target, new URL(file, root));
    assert(url.href.startsWith(root.href), file + " " + target);
    const path = decodeURIComponent(url.pathname.slice(root.pathname.length));
    if (licenses.has(path) && !url.hash && !url.search) continue;
    const dest = pages.get(path);
    assert(dest, file + " → " + target);
    if (url.hash)
      assert(
        dest.ids.has(decodeURIComponent(url.hash.slice(1))),
        file + " → " + target,
      );
  }
  for (const [, id] of html.matchAll(/aria-(?:controls|labelledby)="([^"]+)"/g))
    assert(ids.has(id), file + " missing " + id);
  assert(
    html.includes(
      'property="og:image" content="https://basset.losoft.dev/social-preview.png"',
    ),
  );
  if (file !== "index.html") {
    assert.equal(
      (html.match(/<a data-page="/g) ?? []).length,
      index.length,
      file,
    );
    assert.equal(
      (html.match(/<div class="snippet">/g) ?? []).length,
      (html.match(/<pre tabindex="0"/g) ?? []).length,
      file,
    );
    assert(!html.includes('href="@'), file);
    assert.equal(
      (html.match(/<a data-page="[^"]+" [^>]*aria-current="page"/g) ?? [])
        .length,
      1,
      file,
    );
  }
}
for (const { slug, parts } of index) {
  const page = pages.get("docs/" + slug + "/index.html");
  assert(page, slug);
  for (const [id] of parts) {
    if (id) assert(page.ids.has(id), slug + "#" + id);
    const preview = pages.get("Preview.html");
    if (preview)
      assert(preview.ids.has(slug + (id ? "--" + id : "")), slug + "#" + id);
  }
}
assert(
  index
    .find((p) => p.slug === "configuration-schema")
    .parts.some(([id, name]) => id && name === "profiles[].adapter"),
);
for (const [slug, alias, field] of [
  ["configuration-schema", "projectGates[].missing", "gates[].missing"],
  ["test-schema", "projectCriteria[].description", "criteria[].description"],
]) {
  const { parts } = index.find((p) => p.slug === slug);
  const target = parts.find(([, name]) => name === field)?.[0];
  assert(
    target && parts.some(([id, name]) => id === target && name === alias),
    alias,
  );
}
const projectSource = index
  .find((p) => p.slug === "test-schema")
  .parts.filter(([, name]) => name === "projectCriteria[].source");
assert.equal(projectSource.length, 1);
assert.equal(projectSource[0][0], "project-criterion-source");
assert(projectSource[0][2].includes("file"));
const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
for (const { command } of forecasts)
  assert(pages.get("index.html").html.includes(escape(command)));
assert(setup.includes(`--save-exact ${release.name}@${release.version}`));
const earlier = pages.get("docs/migration/index.html").html;
assert(earlier.includes(`${release.name}@${release.distTag}`));
for (const example of [setup, ...Object.values(projectCommands), projectScript])
  assert(earlier.includes(escape(example)), example);
for (const text of [
  "result.json",
  "report.html",
  "--gate",
  "skipped",
  "NDJSON",
])
  assert(earlier.includes(text), text);
for (const [alias, ids] of [
  ["docs", ["setup", "projects", "cases", "live"]],
  ["reports", ["reports", "gate", "sharing"]],
])
  for (const id of ids) {
    assert(pages.get(alias + "/index.html").ids.has(id));
    assert(pages.get("docs/migration/index.html").ids.has(id));
  }
const image = readFileSync(new URL("social-preview.png", root));
assert.deepEqual(
  image,
  readFileSync(new URL("social-preview.png", import.meta.url)),
);
assert.equal(image.readUInt32BE(16), 1280);
assert.equal(image.readUInt32BE(20), 640);
console.log(
  "Site links, controls, examples and preview OK ·",
  pages.size,
  "pages ·",
  links,
  "links",
);
