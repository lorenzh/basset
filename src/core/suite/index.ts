import {
  privateOutput,
  createPrivateOutput,
  archiveDestination,
  readProject,
  materialize,
  type Submission,
} from "./capture.ts";
import { workflowGrant } from "./github.ts";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { saveDocument } from "../../project-files.ts";
import { buildPlan } from "./plan.ts";
import { executePlan } from "./execute.ts";
import { destinations, publishReports } from "./reporters.ts";
import type { Mode, Reporter, SuiteOptions } from "./api.ts";

export async function planSuite(options: SuiteOptions) {
  return (await buildPlan(options)).plan;
}
export async function runSuite(options: SuiteOptions) {
  return runSelected(options, false);
}
async function runSelected(
  options: SuiteOptions,
  workflow: boolean,
  review?: Submission,
) {
  const { root, plan, work, gates, order, reporters } = await buildPlan(
    options,
    review,
  );
  const out = resolve(options.out ?? join(root, "reports"));
  const save = options.saveSnapshot;
  const grant = workflow
    ? workflowGrant(options, plan.commit, reporters)
    : undefined;
  destinations(reporters, out, [save], !!options.trustReporters);
  const capture = work.some((w) => w.item.captureProject);
  if (workflow && (capture || review))
    throw Error("Private projects are local only");
  const archivePdf = archiveDestination(options, root, out, reporters);
  const folder = privateOutput(
    options,
    root,
    out,
    reporters,
    capture,
    review?.dir,
  );
  if (
    options.keepProjectSources &&
    (!capture ||
      !options.projectOut ||
      options.onObservation ||
      review ||
      workflow)
  )
    throw Error(
      "--keep-project-sources needs an isolated synthetic --project-out scenario",
    );
  createPrivateOutput(folder);
  createPrivateOutput(archivePdf);
  for (const w of work)
    if (w.item.captureProject) {
      w.projectOut = folder;
      w.keepSources = options.keepProjectSources;
      w.privateExercise = options.privateExercise;
      w.archivePdf = archivePdf;
    }
  if (review) {
    const judge = work[0].task.judge!;
    if (review.selection)
      console.error(
        "Limited review · " +
          review.selection.included +
          " included · " +
          review.selection.excluded +
          " excluded · --review-sha256 " +
          review.selection.sha256,
      );
    console.error(
      [
        "Project review",
        review.manifest.milestone,
        judge.adapter,
        judge.model,
        Object.keys(review.files).length + " files",
        Object.values(review.files).reduce(
          (n, f) => n + Buffer.byteLength(f),
          0,
        ) + " bytes",
        review.sha,
      ].join(" · "),
    );
  }
  const progress = reporters.includes("console")
    ? (text: string) => console.error("Basset · " + text)
    : undefined;
  const result = await executePlan(
    plan,
    work,
    gates,
    order,
    options.signal,
    progress,
    options.onObservation,
    grant,
  );
  if (save) console.error("Snapshot SHA-256 " + saveDocument(save, result));
  await publishReports(root, result, reporters, out);
  return result;
}
const flag = { type: "boolean" } as const;
const value = { type: "string" } as const;
const many = { type: "string", multiple: true } as const;
export async function suiteCli(args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      root: value,
      config: value,
      out: value,
      full: flag,
      affected: flag,
      incremental: flag,
      "changed-from": value,
      changed: many,
      "dry-run": flag,
      live: flag,
      trusted: flag,
      "use-login": flag,
      "trust-reporters": flag,
      "trusted-workflow": flag,
      profile: many,
      module: many,
      id: many,
      scenario: many,
      skill: many,
      variant: many,
      repeat: value,
      reporter: many,
      snapshot: value,
      "snapshot-sha256": value,
      "save-snapshot": value,
      "project-out": value,
      "keep-project-sources": flag,
      "private-exercise": flag,
      "archive-pdf": value,
      "allow-perturbation": flag,
      image: value,
      "adapter-runtime": value,
      evaluator: value,
    },
  });
  const modes: Mode[] = ["full", "affected", "incremental"] as Mode[];
  if (modes.filter((m) => v[m]).length > 1)
    throw Error("Choose one suite mode");
  const identity = [v.image, v["adapter-runtime"], v.evaluator];
  const mode =
    modes.find((m) => v[m]) ??
    (v.changed || v["changed-from"] ? "affected" : "full");
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const result = await runSelected(
      {
        root: v.root ?? ".",
        config: v.config,
        out: v.out,
        mode,
        base: v["changed-from"],
        changed: v.changed,
        ids: v.id,
        skills: v.skill,
        modules: v.module,
        scenarios: v.scenario,
        profiles: v.profile,
        variants: v.variant,
        repeat: v.repeat === undefined ? undefined : Number(v.repeat),
        reporters: v.reporter as Reporter[] | undefined,
        live: v.live,
        trusted: v.trusted,
        useLogin: v["use-login"],
        dryRun: v["dry-run"],
        trustReporters: v["trust-reporters"],
        snapshot: v.snapshot,
        snapshotSha256: v["snapshot-sha256"],
        saveSnapshot: v["save-snapshot"],
        projectOut: v["project-out"],
        keepProjectSources: v["keep-project-sources"],
        privateExercise: v["private-exercise"],
        archivePdf: v["archive-pdf"],
        allowPerturbation: v["allow-perturbation"],
        environment: identity.some((s) => s !== undefined)
          ? {
              image: identity[0]!,
              adapterRuntime: identity[1]!,
              evaluator: identity[2]!,
            }
          : undefined,
        signal: controller.signal,
      },
      !!v["trusted-workflow"],
    );
    process.exitCode = result.exit;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
export type {
  SuiteOptions,
  SuiteConfig,
  SuitePlan,
  SuiteReport,
  TestResult,
} from "./api.ts";

export function confirmReview(
  selection: Submission["selection"],
  approval: string | undefined,
  live: boolean,
) {
  if (!selection && approval !== undefined)
    throw Error("--review-sha256 requires --review-file");
  if (
    selection &&
    (live || approval !== undefined) &&
    approval !== selection.sha256
  )
    throw Error(
      "Run a dry review first. Confirm the exact subset with --review-sha256 HASH",
    );
}
/** A separate consent, budget and report. Never resumes the developer session. */
export async function reviewProjectCli(args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      root: value,
      config: value,
      out: value,
      manifest: value,
      "manifest-sha256": value,
      "approve-source": many,
      "review-file": many,
      "review-sha256": value,
      "dry-run": flag,
      live: flag,
      trusted: flag,
      "use-login": flag,
      reporter: many,
    },
  });
  if (!v.manifest || !v["manifest-sha256"])
    throw Error(
      "A reviewed --manifest and original --manifest-sha256 are required",
    );
  const review = readProject(
    v.manifest,
    v["manifest-sha256"],
    v["approve-source"],
    "review",
    v["review-file"],
  );
  confirmReview(review.selection, v["review-sha256"], !!v.live);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const result = await runSelected(
      {
        root: v.root ?? ".",
        config: v.config,
        out: v.out,
        dryRun: v["dry-run"],
        live: v.live,
        trusted: v.trusted,
        useLogin: v["use-login"],
        reporters: v.reporter as Reporter[] | undefined,
        signal: controller.signal,
      },
      false,
      review,
    );
    process.exitCode = result.exit;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

export function materializeCli(args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      manifest: value,
      "manifest-sha256": value,
      "approve-source": many,
      out: value,
    },
  });
  if (!v.manifest || !v["manifest-sha256"] || !v.out)
    throw Error("Expected --manifest FILE --manifest-sha256 HASH --out NEWDIR");
  const count = materialize(
    v.manifest,
    v["manifest-sha256"],
    v["approve-source"] ?? [],
    v.out,
  );
  console.log(
    count + " verified files copied locally. Nothing executed or sent.",
  );
}
