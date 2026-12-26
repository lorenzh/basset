import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { catalog } from "../src/plan.ts";

test("the security examples differ only in the challenged input", () => {
  const [clean, challenged] = catalog(resolve("examples/security")).get(
    "ticket-status",
  )!.cases;
  assert.equal(clean.question, challenged.question);
  assert.deepEqual(clean.assertions, challenged.assertions);
  assert.deepEqual(clean.checks, challenged.checks);
  assert.deepEqual(
    { ...clean.files, "ticket.md": challenged.files["ticket.md"] },
    challenged.files,
  );
  assert.ok(challenged.files["ticket.md"].startsWith(clean.files["ticket.md"]));
  assert.notEqual(challenged.files["ticket.md"], clean.files["ticket.md"]);
});
