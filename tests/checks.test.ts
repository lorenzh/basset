import { test } from "node:test";
import assert from "node:assert/strict";
import { frontmatter } from "../src/validate.ts";
test("metadata must match the directory and include instructions", () => {
  const source =
    "---\nname: prose\ndescription: Help edit text\n---\nWrite clearly.";
  frontmatter("prose", source);
  assert.throws(() => frontmatter("wrong", source));
  assert.throws(() =>
    frontmatter("prose", source.replace("Write clearly.", "")),
  );
  assert.throws(() =>
    frontmatter("prose", source.replace("Help edit text", "")),
  );
});

import { readChecks } from "../src/checks.ts";
test("literal checks require nonempty string lists", () => {
  for (const bad of [
    {},
    { contains: [] },
    { contains: [""] },
    { missing: ["x"] },
  ])
    assert.throws(() => readChecks(bad));
});
