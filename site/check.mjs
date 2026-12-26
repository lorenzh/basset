import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forecasts, projectCommands, projectScript } from "./project.mjs";

const root = new URL("dist/", import.meta.url);
const pages = new Map(
  ["index.html", "docs/index.html", "reports/index.html"].map((file) => [
    file,
    readFileSync(new URL(file, root), "utf8"),
  ]),
);
for (const [file, html] of pages) {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1>/);
  assert.match(html, /Development checkout/);
  assert.doesNotMatch(html, /src="https?:|<script src=|\/home\/|\/Users\/|undefined/);
  assert.doesNotMatch(html, /basset (eval|benchmark|validate|gate|smoke)\b|npm install -g|basset-action@/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, file);
  for (const [, target] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
    const url = new URL(target, new URL(file, root));
    assert(url.href.startsWith(root.href), target);
    const page = pages.get(url.pathname.slice(root.pathname.length));
    assert(page, target);
    if (url.hash) assert(page.includes(`id="${url.hash.slice(1)}"`), target);
  }
  for (const [, id] of html.matchAll(/aria-controls="([^"]+)"/g)) assert(ids.includes(id), id);
  assert(html.includes('property="og:image" content="https://basset.losoft.dev/social-preview.png"'));
}
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
for (const { command } of forecasts) assert(pages.get("index.html").includes(escape(command)));
for (const example of [...Object.values(projectCommands), projectScript])
  assert(pages.get("docs/index.html").includes(escape(example)));
for (const text of ["result.json", "report.html", "--gate", "skipped", "NDJSON"])
  assert(pages.get("reports/index.html").includes(text));
const image = readFileSync(new URL("social-preview.png", root));
assert.deepEqual(image, readFileSync(new URL("social-preview.png", import.meta.url)));
assert.equal(image.readUInt32BE(16), 1280);
assert.equal(image.readUInt32BE(20), 640);
console.log("Site links, controls, examples and preview OK");
