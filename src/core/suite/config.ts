import { readFileSync } from "node:fs";

import { Ajv2020 } from "ajv/dist/2020.js";
import { parseJson, issue } from "../validate.ts";
import { isSafe, Project } from "../paths.ts";
import { resolveOptions } from "./options.ts";
import { testPaths } from "./discovery.ts";
import { parseCheck } from "../../checks/index.ts";
import { parseScenario } from "../../scenario/index.ts";
import type { SuiteConfig, Reporter } from "./api.ts";
import type { TestCase } from "./types.ts";

export const label = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
export function unique(items: string[], what: string) {
  if (new Set(items).size !== items.length) throw Error("Duplicate " + what);
}
function schema(name: string) {
  const ajv = new Ajv2020({ strict: true, strictRequired: false });
  const data = readFileSync(
    new URL("../../../schema/" + name + ".schema.json", import.meta.url),
    "utf8",
  );
  return ajv.compile(JSON.parse(data));
}
const projectSchema = schema("suite");
const testSchema = schema("module");
const reporters = schema("suite-reporters");
export function checkReporters(names: Reporter[]) {
  if (!reporters(names))
    throw Error(
      "Invalid suite reporter. Use console, html, json, junit, ndjson, github or a package declaration.",
    );
  unique(
    names.map((n) => (typeof n === "string" ? n : n.package)),
    "reporter",
  );
}
export async function readSuite(root: string, config: string) {
  const project = new Project(root);
  const source = parseJson(await project.read(config), config);
  const configInput = source.value as SuiteConfig;
  if (
    configInput?.roles &&
    ("judge" in configInput || "coordinator" in configInput)
  )
    throw issue(
      source,
      "/roles",
      "Put coordinator and judge inside roles or remove roles to use a profile matrix.",
    );
  if (Array.isArray(configInput?.variants)) {
    for (const [i, v] of configInput.variants.entries()) {
      if (
        v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.hasOwn(v, "skills") === Object.hasOwn(v, "skillsFrom")
      )
        throw issue(
          source,
          "/variants/" + i,
          'Choose exactly one of skills or skillsFrom. Use "skills": [] for a variant without skills.',
        );
    }
  }
  if (!projectSchema(source.value)) {
    const error = projectSchema.errors![0];
    throw issue(
      source,
      error.instancePath,
      error.keyword === "not" && !error.instancePath
        ? "Use tests or discovery patterns, never both"
        : (error.message ?? "Invalid configuration"),
    );
  }
  const { cfg, roots, defaults } = await resolveOptions(
    source.value as SuiteConfig,
    project,
  );
  unique(
    (cfg.profiles ?? []).map((x) => x.id),
    "profile",
  );
  unique(
    (cfg.variants ?? []).map((x) => x.id),
    "variant",
  );
  unique(
    (cfg.gates ?? []).map((x) => x.id),
    "gate",
  );
  if (cfg.reporters) checkReporters(cfg.reporters);
  const entries: { test: TestCase; path: string }[] = [];
  const { paths, warnings } = await testPaths(project, cfg);
  for (const path of paths) {
    const src = parseJson(await project.read(path), path);
    if (!testSchema(src.value)) {
      const error = testSchema.errors![0];
      throw issue(src, error.instancePath, error.message ?? "Invalid module");
    }
    const test =
      (src.value as TestCase).kind === "scenario"
        ? parseScenario(src.value)
        : parseCheck(src.value);
    if (!label.test(test.id) || !isSafe(test.skill))
      throw Error("Invalid public test ID or skill folder");
    const previous = entries.find((x) => x.test.id === test.id);
    if (previous)
      throw issue(
        src,
        "/id",
        "Duplicate test ID " +
          test.id +
          " in " +
          previous.path +
          " and " +
          path +
          ". Rename one test or exclude the copy.",
      );
    entries.push({ test, path });
  }
  for (const name of [cfg.judge, cfg.coordinator]) {
    if (name && !cfg.profiles?.some((p) => p.id === name))
      throw Error("Unknown role profile: " + name);
  }
  unique(
    (cfg.projectGates ?? []).map((g) => g.id),
    "project gate",
  );
  for (const g of [...(cfg.gates ?? []), ...(cfg.projectGates ?? [])]) {
    if (
      (g.min === undefined && g.max === undefined) ||
      (g.min !== undefined && g.max !== undefined && g.min > g.max)
    )
      throw Error("Invalid gate range: " + g.id);
    if (g.baseline && (!g.variant || g.baseline === g.variant))
      throw Error("A delta gate needs two distinct variants: " + g.id);
    if (g.test && !entries.some((x) => x.test.id === g.test))
      throw Error("Unknown gate test: " + g.id);
    if (g.profile && !cfg.profiles?.some((p) => p.id === g.profile))
      throw Error("Unknown gate profile: " + g.id);
    for (const name of [g.variant, g.baseline])
      if (
        name &&
        !["default", ...(cfg.variants ?? []).map((v) => v.id)].includes(name)
      )
        throw Error("Unknown gate variant: " + g.id);
  }
  return { cfg, entries, project, warnings, roots, defaults };
}
