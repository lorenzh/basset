// Trusted coordinator for the repository's offline example suite.
// Keep workflow artifacts as data. Never load code or infer extra cells from them.
import { execFileSync, spawnSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { collect, jobGate } from "../dist/ci/collect.js";
import { checkDirectory } from "../dist/project-files.js";
import { loadSuite, loadResult } from "../dist/index.js";

const {
  BASSET_SOURCE: source,
  BASSET_REVISION: commit,
  BASSET_TRUST: trust,
  RUNNER_TEMP: temp,
  GITHUB_WORKSPACE: workspace,
  GITHUB_RUN_ID: runId,
  GITHUB_RUN_ATTEMPT: attemptText,
} = process.env;
const attempt = Number(attemptText);
const lanes = ["minimum", "node22", "node24", "node26", "stable"];
const profiles = ["astra", "opus"];
if (
  !["pr", "main"].includes(trust) ||
  !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(source ?? "") ||
  !/^[a-f0-9]{40}$/.test(commit ?? "") ||
  !temp ||
  !workspace ||
  !/^[1-9]\d*$/.test(runId ?? "") ||
  !Number.isSafeInteger(attempt) ||
  attempt < 1
)
  throw Error("Missing trusted workflow identity");
const workdir = () => mkdtempSync(join(checkDirectory(temp), "basset-matrix-"));
const cells = (lane) =>
  profiles.map((profile) => ({
    execution: "structure",
    id: lane + "-" + profile,
    platform: "linux-x64-" + lane,
    profile,
    trust,
  }));
const json = (path, data) =>
  writeFileSync(path, JSON.stringify(data), { flag: "wx", mode: 0o600 });

function preceding(lane, id) {
  const dir = checkDirectory(join(temp, "basset-prior"));
  if (!lstatSync(dir, { throwIfNoEntry: false })) return 0;
  let previous = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const prefix = "basset-" + runId + "-" + lane + "-";
    const job = Number(entry.name.slice(prefix.length));
    if (
      !entry.isDirectory() ||
      !entry.name.startsWith(prefix) ||
      !Number.isSafeInteger(job) ||
      job >= attempt ||
      job < 1
    )
      throw Error("Unexpected predecessor job");
    for (const file of readdirSync(join(dir, entry.name), {
      withFileTypes: true,
    })) {
      if (!file.name.startsWith(id + ".")) continue;
      const evidence = Number(file.name.slice(id.length + 1, -5));
      if (
        !file.isFile() ||
        file.name !== id + "." + evidence + ".json" ||
        !Number.isSafeInteger(evidence) ||
        evidence < 1 ||
        evidence > job
      )
        throw Error("Unexpected predecessor evidence");
      previous = Math.max(previous, evidence);
    }
  }
  return previous;
}

async function produce(lane) {
  if (
    !lanes.includes(lane) ||
    process.platform !== "linux" ||
    process.arch !== "x64"
  )
    throw Error("Unexpected matrix platform");
  const version = process.versions.node;
  if (
    (lane === "minimum" && version !== "22.11.0") ||
    (lane.startsWith("node") && !version.startsWith(lane.slice(4) + ".")) ||
    version.includes("-")
  )
    throw Error("Unexpected Node version: " + version);
  const root = checkDirectory(
    resolve(workspace, process.argv[4] ?? "candidate/examples/concept"),
  );
  const head = execFileSync(
    "git",
    ["-C", root, "-c", "core.fsmonitor=false", "rev-parse", "HEAD"],
    { encoding: "utf8" },
  ).trim();
  if (head !== commit)
    throw Error("Candidate checkout does not match the authorized SHA");
  const baseline = await loadSuite(resolve("examples/concept"));
  const mandatory = baseline.cases.filter(
    (c) => c.kind === "structure" && c.required !== false,
  );
  if (!mandatory.length)
    throw Error("No required structure case in trusted baseline");
  const candidate = await loadSuite(root);
  for (const test of mandatory) {
    const found = candidate.cases.find((c) => c.id === test.id);
    if (
      !found ||
      found.kind !== "structure" ||
      found.required === false ||
      found.skill !== test.skill ||
      !test.require.every((path) => found.require.includes(path))
    )
      throw Error("Missing or weakened required structure case: " + test.id);
  }
  const target = join(temp, "basset-cells");
  mkdirSync(target);
  const run = workdir();
  for (const cell of cells(lane)) {
    const out = join(run, cell.id);
    const args = [
      "dist/cli.js",
      "run",
      "--root",
      root,
      "--profile",
      cell.profile,
      "--reporter",
      "json",
      "--reporter",
      "junit",
      "--reporter",
      "html",
      "--out",
      out,
    ];
    if (trust === "pr") args.push("--full");
    else args.push("--changed-from", "HEAD^");
    const child = spawnSync(process.execPath, args, {
      env: { HOME: run, TMPDIR: run, PATH: process.env.PATH },
      stdio: ["ignore", "ignore", "inherit"],
      timeout: 60000,
    });
    if (child.error) throw child.error;
    const result = await loadResult(join(out, "result.json"));
    if (child.status !== result.exit || result.commit !== commit)
      throw Error("No usable cell result: " + cell.id);
    for (const test of mandatory)
      if (
        !result.rows.some(
          (row) =>
            row.id === test.id && row.kind === "structure" && row.required,
        )
      )
        throw Error("Required structure result missing: " + test.id);
    const prior = preceding(lane, cell.id);
    json(join(target, cell.id + "." + (prior + 1) + ".json"), {
      version: 1,
      source,
      commit,
      ...cell,
      attempt: prior + 1,
      ...(prior ? { replaces: prior } : {}),
      result,
    });
  }
}

async function aggregate() {
  const area = workdir();
  const expected = join(area, "expected.json");
  const directory = join(area, "results");
  mkdirSync(directory);
  json(expected, {
    version: 1,
    source,
    commit,
    cells: lanes.flatMap(cells).map((cell) => ({ ...cell, required: true })),
  });
  const incoming = checkDirectory(join(temp, "basset-incoming"));
  if (lstatSync(incoming, { throwIfNoEntry: false })) {
    for (const artifact of readdirSync(incoming, { withFileTypes: true })) {
      const prefix = "basset-" + runId + "-";
      const [lane, num, ...rest] = artifact.name
        .slice(prefix.length)
        .split("-");
      if (
        !artifact.isDirectory() ||
        !artifact.name.startsWith(prefix) ||
        !lanes.includes(lane) ||
        rest.length ||
        !/^[1-9]\d*$/.test(num) ||
        Number(num) > attempt
      )
        throw Error("Unexpected job artifact");
      const parent = join(incoming, artifact.name);
      const allowed = new Set(cells(lane).map((c) => c.id));
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        const [id, n, suffix, ...extra] = entry.name.split(".");
        if (
          !entry.isFile() ||
          !allowed.delete(id) ||
          !/^[1-9]\d*$/.test(n) ||
          Number(n) > Number(num) ||
          suffix !== "json" ||
          extra.length
        )
          throw Error("Wrong job-to-cell assignment");
        const file = join(parent, entry.name);
        if (lstatSync(file).size > 4 * 1024 * 1024)
          throw Error("Oversized cell");
        // Preserve the original envelope. collect verifies its declared provenance.
        copyFileSync(
          file,
          join(directory, entry.name),
          constants.COPYFILE_EXCL,
        );
      }
    }
  }
  const decision = await collect(expected, directory);
  // An old green upload cannot compensate for a failed or cancelled new job.
  if (process.env.BASSET_CHECKS_RESULT !== "success") {
    console.error("One or more matrix jobs did not succeed");
  }
  decision.exit = jobGate(decision.exit, process.env.BASSET_CHECKS_RESULT);
  console.log(JSON.stringify(decision));
  process.exitCode = decision.exit;
}

async function main() {
  const [mode, lane] = process.argv.slice(2);
  if (mode === "produce") await produce(lane);
  else if (mode === "collect") await aggregate();
  else throw Error("Use produce LANE or collect");
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
