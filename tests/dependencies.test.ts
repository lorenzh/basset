import { test } from "node:test";
import assert from "node:assert/strict";
import { dependencies, type Diagnostic } from "../src/dependencies.ts";
function check(text: string, policy = {}) {
  const s = new Map(
    ["alpha", "beta"].map((id) => [
      id,
      { dir: "skills/" + id, deps: new Set<string>() },
    ]),
  );
  const d: Diagnostic[] = [];
  const resources = new Map<string, Record<string, string>>([
    [
      "alpha",
      {
        "SKILL.md": "Use `beta`. See [guide](references/start.md#intro).",
        "references/start.md": text,
      },
    ],
    ["beta", { "SKILL.md": "Use `alpha`." }],
  ]);
  dependencies(s, resources, policy, (x) => d.push(x));
  return d;
}
test("routing links, optional fallbacks and cycles are distinct", () => {
  const d = check(
    "Use `extra-tool` if installed. Otherwise do it manually.\nUse `other-tool` when available.\nRun `git`.\n```\nLoad `not-a-dependency`\n```",
  );
  assert.deepEqual(
    d.map((x) => x.level),
    ["info", "warning", "info"],
  );
  assert.match(d[1].path, /references\/start.md:2/);
  assert.match(d[2].message, /cycle/);
});
test("unresolved instructions and missing packaged links fail closed", () => {
  assert.throws(() => check("Load `ghost`."), /ghost/);
  assert.throws(() => check("See [more](other.md)"), /other.md/);
  assert.throws(
    () =>
      check("Use `missing-helper` when available.", { selfContained: true }),
    /missing-helper/,
  );
  assert.throws(
    () => check("Use `missing-helper`", { selfContained: "true" }),
    /Invalid/,
  );
  assert.match(
    check("Load `ghost`.", { allowedExternalSkills: ["ghost"] })[0].message,
    /Declared external/,
  );
});
