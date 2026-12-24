import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkBehavior,
  readBehavior,
  preflightBehavior,
} from "../src/behavior.ts";

const mutation = {
  id: "wrong",
  target: "app.mjs",
  replacement: "checks/fault.mjs",
};
const input = { check: "checks/1.mjs", mutations: [mutation] };
const body = "export const answer=42";
test("behavior definitions require bounded local scripts and valid fixture targets", () => {
  const read = (raw: unknown) =>
    readBehavior(raw, { "app.mjs": body }, () => body);
  assert.equal(read(undefined), undefined);
  assert.equal(read(input)?.mutations[0].code, body);
  for (const invalid of [
    null,
    {},
    { ...input, check: "checks/../leak.mjs" },
    { ...input, baseline: "unknown.mjs" },
    { ...input, mutations: [mutation, mutation] },
    { ...input, mutations: [{ ...mutation, target: "../app.mjs" }] },
    { ...input, command: "run" },
    { ...input, mutations: null },
    { ...input, mutations: [{ ...mutation, id: "<script>" }] },
  ])
    assert.throws(() => read(invalid));
});
test("behavior sandbox separates hidden checks, test quality and invalid evidence", (t) => {
  try {
    preflightBehavior();
  } catch {
    t.skip("Bubblewrap unavailable");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "basset-behavior-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name: string, text: string) =>
    writeFileSync(join(dir, name), text);
  put("app.mjs", body);
  const check = `import assert from 'node:assert/strict';
 import fs from 'node:fs';
 import {answer} from './app.mjs';
 assert.equal(process.env.HOME, undefined);
 assert.equal(fs.existsSync('/home/agent'),false);
 assert.throws(()=>fs.writeFileSync('app.mjs','changed'));
 assert.equal(answer,42);`;
  const rules = {
    check,
    mutations: [
      { id: "wrong", target: "app.mjs", code: "export const answer=41" },
    ],
  };
  const verdicts = () => checkBehavior(dir, rules).map((r) => r.verdict);
  assert.deepEqual(verdicts(), ["pass", "unknown"]);
  const testBody = `import assert from 'node:assert/strict';
 import test from 'node:test';
 import fs from 'node:fs';
 import {answer} from './app.mjs';
 test("check",()=>{assert.equal(fs.existsSync("probe.mjs"),false);assert.equal(answer,42)});`;
  put("app.test.mjs", testBody);
  assert.deepEqual(verdicts(), ["pass", "pass", "pass"]);
  assert.equal(readFileSync(join(dir, "app.mjs"), "utf8"), body);
  put("app.test.mjs", testBody.replace("answer,42", "typeof answer,'number'"));
  assert.deepEqual(verdicts(), ["pass", "pass", "fail"]);
  rules.mutations[0].code = body;
  assert.deepEqual(verdicts(), ["pass", "pass", "unknown"]);
  rules.mutations[0].code = "invalid syntax";
  assert.deepEqual(verdicts(), ["pass", "pass", "unknown"]);
  put("app.mjs", "export const answer=41");
  assert.deepEqual(verdicts(), ["fail"]);
  put("app.mjs", "process.exit(0);" + body);
  assert.deepEqual(verdicts(), ["unknown"]);
  put("app.mjs", body);
  symlinkSync("app.mjs", join(dir, "link"));
  assert.deepEqual(verdicts(), ["unknown"]);
});

test("the published zero-limit example rejects the bug and distinguishes weak tests", async (t) => {
  const { catalog } = await import("../src/plan.ts");
  const task = catalog("examples/behavior").get("limits")!.cases[0];
  assert.equal(task.key, "limits/zero");
  assert.deepEqual(Object.keys(task.files), ["limit.mjs"]);
  try {
    preflightBehavior();
  } catch {
    t.skip("Bubblewrap unavailable");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "basset-example-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = () => checkBehavior(dir, task.behavior!).map((f) => f.verdict);
  writeFileSync(join(dir, "limit.mjs"), task.files["limit.mjs"]);
  assert.deepEqual(run(), ["fail"]);
  writeFileSync(
    join(dir, "limit.mjs"),
    "export function limit(value=10){return value}",
  );
  const suite = `import assert from 'node:assert/strict';import test from 'node:test';import {limit} from './limit.mjs';
  test('default',()=>assert.equal(limit(),10));`;
  writeFileSync(join(dir, "limit.test.mjs"), suite);
  assert.deepEqual(run(), ["pass", "pass", "fail"]);
  writeFileSync(
    join(dir, "limit.test.mjs"),
    suite + "test('zero',()=>assert.equal(limit(0),0));",
  );
  assert.deepEqual(run(), ["pass", "pass", "pass"]);
});
