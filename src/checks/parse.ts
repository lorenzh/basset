import type { Activation, Assertion, CommandSpec, Project } from "./types.ts";
import { isSafe } from "../core/paths.ts";

export function requireCheck(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}

export function record(value: unknown, keys: string[]) {
  requireCheck(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => keys.includes(key)),
    "unexpected-check-field",
  );
  return value as Record<string, unknown>;
}

export function label(value: unknown): string {
  requireCheck(
    typeof value === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(value),
    "invalid-check-id",
  );
  return value;
}

export function pathName(path: unknown): string {
  requireCheck(
    typeof path === "string" &&
      path.length <= 1024 &&
      path.split("/").length <= 32 &&
      isSafe(path),
    "invalid-check-path",
  );
  return path;
}

export function strings(value: unknown, max = 64): string[] {
  requireCheck(
    Array.isArray(value) &&
      value.length &&
      value.length <= max &&
      value.every((v) => typeof v === "string") &&
      new Set(value).size === value.length,
    "invalid-check-list",
  );
  return value;
}

export function skillName(value: string) {
  requireCheck(
    value.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value),
    "invalid-skill-name",
  );
  return value;
}
export function parseActivation(value: unknown, folders: string[]): Activation {
  const x = record(value, ["load", "avoid"]);
  const names = new Set(
    folders.map((p) => skillName(pathName(p).split("/").at(-1)!)),
  );
  const load = x.load === undefined ? [] : strings(x.load);
  const avoid = x.avoid === undefined ? [] : strings(x.avoid);
  const all = [...load, ...avoid];
  requireCheck(
    names.size === folders.length &&
      all.length &&
      all.every((n) => names.has(n)) &&
      all.length === new Set(all).size,
    "invalid-activation-target",
  );
  return x;
}

export function parseCommand(value: unknown, assertion = false): CommandSpec {
  const x = record(value, [
    "argv",
    "timeoutSeconds",
    ...(assertion ? ["id", "type"] : []),
  ]);
  const a = x.argv;
  requireCheck(
    Array.isArray(a) &&
      a.length > 0 &&
      a.length <= 64 &&
      a.every(
        (arg) =>
          typeof arg === "string" && !arg.includes("\0") && arg.length <= 8192,
      ) &&
      [
        "node",
        "cat",
        "test",
        "grep",
        "true",
        "false",
        "wc",
        "ls",
        "mkdir",
        "cp",
        "mv",
        "rm",
        "touch",
        "printf",
        "sort",
        "diff",
        "head",
        "tail",
      ].includes(a[0]),
    "invalid-command",
  );
  // No shell, host path or inline source. Run existing project scripts or the built-in Node test runner.
  if (a[0] === "node") {
    const start = a[1] === "--test" || a[1] === "--check" ? 2 : 1;
    requireCheck(a[1] !== "--check" || a.length === 3, "invalid-node-command");
    requireCheck(
      a.length > start &&
        a.slice(start).every((arg) => !arg.startsWith("-") && pathName(arg)),
      "invalid-node-command",
    );
  }
  const time = x.timeoutSeconds;
  requireCheck(
    time === undefined ||
      (typeof time === "number" &&
        Number.isInteger(time) &&
        time >= 1 &&
        time <= 120),
    "invalid-command-timeout",
  );
  return value as CommandSpec;
}

export function parseProject(value: unknown): Project {
  const x = record(value, ["type", "path", "commit", "files", "setup"]);
  requireCheck(
    x.type === "empty" || x.type === "fixture" || x.type === "repo",
    "invalid-project",
  );
  if (x.type !== "empty") pathName(x.path);
  else requireCheck(!("path" in x), "unexpected-project-path");
  if (x.files !== undefined) {
    requireCheck(x.type === "repo", "unexpected-project-files");
    strings(x.files, 512).forEach(pathName);
  }
  if (x.type === "repo")
    requireCheck(
      typeof x.commit === "string" &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(x.commit),
      "invalid-repo-commit",
    );
  else requireCheck(!("commit" in x), "unexpected-project-commit");
  if (x.setup !== undefined) {
    requireCheck(
      Array.isArray(x.setup) && x.setup.length > 0 && x.setup.length <= 16,
      "invalid-setup",
    );
    x.setup.forEach((c) => parseCommand(c));
  }
  return value as Project;
}

export function parseAssertions(value: unknown): Assertion[] {
  requireCheck(
    Array.isArray(value) && value.length > 0 && value.length <= 64,
    "invalid-assertions",
  );
  const ids = new Set<string>();
  for (const entry of value) {
    const x = record(entry, [
      "id",
      "type",
      "path",
      "op",
      "value",
      "argv",
      "timeoutSeconds",
    ]);
    const id = label(x.id);
    requireCheck(!ids.has(id), "duplicate-assertion");
    ids.add(id);
    if (x.type === "command") {
      parseCommand(entry, true);
      continue;
    }
    requireCheck(
      x.type === "file" || x.type === "directory" || x.type === "answer",
      "invalid-assertion",
    );
    if (x.type !== "answer") pathName(x.path);
    else requireCheck(!("path" in x), "unexpected-answer-path");
    requireCheck(!("argv" in x || "timeoutSeconds" in x), "unexpected-command");
    if (
      x.type !== "directory" &&
      (x.op === "equals" || x.op === "contains" || x.op === "absent")
    ) {
      requireCheck(
        typeof x.value === "string" &&
          x.value.length <= 65536 &&
          ((x.op === "equals" && x.type === "file") ||
            x.value.trim().length > 0),
        "invalid-assertion-value",
      );
    } else {
      requireCheck(
        x.type !== "answer" &&
          !("value" in x) &&
          (x.op === "exists" ||
            x.op === "created" ||
            x.op === "missing" ||
            (x.type === "file" &&
              (x.op === "changed" || x.op === "unchanged"))),
        "invalid-assertion-operation",
      );
    }
  }
  return value;
}
