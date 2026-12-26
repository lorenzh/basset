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

test("the release candidate runs only the installed project tests", () => {
  const { jobs } = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  assert.ok(jobs.pack.steps.every((step: { with?: { repository?: string } }) =>
    step.with?.repository === undefined));
  const script = readFileSync("scripts/release-pack.sh", "utf8");
  assert.match(script, /BASSET_PACKAGE_DIR="\$install\/node_modules\/@losoft\/basset" node --test tests\/node-start\.test\.mjs tests\/project\.test\.mjs/);
  assert.doesNotMatch(script, /\b(?:benchmark|validate|collie)\b/);
});
