// Trusted coordinator for the repository's offline example suite.
// Keep workflow artifacts as data. Never load code or infer extra cells from them.
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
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
  String(attempt) !== attemptText ||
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

const artifactName = (lane, job) => ["basset", runId, lane, job].join("-");

// The pinned download action extracts a single match straight into its target
// and adds one folder per artifact from two matches on. Each upload carries its
// own name as a folder, so the number of matches determines the exact layout.
function downloaded(folder, allowedLanes, newestJob) {
  const root = checkDirectory(join(temp, folder));
  if (!lstatSync(root, { throwIfNoEntry: false })) return [];
  const artifacts = readdirSync(root, { withFileTypes: true });
  const found = [];
  for (const artifact of artifacts) {
    const [, , lane, jobText] = artifact.name.split("-");
    const job = Number(jobText);
    if (
      !artifact.isDirectory() ||
      !allowedLanes.includes(lane) ||
      !Number.isSafeInteger(job) ||
      job < 1 ||
      job > newestJob ||
      artifact.name !== artifactName(lane, job)
    )
      throw Error("Unexpected job artifact");
    let parent = join(root, artifact.name);
    if (artifacts.length > 1) {
      const inner = readdirSync(parent, { withFileTypes: true });
      if (
        inner.length !== 1 ||
        !inner[0].isDirectory() ||
        inner[0].name !== artifact.name
      )
        throw Error("Unexpected job artifact");
      parent = join(parent, artifact.name);
    }
    const names = readdirSync(parent);
    if (!names.length) throw Error("Unexpected job artifact");
    const allowed = new Set(cells(lane).map((cell) => cell.id));
    for (const name of names) {
      const [id, evidenceText] = name.split(".");
      const evidence = Number(evidenceText);
      const path = join(parent, name);
      const info = lstatSync(path);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        !allowed.delete(id) ||
        !Number.isSafeInteger(evidence) ||
        evidence < 1 ||
        evidence > job ||
        name !== id + "." + evidence + ".json"
      )
        throw Error("Wrong job-to-cell assignment");
      if (info.size > 4 * 1024 * 1024) throw Error("Oversized cell");
      found.push({ id, evidence, name, path });
    }
  }
  return found;
}

function preceding(lane) {
  const prior = new Map();
  for (const { id, evidence } of downloaded("basset-prior", [lane], attempt - 1))
    prior.set(id, Math.max(prior.get(id) ?? 0, evidence));
  return prior;
}

// TEMPORARY: remove in integration/v1-english. Accepts one approved tree only.
const ENGLISH_CONCEPT_SHA256 = "4d8216108d7ce71d7e9a4f8d947793599d4c62032d447151a39e17327d98fdca";
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function conceptDigest(root) {
  const lines = new Map();
  const visit = (directory, prefix) => {
    const names = readdirSync(directory);
    if (!names.length)
      throw Error("Empty directory in English concept tree: " + prefix);
    for (const name of names) {
      const path = join(directory, name);
      const file = prefix + name;
      const info = lstatSync(path);
      if (!/^[A-Za-z0-9._-]+$/.test(name))
        throw Error("Unsafe name in English concept tree");
      if (info.isDirectory()) visit(path, file + "/");
      else if (info.isFile() && info.nlink === 1 && !(info.mode & 0o111) && info.size < 1024 * 1024)
        lines.set(file, sha256(readFileSync(path)));
      else throw Error("Unsupported entry in English concept tree: " + file);
    }
  };
  visit(root, "examples/concept/");
  if (lines.size !== 15) throw Error("Unexpected English example count");
  const manifest = [...lines.keys()].sort().map((name) => `${lines.get(name)}  ${name}\n`);
  return sha256(manifest.join(""));
}

function englishMandatory(root, mandatory) {
  const { env } = process;
  if (
    trust !== "pr" ||
    source !== "lorenzh/basset" ||
    env.GITHUB_REPOSITORY !== "lorenzh/basset" ||
    env.GITHUB_EVENT_NAME !== "pull_request" ||
    env.GITHUB_BASE_REF !== "main" ||
    env.GITHUB_HEAD_REF !== "integration/v1-english"
  )
    return mandatory;

  const [test] = mandatory;
  const german = "skills/rueckgabezettel";
  if (
    mandatory.length !== 1 ||
    test.id !== "dateien" ||
    test.skill !== german ||
    JSON.stringify(test.dependsOn) !== JSON.stringify([german + "/references/fachplan.md"]) ||
    JSON.stringify(test.require) !==
      JSON.stringify([
        german + "/SKILL.md",
        german + "/references/fachplan.md",
      ])
  )
    throw Error("Unexpected trusted baseline for English migration");

  if (
    realpathSync(root) !==
    join(realpathSync(workspace), "candidate", "examples", "concept")
  )
    throw Error("Unexpected English concept location");
  if (conceptDigest(root) !== ENGLISH_CONCEPT_SHA256)
    throw Error("English concept tree does not match the approved digest");

  const english = "skills/return-slip";
  return [
    {
      id: "files",
      skill: english,
      require: [english + "/SKILL.md", english + "/references/bin-codes.md"],
    },
  ];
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
  const required = baseline.cases.filter(
    (c) => c.kind === "structure" && c.required !== false,
  );
  if (!required.length)
    throw Error("No required structure case in trusted baseline");
  const mandatory = englishMandatory(root, required);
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
  const previous = preceding(lane);
  const upload = join(temp, "basset-cells");
  const target = join(upload, artifactName(lane, attempt));
  mkdirSync(upload);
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
    const prior = previous.get(cell.id) ?? 0;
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
  for (const cell of downloaded("basset-incoming", lanes, attempt)) {
    // Preserve the original envelope. collect verifies its declared provenance.
    copyFileSync(
      cell.path,
      join(directory, cell.name),
      constants.COPYFILE_EXCL,
    );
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
