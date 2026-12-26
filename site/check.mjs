import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = new URL("dist/", import.meta.url);
const page = "index.html";
const s = readFileSync(new URL(page, root), "utf8");
assert(s.includes('<html lang="en">'));
assert.doesNotMatch(s, /hreflang|href="de.html"|class="lang"/);
assert.match(
  readFileSync(new URL("de.html", root), "utf8"),
  /location.replace/,
);
for (const [, anchor] of s.matchAll(/href="#([^"]+)"/g))
  assert(s.includes('id="' + anchor + '"'));
for (const mode of ["all", "affected", "changed", "failed"]) {
  assert(s.includes('data-scope="' + mode + '"'));
  assert(s.includes('data-id="' + mode + '"'));
  assert(s.includes("--scope " + mode));
}
assert.doesNotMatch(
  s,
  /src="https?:|\/home\/|\/Users\/|FONT_DATA|undefined|<script src=/,
);
assert.equal(s.match(/<details[ >]/g).length, 10);
assert(s.includes('href="reports/index.html"'));
const report = readFileSync(new URL("reports/index.html", root), "utf8");
assert.equal(report.match(/class="trial"/g).length, 4);
assert(report.includes('href="../docs/index.html"'));
for (const [, id] of report.matchAll(/(?:aria-controls="|href="#)([^"]+)"/g))
  assert(report.includes('id="' + id + '"'));
assert.doesNotMatch(report, /src="https?:|<script src=|\/home\/|\/Users\//);
const guide = report.split('id="reports"')[1].split("</section>")[0];
for (const term of [
  "90%",
  "80%",
  "file.sha256",
  "incomplete",
  "--review-needed",
  "private/reviews.html",
  "quality gate",
])
  assert(guide.includes(term), term);
assert.doesNotMatch(guide, /`|\*\*|\]\(/);
assert(
  s.includes(
    'href="https://github.com/marketplace/actions/basset-skill-evaluation"',
  ),
);
assert.match(s, /uses: lorenzh\/basset-action@[a-f0-9]{40}/);
assert.doesNotMatch(s, /lorenzh\/basset@main|Source preview/);
for (const mode of ["full", "incremental", "retry"])
  assert(s.includes('data-plan="' + mode + '"'));
assert(s.includes("--mode full --local --max-runs 4"));
assert(s.includes("--baseline results/benchmark/run.json --out results/next"));
assert(
  s.includes(
    "--fixture-script ./collie/evals/development/collie-worktrees/make-fixture.sh",
  ),
);
console.log(page, "OK");
assert.equal(report.match(/name="checks"/g).length, 4);
assert(report.includes("+ # export example documented"));
for (const name of ["before", "after"]) {
  const path = name + ".html";
  assert(report.includes('href="' + path + '"'));
  const snapshot = readFileSync(new URL("reports/" + path, root), "utf8");
  assert(
    snapshot.includes(
      "Quality gate · " + (name === "before" ? "failed" : "passed"),
    ),
  );
  assert.doesNotMatch(
    snapshot,
    /<script|<iframe|\bsrc=|\/home\/|\/Users\/|file:\/\//i,
  );
  assert.equal(snapshot.match(/<b>docs\/1<\/b>/g).length, 2);
  assert.equal(
    snapshot.match(/<b>fail<\/b>/g)?.length ?? 0,
    name === "before" ? 2 : 0,
  );
  assert.equal(
    snapshot.match(/<b>pass<\/b>/g)?.length,
    name === "before" ? 6 : 8,
  );
}

const manual = readFileSync(new URL("docs/index.html", root), "utf8");
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
assert(s.includes(`npm <i>/</i> v${version}</a>`));
assert(manual.includes(`CLI v${version}</small>`));
assert(manual.includes(`npm install -g @losoft/basset@${version}`));
assert(manual.includes(`/blob/v${version}/docs/assertions.md`));
assert(report.includes(`/tree/v${version}"`));
assert.doesNotMatch(s + manual + report, /\d+\.\d+\.\d+ preview/i);
assert(s.includes('href="docs/index.html"'));
for (const [, anchor] of manual.matchAll(/href="#([^"]+)"/g))
  assert(manual.includes('id="' + anchor + '"'));
const sections = Array.from(manual.matchAll(/<section id="([^"]+)"/g), m => m[1]);
assert.equal(new Set(sections).size, sections.length);
for (const id of sections) assert(manual.includes('href="#' + id + '"'), id);
assert.doesNotMatch(manual, /undefined|<script src=|src="https?:/);
for (const term of [
  "22.11.0", "basset init","result.json","@losoft/basset",
  "checks.firstLine",
  "examples/security",
  'id="untrusted"',
  "behavior.mutation",
  "limits/zero",
  "--cache-key",
  "--profile isolated",
  "--review-needed",
  "--fixture-script",
  "release-note/csv",
  "--max-cost",
])
  assert(manual.includes(term), term);

// Social previews need a crawlable, absolute image URL from every public page.
const previewUrl = "https://basset.losoft.dev/social-preview.png";
const preview = readFileSync(new URL("social-preview.png", root));
assert.deepEqual(
  preview,
  readFileSync(new URL("social-preview.png", import.meta.url)),
);
assert.equal(preview.readUInt32BE(16), 1280);
assert.equal(preview.readUInt32BE(20), 640);
assert(preview.length < 1_000_000);
for (const [html, location] of [
  [s, ""],
  [manual, "docs/"],
  [report, "reports/"],
]) {
  assert(
    html.includes(
      `<meta property="og:url" content="https://basset.losoft.dev/${location}">`,
    ),
  );
  assert(html.includes(`<meta property="og:image" content="${previewUrl}">`));
  assert(html.includes(`<meta name="twitter:image" content="${previewUrl}">`));
  assert(
    html.includes('<meta name="twitter:card" content="summary_large_image">'),
  );
}
