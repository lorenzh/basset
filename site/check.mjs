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
assert.equal(s.match(/<details>/g).length, 6);
assert(s.includes('href="https://github.com/marketplace/actions/basset-skill-evaluation"'));
assert.match(s, /uses: lorenzh\/basset-action@v\d+\.\d+\.\d+/);
assert.doesNotMatch(s, /lorenzh\/basset@main|Source preview|node dist\/cli/);
console.log(page, "OK");
