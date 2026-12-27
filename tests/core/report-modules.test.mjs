import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  cpSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { runSuite } from "../../dist/core/suite/index.js";
import { defineReporter } from "../../dist/core/suite/api.js";

function project(t) {
  const root = mkdtempSync(join(tmpdir(), "basset-modules-"));
  cpSync("examples/suite", root, { recursive: true });
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}
function cli(root, args) {
  const result = spawnSync(
    process.execPath,
    [resolve("dist/cli.js"), "run", "--root", root, ...args],
    { encoding: "utf8", timeout: 18000 },
  );
  assert.ifError(result.error);
  return result;
}
function json(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}
function adapter(root, name, source) {
  const dir = join(root, "node_modules", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name,
      type: "module",
      version: "1.0.0",
      exports: "./index.js",
    }),
  );
  writeFileSync(join(dir, "index.js"), source);
  return { package: name };
}
test("every built-in consumes a single result and discloses planned work", (t) => {
  const root = project(t),
    out = join(root, "out");
  const result = cli(root, [
    "--dry-run",
    "--out",
    out,
    ...["html", "json", "junit", "ndjson", "github", "console"].flatMap((n) => [
      "--reporter",
      n,
    ]),
  ]);
  assert.equal(result.status, 0, result.stderr);
  const report = json(join(out, "result.json"));
  const content = (name) => readFileSync(join(out, name), "utf8");
  const stream = content("events.ndjson")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(stream.length, report.tests.length + 2);
  assert.equal(stream[0].type, "runStarted");
  assert.deepEqual(
    stream.slice(1, -1).map((e) => e.test),
    report.tests,
  );
  assert.equal(stream.at(-1).type, "runCompleted");
  assert.deepEqual(stream.at(-1).report, report);
  assert.match(result.stdout, /PLANNED/);
  assert.match(content("report.html"), /PLANNED/);
  assert.match(content("summary.md"), /PLANNED/);
  assert.match(content("junit.xml"), /<skipped>/);
  const prompt = json(join(root, "tests/note.json")).prompt;
  for (const text of [
    result.stdout,
    ...[
      "junit.xml",
      "summary.md",
      "report.html",
      "events.ndjson",
      "result.json",
    ].map(content),
  ]) {
    assert.ok(!text.includes(root) && !text.includes(prompt));
  }
  assert.ok(report.tests.every((t) => t.usage.sessions === 0));
  assert.ok(
    report.tests.some((t) => t.source === "plan" && t.usage.tokens === null),
  );
  const existing = cli(root, ["--reporter", "json", "--out", out]);
  assert.equal(existing.status, 2);
  assert.deepEqual(json(join(out, "result.json")), report);
});
test("the public contract is versioned and loading a package requires explicit trust", async (t) => {
  const root = project(t);
  const reporter = adapter(
    root,
    "@local/audit",
    "export default event=>event.type+'\\n'",
  );
  assert.equal(typeof defineReporter(() => {}), "function");
  await assert.rejects(
    runSuite({ root, reporters: [reporter] }),
    /trust-reporters/,
  );
  assert.equal(existsSync(join(root, "reports")), false);
  for (const name of [
    "./local",
    "node:fs",
    "package@next",
    "https://example.test",
    "a/../b",
  ]) {
    await assert.rejects(
      runSuite({ root, reporters: [{ package: name }], trustReporters: true }),
      /reporter/,
    );
  }
});
test("installed ESM packages receive private event copies. Mutation, failure and timeout leave a blocking gate intact", async (t) => {
  const root = project(t),
    out = join(root, "out");
  const inspect = adapter(
    root,
    "@local/inspect",
    `
   import {writeFileSync} from "node:fs";
   export default (event,options)=>{
     if(process.env.HOME||process.env.PATH||event.version!==1)throw Error();
     try{writeFileSync("external-write.txt","disallowed")}catch{}
     if(event.type==="runCompleted"){
       const before=event.report.exit;
       event.report.exit=0;
       event.report.gates.length=0;
       return options.note+" "+before+"\\n";
     }
     return event.type+"\\n";
   }`,
  );
  inspect.options = { note: "original" };
  const fail = adapter(
    root,
    "broken",
    "export default ()=>{throw Error('private-error')}",
  );
  const hang = adapter(
    root,
    "hanging",
    "export default ()=>new Promise(resolve=>setTimeout(resolve,30000))",
  );
  const config = json(join(root, "basset.json"));
  config.gates = [
    {
      id: "limit",
      module: "structure",
      metric: "passRate",
      max: 0,
      severity: "block",
      missing: "block",
    },
  ];
  config.reporters = [inspect, fail, hang, "json", "html", "ndjson"];
  writeFileSync(join(root, "basset.json"), JSON.stringify(config));
  const run = cli(root, [
    "--module",
    "structure",
    "--trust-reporters",
    "--out",
    out,
  ]);
  assert.equal(run.status, 1, run.stderr);
  const report = json(join(out, "result.json"));
  assert.equal(report.exit, 1);
  assert.equal(report.tests[0].status, "pass");
  assert.equal(report.gates[0].decision, "block");
  assert.match(run.stderr, /failed: broken/);
  assert.match(run.stderr, /failed: hanging/);
  assert.doesNotMatch(run.stderr, /private-error|failed: @local/);
  assert.equal(
    readFileSync(join(out, "reporter-@local-inspect.txt"), "utf8"),
    "runStarted\ntestCompleted\noriginal 1\n",
  );
  assert.equal(existsSync(join(root, "external-write.txt")), false);
  assert.equal(existsSync(join(out, "reporter-broken.txt")), false);
  assert.match(readFileSync(join(out, "report.html"), "utf8"), /BLOCK/);
});
test("saved reports can be rendered offline and reject changed decisions or private fields", (t) => {
  const root = project(t),
    out = join(root, "out");
  const result = cli(root, ["--dry-run", "--out", out, "--reporter", "json"]);
  assert.equal(result.status, 0, result.stderr);
  const file = join(out, "result.json");
  const render = () =>
    spawnSync(
      process.execPath,
      [resolve("dist/cli.js"), "report", file, "--gate"],
      { encoding: "utf8", timeout: 10000 },
    );
  assert.match(render().stdout, /PLANNED/);
  const saved = json(file);
  for (const modify of [
    (r) => (r.exit = 4),
    (r) => (r.gates[0].decision = "pass"),
    (r) => (r.plan.secret = "private-sentinel"),
    (r) => (r.tests[0].id = "other"),
  ]) {
    const altered = structuredClone(saved);
    modify(altered);
    writeFileSync(file, JSON.stringify(altered));
    const replay = render();
    assert.equal(replay.status, 2);
    assert.doesNotMatch(replay.stdout + replay.stderr, /private-sentinel/);
  }
});
