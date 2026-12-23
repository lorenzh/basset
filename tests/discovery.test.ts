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
import { scenarios, choice, score, expand } from "../src/discovery.ts";
import { aggregate, discoveryHtml } from "../src/discovery-report.ts";
const item = { id: "check", prompt: "PRIVATE", expected: ["review"] };
const names = ["review", "verify"];
const a = { skill: "review", signal: "native" as const };
const b = { skill: "verify", signal: "content" as const };
test("distinguish extra signals, allowed helpers and missing signals from controls", () => {
  assert.equal(score(item, [a]).status, "hit");
  assert.equal(score(item, [a, b]).status, "overlap");
  assert.equal(score({ ...item, allow: ["verify"] }, [a, b]).status, "hit");
  assert.equal(score(item, [b]).status, "other");
  assert.equal(score(item, [{ ...a, signal: "unknown" }]).status, "unknown");
  assert.equal(score({ expected: [] }, [b]).status, "unexpected");
  assert.equal(score({ expected: [] }, []).status, "quiet");
  assert.equal(score({ expected: names }, [a]).status, "unknown");
});
test("reject malformed cases and undeclared choices", () => {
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
  for (const pick of [
    "{}",
    '{"primary":"missing","alternative":null}',
    '{"primary":"review","alternative":"review"}',
  ])
    assert.throws(() => choice(pick, names, item));
  assert.equal(
    choice('{"primary":null,"alternative":null}', names, item).status,
    "miss",
  );
});
test("alternatives never become observed calls", () => {
  const picked = choice(
    '{"primary":"review","alternative":"verify"}',
    names,
    item,
  );
  const data = {
    schema: 1,
    kind: "discovery",
    mode: "descriptions",
    dryRun: false,
    inventory: names,
    revision: "abc",
    rows: [
      {
        id: "<script>",
        agent: "claude",
        expected: item.expected,
        n: 1,
        test: "abc",
        ...picked,
      },
    ],
  };
  assert.equal(picked.status, "hit");
  assert.deepEqual(aggregate(data)[0].pairs, { "review → verify": 1 });
  assert.ok(
    discoveryHtml(data).includes('href="https://basset.losoft.dev/reports/"'),
  );
  assert.doesNotMatch(discoveryHtml(data), /<script>/);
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
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [resolve("src/cli.ts"), ...args], {
      cwd,
      encoding: "utf8",
      env: { HOME: cwd },
    });
  const args = [
    "discovery",
    "--agents",
    "claude,codex",
    "--out",
    "out",
    "--repetitions",
    "2",
  ];
  assert.equal(cli(...args, "--dry-run").status, 0);
  const raw = readFileSync(resolve(cwd, "out/plan.json"), "utf8");
  assert.doesNotMatch(raw, /SECRET|PRIVATE|RUBRIC|FIXTURE/);
  assert.equal(JSON.parse(raw).rows.length, 4);
  assert.deepEqual(JSON.parse(raw).inventory, names);
  assert.equal(cli(...args, "--dry-run").status, 2);
  assert.equal(cli("report", "out/plan.json").status, 0);
  assert.match(
    readFileSync(resolve(cwd, "report/index.html"), "utf8"),
    /Automatic discovery/,
  );
  const limited = cli(...args, "--local", "--use-login", "--max-runs", "3");
  assert.match(limited.stderr, /max-runs/);
  assert.equal(existsSync(resolve(cwd, "out/run.json")), false);
});

test("incomplete skill text is diagnostic and never a discovery hit", () => {
  const part = {
    skill: "review",
    signal: "partial" as const,
    route: "read" as const,
  };
  const r = score(item, [part]);
  assert.equal(r.status, "unknown");
  assert.deepEqual(r.partial, [part]);
  assert.deepEqual(r.observed, []);
  assert.deepEqual(r.missing, ["review"]);
});

test("multi-skill reports identify missing access alongside confirmed and extra skills", () => {
  const expected = ["review", "verify"];
  const result = score({ expected }, [
    a,
    { ...b, signal: "partial" },
    { skill: "dev", signal: "content" },
  ]);
  assert.equal(result.status, "other");
  const html = discoveryHtml({
    schema: 1,
    kind: "discovery",
    mode: "automatic",
    dryRun: false,
    inventory: [...expected, "dev"],
    revision: "abc",
    rows: [
      { id: "pair", agent: "claude", expected, n: 1, test: "abc", ...result },
    ],
  });
  assert.match(html, /<th>Observed<\/th><th>Unconfirmed<\/th><th>Extra<\/th>/);
  assert.match(html, /<td>verify<\/td><td>dev<\/td><td>other<\/td>/);
});
