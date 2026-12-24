import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../src/evidence.ts";
import { render } from "../src/report.ts";
const base = "~/.codex/plugins/cache/lorenzh-collie/collie/0.1.1/skills/";
const path = base + "development/prose/SKILL.md";
const query = (title: string, status = "completed", kind = "execute") =>
  check([{ title, status, kind, id: "t" }], ["prose"]).missing;
test("native Claude call", () =>
  assert.deepEqual(
    query("Load skill: collie:prose", "completed", "other"),
    [],
  ));
test("read event", () =>
  assert.deepEqual(query("Read file '" + path + "'", "completed", "read"), []));
test("literal grouped Codex read", () =>
  assert.deepEqual(
    query("cat " + base + "{development/prose,product/assess}/SKILL.md"),
    [],
  ));
test("two files", () =>
  assert.deepEqual(
    query("cat " + path + " " + path.replace("prose", "collie")),
    [],
  ));
test("failed or pending command remains unknown", () => {
  for (const status of ["failed", "pending"])
    assert.deepEqual(query("cat " + path, status), ["prose"]);
});
test("unrelated title and mere mention", () => {
  for (const title of [
    "echo " + path,
    "false && cat " + path,
    "cat " + path + "; true",
    "cat " + path.replace("development", "product"),
    "cat " + path.replace("lorenzh-collie", "other"),
  ])
    assert.deepEqual(query(title), ["prose"]);
});
test("partial run still renders and escapes HTML", () => {
  const html = render({
    at: "today",
    task: { question: "<img src=x>", rubric: [] },
    runs: [{ agent: "claude", status: "incomplete" }],
  });
  assert.match(html, /lang="en"/);
  assert.match(html, /Incomplete/);
  assert.match(html, /No review available/);
  assert.ok(html.includes('href="https://basset.losoft.dev/reports/"'));
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;img/);
});

test("Collie 0.4 smoke checks require the prefixed specialist from Collie", () => {
  const current = path.replace("0.1.1", "0.4.0").replace("prose", "collie-prose");
  const missing = (title: string) =>
    check([{ title, status: "completed", kind: "execute", id: "t" }], ["collie-prose"]).missing;
  assert.deepEqual(missing("Load skill: collie:collie-prose"), []);
  assert.deepEqual(missing("cat " + current), []);
  for (const title of ["Load skill: other:collie-prose", "cat " + path, "Load skill: collie:prose"]) {
    assert.deepEqual(missing(title), ["collie-prose"]);
  }
});
