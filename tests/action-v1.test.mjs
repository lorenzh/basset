import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  cpSync,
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
    "case", "config", "dry-run", "evaluator", "image-id", "mode", "module", "profile",
    "repo", "scenario", "scope", "skill", "variant",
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

test("a suite PR reads only the selected declaration and pins the checkout before export", t=>{
 const cwd=dir(t), project=join(cwd,"candidate");
 const head=spawnSync("git",["rev-parse","--verify","HEAD"],{encoding:"utf8"});
 if(head.status!==0)return t.skip("Requires a Git checkout");
 const clone=spawnSync("git",["clone","--quiet","--no-checkout",".",project],{encoding:"utf8"});
 assert.equal(clone.status,0,clone.stderr);
 cpSync("examples/suite",project,{recursive:true});
 const config=JSON.parse(readFileSync(join(project,"basset.json"),"utf8"));
 config.reporters=[{package:"never-load-candidate-code"}];
 writeFileSync(join(project,"separate.json"),JSON.stringify(config));
 const output=join(cwd,"action-out"),summary=join(cwd,"summary");
 writeFileSync(output,"");writeFileSync(summary,"");
 const options={
  GITHUB_EVENT_NAME:"pull_request",GITHUB_WORKSPACE:project,GITHUB_OUTPUT:output,
  GITHUB_ACTIONS:"true",GITHUB_STEP_SUMMARY:summary,
  RUNNER_TEMP:cwd,REPO:".",CANDIDATE_COMMIT:head.stdout.trim(),PLAN_ONLY:"true",MODE:"full",SCOPE:"all",
  MODULE:"scenario",SCENARIO:"correction",VARIANT:"candidate",PROFILE:"astra",SUITE_CONFIG:"separate.json",
  HOME:cwd,TMPDIR:cwd,PATH:process.env.PATH
 };
 function action(extra){
  return spawnSync(process.execPath,[resolve("scripts/project-action.mjs")],{env:{...options,...extra},encoding:"utf8",timeout:15000});
 }
 for(const values of [{SUITE_CONFIG:"../other.json"},{CANDIDATE_COMMIT:"0".repeat(40)},{BASELINE:"prior.json"}]){
   assert.equal(action(values).status,2);
   assert.equal(readFileSync(output,"utf8"),"");
 }
 const result=action({});
 assert.equal(result.status,0,result.stderr);
 const paths=Object.fromEntries(readFileSync(output,"utf8").trim().split("\n").map(line=>line.split("=")));
 assert.deepEqual(Object.keys(paths).sort(),["events","json","junit","plan","report"]);
 const plan=JSON.parse(readFileSync(paths.plan,"utf8"));
 assert.equal(plan.commit,options.CANDIDATE_COMMIT);
 assert.equal(plan.tests.length,2);
 assert.ok(plan.tests.every(row=>row.id==="correction"&&row.source==="plan"&&row.variant==="candidate"&&row.profile==="astra"));
 const report=JSON.parse(readFileSync(paths.json,"utf8"));
 assert.ok(report.tests.every(t=>!t.receipts.length));
 assert.match(readFileSync(summary,"utf8"),/PLANNED/);
 assert.doesNotMatch(result.stdout+result.stderr+JSON.stringify(report),/never-load-candidate-code|handoff-note/);
  // A separately pinned public artifact may only be restored in a trusted main job.
 const main={GITHUB_EVENT_NAME:"push",GITHUB_REF:"refs/heads/main",GITHUB_SHA:options.CANDIDATE_COMMIT,
   MODULE:"structure",SCENARIO:"",VARIANT:"",PROFILE:"",IMAGE_ID:"approved-image",
   ADAPTER_RUNTIME:"runtime-a",EVALUATOR:"evaluator-a"};
 function exported(extra){
   writeFileSync(output,"");
   const result=action({...main,...extra});
   assert.equal(result.status,0,result.stderr);
   const reportPath=Object.fromEntries(readFileSync(output,"utf8").trim().split("\n").map(line=>line.split("="))).json;
   return readFileSync(reportPath);
 }
 const first=exported({});
 assert.equal(JSON.parse(first).tests[0].source,"fresh");
 writeFileSync(join(cwd,"baseline.json"),first);
 const prior={MODE:"incremental",BASE:options.CANDIDATE_COMMIT,BASELINE:"baseline.json",BASELINE_SHA256:hash(first)};
 const second=JSON.parse(exported(prior));
 assert.equal(second.tests[0].source,"reused");
 assert.equal(second.tests[0].runId,JSON.parse(first).runId);
 assert.equal(JSON.parse(exported({...prior,EVALUATOR:"new"})).tests[0].source,"fresh");
 for(const changes of [{BASE:"0".repeat(40)},{BASELINE_SHA256:"0".repeat(64)},{GITHUB_EVENT_NAME:"pull_request"}]){
   assert.equal(action({...main,...prior,...changes}).status,2);
 }
});

test("manual job metadata is separately bound to a protected workflow and a reviewed SHA",async()=>{
 const {matchesJob,authorizedWorkflow}=await import("../dist/core/suite/github.js");
 const workflow=parse(readFileSync("examples/workflows/trusted-suite.yml","utf8"));
 assert.deepEqual(Object.keys(workflow.on),["workflow_dispatch"]);
 assert.deepEqual(workflow.permissions,{contents:"read"});
 const job=workflow.jobs.verify;
 assert.equal(job.environment,"basset-live");
 assert.equal(job["runs-on"].group,"basset-isolated");
 assert.equal(job.steps[0].with["persist-credentials"],false);
 for(const step of job.steps)if(step.uses)assert.match(step.uses,/@[a-f0-9]{40}$/);
 assert.doesNotMatch(JSON.stringify(workflow),/secrets\.|pull_request|trust-reporters/);
 const env={GITHUB_REPOSITORY:"example/approved",BASSET_APPROVED_REPOSITORY:"example/approved",BASSET_RUNNER_POLICY:"disposable-login",
   CI:"true",GITHUB_ACTIONS:"true",GITHUB_REF:"refs/heads/main",GITHUB_REF_PROTECTED:"true",
   GITHUB_EVENT_NAME:"workflow_dispatch",RUNNER_ENVIRONMENT:"self-hosted",GITHUB_RUN_ID:"1",GITHUB_RUN_ATTEMPT:"1",
   GITHUB_WORKFLOW_REF:"example/approved/.github/workflows/trusted-suite.yml@refs/heads/main",
   GITHUB_SHA:commit,GITHUB_WORKFLOW_SHA:commit,BASSET_REVIEWED_SHA:commit};
 assert.equal(authorizedWorkflow({}),false);
 assert.equal(matchesJob(env,commit),true);
 for(const key of Object.keys(env))assert.equal(matchesJob({...env,[key]:""},commit),false,key);
 for(const changes of [{GITHUB_EVENT_NAME:"pull_request"},{GITHUB_EVENT_NAME:"push"},{GITHUB_REF_PROTECTED:"false"},
    {GITHUB_REF:"refs/heads/feature"},{RUNNER_ENVIRONMENT:"github-hosted"},{BASSET_REVIEWED_SHA:"f".repeat(40)},
    {BASSET_APPROVED_REPOSITORY:"another/project"},{GITHUB_TOKEN:"present"},{AWS_SESSION_TOKEN:"present"}])
    assert.equal(matchesJob({...env,...changes},commit),false);
});
