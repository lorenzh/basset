import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchesAnswer } from "../../examples/live/answer.mjs";
import { runnerDigest } from "../../scripts/runner-digest.mjs";

function packageTree(t) {
  const root = mkdtempSync(join(tmpdir(), "runner-basset-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const dir of ["dist/core", "dist/live", "dist/ci", "schema"])
    mkdirSync(join(root, dir), { recursive: true });
  for (const name of [
    "dist/cli.js",
    "dist/core/run.js",
    "dist/core/rules.js",
    "dist/ci/collect.js",
    "dist/live/transport.js",
    "dist/core/data.json",
    "schema/case.schema.json",
    "package.json",
  ])
    writeFileSync(join(root, name), JSON.stringify({ name }));
  return root;
}

test("runner digest covers nested code, data, schemas and package metadata", (t) => {
  const root = packageTree(t);
  const control = runnerDigest(root);
  assert.match(control, /^[a-f0-9]{64}$/);
  writeFileSync(join(root, "result.json"), "{}");
  assert.equal(runnerDigest(root), control);
  for (const name of [
    "dist/core/rules.js",
    "dist/live/transport.js",
    "dist/ci/collect.js",
    "dist/core/data.json",
    "schema/case.schema.json",
    "package.json",
  ]) {
    const file = join(root, name);
    const original = readFileSync(file);
    writeFileSync(file, "changed");
    assert.notEqual(runnerDigest(root), control, name);
    writeFileSync(file, original);
    assert.equal(runnerDigest(root), control);
  }
});

test("paths and contents have distinct boundaries and a stable order", (t) => {
  const root = packageTree(t);
  // A concatenation without framing yields the same bytes for these two trees.
  const path = join(root, "dist/core/prefix");
  writeFileSync(path, "fix");
  const baseline = runnerDigest(root);
  renameSync(path, path + "f");
  writeFileSync(path + "f", "ix");
  assert.notEqual(runnerDigest(root), baseline);
  renameSync(path + "f", path);
  writeFileSync(path, "fix");
  assert.equal(runnerDigest(root), baseline);
  renameSync(path, join(root, "dist/ci/prefix"));
  assert.notEqual(runnerDigest(root), baseline);
});

test("runner digest refuses a link even when it points to identical bytes", (t) => {
  const root = packageTree(t);
  const path = join(root, "dist/core/run.js");
  renameSync(path, join(root, "outside.js"));
  symlinkSync(join(root, "outside.js"), path);
  assert.throws(() => runnerDigest(root));
});

test("runner digest rejects a directory link and missing metadata", (t) => {
  const root = packageTree(t);
  renameSync(join(root, "schema"), join(root, "outside"));
  assert.throws(() => runnerDigest(root));
  symlinkSync(join(root, "outside"), join(root, "schema"), "dir");
  assert.throws(() => runnerDigest(root));
});
test("runner digest includes execution permissions and exact bytes", (t) => {
  const root = packageTree(t);
  const f = join(root, "dist/cli.js");
  writeFileSync(f, "text\n");
  chmodSync(f, 0o644);
  const before = runnerDigest(root);
  chmodSync(f, 0o600);
  assert.equal(runnerDigest(root), before);
  chmodSync(f, 0o744);
  assert.notEqual(runnerDigest(root), before);
  chmodSync(f, 0o644);
  writeFileSync(f, "text\r\n");
  assert.notEqual(runnerDigest(root), before);
});

test("identical packages have the same digest under different roots", (t) => {
  const a = packageTree(t),
    b = packageTree(t);
  assert.equal(runnerDigest(a), runnerDigest(b));
  writeFileSync(join(b, "dist/live/new.js"), "");
  assert.notEqual(runnerDigest(a), runnerDigest(b));
});

test("manual comparisons trim only outside whitespace in the actual string", () => {
  const rule = { op: "answer.eq", text: "A B" };
  assert.equal(matchesAnswer("\uFEFF\u00A0\tA B\r\n", rule), true);
  assert.equal(matchesAnswer("\u0085A B", rule), false);
  assert.equal(matchesAnswer("A  B", rule), false);
  assert.equal(matchesAnswer("A B", { ...rule, text: " A B " }), false);
  assert.equal(matchesAnswer(null, rule), false);
});

test("manual substring checks are literal and unknown checks fail", () => {
  assert.equal(
    matchesAnswer("A B", { op: "answer.contains", text: "A " }),
    true,
  );
  assert.equal(
    matchesAnswer("A B", { op: "answer.contains", text: " A " }),
    false,
  );
  assert.equal(
    matchesAnswer("A B", { op: "answer.absent", text: " A " }),
    true,
  );
  assert.equal(matchesAnswer("A B", { op: "answer.absent", text: "B" }), false);
  assert.equal(
    matchesAnswer("A B", { op: "answer.invalid", text: "A B" }),
    false,
  );
  assert.equal(
    matchesAnswer("A B", { op: "answer.invalid", text: "Z" }),
    false,
  );
});
