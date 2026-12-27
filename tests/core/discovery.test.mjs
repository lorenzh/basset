// Real files and structure checks only. No subject sessions or simulated responses.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import {
  cpSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { planSuite, runSuite } from "../../dist/core/suite/index.js";
import { verifyReport } from "../../dist/core/suite/replay.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "basset-discovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync("examples/suite/skills", join(root, "skills"), { recursive: true });
  function write(path, object) {
    const dest = join(root, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(
      dest,
      typeof object === "string" ? object : JSON.stringify(object),
    );
  }
  const config = (fields = {}, name = "basset.json") =>
    write(name, { format: "v1", version: 1, ...fields });
  const add = (name, id) =>
    write(name, { id, kind: "structure", skill: "skills/handoff-note" });
  const plans = (options = {}) => planSuite({ root, ...options });
  const ids = async (options) => (await plans(options)).tests.map((t) => t.id);
  config();
  return { root, write, add, config, plans, ids };
}

test("defaults find both suffixes at zero or more levels, once, in stable path order", async (t) => {
  const { add, write, ids, plans, config } = fixture(t);
  add("evals/z.spec.json", "last");
  add("evals/nested/docs/first.test.json", "nested");
  add("evals/A.test.json", "first");
  for (const p of [
    "elsewhere/x.test.json",
    "evals/notes.json",
    "evals/x.test.js",
    "evals/a.SPEC.json",
    "evals/.private/a.test.json",
    "evals/node_modules/other.test.json",
    "evals/not a test.txt",
  ])
    write(p, "invalid");
  assert.deepEqual(await ids(), ["first", "nested", "last"]);
  const original = await plans();
  config(
    {
      include: [
        "evals/**/*.spec.json",
        "evals/**/*.test.json",
        "evals/*.test.json",
      ],
    },
    "config/alternate.json",
  );
  assert.deepEqual(
    (await plans({ config: "config/alternate.json" })).tests,
    original.tests,
  );
  config({ exclude: ["evals/nested/**"] });
  assert.deepEqual(await ids(), ["first", "last"]);
});
test("custom root-relative glob paths replace defaults and exclude before parsing", async (t) => {
  const { add, write, ids, config, plans } = fixture(t);
  write("evals/would-fail.test.json", "invalid");
  write("cases/old/b1-check.json", "invalid");
  add("cases/b1-check.json", "one");
  add("cases/c/a/b2-check.json", "two");
  add("cases/b11-check.json", "other");
  config({
    include: ["cases/**/b?-*.json", "cases/b1-check.json", "optional/*.json"],
    exclude: ["cases/old/**"],
  });
  assert.deepEqual(await ids(), ["one", "two"]);
  const result = await plans();
  assert.deepEqual(result.warnings, ["unmatched-include-3"]);
  config({ include: ["cases/*.json"] });
  assert.deepEqual(await ids(), ["one", "other"]);
  config({
    include: ["cases/**/**/a/**/b?.*.json", "cases/**/b?-check.json"],
    exclude: ["cases/old"],
  });
  assert.deepEqual(await ids(), ["one", "two"]);
});
test("one suffix is enough with implicit or written defaults, an empty suite is an error", async (t) => {
  const { config, plans, add } = fixture(t);
  await assert.rejects(plans(), /No test files/);
  add("evals/test.spec.json", "only");
  const before = await plans();
  config({
    include: ["evals/**/*.test.json", "evals/**/*.spec.json"],
    exclude: [],
  });
  const after = await plans();
  assert.deepEqual(after.tests, before.tests);
  assert.deepEqual(after.warnings, []);
  config({ include: ["none/*.json"] });
  await assert.rejects(plans(), /No test files/);
  config({ exclude: ["evals/**"] });
  await assert.rejects(plans(), /No test files/);
});
test("explicit lists keep order and bypass discovery entirely, mixed forms fail", async (t) => {
  const { add, write, config, ids, plans } = fixture(t);
  const tests = ["manual/z.json", "manual/a.json"];
  add(tests[0], "last");
  add(tests[1], "first");
  write("evals/broken.spec.json", "invalid");
  config({ tests });
  assert.deepEqual(await ids(), ["last", "first"]);
  for (const fields of [
    { tests, include: ["manual/*.json"] },
    { tests, exclude: [] },
    { tests: [] },
    { include: [] },
    { tests: null },
    { include: "evals/**" },
    { exclude: "**" },
    { include: ["*.json", "*.json"] },
  ]) {
    config(fields);
    await assert.rejects(plans());
  }
});
test("root escapes, unsupported patterns and oversized pattern lists fail before traversal", async (t) => {
  const { config, add, plans } = fixture(t);
  add("evals/valid.test.json", "valid");
  for (const invalid of [
    "../out",
    "/tmp/x",
    "x/./y",
    "./evals/*",
    "x//y",
    "x\\y",
    "a**b/**",
    "x/***.json",
    "x/(a)",
    "x/[a-z]",
    "x/{a,b}",
    "!a",
    "C:/a",
    "evals/.hidden",
    "node_modules/**",
    Array(66).fill("a").join("/"),
  ]) {
    config({ exclude: [invalid] });
    await assert.rejects(plans());
  }
  config({ exclude: Array.from({ length: 65 }, (_, i) => "dir" + i) });
  await assert.rejects(plans());
});
test(
  "links cannot introduce test data, hidden links and excluded subtrees are never followed",
  { skip: process.platform === "win32" },
  async (t) => {
    const { root, add, config, plans, ids } = fixture(t);
    add("evals/ok.test.json", "ok");
    add("other/case.spec.json", "other");
    const link = join(root, "evals/alias");
    symlinkSync(join(root, "other"), link);
    await assert.rejects(plans(), /links/);
    config({ exclude: ["evals/alias/**"] });
    assert.deepEqual(await ids(), ["ok"]);
    rmSync(link);
    config();
    symlinkSync(join(root, "other"), join(root, "evals/.hidden"));
    symlinkSync(
      join(root, "other/case.spec.json"),
      join(root, "evals/alias.spec.json"),
    );
    await assert.rejects(plans(), /links/);
    rmSync(join(root, "evals/alias.spec.json"));
    linkSync(
      join(root, "other/case.spec.json"),
      join(root, "evals/hard.spec.json"),
    );
    await assert.rejects(plans(), /links/);
  },
);
test("invalid or duplicate tests fail even if filters would skip them", async (t) => {
  const { add, write, plans } = fixture(t);
  add("evals/ok.test.json", "one");
  add("evals/sub/other.test.json", "one");
  await assert.rejects(plans(), /Duplicate test/);
  write("evals/sub/other.test.json", "invalid");
  await assert.rejects(plans({ ids: ["one"] }), /other\.test\.json/);
});
test("discovery fails closed at the suite limit and never silently truncates", async (t) => {
  const { add, plans } = fixture(t);
  for (let i = 0; i < 1001; i++) add("evals/" + i + ".test.json", "case" + i);
  await assert.rejects(plans(), /1000/);
});
test("incremental plans rediscover files and bind current paths and exact bytes", async (t) => {
  const { root, add, plans, config } = fixture(t);
  add("evals/middle.test.json", "middle");
  const snapshot = join(root, "prior.json");
  const first = await runSuite({
    root,
    saveSnapshot: snapshot,
    reporters: ["json"],
    out: join(root, "run"),
  });
  assert.equal(first.tests[0].status, "pass");
  const options = {
    mode: "incremental",
    snapshot,
    snapshotSha256: createHash("sha256")
      .update(readFileSync(snapshot))
      .digest("hex"),
  };
  add("evals/a.spec.json", "added");
  assert.deepEqual(
    (await plans(options)).tests.map((x) => [x.id, x.source]),
    [
      ["added", "fresh"],
      ["middle", "reused"],
    ],
  );
  config({ exclude: ["evals/a.spec.json"] });
  assert.deepEqual(
    (await plans(options)).tests.map((x) => x.source),
    ["reused"],
  );
  const old = join(root, "evals/middle.test.json"),
    updated = join(root, "evals/renamed.spec.json");
  renameSync(old, updated);
  assert.equal((await plans(options)).tests[0].source, "fresh");
  renameSync(updated, old);
  writeFileSync(old, readFileSync(old, "utf8") + "\n");
  assert.equal((await plans(options)).tests[0].source, "fresh");
  rmSync(old);
  config();
  assert.deepEqual(
    (await plans(options)).tests.map((x) => x.id),
    ["added"],
  );
});
test("affected mode recognizes a suite edit and retains the explicit no-change result", async (t) => {
  const { root, add, ids, config } = fixture(t);
  add("evals/a.spec.json", "a");
  add("evals/b.test.json", "b");
  const affected = (name) => ids({ mode: "affected", changed: [name] });
  assert.deepEqual(await affected("evals/a.spec.json"), ["a"]);
  assert.deepEqual(await affected("basset.json"), ["a", "b"]);
  config({ include: ["evals/*.json", "extra/*.json"] });
  const report = await runSuite({
    root,
    mode: "affected",
    changed: ["other.txt"],
    reporters: ["json"],
    out: join(root, "run"),
  });
  assert.equal(report.exit, 3);
  assert.deepEqual(report.warnings, [
    "unmatched-include-2",
    "no-affected-tests",
  ]);
  assert.deepEqual(verifyReport(JSON.parse(JSON.stringify(report))), report);
});
