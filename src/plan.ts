import { dependencies, type Diagnostic } from "./dependencies.ts";
import { readBehavior, type Behavior } from "./behavior.ts";
import { readAssertions, type Assertion, type Finding } from "./assertions.ts";
import { fixture, type Fixture } from "./fixture.ts";
import { readChecks, type Check } from "./checks.ts";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  realpathSync,
  globSync,
  lstatSync,
} from "node:fs";
import { resolve, dirname, basename, sep } from "node:path";
import type { Agent } from "./agent.ts";
export const hash = (s: unknown) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex");
export const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
export type Case = {
  behavior?: Behavior;
  review?: "optional";
  assertions?: Assertion[];
  repeat?: boolean;
  fixture?: Fixture;
  key: string;
  skill: string;
  question: string;
  rubric: string;
  checks?: Check;
  files: Record<string, string>;
  body: string;
  bundle: Record<string, string>;
  requested: string[];
  revision: string;
  test: string;
};
export type Job = { task: Case; agent: Agent; n: number };
export type Usage = Record<string, number>;
export type Row = {
  timeout?: { phase: "task" | "review"; seconds: number };
  behavior?: { mutations: number };
  assertions?: Finding[];
  source?: "new" | "stale" | "reused" | "rerun" | "regrade";
  execution?: string;
  answerId?: string;
  evidenceId?: string;
  evidence?: { commands: number; changes: number; skipped: number };
  gradedAt?: string;
  fingerprint?: string;
  measuredAt?: string;
  key: string;
  agent: Agent;
  n: number;
  status: string;
  revision: string;
  test: string;
  profile?: "local" | "isolated";
  delivery?: "injected" | "discovery";
  requested?: string[];
  staged?: string[];
  inputsComplete?: boolean;
  activation?: "unknown" | "native";
  capability?: string;
  observations?: import("./activation.ts").Observation[];
  adapter?: string;
  model?: string;
  version?: string;
  repeatChanges?: number;
  repeatUsage?: Usage | null;
  usage?: Usage;
  ms?: number;
  judge?: Agent;
  reviewStarted?: boolean;
  review?: {
    adapter?: string;
    model: string;
    version: string;
    ms: number;
    usage?: Usage;
    pass?: boolean;
    source?: string;
    criterion?: [number, number];
  };
  check?: { verdict: "pass" | "fail" | "unknown"; failed: string[] };
  reusedRegression?: boolean;
  delta?: {
    checks?: "regression" | "recovery" | "unchanged";
    tokens?: number;
    ms: number;
    quality?: number;
  };
  note?: string;
  cost?: number;
};
export function local(root: string, file: string) {
  const p = resolve(root, file);
  if (
    !realpathSync(p).startsWith(realpathSync(root) + sep) ||
    lstatSync(p).isSymbolicLink()
  )
    throw Error("Unsafe path " + file);
  return readFileSync(p, "utf8");
}
export function skillFiles(root: string, dir: string) {
  const base = resolve(root, dir);
  const files: Record<string, string> = {};
  for (const path of [
    "SKILL.md",
    ...globSync(
      ["references/**/*", "scripts/**/*", "templates/**/*", "assets/**/*"],
      { cwd: base },
    ).sort(),
  ]) {
    const info = lstatSync(resolve(base, path));
    if (info.isDirectory()) continue;
    if (!info.isFile()) throw Error("Unsupported skill reference");
    const text = local(base, path);
    if (text.includes("\uFFFD")) throw Error("Expected UTF-8 skill text");
    files[path] = text;
  }
  return files;
}
export function catalog(root: string, report?: (d: Diagnostic) => void) {
  const suites = new Map<
    string,
    { dir: string; evalDir: string; deps: Set<string>; cases: Case[] }
  >();
  const config = existsSync(resolve(root, "basset.json"))
    ? json(resolve(root, "basset.json"))
    : {};
  const skills = globSync("skills/**/SKILL.md", { cwd: root }).sort();
  const mirrored = new Set(
    skills.map((p) => dirname(p).replace(/^skills\//, "evals/")),
  );
  // Additional files below a suite (fixtures and historical examples) are not suites.
  for (const path of globSync("evals/**/evals.json", { cwd: root })) {
    const dir = dirname(path);
    if (mirrored.has(dir)) continue;
    if (
      [...mirrored].some(
        (base) =>
          dir.startsWith(base + "/") &&
          existsSync(resolve(root, base, "evals.json")),
      )
    )
      continue;
    throw Error(
      "No matching skill for " +
        path +
        ". Mirror the path under skills/ and evals/.",
    );
  }
  for (const path of globSync(
    ["evals/**/SKILL.md", "skills/**/evals/evals.json"],
    { cwd: root },
  ))
    throw Error(
      "Keep installable skills and evaluation files separate: " + path,
    );
  for (const path of skills) {
    const dir = dirname(path),
      skill = basename(dir),
      body = local(root, path);
    if (!/^[a-z0-9_-]+$/i.test(skill) || suites.has(skill))
      throw Error("Invalid or ambiguous skill " + skill);
    const evalDir = dir.replace(/^skills\//, "evals/");
    const deps = new Set<string>(config.dependencies?.[skill] ?? []);
    const cases: Case[] = [];
    const pathEval = evalDir + "/evals.json";
    if (existsSync(resolve(root, pathEval))) {
      const suite = JSON.parse(local(root, pathEval));
      if (suite.skill_name !== skill || !Array.isArray(suite.evals))
        throw Error("Invalid suite " + pathEval);
      for (const e of suite.evals) {
        const key = skill + "/" + e.id;
        const assertions = readAssertions(e.assertions);
        if (
          assertions?.some((r) => r.type === "repeat.unchanged") &&
          e.repeat !== true
        )
          throw Error(key + " requires repeat: true");
        const qualitative = assertions?.find((r) => r.type === "judge");
        if (
          e.expected_output !== undefined &&
          (typeof e.expected_output !== "string" || !e.expected_output.trim())
        )
          throw Error("Invalid expected_output " + key);
        if (
          !/^[\w.-]+$/.test(String(e.id ?? "")) ||
          cases.some((c) => c.key === key) ||
          !e.prompt?.trim() ||
          (!e.expected_output && !assertions && e.behavior === undefined)
        )
          throw Error("Invalid case " + key);
        if (e.repeat !== undefined && typeof e.repeat !== "boolean")
          throw Error("Invalid repeat " + key);
        if (
          e.fixtureDir !== undefined &&
          (typeof e.fixtureDir !== "string" ||
            !/^[a-z0-9_-]+$/i.test(e.fixtureDir) ||
            !Array.isArray(e.files) ||
            !e.files.length)
        )
          throw Error("Invalid fixtureDir " + key);
        if (
          e.flattenFixtures !== undefined &&
          typeof e.flattenFixtures !== "boolean"
        )
          throw Error("Invalid flattenFixtures " + key);
        const files: Record<string, string> = {};
        for (const f of e.files ?? []) {
          if (typeof f !== "string") throw Error("Invalid fixture " + key);
          const prefix = e.fixtureDir
            ? "fixtures/" + e.fixtureDir + "/"
            : "fixtures/";
          if (e.fixtureDir && !f.startsWith(prefix))
            throw Error("Missing required fixture " + key);
          const relative = f.startsWith(prefix) ? f.slice(prefix.length) : f;
          const name = e.flattenFixtures ? basename(relative) : relative;
          if (
            !/^[\w.-]+(?:\/[\w.-]+)*$/.test(relative) ||
            relative.split("/").some((s: string) => s.startsWith(".")) ||
            Object.hasOwn(files, name) ||
            name === "__proto__"
          )
            throw Error("Unsafe fixture " + name);
          files[name] = local(resolve(root, evalDir), f);
        }
        if (
          e.review !== undefined &&
          (e.review !== "optional" ||
            (!assertions?.length && !e.behavior) ||
            qualitative)
        )
          throw Error(
            "Optional review requires deterministic assertions and no judge in " +
              key,
          );
        const input = {
          behavior: readBehavior(e.behavior, files, (path) =>
            local(resolve(root, evalDir), path),
          ),
          review: e.review,
          repeat: e.repeat,
          fixture: fixture(e.fixture, e.cwd),
          question: e.prompt,
          rubric: [e.expected_output, qualitative?.expected]
            .filter(Boolean)
            .join("\n"),
          assertions,
          checks: readChecks(e.checks),
          files,
        };
        cases.push({
          key,
          skill,
          ...input,
          body,
          bundle: {},
          requested: [],
          revision: "",
          test: hash(input),
        });
      }
    }
    suites.set(skill, { dir, evalDir, deps, cases });
  }
  if (!suites.size) throw Error("No skills/**/SKILL.md found");
  for (const [name, deps] of Object.entries(config.dependencies ?? {})) {
    if (
      !suites.has(name) ||
      !Array.isArray(deps) ||
      deps.some((d) => !suites.has(d))
    )
      throw Error("Invalid dependencies for " + name);
  }
  const resources = new Map(
    [...suites].map(([id, s]) => [id, skillFiles(root, s.dir)]),
  );
  dependencies(suites, resources, config.validation, report);
  for (const [name, suite] of suites) {
    if (!suite.cases.length) continue;
    const closure = new Set([name]);
    for (const id of closure)
      for (const dep of suites.get(id)?.deps ?? []) closure.add(dep);
    const requested = [...closure].sort();
    const bundle: Record<string, string> = {};
    for (const id of requested) {
      const dep = suites.get(id);
      if (!dep) continue;
      for (const [path, text] of Object.entries(resources.get(id)!))
        bundle[id + "/" + path] = text;
    }
    const revision = hash({ requested, bundle });
    for (const c of suite.cases)
      Object.assign(c, { requested, bundle, revision });
  }
  return suites;
}
export function changes(root: string, base: string) {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, "-c", "core.fsmonitor=false", ...args], {
      encoding: "utf8",
    }).trimEnd();
  if (!base || base.startsWith("-"))
    throw Error("Specify --base REF for changed/affected");
  const sha = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    base + "^{commit}",
  );
  const from = git("merge-base", sha, "HEAD");
  const paths = [
    ...git(
      "diff",
      "--relative",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "--name-only",
      "-z",
      from,
      "--",
      ".",
    ).split("\0"),
    ...git("ls-files", "--others", "--exclude-standard", "-z", "--", ".").split(
      "\0",
    ),
  ].filter(Boolean);
  return { from, paths };
}
export function selectChanges(
  suites: ReturnType<typeof catalog>,
  scope: "changed" | "affected",
  paths: readonly string[],
) {
  const reasons = new Map<string, string>();
  const deleted = new Set<string>();
  for (const file of paths) {
    if (
      [
        "basset.json",
        ".claude-plugin/plugin.json",
        ".codex-plugin/plugin.json",
      ].includes(file)
    )
      for (const s of suites.keys()) reasons.set(s, file);
    let matched = false;
    for (const [name, s] of suites)
      if ([s.dir, s.evalDir].some((d) => file.startsWith(d + "/"))) {
        reasons.set(name, "changed");
        matched = true;
      }
    if (!matched && /^(skills|evals)\//.test(file)) {
      const old = basename(dirname(file));
      if (file.endsWith("/SKILL.md")) deleted.add(old);
      else if (scope === "affected")
        for (const name of suites.keys())
          if (!reasons.has(name)) reasons.set(name, "shared or removed file");
    }
  }
  if (scope === "affected")
    for (let size = -1; size !== reasons.size;) {
      size = reasons.size;
      for (const [name, s] of suites)
        for (const d of s.deps)
          if (!reasons.has(name) && (reasons.has(d) || deleted.has(d)))
            reasons.set(name, "depends on " + d);
    }
  return { reasons, deleted };
}
export function plan(
  root: string,
  scope: string,
  base: string,
  agents: Agent[],
  repeats: number,
  previous: Row[] | undefined,
  filter?: string,
) {
  const suites = catalog(root);
  if (!["all", "changed", "affected", "failed"].includes(scope))
    throw Error("Invalid scope");
  if (scope === "failed" && !previous)
    throw Error("failed requires --baseline");
  const { paths, from } =
    scope === "changed" || scope === "affected"
      ? changes(root, base)
      : { paths: [], from: "" };
  const { reasons, deleted } =
    scope === "changed" || scope === "affected"
      ? selectChanges(suites, scope, paths)
      : { reasons: new Map<string, string>(), deleted: new Set<string>() };
  if (scope === "all") for (const s of suites.keys()) reasons.set(s, "all");
  if (scope === "failed")
    for (const r of previous!)
      if (
        !["executed", "passed"].includes(r.status) &&
        agents.includes(r.agent)
      )
        reasons.set(r.key.split("/")[0], "retry");
  const jobs: Job[] = [];
  if (
    filter &&
    ![...suites.values()].some((s) => s.cases.some((c) => c.key === filter))
  )
    throw Error("Unknown case " + filter);
  const uncovered: string[] = [];
  for (const name of reasons.keys()) {
    const cases = suites.get(name)?.cases ?? [];
    if (!cases.length) uncovered.push(name);
    for (const task of cases)
      if (!filter || task.key === filter)
        for (const agent of agents) {
          const trials =
            scope === "failed"
              ? [
                  ...new Set(
                    previous!
                      .filter(
                        (r) =>
                          r.key === task.key &&
                          r.agent === agent &&
                          !["executed", "passed"].includes(r.status),
                      )
                      .map((r) => r.n),
                  ),
                ]
              : Array.from({ length: repeats }, (_, i) => i + 1);
          for (const n of trials) jobs.push({ task, agent, n });
        }
  }
  if (scope === "failed")
    for (const r of previous!)
      if (
        agents.includes(r.agent) &&
        !["executed", "passed"].includes(r.status) &&
        (!filter || filter === r.key) &&
        !jobs.some((j) => j.task.key === r.key)
      )
        uncovered.push(r.key);
  return {
    jobs,
    summary: {
      scope,
      from,
      discovered: suites.size,
      reasons: Object.fromEntries(reasons),
      deleted: [...deleted],
      uncovered,
    },
  };
}
