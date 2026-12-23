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
assert.equal(s.match(/<details[ >]/g).length, 9);
assert(s.includes('href="reports/index.html"'));
const report = readFileSync(new URL("reports/index.html", root), "utf8");
assert.equal(report.match(/class="trial"/g).length, 4);
assert(report.includes('href="../index.html#docs"'));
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
  "0.3.0 preview",
])
  assert(guide.includes(term), term);
assert.doesNotMatch(guide, /`|\*\*|\]\(/);
assert(
  s.includes(
    'href="https://github.com/marketplace/actions/basset-skill-evaluation"',
  ),
);
assert.match(s, /uses: lorenzh\/basset-action@v\d+\.\d+\.\d+/);
assert.doesNotMatch(s, /lorenzh\/basset@main|Source preview/);
for (const mode of ["full", "incremental", "retry"])
  assert(s.includes('data-plan="' + mode + '"'));
assert(s.includes("--mode full --local --max-runs 4"));
assert(s.includes("--baseline results/benchmark/run.json --out results/next"));
assert(
  s.includes(
    "--fixture-script ./collie/evals/development/worktrees/make-fixture.sh",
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
