import test from "node:test";
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseCommand, parseProject } from "../../src/checks/parse.ts";
import { prepareMaterial } from "../../src/workspace/index.ts";

function temporary(t: { after(f: () => void): unknown }) {
  const root = mkdtempSync(join(tmpdir(), "basset-workspace-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "fixture"));
  return root;
}
test("a repository selector needs a project-relative folder, an immutable revision and safe unique files", () => {
  const spec = {
    type: "repo",
    path: "projects/one",
    commit: "c".repeat(40),
    files: ["README.md", "src/a.ts"],
  };
  assert.deepEqual(parseProject(spec), spec);
  for (const wrong of [
    { commit: "HEAD" },
    { path: "/tmp/nowhere" },
    { path: "fixtures/../one" },
    { files: [".git/config"] },
    { files: ["same", "same"] },
    { files: [] },
  ])
    assert.throws(() => parseProject({ ...spec, ...wrong }));
  assert.throws(() =>
    parseProject({ type: "fixture", path: "projects/one", files: ["bad"] }),
  );
  assert.throws(() => parseProject({ type: "empty", path: "projects/one" }));
});
test("a dry materialization pins the exact inputs but runs no declared command", (t) => {
  const root = temporary(t);
  const file = join(root, "fixture", "source.txt");
  writeFileSync(file, "public\n");
  const project = {
    type: "fixture" as const,
    path: "fixture",
    setup: [{ argv: ["touch", "prepared"] }],
  };
  const material = prepareMaterial(root, [], project, [
    { id: "check", type: "command", argv: ["test", "-f", "prepared"] },
  ]);
  assert.equal(material.workspace.files[0].text, "public\n");
  assert.equal(material.workspace.checks.length, 1);
  assert.deepEqual(material.dependencies, ["fixture", "fixture/source.txt"]);
  assert.deepEqual(readdirSync(join(root, "fixture")), ["source.txt"]);
  writeFileSync(file, "updated\n");
  assert.notEqual(
    material.workspace.files[0].sha256,
    prepareMaterial(root, [], project).workspace.files[0].sha256,
  );
});
test("fixture trees reject links, private controls, binary content and concealed registrations", (t) => {
  const root = temporary(t);
  const prepare = () =>
    prepareMaterial(root, [], { type: "fixture", path: "fixture" });
  const path = join(root, "fixture", "bundle");
  writeFileSync(join(root, "notes"), "local");
  symlinkSync("../notes", path);
  assert.throws(prepare);
  rmSync(path);
  linkSync(join(root, "notes"), path);
  assert.throws(prepare);
  rmSync(path);
  for (const file of [
    "SKILL.md",
    "AGENTS.md",
    ".env",
    "credentials.json",
    "key.pem",
  ]) {
    const target = join(root, "fixture", file);
    writeFileSync(target, "restricted");
    assert.throws(prepare);
    rmSync(target);
  }
  writeFileSync(path, Buffer.from([0]));
  assert.throws(prepare);
  writeFileSync(path, Buffer.from([0xff]));
  assert.throws(prepare);
});
test("only fixed executables and argument vectors are accepted", () => {
  for (const argv of [
    ["sh", "-c", "true"],
    ["node", "-e", "1"],
    ["node", "--import", "src/one"],
    ["node", "--test", "../external"],
    ["node", "--test"],
    ["node", "--check", "a", "b"],
    ["/bin/cat", "token"],
    ["bash"],
    ["sed", "e true"],
    [],
  ])
    assert.throws(() => parseCommand({ argv }));
  assert.throws(() => parseCommand({ argv: ["cat"], timeoutSeconds: 121 }));
  assert.throws(() => parseCommand({ argv: ["cat"], env: {} }));
  for (const argv of [
    ["node", "--test", "tests/real.test.mjs"],
    ["node", "--check", "index.js"],
    ["mkdir", "archive"],
    ["grep", "-Fx", "OPEN", "counter.txt"],
  ])
    assert.deepEqual(parseCommand({ argv }).argv, argv);
});
