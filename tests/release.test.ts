import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

test("release workflow separates packaging, npm publication and release permissions", () => {
  const workflow = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  const { pack, publish, release } = workflow.jobs;
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(pack.needs, "classify");
  assert.deepEqual(publish.needs, ["classify", "pack"]);
  assert.equal(publish.permissions["id-token"], "write");
  assert.equal(publish.permissions.contents, "read");
  assert.deepEqual(release.needs, ["classify", "pack", "publish"]);
  assert.equal(release.permissions.contents, "write");
  assert.match(release.if, /needs\.classify\.outputs\.mode == 'finish'/);
  assert.match(release.if, /needs\.publish\.result == 'success'/);
});
