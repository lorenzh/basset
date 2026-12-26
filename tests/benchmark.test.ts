import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, delimiter } from "node:path";
import { catalog, selectChanges, plan, json } from "../src/plan.ts";
const entry = resolve("dist/cli.js");
// Pass only what a test names. Inherited credentials, GITHUB_* or GIT_*
// variables could change the plan.
function cli(root: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: root,
    env: { HOME: root, TMPDIR: root, ...env },
    encoding: "utf8",
    timeout: 15000,
  });
  assert.ifError(result.error);
  return result;
}
function repo(t: { after: (f: () => void) => void }) {
  const root = mkdtempSync(resolve(tmpdir(), "toolkit-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file: string, data: string) => {
    mkdirSync(dirname(resolve(root, file)), { recursive: true });
    writeFileSync(resolve(root, file), data);
  };
  for (const s of ["a", "b", "c", "d"]) {
    put(
      "skills/" + s + "/SKILL.md",
      s === "b" ? "Load the installed `a` skill" : s,
    );
    put(
      "evals/" + s + "/evals.json",
      JSON.stringify({
        skill_name: s,
        evals: [{ id: 1, prompt: "PRIVATE", expected_output: "RUBRIC" }],
      }),
    );
  }
  put("basset.json", JSON.stringify({ dependencies: { c: ["b"], b: ["c"] } }));
  return { root, put };
}
test("all selects every suite and invalid scopes fail before reading git", (t) => {
  const { root } = repo(t);
  const select = (scope: string, base = "") =>
    plan(root, scope, base, ["claude"], 1, undefined).jobs.map(
      (j) => j.task.skill,
    );
  assert.deepEqual(select("all"), ["a", "b", "c", "d"]);
  for (const scope of ["changed", "affected"])
    for (const base of ["", "--bad"])
      assert.throws(() => select(scope, base), /Specify --base REF/);
  assert.throws(() => select("failed"), /requires --baseline/);
  assert.throws(() => select("other"), /Invalid scope/);
});
test("changed and affected stop when the base cannot be resolved", (t) => {
  const { root } = repo(t);
  const attempt = (scope: string) => {
    const out = resolve(root, "out-" + scope);
    const { status, stderr } = cli(
      root,
      [
        "benchmark",
        "--dry-run",
        "--repo",
        root,
        "--scope",
        scope,
        "--base",
        "HEAD",
        "--out",
        out,
      ],
      // Keep git from finding a repository above the temporary directory.
      { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dirname(root) },
    );
    return { status, stderr, planned: existsSync(resolve(out, "plan.json")) };
  };
  const all = attempt("all");
  assert.equal(all.status, 0, all.stderr);
  assert.ok(all.planned);
  for (const scope of ["changed", "affected"]) {
    const result = attempt(scope);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /git (?:-C|ENOENT)/);
    assert.ok(!result.planned, scope);
  }
});
test("revision covers dependencies, cycles and references without unrelated edits", (t) => {
  const { root, put } = repo(t);
  const task = () =>
    plan(root, "all", "", ["claude"], 1, undefined, "b/1").jobs[0].task;
  const before = task();
  assert.deepEqual(before.requested, ["a", "b", "c"]);
  put("skills/d/SKILL.md", "unrelated");
  assert.equal(task().revision, before.revision);
  put("skills/a/SKILL.md", "updated prose");
  const changed = task();
  assert.notEqual(changed.revision, before.revision);
  assert.equal(changed.test, before.test);
  put("skills/a/references/example.md", "guide");
  assert.notEqual(task().revision, changed.revision);
});
test("action entrypoint creates only portable dry-run outputs without credentials", (t) => {
  const { root, put } = repo(t);
  put("skills/a/SKILL.md", "new");
  const output = resolve(root, "outputs");
  execFileSync("bash", ["scripts/action.sh"], {
    env: {
      // The script calls node by name. Use the runtime under test.
      PATH: dirname(process.execPath) + delimiter + process.env.PATH,
      HOME: root,
      GITHUB_ACTION_PATH: process.cwd(),
      RUNNER_TEMP: root,
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: output,
      REPO: ".",
      SCOPE: "all",
      AGENTS: "claude,codex",
      PLAN_ONLY: "true",
      REVIEW: "true",
      BASE: "",
      HISTORY: "",
      PRICES: "",
      BASELINE: "",
      CASE_ID: "",
      MAX_RUNS: "10",
      REPEATS: "2",
    },
  });
  const [page, planFile] = readFileSync(output, "utf8")
    .trim()
    .split("\n")
    .map((l) => l.split("=")[1]);
  const data = json(planFile);
  // Four cases, two agents and two repetitions, each with one review.
  assert.equal(data.rows.length, 16);
  assert.equal(data.budget.calls, 32);
  assert.match(data.blocked, /limit/);
  for (const p of [page, planFile])
    assert.doesNotMatch(readFileSync(p, "utf8"), /PRIVATE|RUBRIC/);
  assert.ok(!existsSync(resolve(dirname(page), "private")));
});
test("isolated dry run needs no credentials or agent process", (t) => {
  const { root } = repo(t);
  const result = cli(root, [
    "benchmark",
    "--profile",
    "isolated",
    "--repo",
    root,
    "--agents",
    "claude,codex",
    "--case",
    "b/1",
    "--out",
    root,
    "--dry-run",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const page = readFileSync(resolve(root, "plan.html"), "utf8");
  assert.match(page, /lang="en"/);
  assert.match(page, /Dry run/);
  assert.match(page, /1 case selected/);
  assert.match(page, /Estimated cost/);
  const data = json(resolve(root, "plan.json"));
  assert.equal(data.budget.calls, 2);
  assert.equal(data.rows.length, 2);
  for (const r of data.rows) {
    assert.equal(r.profile, "isolated");
    assert.equal(r.delivery, "discovery");
    assert.deepEqual(r.requested, ["a", "b", "c"]);
    assert.equal(r.staged, undefined);
  }
  assert.doesNotMatch(
    JSON.stringify(data),
    /PRIVATE|RUBRIC|Load the installed/,
  );
});
test("empty selectors and malformed budgets fail before planning or starting an agent", (t) => {
  const { root } = repo(t);
  for (const flag of [
    "--max-runs=",
    "--max-cost= ",
    "--max-cost=-1",
    "--case=",
  ]) {
    const p = cli(root, [
      "benchmark",
      "--repo",
      root,
      "--out",
      root,
      "--dry-run",
      flag,
    ]);
    assert.equal(p.status, 2, flag);
    assert.match(p.stderr, /Expected/);
    assert.ok(!existsSync(resolve(root, "plan.json")));
  }
});

test("flattenFixtures rejects duplicate basenames and keeps paths safe", (t) => {
  const { root, put } = repo(t);
  const stage = (files: string[]) => {
    put(
      "evals/a/evals.json",
      JSON.stringify({
        skill_name: "a",
        evals: [
          {
            id: 1,
            prompt: "run",
            expected_output: "ok",
            flattenFixtures: true,
            files,
          },
        ],
      }),
    );
    return plan(root, "all", "", ["claude"], 1, undefined).jobs.find(
      (j) => j.task.skill === "a",
    )!.task.files;
  };
  put("evals/a/fixtures/base/test.py", "test");
  assert.equal(stage(["fixtures/base/test.py"])["test.py"], "test");
  assert.throws(
    () => stage(["fixtures/base/test.py", "fixtures/other/test.py"]),
    /Unsafe fixture/,
  );
  assert.throws(() => stage(["fixtures/../test.py"]), /Unsafe fixture/);
});

test("budget limits block the plan without starting ACP", (t) => {
  const { root } = repo(t);
  for (const [flag, reason] of [
    ["--max-cost", /over budget/],
    ["--max-runs", /limit/],
  ] as const) {
    // A shared directory could let the first plan satisfy the second check.
    const out = resolve(root, "out" + flag);
    const p = cli(root, [
      "benchmark",
      "--dry-run",
      "--repo",
      root,
      "--out",
      out,
      flag,
      "1",
    ]);
    assert.equal(p.status, 0, p.stderr);
    assert.match(json(resolve(out, "plan.json")).blocked, reason);
    assert.ok(!existsSync(resolve(out, "run.json")));
  }
});

test("selective review preserves full review and charges for both repeat sessions", (t) => {
  const { root, put } = repo(t);
  const optional = {
    id: 1,
    prompt: "edit",
    expected_output: "grade",
    review: "optional",
    repeat: true,
    assertions: [{ type: "repeat.unchanged" }],
  };
  const setCase = (value: object) =>
    put(
      "evals/a/evals.json",
      JSON.stringify({ skill_name: "a", evals: [value] }),
    );
  setCase(optional);
  for (const [flag, count] of [
    ["--review-needed", 3],
    ["--review", 4],
  ] as const) {
    const out = resolve(root, "out" + flag);
    const p = cli(root, [
      "benchmark",
      "--dry-run",
      "--repo",
      root,
      "--agents",
      "claude,codex",
      flag,
      "--out",
      out,
    ]);
    assert.equal(p.status, 0, p.stderr);
    const data = json(resolve(out, "plan.json"));
    assert.equal(data.budget.reviews, count * 2);
    assert.equal(data.budget.calls, 10 + count * 2);
    assert.equal(
      data.rows.filter((r: { judge?: string }) => r.judge).length,
      count * 2,
    );
  }
  for (const assertions of [
    undefined,
    [{ type: "judge", expected: "grade" }],
  ]) {
    setCase({ ...optional, assertions });
    assert.throws(
      () => plan(root, "all", "", ["claude"], 1, undefined),
      /Optional review/,
    );
  }
});

test("staged or untracked fixture paths propagate through indirect and cyclic dependencies", (t) => {
  const { root } = repo(t);
  const suites = catalog(root);
  const files = ["evals/a/fixtures/x"];
  assert.deepEqual(
    [...selectChanges(suites, "affected", ["skills/old/SKILL.md"]).deleted],
    ["old"],
  );
  assert.deepEqual(
    [...selectChanges(suites, "affected", ["README.md"]).reasons.keys()],
    [],
  );
  assert.deepEqual(
    [...selectChanges(suites, "changed", files).reasons.keys()],
    ["a"],
  );
  assert.deepEqual(
    [...selectChanges(suites, "affected", files).reasons.keys()].sort(),
    ["a", "b", "c"],
  );
});
