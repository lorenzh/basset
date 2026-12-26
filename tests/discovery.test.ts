import { catalog } from "../src/plan.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { scenarios, expand } from "../src/discovery.ts";
const item = { id: "check", prompt: "PRIVATE", expected: ["review"] };
const names = ["review", "verify"];
test("reject malformed cases", () => {
  for (const bad of [
    [],
    [item, item],
    [{ ...item, allow: item.expected }],
    [{ ...item, expected: ["missing"] }],
  ])
    assert.throws(() => scenarios(bad, names));
  assert.throws(() => expand([{ source: "x/1" }], new Map()));
  assert.throws(() =>
    expand([{ ...item, files: { "../secret": "x" } }], new Map()),
  );
});
test("catalog follows moved skills and suites across category changes", (t) => {
  const cwd = mkdtempSync(resolve(tmpdir(), "basset-layout-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const put = (p: string, s: string) => {
    mkdirSync(resolve(cwd, p, ".."), { recursive: true });
    writeFileSync(resolve(cwd, p), s);
  };
  const suite = JSON.stringify({
    skill_name: "review",
    evals: [
      {
        id: 1,
        prompt: "ask",
        expected_output: "rubric",
        files: ["fixtures/test"],
      },
    ],
  });
  put("skills/new/category/review/SKILL.md", "body");
  put("evals/new/category/review/evals.json", suite);
  put(
    "evals/new/category/review/formal/evals.json",
    JSON.stringify({ skill_name: "review", legacy: true }),
  );
  put("evals/new/category/review/fixtures/test", "example");
  assert.equal(catalog(cwd).get("review")?.cases[0].files.test, "example");
  put("evals/old/review/evals.json", suite);
  assert.throws(() => catalog(cwd), /No matching skill/);
});
test("reject suites inside installed skills and skill entrypoints inside evals", (t) => {
  for (const path of ["skills/a/evals/evals.json", "evals/a/SKILL.md"]) {
    const cwd = mkdtempSync(resolve(tmpdir(), "basset-layout-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(resolve(cwd, path, ".."), { recursive: true });
    writeFileSync(resolve(cwd, path), "{}");
    assert.throws(() => catalog(cwd), /separate/);
  }
});
test("discovery CLI plans all skills including competitors without evals and keeps prompts and fixtures private", (t) => {
  const cwd = mkdtempSync(resolve(tmpdir(), "basset-discovery-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const put = (p: string, s: string) => {
    mkdirSync(resolve(cwd, p, ".."), { recursive: true });
    writeFileSync(resolve(cwd, p), s);
  };
  for (const name of names)
    put(
      "skills/nested/" + name + "/SKILL.md",
      "---\nname: " + name + "\ndescription: Test\n---\nSECRET",
    );
  put(
    "evals/nested/review/evals.json",
    JSON.stringify({
      skill_name: "review",
      evals: [
        {
          id: 1,
          prompt: "PRIVATE",
          expected_output: "RUBRIC",
          files: ["fixtures/test"],
        },
      ],
    }),
  );
  put("evals/nested/review/fixtures/test", "FIXTURE");
  put(
    "evals/discovery.json",
    JSON.stringify([
      { id: item.id, source: "review/1", expected: item.expected },
    ]),
  );
  const cli = (...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [resolve("dist/cli.js"), ...args],
      {
        cwd,
        encoding: "utf8",
        env: { HOME: cwd, TMPDIR: cwd },
        timeout: 15000,
      },
    );
    assert.ifError(result.error);
    return result;
  };
  const args = [
    "discovery",
    "--agents",
    "claude,codex",
    "--out",
    "out",
    "--repetitions",
    "2",
  ];
  const planned = cli(...args, "--dry-run");
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(planned.stdout, /4 calls, 2 skills/);
  const raw = readFileSync(resolve(cwd, "out/plan.json"), "utf8");
  const page = readFileSync(resolve(cwd, "out/plan.html"), "utf8");
  assert.match(page, /Automatic discovery/);
  assert.match(page, /2 skills · 4 trials/);
  assert.doesNotMatch(
    planned.stdout + planned.stderr + raw + page,
    /SECRET|PRIVATE|RUBRIC|FIXTURE/,
  );
  const data = JSON.parse(raw);
  assert.equal(data.mode, "automatic");
  assert.equal(data.dryRun, true);
  assert.equal(data.rows.length, 4);
  assert.ok(data.rows.every((r: { status: string }) => r.status === "planned"));
  assert.deepEqual(data.inventory, names);
  const again = cli(...args, "--dry-run");
  assert.equal(again.status, 2);
  assert.match(again.stderr, /fresh output directory/);
  const report = cli("report", "out/plan.json");
  assert.equal(report.status, 0, report.stderr);
  assert.match(
    readFileSync(resolve(cwd, "report/index.html"), "utf8"),
    /Automatic discovery/,
  );
  assert.equal(existsSync(resolve(cwd, "out/run.json")), false);
});
