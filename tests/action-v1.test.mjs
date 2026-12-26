import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  readFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import {
  checkProtectedPlan,
  createProtectedExecutor,
  restoreBaseline,
  saveBaseline,
} from "../dist/ci/collect.js";
import { plan, run } from "../dist/index.js";
import { initProject } from "../dist/project-files.js";

const source = "lorenzh/basset";
const commit = "739eb0d24332a0997668980e84a86ed28f5235ee";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function dir(t) {
  const root = mkdtempSync(join(tmpdir(), "basset-action-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("v1 project mode has no login, adapter, or fixture-script input", () => {
  const doc = parse(readFileSync("action.yml", "utf8"));
  const v1 = doc.runs.steps.find((step) => step.id === "project");
  assert.deepEqual(Object.keys(doc.inputs).sort(), [
    "adapter-runtime", "artifact", "base", "baseline", "baseline-sha256",
    "case", "dry-run", "evaluator", "image-id", "mode", "profile", "repo", "scope",
  ]);
  assert.equal(doc.inputs["dry-run"].default, "true");
  assert.equal(v1.if, undefined);
  assert.equal(v1.run, "node scripts/project-action.mjs");
  assert.deepEqual(doc.runs.steps.filter((step) => step.id).map((step) => step.id), ["project"]);
  assert.doesNotMatch(
    JSON.stringify(doc.runs.steps),
    /api-key|fixture-script|adapters|secrets\.|login|github\.token|scripts\/action\.sh/,
  );
  const upload = doc.runs.steps.at(-1);
  assert.equal(upload.if, "always() && steps.project.outputs.report != ''");
  assert.equal(upload.with["if-no-files-found"], "error");
  for (const path of ["plan", "events", "json", "report", "junit"])
    assert.match(
      doc.outputs[path].value,
      new RegExp("steps.project.outputs." + path),
    );
});

test("unsafe paths, missing identities and privileged events stop before export", (t) => {
  const cwd = dir(t);
  initProject(cwd);
  const output = join(cwd, "outputs");
  writeFileSync(output, "");
  const options = {
    GITHUB_WORKSPACE: cwd,
    RUNNER_TEMP: cwd,
    GITHUB_OUTPUT: output,
    REPO: ".",
    CANDIDATE_COMMIT: commit,
    GITHUB_EVENT_NAME: "pull_request",
    MODE: "incremental",
    SCOPE: "affected",
    PLAN_ONLY: "true",
    HOME: cwd,
    TMPDIR: cwd,
    PATH: process.env.PATH,
  };
  for (const [changes, reason] of [
    [{ REPO: "../" }, /Invalid input path/],
    [{ CANDIDATE_COMMIT: "main" }, /Unbound checkout/],
    [
      { GITHUB_EVENT_NAME: "pull_request_target" },
      /Unsupported GitHub trigger/,
    ],
    [
      { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/other" },
      /Unsupported GitHub trigger/,
    ],
    [{ BASELINE: "snapshot.json" }, /Restore requires a trusted/],
    [{ PLAN_ONLY: "false" }, /permits offline/],
    [{ SCOPE: "failed" }, /permits offline/],
    [{}, /Candidate checkout does not match/],
  ]) {
    const result = spawnSync(
      process.execPath,
      [resolve("scripts/project-action.mjs")],
      { env: { ...options, ...changes }, cwd, timeout: 15000 },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.match(result.stderr.toString(), reason);
  }
  assert.equal(readFileSync(output, "utf8"), "");
});

test("no baseline promotion for an offline plan, foreign artifact or linked path", async (t) => {
  const root = dir(t);
  initProject(root);
  const job = await plan({ root });
  const result = await (await run(job)).result;
  const file = join(root, "attempt.json");
  assert.throws(() => saveBaseline(file, source, job, result), /snapshot/i);
  const bytes = JSON.stringify(result);
  writeFileSync(file, bytes);
  const identity = { source, commit, sha256: hash(bytes) };
  assert.throws(() => restoreBaseline(file, identity), /Unexpected baseline/);
  assert.throws(
    () => restoreBaseline(file, { ...identity, sha256: hash("") }),
    /mismatch/,
  );
  const target = join(root, "linked.json");
  symlinkSync(file, target);
  assert.throws(() => restoreBaseline(target, identity), /Linked baseline/);
});

test("only an isolated approved cell with a full matching authorization can be eligible", async (t) => {
  const root = dir(t);
  initProject(root);
  const local = await plan({ root, profiles: ["astra"], live: true });
  const image = "sha256:" + hash(readFileSync("package.json"));
  const expected = {
    source,
    commit,
    profile: local.profiles[0],
    image,
    trust: "main",
    id: "minimum-astra",
    platform: "linux-x64",
  };
  const now = Date.now();
  assert.equal(
    checkProtectedPlan({ expected, plan: local }, now),
    "isolation-unprotected",
  );
  const profile = { ...local.profiles[0], isolation: "ephemeral-vm" };
  const bound = { ...expected, profile };
  assert.equal(
    checkProtectedPlan(
      { expected: { ...bound, trust: "pr" }, plan: local },
      now,
    ),
    "cell-invalid",
  );
  // Only the pure authorization check sees this input. No executor, model or machine is called.
  const input = { ...local, commit, profiles: [profile] };
  const binding = { expected: bound, plan: input };
  assert.equal(checkProtectedPlan(binding, now), "grant-missing");
  const grant = {
    id: "assignment-1",
    cell: bound,
    cases: Object.fromEntries(
      input.cases.filter((c) => c.sessions).map((c) => [c.id, c.fingerprint]),
    ),
    expiresAt: new Date(now + 86400000).toISOString(),
    reservation: {
      id: "reservation-1",
      sessions: input.sessions,
      tokens: input.budget.tokens,
      secondsPerSession: input.budget.secondsPerSession,
      hardTokenLimit: false,
    },
    boundaries: Object.fromEntries(
      ["files", "network", "processes", "findings"].map((area) => [
        area,
        "sha256:" + hash(area),
      ]),
    ),
  };
  const check = (patch) =>
    checkProtectedPlan({ ...binding, grant: { ...grant, ...patch } }, now);
  assert.equal(check({}), null);

  // Authorizing a grant is separate from reserving an actual provider budget.
  const path = join(root, "basset.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.profiles = [profile];
  config.budget.unknown = "stop";
  writeFileSync(path, JSON.stringify(config));
  const strict = await plan({ root, profiles: ["astra"], live: true });
  const strictGrant = {
    ...grant,
    cases: Object.fromEntries(
      strict.cases.filter((c) => c.sessions).map((c) => [c.id, c.fingerprint]),
    ),
  };
  const strictBinding = {
    ...binding,
    plan: { ...strict, commit },
    grant: strictGrant,
  };
  assert.equal(
    checkProtectedPlan(strictBinding, now),
    "token-limit-unenforced",
  );
  assert.equal(
    checkProtectedPlan(
      {
        ...strictBinding,
        grant: {
          ...strictGrant,
          reservation: { ...strictGrant.reservation, hardTokenLimit: true },
        },
      },
      now,
    ),
    null,
  );
  const stopped = await (await run(strict)).result;
  assert.equal(stopped.exit, 4);
  assert.match(
    stopped.rows.find((row) => row.status === "blocked").reason,
    /No enforceable token price/,
  );

  assert.equal(check({ cases: {} }), "cases-mismatch");
  assert.equal(check({ cell: { ...bound, image: "" } }), "grant-mismatch");
  assert.equal(check({ boundaries: {} }), "boundaries-unproven");
  assert.equal(
    check({ expiresAt: new Date(now).toISOString() }),
    "grant-window-too-short",
  );
  assert.equal(
    check({ reservation: { ...grant.reservation, sessions: 1 } }),
    "reservation-mismatch",
  );
  assert.throws(
    () => createProtectedExecutor({ ...binding, grant }),
    /original plan/,
  );
});
