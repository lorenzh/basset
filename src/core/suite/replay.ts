import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parseJson } from "../validate.ts";
import { readRegular } from "../paths.ts";
import { frozen } from "../planner.ts";
import { checkReporters, unique } from "./config.ts";
import { destinations, publishReports } from "./reporters.ts";
import { checkedResult, finish } from "./results.ts";
import type { Builtin, SuiteReport } from "./api.ts";

const ajv = new Ajv2020({ strict: true, strictRequired: false });
function schema(name: string) {
  return JSON.parse(
    readFileSync(
      new URL("../../../schema/" + name + ".schema.json", import.meta.url),
      "utf8",
    ),
  );
}
const planSchema = ajv.compile(schema("suite-plan"));
const gateSchema = ajv.compile(schema("suite").properties.gates.items);
function invalid(): never {
  throw Error("Invalid or inconsistent suite report");
}

/** Rebuild the public result from checked facts. No package names, source files or callbacks are loaded. */
export function verifyReport(value: unknown) {
  const r = value as SuiteReport;
  if (
    r?.version !== 1 ||
    r.format !== "basset-suite" ||
    typeof r.runId !== "string" ||
    !/^[a-f0-9-]{36}$/.test(r.runId) ||
    !planSchema(r.plan) ||
    !Array.isArray(r.tests) ||
    r.tests.length !== r.plan.tests.length ||
    !Array.isArray(r.gates)
  )
    invalid();
  const tests = r.tests.map(checkedResult);
  if (r.plan.projectReview && tests.length !== 1) invalid();
  if (
    r.plan.reviewSelection &&
    (!r.plan.projectReview ||
      !r.plan.warnings.includes("partial-project-review") ||
      tests.length !== 1 ||
      tests.some(
        (t) =>
          t.source !== "plan" &&
          t.status !== "blocked" &&
          !t.findings.some(
            (f) =>
              f.basis === "policy" &&
              f.status === "unknown" &&
              f.reason === "partial-project-review",
          ),
      ))
  )
    invalid();
  const groups = new Map<string, { first: string[]; rows: number }>();
  const identities = new Set<string>();
  for (const [i, t] of tests.entries()) {
    const p = r.plan.tests[i];
    if (
      t.id !== p.id ||
      t.profile !== p.profile ||
      t.module !== p.module ||
      t.attempt !== p.attempt ||
      t.variant !== p.variant ||
      t.source !== p.source ||
      (t.source !== "reused" && t.runId !== r.runId)
    )
      invalid();
    const key = [t.id, t.profile, t.attempt, t.variant].join("/");
    if (identities.has(key) || t.usage.sessions !== t.receipts.length)
      invalid();
    identities.add(key);
    // A project review selects one sealed milestone, even on a later
    // attempt. It has no comparison matrix or independently chosen order.
    if (r.plan.projectReview) {
      if (t.module !== "scenario" || !p.judge || p.coordinator) invalid();
      continue;
    }
    const keyGroup = [t.id, t.profile].join("/");
    const group = groups.get(keyGroup) ?? { first: [], rows: 0 };
    if (t.attempt === 1) {
      if (group.rows !== group.first.length) invalid();
      group.first.push(t.variant);
    } else {
      const width = group.first.length;
      if (
        !width ||
        Math.floor(group.rows / width) + 1 !== t.attempt ||
        t.variant !== group.first[(group.rows + t.attempt - 1) % width]
      )
        invalid();
    }
    group.rows++;
    groups.set(keyGroup, group);
  }
  for (const group of groups.values()) {
    if (group.rows % group.first.length) invalid();
  }
  const rules = r.gates.map(
    ({ decision, value, measured, reference, reason, ...g }) => {
      if (!gateSchema(g)) invalid();
      return g;
    },
  );
  unique(
    rules.map((g) => g.id),
    "gate",
  );
  const result = finish(r.runId, r.plan, tests, rules);
  if (!isDeepStrictEqual(result, r)) invalid();
  return frozen(result);
}
export async function replay(
  path: string,
  names?: string[],
  out = ".",
  gate = false,
  policy?: string,
) {
  const source = parseJson(await readRegular(path, "report"), "report").value;
  if ((source as SuiteReport)?.format !== "basset-suite") return false;
  if (policy) throw Error("Suite reports use their recorded gate policy");
  const report = verifyReport(source);
  const reporters = (names ?? ["console"]) as Builtin[];
  checkReporters(reporters);
  destinations(reporters, out, [], false);
  await publishReports(".", report, reporters, out);
  process.exitCode = gate ? report.exit : 0;
  return true;
}
