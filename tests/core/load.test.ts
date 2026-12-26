import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { loadResult, loadSuite } from "../../src/core/load.ts";
import { plan as planRun } from "../../src/core/planner.ts";

const concept = join(process.cwd(), "examples", "concept");
const caseSchema = join(process.cwd(), "schema", "case.schema.json");
const skill = "skills/return-slip";
const main = `${skill}/SKILL.md`;
const plan = `${skill}/references/bin-codes.md`;

async function workspace(t: TestContext): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), "basset-load-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  await cp(concept, root, { recursive: true });
  return root;
}

async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

async function edit(root: string, path: string, change: (value: any) => void): Promise<void> {
  const value = JSON.parse(await readFile(join(root, path), "utf8"));
  change(value);
  await put(root, path, JSON.stringify(value, null, 2));
}

function skillText(name: string, body: string): string {
  return `---\nname: ${name}\ndescription: Structure check.\n---\n${body}\n`;
}

/** Expects one message and checks that neither the project location nor the given private text leaks into it. */
async function rejects(root: string, message: RegExp, ...secrets: string[]): Promise<void> {
  await assert.rejects(loadSuite(root), (error: Error) => {
    assert.match(error.message, message);
    for (const secret of [root, ...secrets])
      assert.ok(!error.message.includes(secret), "Error includes private input");
    assert.equal(error.cause, undefined);
    return true;
  });
}

test("loads the example suite with inputs, dependencies and hashes for each case", async () => {
  const suite = await loadSuite(concept);
  assert.equal(suite.root, concept);
  assert.equal(suite.configPath, "basset.json");
  assert.deepEqual(
    suite.cases.map(({ id }) => id),
    ["files", "selection", "door", "deadline", "correction", "benefit"],
  );
  assert.deepEqual(suite.findings, []);
  assert.deepEqual(suite.dynamic, []);
  assert.deepEqual(suite.dependencies.deadline, ["basset.json", main, plan, "tests/deadline.json"].sort());
  assert.deepEqual(
    suite.dependencies.benefit,
    ["basset.json", main, plan, "tests/deadline.json", "tests/benefit.json"].sort(),
  );
  for (const { id } of suite.cases) assert.deepEqual(suite.inputs[id], [main, plan].sort());
  for (const path of Object.values(suite.dependencies).flat()) {
    const expected = createHash("sha256")
      .update(await readFile(join(concept, path)))
      .digest("hex");
    assert.equal(suite.files[path], expected, path);
  }
});

const defects: [string, RegExp, string][] = [
  ["type", /^errors\/type\.json:\d+ · \/ · Unknown field$/, "repeta"],
  ["path", /^errors\/path\.json:\d+ · \/require\/0 · Invalid path or identifier$/, "private.txt"],
  [
    "rule",
    /^errors\/rule\.json:\d+ · \/turns\/1\/drop\/0 · Unknown rule · never-set$/,
    "cordless screwdriver",
  ],
  ["comparison", /^errors\/comparison\.json:\d+ · \/subject · /, "cordless screwdriver"],
];
for (const [name, message, secret] of defects) {
  test(`identifies the location of invalid data in errors/${name}.json`, async (t) => {
    const root = await workspace(t);
    await edit(root, "basset.json", (config) => config.tests.push(`errors/${name}.json`));
    await rejects(root, message, secret);
  });
}

test("reports a missing required file as a finding and a missing dependency as an error", async (t) => {
  const root = await workspace(t);
  await edit(root, "basset.json", (config) => config.tests.push("errors/reference.json"));
  const { findings } = await loadSuite(root);
  assert.deepEqual(findings, [
    { id: "plan", path: `${skill}/references/missing.md`, reason: "Missing required file" },
  ]);

  await edit(root, "tests/deadline.json", (item) => item.dependsOn.push("docs/missing.md"));
  await rejects(root, /^tests\/deadline\.json:\d+ · \/dependsOn\/1 · Missing dependency · docs\/missing\.md$/);
});

test("reports the line in malformed or ambiguous JSON without quoting its contents", async (t) => {
  const root = await workspace(t);
  await put(root, "tests/deadline.json", '{\n  "prompt": SECRET\n}');
  await rejects(root, /^tests\/deadline\.json(?::\d+)? · Invalid JSON$/, "SECRET");

  await put(root, "tests/deadline.json", '{\n  "SECRET": {"a": [1, {}]},\n  "SECRET": 2\n}');
  await rejects(root, /^tests\/deadline\.json:3 · Duplicate field$/, "SECRET");
});

test("locates schema errors in the intended case type and rule", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/deadline.json", (item) => delete item.checks[1].check.op);
  await rejects(root, /\/checks\/1\/check · Missing required field · op$/);
  await edit(
    root,
    "tests/deadline.json",
    (item) => (item.checks[1].check = { op: "file.eq", path: "a.txt", text: 7 }),
  );
  await rejects(root, /\/checks\/1\/check\/text · Wrong data type$/);
});

test("requires unique case and profile IDs", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/door.json", (item) => (item.id = "selection"));
  await rejects(root, /^tests\/door\.json:\d+ · \/id · Duplicate ID · selection$/);
  await edit(root, "tests/door.json", (item) => (item.id = "door"));
  await edit(root, "basset.json", (config) => (config.profiles[1].id = "astra"));
  await rejects(root, /^basset\.json:\d+ · \/profiles\/1\/id · Duplicate profile · astra$/);
});

test("allows rules to be replaced, removed and restored across turns", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/correction.json", (item) => {
    item.turns.push({ prompt: "Continue.", set: [item.turns[0].set[0]], drop: ["stop"] });
  });
  const suite = await loadSuite(root);
  const item = suite.cases.find(({ id }) => id === "correction");
  assert.equal(item?.kind === "conversation" && item.turns.length, 4);
});

const contradictions: [string, (item: any) => void, RegExp][] = [
  [
    "dropped and set in the same turn",
    (item) => item.turns[1].drop.push("slip"),
    /\/turns\/1\/drop\/0 · Rule both/,
  ],
  [
    "already dropped",
    (item) => item.turns.push({ prompt: "Continue.", set: [], drop: ["slip"] }),
    /\/turns\/3\/drop\/0 · Unknown rule · slip$/,
  ],
  [
    "set twice",
    (item) => item.turns[2].set.push({ key: "stop", check: { op: "write.never" } }),
    /Duplicate rule/,
  ],
  [
    "no active rule",
    (item) => (item.turns[1] = { prompt: "x", set: [], drop: ["slip", "state"] }),
    /No active/,
  ],
  [
    "optional rules only",
    (item) => {
      for (const turn of item.turns) for (const rule of turn.set) rule.required = false;
    },
    /without a required rule/,
  ],
];
for (const [name, change, message] of contradictions) {
  test(`rejects invalid rule sequences · ${name}`, async (t) => {
    const root = await workspace(t);
    await edit(root, "tests/correction.json", change);
    await rejects(root, message, "cordless screwdriver");
  });
}

test("keeps pair count validation consistent between schema and loader", async (t) => {
  const root = await workspace(t);
  const file = "tests/benefit.json";
  const schema = JSON.parse(await readFile(caseSchema, "utf8"));
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  const located = /^tests\/benefit\.json:11 · \/pairs · /;
  const even = /^tests\/benefit\.json:11 · \/pairs · balanced requires an even number of pairs, at least 2$/;
  const cases: [pairs: unknown, error?: RegExp][] = [
    [2],
    [8],
    [4503599627370494],
    [7, even],
    [-2, even],
    [0, even],
    [1, even],
    [2.5, located],
    ["8", located],
    [null, located],
    [4503599627370496, /^tests\/benefit\.json:11 · \/pairs · Value too large$/],
  ];
  for (const [pairs, error] of cases) {
    const label = `pairs ${JSON.stringify(pairs)}`;
    await edit(root, file, (item) => (item.pairs = pairs));
    const item = JSON.parse(await readFile(join(root, file), "utf8"));
    assert.equal(validate(item), !error, label);
    if (!error) {
      await assert.doesNotReject(loadSuite(root), label);
      continue;
    }
    assert.ok(validate.errors?.some((e) => e.instancePath === "/pairs"), label);
    await rejects(root, error);
  }

  await edit(root, file, (item) => Object.assign(item, { pairs: 2, order: "random" }));
  await rejects(root, /\/order · Invalid value/);
  await edit(root, file, (item) => delete item.order);
  await rejects(root, /Missing required field · order/);
  await edit(root, file, (item) => (item.order = "balanced"));
  await edit(root, "tests/deadline.json", (item) => (item.pairs = 2));
  await rejects(root, /^tests\/deadline\.json:\d+ · \/ · Unknown field$/);
});

test("plans pairs and their subject up to the largest valid even count", async (t) => {
  const root = await workspace(t);
  const ids = ["benefit"];
  const both = await planRun({ root, ids });
  assert.deepEqual([both.sessions, both.turns], [34, 34]);
  await edit(root, "tests/benefit.json", (item) => (item.pairs = 4503599627370492));
  const large = await planRun({ root, scope: "full", profiles: ["opus"] });
  assert.deepEqual([large.sessions, large.turns], [9007199254740988, 9007199254740990]);
  for (const [pairs, own, total] of [
    [2, 4, 5],
    [4503599627370494, 9007199254740988, 9007199254740989],
  ] as const) {
    await edit(root, "tests/benefit.json", (item) => (item.pairs = pairs));
    const planned = await planRun({ root, ids, profiles: ["opus"] });
    assert.equal(planned.cases.find((c) => c.id === "benefit")?.sessions, own);
    assert.equal(planned.cases.find((c) => c.id === "deadline")?.sessions, 1);
    assert.equal(planned.sessions, total);
    assert.equal(planned.turns, total);
  }
  // With no selection, both example profiles apply.
  await assert.rejects(planRun({ root, ids }), /Invalid session count/);
  // Even with one profile, the remaining cases push the full plan past the safe integer limit.
  await assert.rejects(planRun({ root, scope: "full", profiles: ["opus"] }), /Unsafe plan size/);
});

test("checks comparison and discovery semantics beyond the schema", async (t) => {
  const root = await workspace(t);
  await edit(root, "tests/benefit.json", (item) => (item.metric = "missing"));
  await rejects(root, /\/metric · /);
  await edit(root, "tests/benefit.json", (item) => (item.metric = "slip"));
  await edit(root, "tests/selection.json", (item) => (item.prompt = "Use return-slip."));
  await rejects(root, /^tests\/selection\.json:\d+ · \/prompt · /);
});

test("opens only safe paths under the project root", async (t) => {
  const root = await workspace(t);
  await put(root, "../private.md", "SECRET");
  for (const config of ["../private.md", "/etc/hostname", "./basset.json", "tests\\deadline.json", ""]) {
    await assert.rejects(loadSuite(root, config), /safe relative path/);
  }
  await assert.rejects(loadSuite("examples/concept"), /absolute path/);

  await put(root, main, skillText("return-slip", "[Plan](../../../private.md)"));
  await rejects(root, /SKILL\.md:5 · Link points to an unsafe path$/, "SECRET", "private");
  await put(root, main, skillText("return-slip", "[Plan](%2e%2e/../../private.md)"));
  await rejects(root, /SKILL\.md:5 · Link points/, "SECRET", "private");
});

test("does not follow file or directory symlinks", async (t) => {
  const root = await workspace(t);
  await put(root, "../outside/bin-codes.md", "SECRET");
  await symlink(join(root, "../outside/bin-codes.md"), join(root, skill, "link.md"));
  await rejects(root, /link\.md · Symlink, special file or access denied$/, "SECRET");

  await rm(join(root, skill, "link.md"));
  await rm(join(root, skill, "references"), { recursive: true });
  await symlink(join(root, "../outside"), join(root, skill, "references"));
  await rejects(root, /Symlink, special file or access denied$/, "SECRET");
});

test("rejects hidden skill entries instead of silently omitting them", async (t) => {
  const root = await workspace(t);
  await put(root, `${skill}/.env`, "SECRET");
  await rejects(root, /^skills\/return-slip · Contains a hidden entry/, "SECRET", ".env");
});

test("reports skill issues as findings for each case", async (t) => {
  const root = await workspace(t);
  await edit(root, "basset.json", (config) => (config.tests = ["tests/files.json"]));
  const reasons = async (text: string) => {
    await put(root, main, text);
    const { findings } = await loadSuite(root);
    assert.ok(findings.every(({ id, path }) => id === "files" && path === main));
    return findings.map(({ reason }) => reason);
  };
  assert.deepEqual(await reasons("No header"), ["Missing frontmatter"]);
  assert.deepEqual(await reasons("---\nname: [\n---\n"), ["Invalid YAML in frontmatter"]);
  assert.deepEqual(await reasons("---\nname: other\n---\n"), [
    "name does not match the directory",
    "Missing or overly long description",
  ]);
  const body =
    "[A](references/a.md)\nRead references/b.md and write out/c.md.\n```\nreferences/d.md\n```\n`[E](e.md)`";
  assert.deepEqual(await reasons(skillText("return-slip", body)), [
    `Line 5 · Missing local reference · ${skill}/references/a.md`,
    `Line 6 · Missing local reference · ${skill}/references/b.md`,
  ]);

  await rm(join(root, main));
  assert.deepEqual((await loadSuite(root)).findings.slice(0, 1), [
    { id: "files", path: main, reason: "Missing SKILL.md" },
  ]);
});

test("follows linked references but withholds files that are only mentioned", async (t) => {
  const root = await workspace(t);
  await put(
    root,
    main,
    skillText("return-slip", "[A](../../docs/a.md#section)\nNever edit internal/account.json."),
  );
  await put(root, "docs/a.md", "[B]: b.md\n[Web](https://example.invalid/x.md)\n");
  await put(root, "docs/b.md", "[back](a.md)\n");
  await put(root, "internal/account.json", "{}");
  await rejects(root, /benefit\.json:\d+ · \/dependsOn · Undeclared comparison file/);
  await edit(
    root,
    "basset.json",
    (config) => (config.tests = config.tests.filter((name: string) => name !== "tests/benefit.json")),
  );
  const { dependencies, inputs, files, findings, dynamic } = await loadSuite(root);
  assert.deepEqual(inputs.deadline, ["docs/a.md", "docs/b.md", main, plan].sort());
  assert.deepEqual(
    dependencies.deadline,
    ["basset.json", "docs/a.md", "docs/b.md", "internal/account.json", main, plan, "tests/deadline.json"].sort(),
  );
  assert.ok(files["internal/account.json"]);
  assert.deepEqual(findings, []);
  assert.deepEqual(dynamic, []);
});

test("separates same-named files and their cases across skills", async (t) => {
  const root = await workspace(t);
  const other = "skills/other";
  await put(root, `${other}/SKILL.md`, skillText("other", "Read references/bin-codes.md."));
  await put(root, `${other}/references/bin-codes.md`, await readFile(join(root, plan), "utf8"));
  await put(root, `${other}/scripts/run.sh`, "exit 0\n");
  await put(
    root,
    "tests/other.json",
    JSON.stringify({
      id: "other",
      kind: "structure",
      skill: other,
      dependsOn: [],
      require: [`${other}/SKILL.md`],
    }),
  );
  await edit(root, "basset.json", (config) => config.tests.push("tests/other.json"));
  const before = await loadSuite(root);
  assert.equal(before.files[plan], before.files[`${other}/references/bin-codes.md`]);
  assert.deepEqual(before.dynamic, ["other"]);

  await put(root, plan, "Changed\n");
  const after = await loadSuite(root);
  assert.notEqual(after.files[plan], before.files[plan]);
  assert.equal(
    after.files[`${other}/references/bin-codes.md`],
    before.files[`${other}/references/bin-codes.md`],
  );
  assert.ok(after.dependencies.deadline?.includes(plan));
  assert.ok(!after.dependencies.other?.includes(plan));
});

test("excludes rubrics and case definitions from agent inputs", async (t) => {
  const root = await workspace(t);
  const rubric = `${skill}/rubrics/readable.md`;
  await put(root, rubric, "[Anchor](../../../docs/anchor.md)\n");
  await put(root, "docs/anchor.md", "Example\n");
  await put(root, `${skill}/tests/door.json`, await readFile(join(root, "tests/door.json"), "utf8"));
  await edit(root, "basset.json", (config) => (config.tests[2] = `${skill}/tests/door.json`));
  await edit(root, "tests/deadline.json", (item) => {
    item.checks.push({ key: "readable", required: false, check: { op: "review", rubric } });
  });
  const { inputs, dependencies } = await loadSuite(root);
  for (const files of Object.values(inputs)) assert.deepEqual(files, [main, plan].sort());
  for (const id of ["deadline", "benefit"]) {
    assert.ok(dependencies[id]?.includes(rubric));
    assert.ok(dependencies[id]?.includes("docs/anchor.md"));
  }
  assert.ok(!dependencies.correction?.includes(rubric));

  await edit(root, "tests/correction.json", (item) => item.dependsOn.push(rubric));
  await rejects(root, /^tests\/correction\.json:\d+ · \/dependsOn\/1 · Test material/);
  await edit(root, "tests/correction.json", (item) => item.dependsOn.pop());
  await put(root, plan, "[Rubric](../rubrics/readable.md)\n");
  await rejects(root, /Agent input links to test material$/);
});

test("reads the recorded example result without changing it", async () => {
  const file = join(concept, "result.json");
  assert.deepEqual(await loadResult(file), JSON.parse(await readFile(file, "utf8")));
});

test("a review alone cannot replace a required objective rule", async (t) => {
  const root = await workspace(t);
  await put(root, "rubric.md", "Check readability.");
  await edit(root, "tests/deadline.json", (item) => {
    item.checks = [{ key: "readable", check: { op: "review", rubric: "rubric.md" } }];
  });
  await rejects(root, /Required case without a required rule/);
});

test("checks public links before comparison and shares only declared work files", async (t) => {
  const root = await workspace(t);
  await put(root, "fixtures/task.md", "[Details](details.md)");
  await put(root, "fixtures/details.md", "[Task](task.md)");
  await edit(root, "tests/deadline.json", (item) => item.dependsOn.push("fixtures/task.md"));
  await rejects(root, /benefit\.json:\d+ · \/dependsOn · Undeclared comparison file/);
  await edit(root, "tests/benefit.json", (item) => item.dependsOn.push("fixtures/details.md"));
  const suite = await loadSuite(root);
  assert.deepEqual(suite.sharedInputs.benefit, ["fixtures/details.md", "fixtures/task.md"]);
  assert.deepEqual(
    suite.inputs.benefit.filter((file) => !file.startsWith(skill + "/")),
    suite.sharedInputs.benefit,
  );
  await put(root, "fixtures/details.md", "[Skill](../" + main + ")");
  await rejects(root, /benefit\.json:\d+ · \/dependsOn · Undeclared comparison file/);
});
test("identifies the actual dependency even when the comparison comes first", async (t) => {
  const root = await workspace(t);
  await put(root, "docs/secret.md", "Private file");
  await edit(root, "basset.json", (config) => (config.tests = ["tests/benefit.json", "tests/deadline.json"]));
  await edit(root, "tests/deadline.json", (item) => item.dependsOn.push("docs/secret.md"));
  await rejects(root, /^tests\/deadline\.json:\d+ · \/dependsOn\/1 · Public work file/);
});

test("shared directory links require a nonempty, fully declared set of inputs", async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, "fixtures/empty"), { recursive: true });
  await put(root, "fixtures/data/one.md", "Shared file");
  await put(root, "fixtures/data/nested/two.md", "Another shared file");
  await edit(root, "tests/deadline.json", (item) =>
    item.dependsOn.push("fixtures/task.md", "fixtures/data/one.md"),
  );
  for (const target of [
    "../skills/return-slip/",
    "../skills/return-slip/references/",
    "../skills/",
    "empty/",
    "data/",
    "data/\u0024{name}",
  ]) {
    await put(root, "fixtures/task.md", "[Input](" + target + ")");
    await rejects(root, /benefit\.json:\d+ · \/dependsOn · Undeclared comparison file/);
  }
  await put(root, "fixtures/task.md", "[Input](data/)");
  await edit(root, "tests/benefit.json", (item) => item.dependsOn.push("fixtures/data/nested"));
  const suite = await loadSuite(root);
  const expected = ["fixtures/data/nested/two.md", "fixtures/data/one.md", "fixtures/task.md"];
  assert.deepEqual(suite.sharedInputs.benefit, expected);
  assert.deepEqual(
    suite.inputs.benefit.filter((file) => !file.startsWith(skill + "/")),
    expected,
  );
});
