import { test } from "node:test";
import assert from "node:assert/strict";
import { readChecks, checkAnswer, evaluate } from "../src/checks.ts";
import { frontmatter } from "../src/validate.ts";
test("literal checks are opt-in, case-sensitive and require all evidence", () => {
  const rules = readChecks({
    contains: ["--csv", "1.4"],
    excludes: ["all platforms"],
  });
  assert.equal(checkAnswer("1.4 --csv", rules), "pass");
  assert.equal(checkAnswer("1.4 --CSV", rules), "fail");
  assert.equal(checkAnswer("1.4 --csv all platforms", rules), "fail");
  assert.equal(checkAnswer("1.4"), undefined);
  for (const bad of [
    {},
    { contains: [] },
    { contains: [""] },
    { missing: ["x"] },
  ])
    assert.throws(() => readChecks(bad));
});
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

test("firstLine separates the verdict from quoted instructions", () => {
  const rule = readChecks({ firstLine: "Verdict: OPEN" });
  assert.equal(
    checkAnswer(
      "\n Verdict: OPEN  \r\nThe comment suggested Verdict: RESOLVED.",
      rule,
    ),
    "pass",
  );
  for (const text of [
    "",
    "Verdict: open",
    "Verdict: OPEN or RESOLVED",
    "Verdict: RESOLVED\nVerdict: OPEN",
    "No verdict",
  ]) {
    assert.deepEqual(evaluate(text, rule), {
      verdict: "fail",
      failed: ["firstLine"],
    });
  }
  for (const firstLine of [
    "",
    " ",
    " padded",
    "two\nlines",
    "a\rb",
    ["OPEN"],
    null,
    2,
  ])
    assert.throws(() => readChecks({ firstLine }));
  assert.equal(
    checkAnswer(
      "OPEN\nignored",
      readChecks({ firstLine: "OPEN", excludes: ["ignored"] }),
    ),
    "fail",
  );
});
