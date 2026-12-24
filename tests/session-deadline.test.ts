import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionRunner } from "../src/agent.ts";

test("session deadlines accept only bounded whole seconds", () => {
  assert.equal(sessionRunner().seconds, 120);
  for (const n of ["1", "600", "3600"])
    assert.equal(sessionRunner(n).seconds, Number(n));
  for (const n of ["0", "", "-1", "2.5", "1e2", "3601", "Infinity", " 3"])
    assert.throws(() => sessionRunner(n), /timeout-seconds/);
});
