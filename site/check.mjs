import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = new URL("dist/", import.meta.url);
for (const [page, lang, other] of [
  ["index.html", "en", "de.html"],
  ["de.html", "de", "index.html"],
]) {
  const s = readFileSync(new URL(page, root), "utf8");
  assert(s.includes('<html lang="' + lang + '">'));
  assert(s.includes('href="' + other + '"'));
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
  assert.equal(s.match(/<details>/g).length, 7);
  console.log(page, "OK");
}
