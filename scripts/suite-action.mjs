// The action owner supplies this module. The checkout being evaluated supplies data only.
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readDocument } from "../dist/project-files.js";
import { buildPlan } from "../dist/core/suite/plan.js";
import { executePlan } from "../dist/core/suite/execute.js";
import { publishReports } from "../dist/core/suite/reporters.js";

export async function suiteAction({
  env,
  root,
  temp,
  revision,
  main,
  config,
  baseline,
}) {
  const { MODE, BASE, BASELINE_SHA256, IMAGE_ID, ADAPTER_RUNTIME, EVALUATOR } =
    env;
  const values = (text) => (text ? [text] : undefined);
  const hasSnapshot = !!(baseline || BASELINE_SHA256);
  const identity = !!(IMAGE_ID || ADAPTER_RUNTIME || EVALUATOR);
  if (identity && (!IMAGE_ID || !ADAPTER_RUNTIME || !EVALUATOR))
    throw Error("Supply all three runtime identities");
  if (hasSnapshot) {
    if (
      !main ||
      MODE !== "incremental" ||
      !baseline ||
      !/^[a-f0-9]{64}$/.test(BASELINE_SHA256 ?? "") ||
      !IMAGE_ID ||
      !ADAPTER_RUNTIME ||
      !EVALUATOR ||
      !/^[a-f0-9]{40}$/.test(BASE ?? "")
    )
      throw Error(
        "Suite restore requires a trusted main job, revision, digest and runtime identities",
      );
    if (readDocument(baseline, BASELINE_SHA256)?.plan?.commit !== BASE)
      throw Error("Baseline revision mismatch");
  }
  const target = await buildPlan({
    root,
    config,
    mode: MODE,
    base: MODE === "affected" ? BASE || undefined : undefined,
    dryRun: true,
    reporters: ["html", "json", "junit", "ndjson", "github"],
    modules: values(env.MODULE),
    skills: values(env.SKILL),
    scenarios: values(env.SCENARIO),
    variants: values(env.VARIANT),
    profiles: values(env.PROFILE),
    ids: values(env.CASE_ID),
    snapshot: baseline,
    snapshotSha256: BASELINE_SHA256 || undefined,
    environment: identity
      ? {
          image: IMAGE_ID,
          adapterRuntime: ADAPTER_RUNTIME,
          evaluator: EVALUATOR,
        }
      : undefined,
  });
  if (target.plan.commit !== revision)
    throw Error("Candidate checkout does not match the authorized SHA");
  const out = mkdtempSync(join(temp, "basset-suite-"));
  const report = await executePlan(
    target.plan,
    target.work,
    target.gates,
    target.order,
  );
  writeFileSync(join(out, "plan.json"), JSON.stringify(report.plan) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  await publishReports(root, report, target.reporters, out);
  return { out, exit: report.exit, sessions: target.plan.estimate.sessions };
}
