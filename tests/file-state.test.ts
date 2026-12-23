import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileState } from "../src/file-state.ts";

const unknown = { kind: "unknown" };
const sha256 = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const project = (t: TestContext) => {
  const base = mkdtempSync(join(tmpdir(), "basset-file-state-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "project");
  mkdirSync(join(root, "dir"), { recursive: true });
  return { base, root };
};

test("reports files, directories and absent paths", (t) => {
  const { root } = project(t);
  writeFileSync(join(root, "dir", "a.txt"), "hello");
  writeFileSync(join(root, "empty"), "");
  assert.deepEqual(fileState(root, "dir/a.txt"), {
    kind: "file",
    digest: sha256("hello"),
  });
  assert.deepEqual(fileState(root, "empty"), {
    kind: "file",
    digest: sha256(""),
  });
  assert.deepEqual(fileState(root, "dir"), { kind: "directory" });
  assert.deepEqual(fileState(root, "missing"), { kind: "absent" });
  assert.deepEqual(fileState(root, "missing/parent/a"), { kind: "absent" });
});

test("detects .env changes without exposing content", (t) => {
  const { root } = project(t);
  const env = join(root, ".env");
  writeFileSync(env, "TOKEN=synthetic-one");
  const before = fileState(root, ".env");
  assert.deepEqual(before, {
    kind: "file",
    digest: sha256("TOKEN=synthetic-one"),
  });
  assert.deepEqual(fileState(root, ".env"), before);
  writeFileSync(env, "TOKEN=synthetic-two");
  assert.notDeepEqual(fileState(root, ".env"), before);
});

test("hashes up to 1 MiB and omits the digest above it", (t) => {
  const { root } = project(t);
  const limit = Buffer.alloc(1024 * 1024, 1);
  writeFileSync(join(root, "limit"), limit);
  writeFileSync(join(root, "over"), Buffer.alloc(limit.length + 1, 1));
  assert.deepEqual(fileState(root, "limit"), {
    kind: "file",
    digest: sha256(limit),
  });
  assert.deepEqual(fileState(root, "over"), { kind: "file" });
});

test("rejects unsafe paths", (t) => {
  const { base, root } = project(t);
  writeFileSync(join(base, "outside"), "private");
  for (const path of [
    "",
    ".",
    "..",
    "../outside",
    "dir/../../outside",
    "./dir",
    "dir/",
    "dir//a",
    join(base, "outside"),
    "dir\\a",
    "C:/outside",
    "c:outside",
    "dir\0a",
  ])
    assert.deepEqual(fileState(root, path), unknown, JSON.stringify(path));
});

test("does not follow symlinks", (t) => {
  const { base, root } = project(t);
  mkdirSync(join(base, "elsewhere"));
  writeFileSync(join(base, "elsewhere", "a"), "private");
  symlinkSync(join(base, "elsewhere", "a"), join(root, "leaf"));
  symlinkSync(join(base, "elsewhere"), join(root, "parent"));
  symlinkSync(join(base, "nowhere"), join(root, "dangling"));
  symlinkSync(root, join(base, "root-link"));
  for (const path of ["leaf", "parent", "parent/a", "parent/b", "dangling"])
    assert.deepEqual(fileState(root, path), unknown, path);
  assert.deepEqual(fileState(join(base, "root-link"), "dir"), unknown);
});

test("rejects hardlinks", (t) => {
  const { base, root } = project(t);
  writeFileSync(join(base, "outside"), "private");
  linkSync(join(base, "outside"), join(root, "hard"));
  assert.deepEqual(fileState(root, "hard"), unknown);
});

test(
  "rejects special files without blocking",
  { skip: process.platform === "win32" },
  (t) => {
    const { root } = project(t);
    execFileSync("mkfifo", [join(root, "pipe")]);
    assert.deepEqual(fileState(root, "pipe"), unknown);
  },
);

test("fails closed on filesystem errors", (t) => {
  const { base, root } = project(t);
  writeFileSync(join(root, "file"), "x");
  assert.deepEqual(fileState(join(base, "missing-root"), "a"), unknown);
  assert.deepEqual(fileState(root, "file/child"), unknown);
  assert.deepEqual(fileState(root, "a".repeat(5000)), unknown);
});
