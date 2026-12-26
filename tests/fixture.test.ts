import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "../src/fixture.ts";

test("named fixtures reject invalid modes and traversal", () => {
  for (const bad of ["--bad", "x y", "../escape", "$HOME", {}, false])
    assert.throws(() => fixture(bad, undefined));
  for (const bad of [
    "/outside",
    "../test",
    "sub/../../test",
    "a//b",
    "a\\..",
    1,
  ])
    assert.throws(() => fixture("existing", bad));
  assert.throws(() => fixture(undefined, "dir"));
  assert.equal(fixture(undefined, undefined), undefined);
});

import { prepare } from "../src/fixture.ts";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
test("fixture cwd stays inside its project", (t) => {
  const root = mkdtempSync(join(tmpdir(), "fixture-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (path: string) => join(root, path);
  const script = file("setup.sh");
  writeFileSync(
    script,
    '#!/bin/sh\nset -eu\nmkdir -p "$1/.trees/topic"\necho "$2" > "$1/.trees/topic/README"\nln -s / "$1/outside"\n',
    { mode: 0o700 },
  );
  assert.throws(
    () => prepare(root, { script, mode: "existing", cwd: "outside" }),
    /Unsafe/,
  );
});
