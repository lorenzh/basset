import { lstat, mkdtemp, opendir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fail, readRegular } from "../core/paths.ts";
import { issue, parseJson, type Source } from "../core/validate.ts";
import {
  gate,
  combineExit,
  loadResult,
  matrixGate,
  type CellResult,
  type ExitCode,
  type MatrixCell,
  type Result,
  type ResultRow,
} from "../index.ts";

const MAX_FILES = 1024;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_DEPTH = 8;
const MAX_FIELD_NAME = 64;
const MAX_VALUES = 150_000;

const TRUST = ["pr", "approved", "main", "scheduled"] as const;
const SLUG = /^(?=.{1,64}$)[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9._-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** The attempt is the last numeric segment, so dots inside an ID stay unambiguous. */
const ARTIFACT = /^(.+)\.([1-9]\d*)\.json$/;
const INPUT = "artifact directory";

interface Cell extends MatrixCell {
  execution: "structure" | "live";
  trust: (typeof TRUST)[number];
  platform: string;
  profile: string;
}

interface Expected {
  source: string;
  commit: string;
  cells: Map<string, Cell>;
}

interface Artifact {
  file: string;
  label: string;
  cell: Cell;
  attempt: number;
}

/** Returns the size of a regular file and refuses symbolic links, hard links and oversized files. */
async function measure(file: string, label: string): Promise<number> {
  const stat = await lstat(file).catch(() => undefined);
  if (!stat?.isFile() || stat.nlink > 1)
    throw fail(label, "must be a regular file without links");
  if (stat.size > MAX_FILE_BYTES)
    throw fail(label, `exceeds ${MAX_FILE_BYTES} bytes`);
  return stat.size;
}

/**
 * The shared parser stores a pointer per value and the result schema compares rows pairwise. File size alone
 * bounds neither, so nesting, field names and the number of values are limited before parsing.
 */
function isBounded(bytes: Uint8Array): boolean {
  let depth = 0;
  let values = 0;
  let stringLength = 0;
  for (let at = 0; at < bytes.length; at += 1) {
    switch (String.fromCharCode(bytes[at])) {
      case '"': {
        const start = at;
        for (at += 1; at < bytes.length && bytes[at] !== 0x22; at += 1) {
          if (bytes[at] === 0x5c) at += 1;
        }
        stringLength = at - start;
        break;
      }
      case ":":
        if (stringLength > MAX_FIELD_NAME) return false;
        break;
      case ",":
        if (++values > MAX_VALUES) return false;
        break;
      case "{":
      case "[":
        if (++depth > MAX_DEPTH) return false;
        break;
      case "}":
      case "]":
        depth -= 1;
        break;
    }
  }
  return true;
}

async function parse(file: string, label: string): Promise<Source> {
  const bytes = await readRegular(file, label);
  if (!isBounded(bytes))
    throw fail(label, "exceeds the limits for nesting, field names or values");
  return parseJson(bytes, label);
}

/** Requires an object with exactly the given fields. Unknown names are free text and stay out of the message. */
function fields(
  source: Source,
  pointer: string,
  value: unknown,
  required: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw issue(source, pointer, "must be an object");
  const absent = required.find((name) => !Object.hasOwn(value, name));
  if (absent) throw issue(source, pointer, `missing field · ${absent}`);
  if (
    Object.keys(value).some(
      (name) => !required.includes(name) && !optional.includes(name),
    )
  )
    throw issue(source, pointer, "unknown field");
  return value as Record<string, unknown>;
}

function text(
  source: Source,
  pointer: string,
  value: unknown,
  pattern: RegExp,
): string {
  if (typeof value !== "string" || !pattern.test(value))
    throw issue(source, pointer, "value not allowed");
  return value;
}

async function loadExpected(path: string): Promise<Expected> {
  const file = resolve(path);
  const label = basename(file);
  await measure(file, label);
  const source = await parse(file, label);
  const top = fields(source, "", source.value, [
    "version",
    "source",
    "commit",
    "cells",
  ]);
  if (top.version !== 1) throw issue(source, "/version", "value not allowed");
  if (!Array.isArray(top.cells) || !top.cells.length)
    throw issue(source, "/cells", "must list at least one cell");

  const cells = new Map<string, Cell>();
  const combinations = new Set<string>();
  for (const [index, value] of top.cells.entries()) {
    const at = `/cells/${index}`;
    const entry = fields(source, at, value, [
      "id",
      "trust",
      "platform",
      "profile",
      "required",
      "execution",
    ]);
    const trust = TRUST.find((level) => level === entry.trust);
    if (!trust) throw issue(source, `${at}/trust`, "value not allowed");
    if (typeof entry.required !== "boolean")
      throw issue(source, `${at}/required`, "must be a boolean");
    const execution = entry.execution;
    if (
      (execution !== "structure" && execution !== "live") ||
      (trust === "pr" && execution !== "structure")
    )
      throw issue(source, at + "/execution", "invalid mode for trust level");
    const cell: Cell = {
      execution,
      id: text(source, `${at}/id`, entry.id, SLUG),
      trust,
      platform: text(source, `${at}/platform`, entry.platform, SLUG),
      profile: text(source, `${at}/profile`, entry.profile, SLUG),
      required: entry.required,
    };
    const combination = JSON.stringify([
      cell.trust,
      cell.platform,
      cell.profile,
      cell.execution,
    ]);
    if (cells.has(cell.id))
      throw issue(source, `${at}/id`, "duplicate cell ID");
    if (combinations.has(combination))
      throw issue(
        source,
        at,
        "duplicate combination of trust, platform and profile",
      );
    cells.set(cell.id, cell);
    combinations.add(combination);
  }
  return {
    source: text(source, "/source", top.source, REPOSITORY),
    commit: text(source, "/commit", top.commit, COMMIT),
    cells,
  };
}

/** Checks every directory entry before any content is parsed. Earlier attempts come first. */
async function listArtifacts(
  directory: string,
  cells: Map<string, Cell>,
): Promise<Artifact[]> {
  const root = resolve(directory);
  const names: string[] = [];
  try {
    if (!(await lstat(root)).isDirectory()) throw new Error();
    for await (const { name } of await opendir(root)) {
      if (names.push(name) > MAX_FILES) break;
    }
  } catch {
    throw fail(INPUT, "missing, unreadable or not a directory");
  }
  if (names.length > MAX_FILES)
    throw fail(INPUT, `contains more than ${MAX_FILES} entries`);

  const artifacts: Artifact[] = [];
  let total = 0;
  for (const name of names.sort()) {
    const match = ARTIFACT.exec(name);
    const cell = match && cells.get(match[1]);
    const attempt = Number(match?.[2]);
    // A foreign name is untrusted text and could carry control characters into a CI log.
    if (!cell || !Number.isSafeInteger(attempt))
      throw fail(INPUT, "contains an entry that belongs to no expected cell");
    const file = join(root, name);
    total += await measure(file, name);
    if (total > MAX_TOTAL_BYTES)
      throw fail(INPUT, `exceeds ${MAX_TOTAL_BYTES} bytes in total`);
    artifacts.push({ file, label: name, cell, attempt });
  }
  return artifacts.sort((a, b) => a.attempt - b.attempt);
}

/** loadResult owns the schema and link checks but only reads files. It gets a private copy outside the input. */
async function checkedResult(
  value: unknown,
  label: string,
  scratch: string,
): Promise<Result> {
  const file = join(scratch, "result");
  await writeFile(file, JSON.stringify(value), { mode: 0o600 }).catch(() => {
    throw fail(label, "could not be copied for validation");
  });
  try {
    return await loadResult(file);
  } catch (error) {
    throw fail(label, (error as Error).message);
  }
}

/** The only rows a run without live execution produces: structure findings and unstarted cases. */
function isOffline(row: ResultRow): boolean {
  if (
    row.profile !== null ||
    row.turn !== null ||
    row.tokens !== null ||
    row.supersededBy !== null
  )
    return false;
  return row.kind === "structure"
    ? row.source === "fresh" &&
        row.basis === "structure" &&
        (row.status === "pass" || row.status === "fail")
    : row.source === "plan" &&
        row.basis === "policy" &&
        row.status === "skipped" &&
        !row.evidence.length;
}

async function loadArtifact(
  { file, label, cell, attempt }: Artifact,
  previous: number | undefined,
  expected: Expected,
  scratch: string,
): Promise<Result> {
  const source = await parse(file, label);
  const binding: Record<string, unknown> = {
    version: 1,
    source: expected.source,
    commit: expected.commit,
    id: cell.id,
    trust: cell.trust,
    execution: cell.execution,
    platform: cell.platform,
    profile: cell.profile,
    attempt,
  };
  const envelope = fields(
    source,
    "",
    source.value,
    [...Object.keys(binding), "result"],
    ["replaces"],
  );
  for (const [name, value] of Object.entries(binding)) {
    if (envelope[name] !== value)
      throw issue(source, `/${name}`, "does not match the expected cell");
  }
  // Require an explicit sequence even when artifacts arrive in a different order.
  if (
    envelope.replaces !== previous ||
    (previous === undefined && attempt !== 1)
  )
    throw issue(
      source,
      "/replaces",
      "must name the preceding attempt, which must be present",
    );

  const result = await checkedResult(envelope.result, label, scratch);
  if (result.commit !== expected.commit)
    throw issue(source, "/result/commit", "does not match the expected commit");
  // loadResult already ties every row to a listed profile, so a single match excludes foreign rows.
  if (result.profiles.length !== 1 || result.profiles[0].id !== cell.profile)
    throw issue(
      source,
      "/result/profiles",
      "must list exactly the profile of this cell",
    );
  if (!result.rows.length)
    throw issue(source, "/result/rows", "must contain at least one finding");
  if (result.exit !== gate(result.rows))
    throw issue(source, "/result/exit", "contradicts the findings");
  verifyEvidence(result, cell.execution, cell.profile);
  return result;
}

/** Additional guarantees needed before an offline or live cell can satisfy a gate. */
export function verifyEvidence(
  result: Result,
  execution: Cell["execution"],
  profile: string,
) {
  if (
    result.rows.some(
      (row) => row.source === "fresh" && row.origin.runId !== result.runId,
    )
  )
    throw Error("Fresh evidence belongs to a different run");
  if (
    execution === "live" &&
    !result.rows.some(
      (row) =>
        row.kind !== "structure" &&
        row.required &&
        row.source !== "plan" &&
        row.profile === profile &&
        (result.exit !== 0 ||
          (row.status === "pass" &&
            row.evidence.length > 0 &&
            row.turn !== null)),
    )
  )
    throw Error("Live cell lacks a required execution result");
  if (execution === "structure") {
    if (!result.rows.some((row) => row.kind === "structure" && row.required))
      throw Error("Missing required structure check");
    const live = result.rows.findIndex((row) => !isOffline(row));
    if (live !== -1)
      throw Error("Only offline findings are allowed in structure cells");
  }
}

/**
 * Combines the recorded results of one CI matrix. Any structural defect throws before the gate is computed.
 *
 * The caller must establish where each artifact came from. The fields inside an artifact are compared with the
 * coordinator's list, but they are claims of the uploading job and prove no origin.
 *
 * `missing` lists required cells without an artifact. `received` counts all accepted artifacts, including
 * replaced attempts.
 */
export async function collect(
  expectedPath: string,
  directory: string,
): Promise<{ exit: ExitCode; missing: string[]; received: number }> {
  const expected = await loadExpected(expectedPath);
  const artifacts = await listArtifacts(directory, expected.cells);
  const received: Attempt[] = [];
  const latest = new Map<string, number>();
  const runs = new Set<string>();

  const scratch = await mkdtemp(join(tmpdir(), "basset-ci-")).catch(() => {
    throw fail("temporary directory", "could not be created");
  });
  try {
    for (const artifact of artifacts) {
      const { cell, attempt, label } = artifact;
      const replaces = latest.get(cell.id);
      const { runId, exit, rows } = await loadArtifact(
        artifact,
        replaces,
        expected,
        scratch,
      );
      // Every run has its own ID. A copy under another cell or attempt is no additional evidence.
      if (runs.has(runId))
        throw fail(label, "repeats the run of another artifact");
      runs.add(runId);
      latest.set(cell.id, attempt);
      received.push({ id: cell.id, attempt, replaces, exit, rows });
    }
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }

  const cells = [...expected.cells.values()];
  return {
    exit: attemptGate(cells, received),
    missing: cells
      .filter(({ id, required }) => required && !latest.has(id))
      .map(({ id }) => id),
    received: received.length,
  };
}

export * from "./protected.ts";
export * from "./baseline.ts";

/** A failed request to produce new data takes precedence over an old green upload. */
export function jobGate(
  collected: ExitCode,
  job: string | undefined,
): ExitCode {
  return job === "success" ? collected : 2;
}

type Attempt = CellResult & { rows: ResultRow[] };
/** A retry only resolves an interruption. Preserve lower-priority defects hidden behind exit 2. */
export function attemptGate(
  cells: MatrixCell[],
  received: Attempt[],
): ExitCode {
  let decision = matrixGate(cells, received);
  const required = new Set(
    cells.filter((cell) => cell.required).map((cell) => cell.id),
  );
  for (const { id, exit, rows } of received) {
    if (exit === 2 && required.has(id))
      decision = combineExit(
        decision,
        gate(
          rows.filter(
            (row) => row.status !== "blocked" || row.basis === "policy",
          ),
        ),
      );
  }
  return decision;
}
