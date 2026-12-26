import { lstatSync } from "node:fs";
import { dirname } from "node:path";
import { gate } from "../core/gate.ts";
import { context, reuseRows } from "../core/planner.ts";
import { snapshot } from "../core/run.ts";
import type { Plan, Result, Snapshot } from "../core/types.ts";
import { checkResult, conform } from "../core/validate.ts";
import {
  checkDirectory,
  readDocument,
  saveDocument,
} from "../project-files.ts";

const SOURCE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9._-]{1,100}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;

/**
 * Save evidence from a successful run after the coordinator checked the source,
 * immutable checkout, job provenance, required exports and aggregate gate.
 * Store the returned digest and commit in a separate trusted channel.
 * A successful plan or partial run cannot be promoted to a full baseline.
 */
export function saveBaseline(
  file: string,
  source: string,
  job: Plan,
  result: Result,
): string {
  const cache = snapshot(job, result);
  if (
    !SOURCE.test(source) ||
    !COMMIT.test(job.commit) ||
    result.commit !== job.commit ||
    gate(result.rows) !== 0
  )
    throw Error("Unbound or unsuccessful baseline");
  const { suite, selections } = context(job);
  let live = false;
  for (const [id, test] of selections) {
    if (test.required === false || test.kind === "effectiveness") continue;
    if (test.kind === "structure") {
      if (
        !result.rows.some(
          (r) =>
            r.id === id &&
            r.kind === "structure" &&
            r.required &&
            r.status === "pass" &&
            r.origin.runId === result.runId,
        )
      )
        throw Error("Missing required structure result");
    } else {
      live = true;
      if (
        !Object.hasOwn(cache.fingerprints, id) ||
        !reuseRows(cache, test, job.profiles, suite.config.maxAgeDays)
      )
        throw Error("Missing reusable evidence for a required case");
    }
  }
  if (!live) throw Error("No required live case");
  return saveDocument(file, { version: 1, source, commit: job.commit, cache });
}

export interface BaselineIdentity {
  /** Repository verified by the coordinator, never taken from the downloaded document. */
  source: string;
  /** Approved revision of the previous run. */
  commit: string;
  /** SHA-256 from the independent publication record. */
  sha256: string;
}

/**
 * Load an immutable artifact only after the caller has authenticated its job and pinned this identity.
 * Pass the result to plan() as cache, with the original runtime identifiers. plan() rechecks all current
 * fingerprints, profiles, requirements, dependencies, age and row coverage before reuse.
 */
export function restoreBaseline(
  file: string,
  expected: BaselineIdentity,
): Snapshot {
  if (
    !SOURCE.test(expected.source) ||
    !COMMIT.test(expected.commit) ||
    !DIGEST.test(expected.sha256)
  )
    throw Error("Invalid baseline identity");
  checkDirectory(dirname(file));
  const fileStat = lstatSync(file);
  if (!fileStat.isFile() || fileStat.nlink !== 1)
    throw Error("Linked baseline");
  const record = readDocument(file, expected.sha256) as {
    version: number;
    source: string;
    commit: string;
    cache: Snapshot;
  };
  const cache = record?.cache;
  if (
    record?.version !== 1 ||
    record.source !== expected.source ||
    record.commit !== expected.commit ||
    cache?.version !== 1 ||
    !cache.fingerprints ||
    !cache.dependencies ||
    cache.result?.commit !== expected.commit
  )
    throw Error("Unexpected baseline source or commit");
  const evidence = {
    label: "baseline",
    lines: new Map<string, number>(),
    value: cache.result,
  };
  checkResult(conform<Result>("result", evidence), evidence);
  if (
    cache.result.exit !== 0 ||
    gate(cache.result.rows) !== 0 ||
    !cache.result.rows.some(
      (row) =>
        row.kind !== "structure" &&
        row.required &&
        row.status === "pass" &&
        row.profile &&
        row.source !== "plan" &&
        row.evidence.length,
    )
  )
    throw Error("Baseline has no successful live evidence");
  return cache;
}
