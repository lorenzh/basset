import { ruleFor } from "./perturbation.ts";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareStructure, prepareMaterial } from "../../workspace/index.ts";
import { estimateCheck } from "../../checks/index.ts";
import { digest, projectInstructions } from "../../live/files.ts";
import type { Submission } from "./capture.ts";
import {
  prepareProjectReview,
  preflightScenario,
  type ScenarioCase,
  estimateScenario,
} from "../../scenario/index.ts";
import { checkDirectory, readSnapshot } from "../../project-files.ts";
import { revisions, limits, frozen } from "../planner.ts";
import type { Budget, Profile } from "../types.ts";
import { readSuite, checkReporters } from "./config.ts";
import type {
  PlannedTest,
  SuiteOptions,
  SuitePlan,
  TestResult,
} from "./api.ts";
import type { Task, Variant, TestCase } from "./types.ts";
import { complete } from "./results.ts";
import { verifyReport } from "./replay.ts";

export function hash(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}
function buildId() {
  const h = createHash("sha256").update(process.version);
  for (const path of ["../../", "../../../schema/"]) {
    const root = fileURLToPath(new URL(path, import.meta.url));
    for (const name of readdirSync(root, {
      recursive: true,
      encoding: "utf8",
    }).sort()) {
      if (/\.(?:js|ts|json)$/.test(name))
        h.update(name).update(readFileSync(join(root, name)));
    }
  }
  return h.digest("hex");
}
export interface Work {
  task: Task;
  item: PlannedTest;
  cached?: TestResult;
  binding?: string;
  projectOut?: string;
  keepSources?: boolean;
  privateExercise?: boolean;
  archivePdf?: string;
  review?: Submission;
}
interface Group {
  work: Work[];
  paths: string[];
}
function choose(test: TestCase, variants?: Variant[]): Variant[] {
  if (test.kind === "activation")
    return [{ id: "default", skills: [test.skill, ...(test.available ?? [])] }];
  if (test.kind === "structure" || !variants)
    return [{ id: "default", skills: [test.skill] }];
  return variants;
}
function selected(names: string[] | undefined, value: string) {
  return !names || names.includes(value);
}
function requireKnown(
  names: string[] | undefined,
  available: string[],
  kind: string,
) {
  if (names && (!names.length || names.some((n) => !available.includes(n))))
    throw Error("Unknown or empty " + kind + " selection");
}
function sourcePaths(test: TestCase, variant: Variant) {
  const project = "project" in test ? test.project : undefined;
  return [
    test.skill,
    ...variant.skills,
    ...(variant.instructions ? [variant.instructions] : []),
    ...(test.dependsOn ?? []),
    ...(project && project.type !== "empty" ? [project.path] : []),
  ];
}
function prepare(root: string, test: TestCase, variant: Variant) {
  if (test.kind === "structure") return prepareStructure(root, test.skill);
  const extra = test.kind === "activation" ? undefined : test;
  const value = prepareMaterial(
    root,
    variant.skills,
    test.project,
    extra?.assertions,
  );
  value.files = [...new Set([...value.files, ...(extra?.reviewFiles ?? [])])];
  return value;
}
function other(profiles: Profile[], subject: Profile, requested?: string) {
  return profiles.find((p) =>
    requested
      ? p.id === requested
      : p.adapter.split("@")[0] !== subject.adapter.split("@")[0],
  );
}
function snapshot(input: unknown, age: number) {
  const entries = new Map<string, TestResult>();
  if (input === undefined) return entries;
  const report = verifyReport(input);
  if (
    report?.version !== 1 ||
    report.format !== "basset-suite" ||
    !Array.isArray(report.plan?.tests) ||
    !Array.isArray(report.tests) ||
    report.tests.length !== report.plan.tests.length
  )
    throw Error("Invalid suite snapshot");
  const now = Date.now();
  for (const [i, t] of report.plan.tests.entries()) {
    const row = report.tests[i];
    if (
      t.captureProject ||
      report.plan.projectReview ||
      (t.module === "activation" && !row.findings.every((f) => f.activation))
    )
      continue;
    const stamp = Date.parse(row.recordedAt);
    if (
      row.source === "plan" ||
      !Number.isFinite(stamp) ||
      stamp > now ||
      now - stamp > age * 86400000 ||
      !complete(row)
    )
      continue;
    if (!/^[a-f0-9]{64}$/.test(t.fingerprint) || entries.has(t.fingerprint))
      throw Error("Invalid suite snapshot identity");
    entries.set(t.fingerprint, row);
  }
  return entries;
}
const defaultBudget: Budget = {
  sessions: 12,
  secondsPerSession: 180,
  tokens: 600000,
  unknown: "warn",
};
export async function buildPlan(options: SuiteOptions, review?: Submission) {
  if (review) {
    const { id, profile, variant } = review.manifest;
    options = {
      ...options,
      ids: [id],
      profiles: [profile!],
      variants: [variant],
      modules: ["scenario"],
    };
  }
  const root = checkDirectory(options.root);
  const config = options.config ?? "basset.json";
  const mode = options.mode ?? "full";
  if (!["full", "affected", "incremental"].includes(mode))
    throw Error("Invalid suite mode");
  if ((options.changed || options.base) && mode !== "affected")
    throw Error("Only affected plans take a change list or base");
  const live = !!options.live;
  if (
    live
      ? !options.trusted || !options.useLogin || options.dryRun
      : options.trusted || options.useLogin
  )
    throw Error("Live runs need --live --trusted --use-login together");
  if ((options.snapshot || options.snapshotSha256) && mode !== "incremental")
    throw Error("Only incremental plans accept snapshots");
  const prior = readSnapshot(options.snapshot, options.snapshotSha256);
  const { cfg, entries, project, warnings, roots, defaults } = await readSuite(
    root,
    config,
  );
  const profiles = cfg.profiles ?? [];
  const subjects = cfg.roles
    ? profiles.filter((p) => p.id === cfg.roles!.subject)
    : profiles;
  const cache = snapshot(prior, cfg.maxAgeDays ?? 7);
  const attempts = options.repeat ?? cfg.attempts ?? 1;
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 100)
    throw Error("Choose 1 to 100 attempts");
  const reporters = options.reporters ?? cfg.reporters ?? ["console"];
  checkReporters(reporters);
  const budget = limits(cfg.budget ?? defaultBudget);
  const cases = entries.map((e) => e.test);
  requireKnown(
    options.modules,
    ["structure", "activation", "behavior", "scenario"],
    "module",
  );
  requireKnown(
    options.profiles,
    subjects.map((p) => p.id),
    cfg.roles ? "subject profile" : "profile",
  );
  requireKnown(
    options.ids,
    cases.map((t) => t.id),
    "test",
  );
  requireKnown(
    options.skills,
    cases.map((t) => t.skill),
    "skill",
  );
  requireKnown(
    options.scenarios,
    cases.filter((t) => t.kind === "scenario").map((t) => t.id),
    "scenario",
  );
  requireKnown(
    options.variants,
    cases.flatMap((t) => choose(t, cfg.variants).map((v) => v.id)),
    "variant",
  );
  const groups: Group[] = [];
  const materialHashes: Record<string, string> = {};
  let selectedTests = 0;
  const touches = (paths: string[], changed: string[]) =>
    paths.some((p) =>
      changed.some(
        (c) => c === p || c.startsWith(p + "/") || p.startsWith(c + "/"),
      ),
    );
  const build = buildId();
  const environment = options.environment;
  if (
    environment &&
    ![
      environment.image,
      environment.adapterRuntime,
      environment.evaluator,
    ].every((x) => typeof x === "string" && x.trim())
  )
    throw Error("Incomplete runtime identity");
  if (mode === "incremental" && !prior) warnings.push("no-snapshot");
  if (mode === "incremental" && prior && !environment && live)
    warnings.push("missing-runtime-identity");
  let slots = 0;
  for (const { test, path } of entries) {
    if (
      !selected(options.ids, test.id) ||
      !selected(options.modules, test.kind) ||
      !selected(options.skills, test.skill)
    )
      continue;
    if (
      options.scenarios &&
      (test.kind !== "scenario" || !selected(options.scenarios, test.id))
    )
      continue;
    const structural = test.kind === "structure";
    const all = choose(test, cfg.variants);
    const neutralLabels = [
      ...new Set([
        test.skill,
        ...all.flatMap((v) => (cfg.variants ? [v.id, ...v.skills] : v.skills)),
      ]),
    ];
    const variants = all.filter((v) => selected(options.variants, v.id));
    if (!variants.length) continue;
    const selectedProfiles = structural
      ? [null]
      : subjects.filter((p) => selected(options.profiles, p.id));
    if (!selectedProfiles.length)
      throw Error("No execution profile for " + test.id);
    const times = structural ? 1 : attempts;
    slots += times * selectedProfiles.length * variants.length;
    if (slots > 10000)
      throw Error("Narrow the plan to at most 10,000 attempts");
    selectedTests++;
    const paths = [
      config,
      path,
      ...variants.flatMap((v) => sourcePaths(test, v)),
      ...variants.flatMap((v) =>
        roots.get(v.id) && test.kind !== "activation" && !structural
          ? [roots.get(v.id)!]
          : [],
      ),
    ];
    if (
      mode === "affected" &&
      options.changed &&
      !touches(
        paths,
        options.changed.map((c) =>
          c.replaceAll("\\", "/").replace(/^\.\//, ""),
        ),
      )
    )
      continue;
    for (const name of test.dependsOn ?? []) await project.read(name);
    const fixture =
      test.kind === "scenario" && !review
        ? test.milestones.find((m) => m.perturbation)?.perturbation
        : undefined;
    const capture = test.kind === "scenario" && test.captureProject === true;
    if (
      review &&
      (!capture ||
        !test.projectCriteria?.length ||
        test.milestones.at(-1)?.id !== review.manifest.milestone)
    )
      throw Error(
        "Review needs the final milestone of the original scenario and projectCriteria",
      );
    const instructions = variants.map((variant) => {
      if (!variant.instructions) return;
      const path = variant.instructions;
      const sha256 = digest(projectInstructions(root, path));
      materialHashes[path] = sha256;
      return { path, sha256 };
    });
    const materials = variants.map((variant) => {
      const material = prepare(root, test, variant);
      paths.push(...material.dependencies);
      for (const file of material.inputs)
        materialHashes[file.path] = file.sha256;
      if ("project" in test && test.project?.type === "fixture")
        for (const file of material.workspace.files)
          materialHashes[test.project.path + "/" + file.path] = file.sha256;
      return material;
    });
    const inputs = materials.map((m) => [
      m.skills,
      m.inputs,
      m.workspace.files.map((f) => [f.path, f.sha256]),
      m.files,
    ]);
    const identifiers = (test.dependsOn ?? []).map((name) => [
      name,
      project.hashes.get(name),
    ]);
    const estimate = review
      ? { sessions: 1, minTurns: 1, maxTurns: 1 }
      : test.kind === "scenario"
        ? estimateScenario(test)
        : estimateCheck(test);
    for (const profile of selectedProfiles) {
      const judged = review || ("criteria" in test && !!test.criteria?.length);
      const judge =
        judged && profile ? other(profiles, profile, cfg.judge) : undefined;
      if (judged && !judge)
        throw Error("Select an independent judge profile for " + test.id);
      const coordinator =
        !review && test.kind === "scenario" && profile
          ? (other(profiles, profile, cfg.coordinator) ?? profile)
          : undefined;
      const identity = hash([
        build,
        path,
        project.hashes.get(path),
        test.kind === "activation" ? "binary-activation-v1" : test.kind,
        review?.sha,
        review?.approved,
        instructions,
        test,
        inputs,
        identifiers,
        variants,
        neutralLabels,
        profile,
        judge,
        coordinator,
        times,
        budget,
        environment,
      ]);
      const first = review?.manifest.attempt ?? 1;
      for (
        let attempt = first;
        attempt <= (review ? first : times);
        attempt++
      ) {
        const work: Work[] = [];
        for (let n = 0; n < variants.length; n++) {
          const i = (n + attempt - 1) % variants.length;
          const variant = variants[i];
          const fingerprint = hash([identity, variant.id, attempt]);
          const cached =
            !capture && (structural || (live && environment))
              ? cache.get(fingerprint)
              : undefined;
          const item: PlannedTest = {
            id: test.id,
            module: test.kind,
            profile: profile?.id ?? null,
            variant: variant.id,
            attempt,
            fingerprint,
            ...(fixture
              ? { perturbationSha256: digest(ruleFor(fixture)) }
              : {}),
            ...(capture && !review ? { captureProject: true as const } : {}),
            ...(instructions[i] && !review
              ? { instructionsSha256: instructions[i].sha256 }
              : {}),
            ...(test.kind !== "activation" &&
            !structural &&
            (cfg.roles || roots.has(variant.id)) &&
            !review
              ? { skillCount: variant.skills.length }
              : {}),
            required: variant.required !== false,
            judge: judge?.id ?? null,
            coordinator: coordinator?.id ?? null,
            source: structural || live ? "fresh" : "plan",
            estimate,
          };
          const binding = capture
            ? hash([
                cfg,
                ...(cfg.tests ? [] : [path, project.hashes.get(path)]),
                test,
                inputs[i],
                identifiers,
                variant,
                instructions[i],
                profile,
              ])
            : undefined;
          const task: Task = {
            root,
            test,
            variant,
            profile,
            attempt,
            judge,
            coordinator,
            neutralLabels,
            material: materials[i],
            instructions: instructions[i],
          };
          if (review) {
            if (review.manifest.binding !== binding)
              throw Error("Project suite or inputs changed since capture");
            prepareProjectReview(
              task as Task<ScenarioCase>,
              review.files,
              review.excluded,
              review.approved,
            );
          }
          work.push({ task, item, cached, binding, review });
        }
        if (
          work.every(
            ({ item, cached }) =>
              cached &&
              cached.id === item.id &&
              cached.module === item.module &&
              cached.variant === item.variant &&
              cached.attempt === item.attempt &&
              cached.profile === item.profile,
          )
        ) {
          for (const unit of work) unit.item.source = "reused";
        }
        groups.push({ work, paths });
      }
    }
  }
  if (!selectedTests) throw Error("No tests match the selection");
  const files = { ...Object.fromEntries(project.hashes), ...materialHashes };
  const { commit, base, changed } = revisions(
    { root, files, config: { baseline: cfg.baseline ?? "main" } },
    {
      root,
      scope: mode === "affected" ? "affected" : "full",
      baseline: options.base,
      changedFiles: options.changed,
    },
  );
  let chosen = groups;
  if (mode === "affected") {
    if (!changed) warnings.push("unknown-base-full-fallback");
    else {
      const names = [...changed];
      chosen = groups.filter((g) => touches(g.paths, names));
    }
  }
  const work = chosen.flatMap((g) => g.work);
  if (
    options.privateExercise &&
    (review ||
      !options.keepProjectSources ||
      !options.projectOut ||
      options.onObservation ||
      work.length !== 1 ||
      !work[0].item.captureProject ||
      work[0].task.material.workspace.files.length ||
      work[0].task.material.workspace.setup.length)
  )
    throw Error(
      "--private-exercise requires a single empty local scenario with --keep-project-sources and --project-out NEWDIR",
    );
  if (
    options.archivePdf !== undefined &&
    (!options.privateExercise || !options.archivePdf)
  )
    throw Error(
      "--archive-pdf needs --private-exercise and a separate, new absolute directory",
    );
  if (!review) {
    const checked = new Set<TestCase>();
    for (const { task, item } of work) {
      if (
        item.source === "reused" ||
        task.test.kind !== "scenario" ||
        checked.has(task.test)
      )
        continue;
      preflightScenario(task as Task<ScenarioCase>);
      checked.add(task.test);
    }
  }
  if (!work.length) warnings.push("no-affected-tests");
  const tests = work.map((w) => w.item);
  const estimate = tests
    .filter((t) => t.source !== "reused")
    .reduce(
      (v, t) => ({
        sessions: v.sessions + t.estimate.sessions,
        minTurns: v.minTurns + t.estimate.minTurns,
        maxTurns: v.maxTurns + t.estimate.maxTurns,
      }),
      { sessions: 0, minTurns: 0, maxTurns: 0 },
    );
  if (estimate.sessions > budget.sessions) {
    if (live)
      throw Error(
        "Session budget too small. The selection needs " +
          estimate.sessions +
          " sessions and budget.sessions allows " +
          budget.sessions +
          ". Select one --variant or --profile, reduce --repeat or increase budget.sessions.",
      );
    warnings.push("session-budget-too-small");
  }
  if (estimate.sessions > budget.tokens) {
    if (live)
      throw Error(
        "Token budget too small to reserve one token for each of " +
          estimate.sessions +
          " sessions. Narrow the selection or increase budget.tokens.",
      );
    warnings.push("token-budget-too-small");
  }
  if (tests.some((t) => t.perturbationSha256)) {
    if (
      live &&
      (!options.allowPerturbation ||
        work.length !== 1 ||
        options.onObservation ||
        !options.keepProjectSources ||
        !options.projectOut)
    )
      throw Error(
        "Select one synthetic scenario and variant, then authorize --project-out NEWDIR --keep-project-sources --allow-perturbation",
      );
    if (!live) warnings.push("layout-perturbation-needs-separate-live-consent");
  } else if (options.allowPerturbation)
    throw Error("--allow-perturbation needs a selected layout perturbation");
  if (estimate.sessions && budget.unknown === "stop")
    warnings.push("unbounded-provider-cost");
  const roles = new Set(
    tests.flatMap((t) => [t.profile, t.judge, t.coordinator]),
  );
  const used = profiles.filter((p) => roles.has(p.id));
  const projection = {
    maxSessionSeconds: estimate.sessions * budget.secondsPerSession,
    tokens: null,
    costUsd: null,
  };
  if (review?.selection) warnings.push("partial-project-review");
  const plan: SuitePlan = frozen({
    ...(review?.selection ? { reviewSelection: review.selection } : {}),
    version: 1,
    ...(review ? { projectReview: review.sha } : {}),
    mode,
    commit,
    base,
    live,
    tests,
    estimate,
    budget,
    warnings,
    projection,
    ...(used.length ? { profiles: used } : {}),
    ...(cfg.roles
      ? { presetProfiles: defaults.filter((id) => roles.has(id)) }
      : {}),
  });
  return {
    root,
    plan,
    work,
    reporters,
    gates: review ? (cfg.projectGates ?? []) : (cfg.gates ?? []),
    order: cfg.variants?.map((v) => v.id) ?? ["default"],
  };
}
