import { test } from "node:test";
import assert from "node:assert/strict";
import { adapters, reviewer } from "../src/adapters.ts";
test("extra ACP commands require explicit names and argv arrays", () => {
  for (const bad of [
    { a: "exec" },
    { claude: ["x"] },
    { x: [] },
    { x: [" "] },
    { x: ["ok", 42] },
  ])
    assert.throws(() => adapters(bad));
  assert.equal(adapters().size, 2);
  assert.equal(reviewer("local", ["another", "local"]), "another");
  assert.throws(() => reviewer("local", ["local"]));
});
