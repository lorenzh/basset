import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Point BASSET_PACKAGE_DIR at the unpacked tarball to test the shipped files.
const root = process.env.BASSET_PACKAGE_DIR
  ? resolve(process.env.BASSET_PACKAGE_DIR)
  : fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const bin = join(root, pkg.bin.basset);

// The reference project always comes from the source tree next to this test.
const concept = fileURLToPath(new URL("../examples/concept/", import.meta.url));
const reference = "skills/return-slip/references/bin-codes.md";
const conceptFiles = [
  "basset.json",
  "skills/return-slip/SKILL.md",
  reference,
  "tests/benefit.json",
  "tests/correction.json",
  "tests/deadline.json",
  "tests/door.json",
  "tests/files.json",
  "tests/selection.json",
];
const allCases = [
  "benefit",
  "correction",
  "deadline",
  "door",
  "files",
  "selection",
];

function workspace(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "basset-project-")));
  t.after(() => rmSync(base, { force: true, recursive: true }));
  for (const name of ["project", "home", "tmp", "bin"])
    mkdirSync(join(base, name));
  const cwd = join(base, "project");
  // The empty PATH directory keeps Git and agent clients from starting by name.
  const env = {
    HOME: join(base, "home"),
    TMPDIR: join(base, "tmp"),
    PATH: join(base, "bin"),
  };
  function node(...args) {
    const result = spawnSync(process.execPath, args, {
      cwd,
      env,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }
  return { base, cwd, node, basset: (...args) => node(bin, ...args) };
}

function ok(result) {
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function initialized(t) {
  const space = workspace(t);
  ok(space.basset("init"));
  return space;
}

// Relative paths with contents. Directories end in a slash.
function tree(dir, prefix = "") {
  const found = {};
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) {
      found[path + "/"] = "directory";
      Object.assign(found, tree(dir, path + "/"));
    } else
      found[path] = entry.isSymbolicLink()
        ? "symlink"
        : readFileSync(join(dir, path), "utf8");
  }
  return found;
}

function planOf(result) {
  ok(result);
  assert.match(result.stdout, /^[^\n]+\n$/, "Expected one line of JSON");
  return JSON.parse(result.stdout);
}

function selected(plan) {
  return plan.cases
    .filter((c) => c.selected)
    .map((c) => c.id)
    .sort();
}

const readJson = (...path) => JSON.parse(readFileSync(join(...path), "utf8"));

test("package ships the CLI, the typed APIs and every public schema", () => {
  assert.equal(pkg.bin.basset, "dist/cli.js");
  assert.equal(pkg.engines.node, ">=22.11.0");
  for (const file of ["dist/cli.js", "dist/index.js", "dist/index.d.ts"])
    assert.ok(readFileSync(join(root, file), "utf8").trim(), file);
  const schemas = readdirSync(join(root, "schema")).filter((name) =>
    name.endsWith(".json"),
  );
  assert.deepEqual(schemas.sort(), [
    "case.schema.json", "config.schema.json", "module.schema.json",
    "result.schema.json", "suite-plan.schema.json", "suite-reporters.schema.json", "suite-row.schema.json", "suite.schema.json",
  ]);
  for (const name of ["./suite", "./reporter"]) {
    for (const target of Object.values(pkg.exports[name]))
      assert.ok(readFileSync(join(root, target), "utf8").trim(), target);
  }
  for (const name of schemas) {
    const schema = readJson(root, "schema", name);
    assert.ok(schema && typeof schema === "object", name);
  }
  // A local checkout can have schemas that the tarball would leave out.
  const shipped = pkg.files.map(
    (entry) => entry.replace(/^\.?\//, "").split("/")[0],
  );
  for (const dir of ["dist", "schema"])
    assert.ok(shipped.includes(dir), `package.json files must include ${dir}`);
});

test("init creates exactly the nine concept files", (t) => {
  const { cwd } = initialized(t);
  const created = tree(cwd);
  assert.deepEqual(
    Object.keys(created)
      .filter((path) => !path.endsWith("/"))
      .sort(),
    conceptFiles,
  );
  for (const name of conceptFiles)
    assert.equal(
      created[name],
      readFileSync(join(concept, name), "utf8"),
      name,
    );
});

test("init never overwrites existing files", (t) => {
  const partial = workspace(t);
  writeFileSync(join(partial.cwd, "basset.json"), "my own config\n");
  ok(partial.basset("init"));
  assert.equal(tree(partial.cwd)["basset.json"], "my own config\n");

  const complete = initialized(t);
  writeFileSync(join(complete.cwd, reference), "my own shelf codes\n");
  const before = tree(complete.cwd);
  ok(complete.basset("init"));
  assert.deepEqual(tree(complete.cwd), before);
});

test("init does not write through symlinks", (t) => {
  // One link per project, so stopping at the first cannot hide the second.
  for (const [name, type] of [
    ["skills", "dir"],
    ["tests", "dir"],
    ["basset.json", "file"],
  ]) {
    const { base, cwd, basset } = workspace(t);
    const outside = join(base, "outside");
    mkdirSync(outside);
    // The file link dangles. A plain write would create its target.
    const target = type === "dir" ? outside : join(outside, name);
    symlinkSync(target, join(cwd, name), type);
    assert.equal(basset("init").status, 2);
    assert.deepEqual(tree(outside), {}, name);
    assert.equal(tree(cwd)[name], "symlink", name);
  }
});

test("dry run prints the full plan without private data or files", (t) => {
  const { base, basset } = initialized(t);
  const before = tree(base);
  const result = basset("run", "--dry-run");
  const plan = planOf(result);
  assert.deepEqual(tree(base), before);

  assert.deepEqual(
    Object.fromEntries(
      plan.cases.map((c) => [c.id, [c.kind, c.sessions, c.turns]]),
    ),
    {
      files: ["structure", 0, 0],
      selection: ["discovery", 2, 2],
      door: ["discovery", 2, 2],
      deadline: ["behavior", 2, 2],
      correction: ["conversation", 2, 6],
      benefit: ["effectiveness", 32, 32],
    },
  );
  assert.equal(plan.cases.length, 6);
  assert.deepEqual([plan.sessions, plan.turns], [40, 44]);
  assert.deepEqual(plan.profiles, ["astra", "opus"]);
  assert.deepEqual(plan.reporters, ["console", "html", "json"]);
  assert.equal(plan.live, false);
  assert.deepEqual(
    plan.cases.filter((c) => c.required).map((c) => c.id),
    ["files"],
  );
  assert.deepEqual(plan.structureFailures, []);
  // Unknown cost stays null. Zero would look like a measurement.
  assert.deepEqual([plan.cost, plan.tokens], [null, null]);

  // Without Git there is no comparison. That must widen the plan and say so.
  assert.equal(plan.base, null);
  assert.ok(
    plan.warnings.some((text) => /comparison unavailable/i.test(text)),
    plan.warnings.join("\n"),
  );

  assert.equal("root" in plan, false);
  for (const text of [
    base,
    "cordless screwdriver",
    "Correction:",
    "Never mind",
    "RS|",
    "CRANE",
    "OTTER",
  ])
    assert.equal(result.stdout.includes(text), false, text);
});

test("run options narrow the plan but keep the structure case", (t) => {
  const { basset } = initialized(t);
  for (const { args, ids, profiles, size } of [
    {
      args: ["--full"],
      ids: allCases,
      profiles: ["astra", "opus"],
      size: [40, 44],
    },
    {
      args: ["--id", "benefit"],
      ids: ["benefit", "deadline", "files"],
      profiles: ["astra", "opus"],
      size: [34, 34],
    },
    {
      args: ["--id", "correction", "--profile", "astra"],
      ids: ["correction", "files"],
      profiles: ["astra"],
      size: [1, 3],
    },
    {
      args: ["--id", "deadline", "--repeat", "3", "--profile", "opus"],
      ids: ["deadline", "files"],
      profiles: ["opus"],
      size: [3, 3],
    },
  ]) {
    const label = args.join(" ");
    const plan = planOf(basset("run", "--dry-run", ...args));
    assert.deepEqual(selected(plan), ids, label);
    assert.deepEqual(plan.profiles, profiles, label);
    assert.deepEqual([plan.sessions, plan.turns], size, label);
  }
  const plan = planOf(basset("run", "--dry-run", "--reporter", "junit"));
  assert.deepEqual(plan.reporters, ["junit"]);
});

test("invalid run options exit with 2 and print no plan", (t) => {
  const { base, basset } = initialized(t);
  const before = tree(base);
  for (const args of [
    ["--full", "--changed-from", "main"],
    ["--changed-from", "main", "--changed", "tests/deadline.json"],
    ["--repeat", "0"],
    ["--id", "deadline", "--id", "deadline"],
    ["--id", "missing"],
    ["--unknown-option"],
  ]) {
    const result = basset("run", "--dry-run", ...args);
    const label = args.join(" ");
    assert.equal(result.status, 2, `${label}\n${result.stderr}`);
    assert.equal(result.stdout, "", label);
    assert.notEqual(result.stderr.trim(), "", label);
  }
  assert.deepEqual(tree(base), before);
});

test("API and CLI produce the same plan", (t) => {
  const { cwd, node, basset } = initialized(t);
  const script = `
    const { plan } = await import(process.argv[1]);
    const value = await plan(JSON.parse(process.argv[2]));
    console.log(JSON.stringify(value));
  `;
  const entry = pathToFileURL(join(root, "dist/index.js")).href;
  // Fingerprints may include runtime details that only the CLI knows.
  const comparable = (cases) =>
    cases.map(({ fingerprint, ...rest }) => {
      assert.match(fingerprint, /^[0-9a-f]{64}$/);
      return rest;
    });
  for (const [options, args] of [
    [{}, []],
    [{ scope: "full" }, ["--full"]],
    [
      { ids: ["deadline"], repeat: 3, profiles: ["opus"] },
      ["--id", "deadline", "--repeat", "3", "--profile", "opus"],
    ],
  ]) {
    const input = JSON.stringify({ root: cwd, ...options });
    const api = planOf(
      node("--input-type=module", "--eval", script, entry, input),
    );
    const cli = planOf(basset("run", "--dry-run", ...args));
    const { root: _root, profiles, cases, ...shared } = api;
    assert.deepEqual(
      cli.profiles,
      profiles.map((p) => p.id),
    );
    assert.deepEqual(comparable(cli.cases), comparable(cases));
    for (const [key, value] of Object.entries(shared))
      assert.deepEqual(cli[key], value, key);
  }
});

test("watch once prints the current dry-run plan", (t) => {
  const { cwd, basset } = initialized(t);
  const first = planOf(basset("watch", "--once"));
  assert.deepEqual(first, planOf(basset("run", "--dry-run")));

  writeFileSync(join(cwd, reference), "changed shelf codes\n");
  const second = planOf(basset("watch", "--once"));
  assert.deepEqual(second, planOf(basset("run", "--dry-run")));
  const fingerprint = (plan) =>
    plan.cases.find((c) => c.id === "files").fingerprint;
  assert.notEqual(fingerprint(second), fingerprint(first));
});

test("plain run stays offline and uses the configured reporters", (t) => {
  const { base, basset } = initialized(t);
  const before = tree(base);
  const result = ok(basset("run"));
  assert.notEqual(result.stdout.trim(), "");

  const after = tree(base);
  for (const [path, contents] of Object.entries(before))
    assert.equal(after[path], contents, path);
  // The default location is not part of the contract, so look at names only.
  const added = Object.keys(after).filter((path) => !(path in before));
  const names = added.map((path) => basename(path));
  for (const name of ["result.json", "report.html"])
    assert.ok(names.includes(name), added.join("\n"));
  for (const name of ["events.ndjson", "junit.xml"])
    assert.equal(names.includes(name), false, added.join("\n"));
});

test("explicit reporters replace the defaults and agree on the run", (t) => {
  const { cwd, basset } = initialized(t);
  const formats = ["json", "html", "ndjson"];
  const reporters = formats.flatMap((name) => ["--reporter", name]);
  ok(basset("run", ...reporters, "--out", "results"));
  const files = tree(join(cwd, "results"));
  assert.deepEqual(Object.keys(files).sort(), [
    "events.ndjson",
    "report.html",
    "result.json",
  ]);
  assert.match(files["report.html"], /<html\b/i);

  const result = JSON.parse(files["result.json"]);
  assert.equal(result.version, 1);
  assert.equal(result.exit, 0);
  assert.ok(result.runId);
  const structure = result.rows.filter((row) => row.kind === "structure");
  assert.ok(structure.length);
  for (const row of structure)
    assert.deepEqual([row.id, row.status], ["files", "pass"]);
  // An offline run has no evidence for or against any agent case.
  for (const row of result.rows.filter((row) => row.kind !== "structure")) {
    assert.equal(row.required, false, row.id);
    assert.ok(!["pass", "fail"].includes(row.status), row.id);
  }

  const events = files["events.ndjson"]
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.ok(events.every((event) => event.runId === result.runId));
  assert.equal(new Set(events.map((e) => e.eventId)).size, events.length);
  assert.equal(events[0].type, "start");
  assert.equal(events.at(-1).type, "finish");
  assert.equal(events.at(-1).exit, 0);
  assert.ok(
    events.some((e) => e.row?.id === "files" && e.row.status === "pass"),
  );
  assert.equal(
    events.some((e) => e.type === "usage"),
    false,
  );
});

test("a missing dependency makes the configuration invalid", (t) => {
  const { cwd, basset } = initialized(t);
  rmSync(join(cwd, reference));
  const result = basset("run", "--dry-run");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /bin-codes\.md/);
  assert.equal(result.stdout, "");
});

test("a missing required file fails the structure check with 1", (t) => {
  const { cwd, basset } = initialized(t);
  const structure = readJson(cwd, "tests/files.json");
  structure.require.push("skills/return-slip/references/missing.md");
  writeFileSync(join(cwd, "tests/files.json"), JSON.stringify(structure));
  const reporters = ["--reporter", "json", "--reporter", "junit"];
  const run = basset("run", ...reporters, "--out", "results");
  assert.equal(run.status, 1, run.stderr);
  const result = readJson(cwd, "results/result.json");
  assert.equal(result.exit, 1);
  assert.ok(
    result.rows.some(
      (row) => row.id === "files" && row.required && row.status === "fail",
    ),
  );
  const junit = readFileSync(join(cwd, "results/junit.xml"), "utf8");
  assert.match(junit, /<(failure|error)\b/);

  const dry = basset("run", "--dry-run");
  assert.equal(dry.status, 1);
  const plan = JSON.parse(dry.stdout);
  const finding = plan.structureFailures.find((f) => f.id === "files");
  assert.match(JSON.stringify(finding ?? null), /missing\.md/);
});

test("report renders a saved result without creating a new one", (t) => {
  const { cwd, basset } = initialized(t);
  ok(basset("run", "--reporter", "json", "--out", "results"));
  const before = tree(join(cwd, "results"));
  const report = (format, out) => {
    const options = ["--reporter", format, "--out", out];
    ok(basset("report", "results/result.json", ...options));
  };

  report("junit", "ci");
  const ci = tree(join(cwd, "ci"));
  assert.deepEqual(Object.keys(ci), ["junit.xml"]);
  assert.match(ci["junit.xml"], /<testsuites?\b/);
  assert.match(ci["junit.xml"], /\bfiles\b/);
  assert.doesNotMatch(ci["junit.xml"], /<(failure|error)\b/);

  // Rendering JSON again exposes a changed run ID or changed rows.
  report("json", "copy");
  assert.deepEqual(
    readJson(cwd, "copy/result.json"),
    JSON.parse(before["result.json"]),
  );
  assert.deepEqual(tree(join(cwd, "results")), before);
});

test("occupied report targets exit with 2 and stay unchanged", (t) => {
  const { cwd, basset } = initialized(t);
  for (const args of [
    ["run", "--reporter", "json", "--out", "results"],
    ["report", "results/result.json", "--reporter", "junit", "--out", "ci"],
  ]) {
    ok(basset(...args));
    const before = tree(cwd);
    const again = basset(...args);
    assert.equal(again.status, 2, `${args.join(" ")}\n${again.stderr}`);
    assert.deepEqual(tree(cwd), before, args.join(" "));
  }
});

test("optional missing files stay visible without blocking an offline plan", (t) => {
  const { cwd, basset } = initialized(t);
  const structure = readJson(cwd, "tests/files.json");
  structure.required = false;
  structure.require.push("skills/return-slip/references/absent.md");
  writeFileSync(join(cwd, "tests/files.json"), JSON.stringify(structure));
  for (const args of [
    ["run", "--dry-run"],
    ["watch", "--once"],
  ]) {
    const summary = planOf(basset(...args));
    assert.ok(summary.structureFailures.some((f) => f.id === "files"));
  }
  ok(basset("run", "--reporter", "console"));
});

test("a required behavior case with invalid frontmatter also fails offline plans", (t) => {
  const { cwd, basset } = initialized(t);
  const config = readJson(cwd, "basset.json");
  config.tests = ["tests/deadline.json"];
  writeFileSync(join(cwd, "basset.json"), JSON.stringify(config));
  writeFileSync(join(cwd, "skills/return-slip/SKILL.md"), "Broken header");
  for (const args of [
    ["run", "--dry-run"],
    ["watch", "--once"],
    ["run", "--reporter", "json", "--out", "results"],
  ]) {
    const r = basset(...args);
    assert.equal(r.status, 1, r.stderr);
    if (r.stdout)
      assert.ok(
        JSON.parse(r.stdout).structureFailures.some(
          (f) => f.id === "deadline" && f.required,
        ),
      );
  }
});

test("trace and snapshot outputs cannot occupy a required directory", async (t) => {
  const { cwd } = initialized(t);
  const { preflightOutputs } = await import(
    pathToFileURL(join(root, "dist/project-files.js")).href
  );
  const dir = join(cwd, "results");
  for (const out of [undefined, dir])
    assert.throws(
      () => preflightOutputs(out, ["console"], [dir], dir),
      /output directory/,
    );
});

test("shared budget parameters cannot claim a job in planning mode", (t) => {
  const { cwd, basset } = initialized(t);
  const before = tree(cwd);
  for (const args of [
    ["--budget-dir", "unused"],
    ["--budget-job", "test"],
    ["--budget-dir", "unused", "--budget-job", "test"],
  ]) {
    const r = basset("run", "--dry-run", ...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /shared budget/);
    assert.equal(r.stdout, "");
  }
  assert.deepEqual(tree(cwd), before);
});

test("only project operations are reachable from the shipped entry", (t) => {
  const { cwd, basset } = initialized(t);
  const old = join(cwd, "plan.json");
  writeFileSync(old, JSON.stringify({ schema: 1, dryRun: true, rows: [] }));
  const files = tree(cwd);
  for (const args of [
    ["benchmark"], ["eval"], ["validate"], ["discovery"], ["smoke"],
    ["installation"], ["gate"], ["report"], ["report", old],
    ["run", "--dry-run", "--baseline", old],
    ["run", "--dry-run", "--case", "deadline"],
    ["run", "--dry-run", "--agents", "claude"],
  ]) {
    const result = basset(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.trim());
    assert.deepEqual(tree(cwd), files);
  }
  const plan = planOf(basset("run", "--dry-run", "--changed-from", "main"));
  assert.equal(plan.live, false);
  assert.equal(plan.sessions, 40);
});

test("suite starter includes all four modules and a separate, inactive npm reporter", t=>{
 const {cwd,basset}=workspace(t);
 assert.match(ok(basset("init","--suite")).stdout,/Created 11 files/);
 const source=fileURLToPath(new URL("../examples/suite/",import.meta.url));
 assert.deepEqual(tree(cwd),tree(source));
 assert.match(ok(basset("init","--suite")).stdout,/Created 0 files/);
 ok(basset("run","--full","--dry-run","--reporter","json","--out","preview"));
 const result=readJson(cwd,"preview","result.json");
 assert.deepEqual(new Set(result.tests.map(t=>t.module)),new Set(["structure","activation","behavior","scenario"]));
 assert.equal(result.plan.live,false);
 assert.equal(result.plan.estimate.sessions,84);
 assert.equal(result.tests.filter(t=>t.status==="pass").length,1);
 assert.equal(result.tests.filter(t=>t.status==="skipped").length,36);
 assert.equal(basset("run","--config","with-reporter.json").status,2);
});
