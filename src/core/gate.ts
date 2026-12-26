import type { ExitCode, ResultRow } from "./types.ts";

const priority: ExitCode[] = [2, 4, 1, 3, 0];
export function combineExit(...codes: ExitCode[]): ExitCode {
  return priority.find((c) => codes.includes(c)) ?? 0;
}

function identity(row: ResultRow) {
  return JSON.stringify([row.id, row.kind, row.profile, row.check, row.turn]);
}

export function supersession(rows: readonly ResultRow[]) {
  const identity = (r: ResultRow, n: number) => JSON.stringify([r.id, r.kind, r.profile, n]);
  const attempts = new Set(
    rows.filter((r) => r.supersededBy === null && r.status !== "skipped").map((r) => identity(r, r.attempt)),
  );
  // Evaluate the last retry first, then link earlier interruptions to it.
  for (const row of [...rows].sort((a, b) => b.attempt - a.attempt)) {
    if (
      row.status === "blocked" &&
      row.basis !== "policy" &&
      row.supersededBy !== null &&
      row.supersededBy > row.attempt &&
      attempts.has(identity(row, row.supersededBy))
    )
      attempts.add(identity(row, row.attempt));
  }
  return (r: ResultRow) =>
    r.status === "blocked" &&
    r.basis !== "policy" &&
    r.supersededBy !== null &&
    r.supersededBy > r.attempt &&
    attempts.has(identity(r, r.supersededBy));
}

/** A retry resolves a technical interruption only when that replacement exists. */
export function gate(rows: ResultRow[]): ExitCode {
  const groups = new Map<string, ResultRow[]>();
  const replaced = supersession(rows);
  for (const row of rows) {
    if (!row.required) continue;
    if (replaced(row)) continue;
    const key = identity(row);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  let code: ExitCode = 0;
  for (const group of groups.values()) {
    const states = new Set(group.map((row) => row.status));
    if (group.some((r) => r.status === "blocked" && r.basis !== "policy")) return 2;
    if (states.has("blocked")) code = combineExit(code, 4);
    else if (group.some((r) => r.status === "fail" && r.basis === "policy")) code = combineExit(code, 1);
    else if (states.has("unclear") || states.has("skipped") || states.size > 1) code = combineExit(code, 3);
    else if (states.has("fail")) code = combineExit(code, 1);
  }
  return code;
}

export interface MatrixCell {
  id: string;
  required: boolean;
}
export interface CellResult {
  id: string;
  attempt: number;
  replaces?: number;
  exit: ExitCode;
}

/** The trusted caller owns cell IDs, commit and platform verification. */
export function matrixGate(expected: MatrixCell[], received: CellResult[]): ExitCode {
  const ids = new Set(expected.map((c) => c.id));
  if (
    !ids.size ||
    ids.size !== expected.length ||
    expected.some(
      (cell) => typeof cell.id !== "string" || !cell.id.trim() || typeof cell.required !== "boolean",
    )
  )
    return 2;
  const latest = new Map<string, number>();
  const retained = new Map<string, ExitCode>();
  let code: ExitCode = 0;
  for (const row of [...received].sort((a, b) => a.attempt - b.attempt)) {
    if (
      !ids.has(row.id) ||
      !Number.isSafeInteger(row.attempt) ||
      row.attempt !== (latest.get(row.id) ?? 0) + 1 ||
      !priority.includes(row.exit) ||
      row.replaces !== latest.get(row.id) ||
      (row.replaces !== undefined && row.replaces >= row.attempt)
    )
      return 2;
    latest.set(row.id, row.attempt);
    // Only a technical interruption can be resolved by a subsequent attempt.
    if (row.exit !== 2) retained.set(row.id, combineExit(retained.get(row.id) ?? 0, row.exit));
  }
  for (const entry of expected)
    if (entry.required) {
      const row = received.find((r) => r.id === entry.id && r.attempt === latest.get(r.id));
      code = combineExit(code, row?.exit ?? 3, retained.get(entry.id) ?? 0);
    }
  return code;
}
