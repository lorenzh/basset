import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forecasts, projectCommands, projectScript, release, setup } from "./project.mjs";

const root = new URL("dist/", import.meta.url);
assert.deepEqual(release, {
  name: "@losoft/basset", version: "1.0.0-rc.2", distTag: "rc", stable: "0.8.0", license: "MIT",
});
const licenses = new Map([
  ["LICENSE.txt", "../LICENSE"],
  ["onest-LICENSE.txt", "fonts/onest-LICENSE.txt"],
  ["jetbrains-mono-LICENSE.txt", "fonts/jetbrains-mono-LICENSE.txt"],
]);
const assets = ["base.css", "style.css", "app.js", "release.json"];
for (const [file, source] of [...licenses, ...assets.map((name) => [name, name])]) {
  assert.deepEqual(readFileSync(new URL(file, root)), readFileSync(new URL(source, import.meta.url)), file);
}
const pages = new Map(
  ["index.html", "docs/index.html", "reports/index.html"].map((file) => [
    file,
    readFileSync(new URL(file, root), "utf8"),
  ]),
);
const legal = new Map([
  ["https://losoft.dev/imprint/", "Imprint"],
  ["https://losoft.dev/privacy/", "Privacy"],
]);
// Every other link to the outside goes to one of these.
const outside = [
  "https://losoft.dev/",
  "https://collie.losoft.dev/",
  "https://taube.losoft.dev/",
  "https://github.com/lorenzh/basset",
  "https://www.npmjs.com/package/@losoft/basset",
];
for (const [file, html] of pages) {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1>/);
  assert.doesNotMatch(html, /Development (checkout|only)/i);
  assert(html.includes(`<meta name="basset-version" content="${release.version}">`));
  assert(html.includes(`<meta name="basset-dist-tag" content="${release.distTag}">`));
  assert(html.includes(`Release candidate ${release.version}`));
  assert(html.includes(`LICENSE.txt">${release.license}</a>`));
  for (const name of licenses.keys()) assert(html.includes(name));
  assert.doesNotMatch(html, /src="https?:|\/home\/|\/Users\/|undefined/);
  for (const [, asset] of html.matchAll(/<(?:img|script|link rel="(?:icon|stylesheet|apple-touch-icon|preload)")[^>]*(?:src|href)="([^"]+)"/g))
    assert(readFileSync(new URL(asset, new URL(file, root))).length, asset);
  assert.doesNotMatch(html, /basset (eval|benchmark|validate|gate|smoke)\b|npm install -g|basset-action@/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, file);
  for (const [target, label] of legal) {
    assert.equal(html.split(`href="${target}"`).length, 2, file);
    assert(html.includes(`<a href="${target}">${label}</a>`));
  }
  for (const [, target] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
    if (legal.has(target)) continue;
    if (outside.some((address) => target === address || (address.includes("github") && target.startsWith(address + "/")) || (address === "https://losoft.dev/" && target.startsWith(address + "notes/")))) continue;
    const url = new URL(target, new URL(file, root));
    assert(url.href.startsWith(root.href), target);
    const path = url.pathname.slice(root.pathname.length);
    if (licenses.has(path) && !url.hash && !url.search) continue;
    const page = pages.get(path);
    assert(page, target);
    if (url.hash) assert(page.includes(`id="${url.hash.slice(1)}"`), target);
  }
  for (const [, id] of html.matchAll(/aria-controls="([^"]+)"/g)) assert(ids.includes(id), id);
  assert(html.includes('property="og:image" content="https://basset.losoft.dev/social-preview.png"'));
}
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
for (const { command } of forecasts) assert(pages.get("index.html").includes(escape(command)));
assert(setup.includes(`--save-exact ${release.name}@${release.version}`));
assert(pages.get("docs/index.html").includes(`${release.name}@${release.distTag}`));
for (const example of [setup, ...Object.values(projectCommands), projectScript])
  assert(pages.get("docs/index.html").includes(escape(example)));
for (const text of ["result.json", "report.html", "--gate", "skipped", "NDJSON"])
  assert(pages.get("reports/index.html").includes(text));
const image = readFileSync(new URL("social-preview.png", root));
assert.deepEqual(image, readFileSync(new URL("social-preview.png", import.meta.url)));
assert.equal(image.readUInt32BE(16), 1280);
assert.equal(image.readUInt32BE(20), 640);
console.log("Site links, controls, examples and preview OK");
