import { createHash } from "node:crypto";
import { lstatSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Format, Policy, Snapshot } from "./index.ts";

const assets = fileURLToPath(new URL("../examples/concept/", import.meta.url));
// Ship only the starter project, never the pilot results or invalid cases.
const starter = [
  "basset.json",
  "skills/return-slip/SKILL.md",
  "skills/return-slip/references/bin-codes.md",
  "tests/selection.json",
  "tests/files.json",
  "tests/deadline.json",
  "tests/correction.json",
  "tests/benefit.json",
  "tests/door.json",
];

export function checkDirectory(path: string) {
  const full = resolve(path);
  let current = parse(full).root;
  for (const part of relative(current, full).split(sep)) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory())
      throw Error("Expected a directory without links: " + current);
  }
  return full;
}

const suiteFiles = [
  "basset.json", "with-reporter.json", "tests/document.json",
  "tests/routing.json", "tests/note.json", "tests/correction.json",
  "skills/handoff-note/SKILL.md", "previous/handoff-note/SKILL.md",
  "skills/date-check/SKILL.md", "reporter/index.js", "reporter/package.json",
];
export function initProject(root: string, suite = false) {
  const directory = suite ? fileURLToPath(new URL("../examples/suite/", import.meta.url)) : assets;
  const missing = [];
  for (const name of suite ? suiteFiles : starter) {
    const path = resolve(root, name);
    checkDirectory(dirname(path));
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw Error("Unsafe project file: " + name);
    if (!stat)
      missing.push({ name, path, body: readFileSync(join(directory, name)) });
  }
  for (const { path, body } of missing) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, body, { flag: "wx", mode: 0o600 });
  }
  return missing.map((file) => file.name);
}

export function readDocument(path: string, digest?: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024)
    throw Error("Expected a bounded JSON file");
  const data = readFileSync(path);
  if (
    digest !== undefined &&
    createHash("sha256").update(data).digest("hex") !== digest
  )
    throw Error("Snapshot SHA-256 mismatch");
  try {
    return JSON.parse(data.toString("utf8")) as unknown;
  } catch {
    throw Error("Invalid JSON in " + path);
  }
}

export function saveDocument(path: string, value: unknown) {
  const folder = checkDirectory(dirname(path));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const data = JSON.stringify(value, null, 2) + "\n";
  writeFileSync(path, data, { flag: "wx", mode: 0o600 });
  return createHash("sha256").update(data).digest("hex");
}

export function formats(names?: string[]): Format[] | undefined {
  if (names === undefined) return;
  if (
    !Array.isArray(names) ||
    names.some(
      (f) => !["json", "html", "ndjson", "junit", "console"].includes(f),
    )
  )
    throw Error("Choose a reporter: console, json, html, ndjson or junit");
  return [...new Set(names)] as Format[];
}

export function readPolicy(file?: string): Policy {
  if (file === undefined) return {};
  const data = readDocument(file);
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("Expected an object policy");
  const policy: Policy = {};
  for (const [key, value] of Object.entries(data)) {
    switch (key) {
      case "allowLive":
        if (typeof value !== "boolean")
          throw Error("Expected boolean allowLive");
        policy.allowLive = value;
        break;
      case "requiredReporters":
        policy.requiredReporters = formats(value);
        break;
      case "maxSessions":
      case "maxTokens":
      case "maxSecondsPerSession":
        if (!Number.isSafeInteger(value) || value < 1)
          throw Error("Invalid policy limit: " + key);
        policy[key] = value;
        break;
      default:
        throw Error("Unknown policy field: " + key);
    }
  }
  return policy;
}

export function readSnapshot(file?: string, digest?: string) {
  if (file === undefined && digest === undefined) return;
  if (!file || !digest || !/^[0-9a-f]{64}$/.test(digest))
    throw Error("A trusted --snapshot and --snapshot-sha256 are both required");
  return readDocument(file, digest) as Snapshot;
}

/** Never spend for a live run with an already occupied output. Exclusive writes still settle races. */
export function preflightOutputs(
  out: string | undefined,
  reporters: Format[],
  extras: (string | undefined)[],
  defaultFolder: string,
) {
  const folder = checkDirectory(out ?? defaultFolder);
  const file = {
    json: "result.json",
    html: "report.html",
    ndjson: "events.ndjson",
    junit: "junit.xml",
  };
  const targets = extras.filter((path): path is string => !!path);
  for (const name of reporters)
    if (out && name !== "console") targets.push(join(out, file[name]));
  const seen = new Set<string>();
  for (const target of targets) {
    const path = resolve(target);
    checkDirectory(dirname(path));
    if (folder === path || folder.startsWith(path + sep))
      throw Error("A file cannot also be an output directory");
    if (seen.has(path) || lstatSync(path, { throwIfNoEntry: false }))
      throw Error(
        "Output already occupied or requested more than once: " + path,
      );
    seen.add(path);
  }
  for (const path of seen)
    for (const other of seen)
      if (other.startsWith(path + sep))
        throw Error("A file cannot also be an output directory");
}
