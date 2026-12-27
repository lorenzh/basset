// Called from the trusted, pinned Action only. No imports from the candidate.
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute, sep } from "node:path";
import { plan, summarizePlan, run, exportReports } from "../dist/index.js";
import { checkDirectory } from "../dist/project-files.js";
import { suiteAction } from "./suite-action.mjs";
import { isSuite } from "../dist/core/suite/detect.js";
import { restoreBaseline } from "../dist/ci/baseline.js";

function within(directory, name) {
  if (
    !name ||
    isAbsolute(name) ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    name.split(/[\\/]/).includes("..")
  )
    throw Error("Invalid input path");
  const file = resolve(directory, name);
  const local = relative(directory, file);
  if (isAbsolute(local) || local === ".." || local.startsWith(".." + sep))
    throw Error("Path outside approved directory");
  return file;
}

async function action(env) {
  const {
    REPO,
    PLAN_ONLY,
    MODE,
    SCOPE,
    BASE,
    BASELINE,
    BASELINE_SHA256,
    IMAGE_ID,
    ADAPTER_RUNTIME,
    EVALUATOR,
    CASE_ID,
    PROFILE,
    GITHUB_EVENT_NAME,
    GITHUB_REF,
    GITHUB_WORKSPACE,
    GITHUB_OUTPUT,
    GITHUB_REPOSITORY,
    GITHUB_SHA,
    RUNNER_TEMP,
    CANDIDATE_COMMIT,
  } = env;
  if (
    PLAN_ONLY !== "true" ||
    !["incremental", "full", "affected"].includes(MODE) ||
    !["affected", "all"].includes(SCOPE)
  )
    throw Error("Version 1 permits offline full or affected planning only");
  if (
    !GITHUB_WORKSPACE ||
    !RUNNER_TEMP ||
    !GITHUB_OUTPUT ||
    /[\r\n]/.test(RUNNER_TEMP)
  )
    throw Error("Missing runner paths");
  const pr = GITHUB_EVENT_NAME === "pull_request";
  const main =
    GITHUB_REF === "refs/heads/main" &&
    ["push", "workflow_dispatch", "schedule"].includes(GITHUB_EVENT_NAME);
  if (!pr && !main) throw Error("Unsupported GitHub trigger or branch");
  const revision = pr ? CANDIDATE_COMMIT : GITHUB_SHA;
  if (!/^[a-f0-9]{40}$/.test(revision ?? "")) throw Error("Unbound checkout");
  const root = checkDirectory(within(checkDirectory(GITHUB_WORKSPACE), REPO));
  const temp = checkDirectory(RUNNER_TEMP);
  const config = env.SUITE_CONFIG || "basset.json";
  if (await isSuite(root, config)) {
    const baseline = BASELINE ? within(temp, BASELINE) : undefined;
    if (baseline) checkDirectory(dirname(baseline));
    const suite = await suiteAction({ env, root, temp, revision, main, config, baseline });
    return announce(GITHUB_OUTPUT, suite.out, suite.sessions, suite.exit);
  }
  if (env.SUITE_CONFIG || env.MODULE || env.SKILL || env.SCENARIO || env.VARIANT || MODE === "affected")
    throw Error("The selected filters require a v1 suite");
  const full = pr || MODE === "full" || SCOPE === "all";
  if (CASE_ID && full) throw Error("Full plans cannot be narrowed to one case");
  const hasBaseline = !!(
    BASELINE ||
    BASELINE_SHA256 ||
    IMAGE_ID ||
    ADAPTER_RUNTIME ||
    EVALUATOR
  );
  if (
    hasBaseline &&
    (!main ||
      full ||
      CASE_ID ||
      !BASELINE ||
      !BASELINE_SHA256 ||
      !IMAGE_ID ||
      !ADAPTER_RUNTIME ||
      !EVALUATOR)
  )
    throw Error(
      "Restore requires a trusted incremental job, digest and runtime identities",
    );
  let cache;
  if (hasBaseline) {
    const file = within(temp, BASELINE);
    checkDirectory(dirname(file));
    cache = restoreBaseline(file, {
      source: GITHUB_REPOSITORY,
      commit: BASE,
      sha256: BASELINE_SHA256,
    });
  }
  const task = await plan({
    root,
    live: false,
    baseline: BASE || undefined,
    scope: full ? "full" : "affected",
    profiles: PROFILE ? [PROFILE] : undefined,
    ids: CASE_ID ? [CASE_ID] : undefined,
    cache,
    environment: cache
      ? {
          image: IMAGE_ID,
          adapterRuntime: ADAPTER_RUNTIME,
          evaluator: EVALUATOR,
        }
      : undefined,
  });
  if (task.commit !== revision)
    throw Error("Candidate checkout does not match the authorized SHA");
  if (!task.cases.some((test) => test.kind === "structure" && test.required))
    throw Error("The project Action requires a mandatory structure check");
  const out = mkdtempSync(join(temp, "basset-project-"));
  writeFileSync(
    join(out, "plan.json"),
    JSON.stringify(summarizePlan(task)) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  const execution = await run(task);
  const events = [];
  for await (const event of execution.events) events.push(event);
  const result = await execution.result;
  const formats = ["html", "json", "junit", "ndjson"];
  const reports = await exportReports(result, {
    formats,
    required: formats,
    events,
    out,
  });
  if (reports.requiredFailed) throw Error("Required report not available");
  announce(GITHUB_OUTPUT, out, task.sessions, result.exit);
}

function announce(GITHUB_OUTPUT, out, sessions, exit) {
  for (const [key, name] of Object.entries({
    report: "report.html",
    json: "result.json",
    plan: "plan.json",
    junit: "junit.xml",
    events: "events.ndjson",
  }))
    appendFileSync(GITHUB_OUTPUT, key + "=" + join(out, name) + "\n");
  console.log(
    "Structure only. Planned sessions: " +
      sessions +
      ". No agents started.",
  );
  process.exitCode = exit;
}
action(process.env).catch((error) => {
  const reason = String(error?.message ?? "invalid input")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .slice(0, 512);
  console.error("Project check failed: " + reason);
  process.exitCode = 2;
});
