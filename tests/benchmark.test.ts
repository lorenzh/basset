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
import { resolve, dirname } from "node:path";
import { plan, json, type Row } from "../src/plan.ts";
import { estimate, cost, compare, measuredUsage } from "../src/metrics.ts";
function repo(t: { after: (f: () => void) => void }) {
  const root = mkdtempSync(resolve(tmpdir(), "toolkit-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file: string, data: string) => {
    mkdirSync(dirname(resolve(root, file)), { recursive: true });
    writeFileSync(resolve(root, file), data);
  };
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args]);
  git("init", "-q");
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
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "base",
  );
  return { root, put, git };
}
test("all, changed, affected respect indirect dependencies, cycles and untracked files", (t) => {
  const { root, put, git } = repo(t);
  const names = (scope: string) =>
    plan(root, scope, "HEAD", ["claude"], 1, undefined).jobs.map(
      (j) => j.task.skill,
    );
  assert.deepEqual(names("affected"), []);
  put("README.md", "doc");
  assert.deepEqual(names("changed"), []);
  put("evals/a/fixtures/x", "file");
  assert.deepEqual(names("changed"), ["a"]);
  assert.deepEqual(names("affected").sort(), ["a", "b", "c"]);
  assert.deepEqual(names("all"), ["a", "b", "c", "d"]);
  git("add", ".");
  assert.deepEqual(names("changed"), ["a"]);
  assert.throws(() => plan(root, "changed", "--bad", ["codex"], 1, undefined));
});
test("incremental plans invalidate references transitively and fixtures per case", (t) => {
  const { root, put } = repo(t);
  const trial = (...extra: string[]) => {
    execFileSync(process.execPath, [
      "src/cli.ts",
      "benchmark",
      "--repo",
      root,
      "--out",
      root + "/plans",
      "--dry-run",
      ...extra,
    ]);
    return json(root + "/plans/plan.json");
  };
  put("evals/d/fixtures/example.txt", "before");
  put(
    "evals/d/evals.json",
    JSON.stringify({
      skill_name: "d",
      evals: [
        {
          id: 1,
          prompt: "one",
          expected_output: "ok",
          files: ["fixtures/example.txt"],
        },
        { id: 2, prompt: "two", expected_output: "ok" },
      ],
    }),
  );
  const initial = trial();
  initial.dryRun = false;
  for (const r of initial.rows) {
    r.status = "executed";
    r.measuredAt = initial.at;
  }
  put("plans/run.json", JSON.stringify(initial));
  assert.equal(trial().budget.calls, 0);
  put("skills/a/references/note.md", "updated");
  const stale = () =>
    trial()
      .rows.filter((r: Row) => r.source === "stale")
      .map((r: Row) => r.key);
  assert.deepEqual(stale(), ["a/1", "b/1", "c/1"]);
  put("evals/d/fixtures/example.txt", "after");
  assert.deepEqual(stale(), ["a/1", "b/1", "c/1", "d/1"]);
  assert.equal(trial("--mode", "full").budget.calls, 5);
  const automatic = spawnSync(
    process.execPath,
    [
      "src/cli.ts",
      "benchmark",
      "--local",
      "--repo",
      root,
      "--out",
      root + "/plans",
      "--cache-key",
      "model-change",
    ],
    {
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        GITHUB_EVENT_NAME: "push",
      },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  assert.equal(automatic.status, 2);
  assert.match(automatic.stderr, /manual workflow/);
  assert.equal(trial("--profile", "isolated").budget.calls, 5);
  assert.deepEqual(json(root + "/plans/run.json"), initial);
});
const row: Row = {
  key: "a/1",
  agent: "claude",
  n: 1,
  inputsComplete: true,
  profile: "local",
  delivery: "injected",
  adapter: "test",
  requested: ["a"],
  staged: ["a"],
  model: "example",
  version: "1",
  ms: 2000,
  status: "failed",
  test: "id",
  revision: "old",
  usage: {
    totalTokens: 100,
    inputTokens: 70,
    outputTokens: 20,
    cachedReadTokens: 10,
    cachedWriteTokens: 0,
  },
};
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
test("retry only failing agent and original trial", (t) => {
  const { root } = repo(t);
  const prev: Row[] = [
    row,
    { ...row, agent: "codex", status: "passed" },
    { ...row, n: 3, status: "unknown" },
    { ...row, n: 4, status: "incomplete" },
  ];
  const p = plan(root, "failed", "", ["claude", "codex"], 1, prev);
  assert.deepEqual(
    p.jobs.map((j) => [j.agent, j.n]),
    [
      ["claude", 1],
      ["claude", 3],
      ["claude", 4],
    ],
  );
  assert.throws(() => plan(root, "failed", "", ["codex"], 1, undefined));
});
test("budget includes review and repeated trials and never guesses missing data", (t) => {
  const { root } = repo(t);
  const jobs = plan(root, "all", "", ["claude"], 2, undefined, "a/1").jobs;
  const rates = { example: { input: 1, output: 2, read: 0.5, write: 1 } };
  const previous = {
    ...row,
    test: jobs[0].task.test,
    review: {
      model: "example",
      version: "1",
      pass: false,
      ms: 1000,
      usage: row.usage,
    },
  };
  assert.equal(cost(row.usage, row.model, rates), 0.000115);
  assert.deepEqual(estimate(jobs, [previous], true, rates), {
    calls: 4,
    reviews: 2,
    known: 4,
    priced: 4,
    tokens: 400,
    seconds: 6,
    usd: 0.00046,
  });
  assert.equal(estimate(jobs, [previous], true, {}).usd, null);
  assert.equal(estimate(jobs, [row], false, rates).tokens, null);
});
test("compare matching trials only", () => {
  const next = { ...row, revision: "new", ms: 2100 };
  compare(next, [row]);
  assert.equal(next.delta?.ms, 100);
  for (const change of [
    { inputsComplete: false },
    { model: "" },
    { version: "" },
    { adapter: "other" },
    { staged: [] },
    { profile: "isolated" as const },
    { model: "x" },
    { version: "2" },
    { test: "different" },
    { status: "incomplete" },
  ]) {
    const r = { ...row, ...change };
    compare(r, [row]);
    assert.equal(r.delta, undefined);
  }
});
test("action entrypoint creates only portable dry-run outputs without credentials", (t) => {
  const { root, put } = repo(t);
  put("skills/a/SKILL.md", "new");
  const output = resolve(root, "outputs");
  execFileSync("bash", ["scripts/action.sh"], {
    env: {
      PATH: process.env.PATH,
      GITHUB_ACTION_PATH: process.cwd(),
      RUNNER_TEMP: root,
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: output,
      REPO: ".",
      SCOPE: "affected",
      AGENTS: "claude,codex",
      PLAN_ONLY: "true",
      REVIEW: "true",
      BASE: "HEAD",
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
  assert.equal(json(planFile).budget.calls, 24);
  assert.deepEqual(json(planFile).rows.length, 12);
  for (const p of [page, planFile])
    assert.doesNotMatch(readFileSync(p, "utf8"), /PRIVATE|RUBRIC/);
  assert.ok(!existsSync(resolve(dirname(page), "private")));
});
test("isolated dry run needs no credentials or agent process", (t) => {
  const { root } = repo(t);
  const result = spawnSync(
    process.execPath,
    [
      resolve("src/cli.ts"),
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
    ],
    { env: { HOME: root }, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const page = readFileSync(resolve(root, "plan.html"), "utf8");
  assert.match(page, /lang="en"/);
  assert.match(page, /Dry run/);
  assert.match(page, /1 case selected/);
  assert.match(page, /Estimated cost/);
  const data = json(resolve(root, "plan.json"));
  assert.equal(data.budget.calls, 2);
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
test("live budget checks fail before ACP starts", (t) => {
  const { root } = repo(t);
  for (const flag of ["--max-cost", "--max-runs"]) {
    const p = spawnSync(
      process.execPath,
      [
        "src/cli.ts",
        "benchmark",
        "--local",
        "--repo",
        root,
        "--out",
        resolve(root, "out"),
        flag,
        "1",
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    assert.equal(p.status, 2);
    assert.match(p.stderr, /budget|limit/);
    assert.ok(existsSync(resolve(root, "out/plan.json")));
    assert.ok(!existsSync(resolve(root, "out/run.json")));
  }
});

test("empty selectors and malformed budgets fail before planning or starting an agent", (t) => {
  const { root } = repo(t);
  for (const flag of [
    "--max-runs=",
    "--max-cost= ",
    "--max-cost=-1",
    "--case=",
  ]) {
    const p = spawnSync(
      process.execPath,
      [
        "src/cli.ts",
        "benchmark",
        "--repo",
        root,
        "--out",
        root,
        "--dry-run",
        flag,
      ],
      { encoding: "utf8" },
    );
    assert.equal(p.status, 2, flag);
    assert.match(p.stderr, /Expected/);
    assert.ok(!existsSync(resolve(root, "plan.json")));
  }
});

test("missing and interrupted usage stays distinct from a measured zero", () => {
  const sample = {
    ...row,
    measuredAt: "2026-12-23",
    usage: { totalTokens: 25 },
  };
  const partial = measuredUsage([
    { ...sample, reviewStarted: true, status: "incomplete" },
    { ...sample, source: "reused" },
  ]);
  assert.deepEqual(partial, {
    calls: 2,
    reviews: 1,
    known: 1,
    tokens: null,
    reportedTokens: 25,
  });
  assert.equal(
    measuredUsage([{ ...sample, usage: { totalTokens: 0 } }]).tokens,
    0,
  );
  assert.equal(measuredUsage([{ ...sample, usage: undefined }]).tokens, null);
  assert.equal(measuredUsage([{ ...sample, source: "regrade" }]).calls, 0);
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
    const out = resolve(root, "out");
    execFileSync(process.execPath, [
      "src/cli.ts",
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
    const data = json(resolve(out, "plan.json"));
    assert.equal(data.budget.reviews, count * 2);
    assert.equal(data.budget.calls, 10 + count * 2);
    assert.equal(data.rows.filter((r: Row) => r.judge).length, count * 2);
  }
  for (const assertions of [
    undefined,
    [{ type: "judge", expected: "grade" }],
  ]) {
    setCase({ ...optional, assertions });
    assert.throws(
      () => plan(root, "all", "HEAD", ["claude"], 1, undefined),
      /Optional review/,
    );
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
    return plan(root, "all", "HEAD", ["claude"], 1, undefined).jobs.find(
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
