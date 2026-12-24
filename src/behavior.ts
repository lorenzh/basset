import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Finding } from "./assertions.ts";
import { snapshot } from "./workspace.ts";

export type Behavior = {
  check: string;
  baseline?: string;
  mutations: { id: string; target: string; code: string }[];
};

export function readBehavior(
  raw: unknown,
  files: Record<string, string>,
  read: (path: string) => string,
): Behavior | undefined {
  if (raw === undefined) return;
  function invalid(): never {
    throw Error("Invalid behavior check or mutation");
  }
  if (
    ["probe.mjs", "baseline.mjs", "original.mjs"].some((n) =>
      Object.hasOwn(files, n),
    )
  )
    invalid();
  function fields(x: unknown, allowed: string[]): Record<string, unknown> {
    if (
      !x ||
      typeof x !== "object" ||
      Array.isArray(x) ||
      Object.keys(x).some((k) => !allowed.includes(k))
    )
      invalid();
    return x as Record<string, unknown>;
  }
  function source(path: unknown) {
    if (
      typeof path !== "string" ||
      !/^checks\/(?:[\w-]+\/)*[\w.-]+\.mjs$/.test(path)
    )
      invalid();
    const text = read(path);
    if (!text.trim() || text.length > 128000) invalid();
    return text;
  }
  function input(name: unknown) {
    if (
      typeof name !== "string" ||
      !/^[-\w.]+\.mjs$/.test(name) ||
      !Object.hasOwn(files, name)
    )
      invalid();
    return name;
  }
  const b = fields(raw, ["check", "baseline", "mutations"]);
  const mutations = b.mutations === undefined ? [] : b.mutations;
  if (!Array.isArray(mutations) || mutations.length > 8) invalid();
  const ids = new Set<string>();
  return {
    check: source(b.check),
    baseline: b.baseline === undefined ? undefined : files[input(b.baseline)],
    mutations: mutations.map((m) => {
      const { id, target, replacement } = fields(m, [
        "id",
        "target",
        "replacement",
      ]);
      if (
        typeof id !== "string" ||
        !/^[-a-z0-9_]{1,40}$/.test(id) ||
        ids.has(id)
      )
        invalid();
      ids.add(id);
      return { id, target: input(target), code: source(replacement) };
    }),
  };
}

type Result = "pass" | "assertion" | "unknown";
// Never run the agent's output in the host process. No inherited home, login,
// repository mount, network or writable project files in the check sandbox.
function execute(files: Record<string, string>, tests = false): Result {
  const dir = mkdtempSync(join(tmpdir(), "basset-check-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      if (!/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/.test(name)) return "unknown";
      const file = join(dir, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text, { flag: "wx" });
    }
    const args = tests
      ? ["--test", "--test-reporter=tap"]
      : [
          "--input-type=module",
          "-e",
          'try { await import("./probe.mjs"); console.log("BASSET_CHECK_COMPLETE") } catch (e) { process.exitCode = e?.code === "ERR_ASSERTION" ? 42 : 1 }',
        ];
    const r = spawnSync(
      "/usr/bin/bwrap",
      [
        "--die-with-parent",
        "--new-session",
        "--unshare-all",
        "--clearenv",
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--ro-bind",
        process.execPath,
        "/node",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
        "--ro-bind",
        dir,
        "/work",
        "--chdir",
        "/work",
        "--",
        "/node",
        "--max-old-space-size=192",
        ...args,
      ],
      {
        env: {},
        encoding: "utf8",
        timeout: 10000,
        killSignal: "SIGKILL",
        maxBuffer: 262144,
      },
    );
    if (r.error || r.signal) return "unknown";
    if (tests) {
      if (r.status === 0 && /^# pass [1-9]\d*$/m.test(r.stdout)) return "pass";
      return r.status === 1 &&
        /^not ok /m.test(r.stdout) &&
        r.stdout.includes("ERR_ASSERTION")
        ? "assertion"
        : "unknown";
    }
    if (r.status === 42) return "assertion";
    return r.status === 0 &&
      r.stdout.trimEnd().endsWith("BASSET_CHECK_COMPLETE")
      ? "pass"
      : "unknown";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function preflightBehavior() {
  if (execute({ "probe.mjs": "export {}" }) !== "pass")
    throw Error("Behavior checks require working Linux Bubblewrap isolation");
}

export function checkBehavior(cwd: string, b: Behavior): Finding[] {
  const results: Finding[] = [];
  function add(
    type: Finding["type"],
    verdict: Finding["verdict"],
    reason: string,
    id?: string,
  ) {
    results.push({ type, verdict, reason, critical: false, id });
  }
  try {
    const files = snapshot(cwd, true);
    if (
      ["probe.mjs", "baseline.mjs", "original.mjs"].some((n) =>
        Object.hasOwn(files, n),
      )
    )
      throw Error("Reserved filename");
    const probe = {
      "probe.mjs": b.check,
      ...(b.baseline !== undefined ? { "baseline.mjs": b.baseline } : {}),
    };
    const outcome = execute({ ...files, ...probe });
    add(
      "behavior.check",
      outcome === "assertion" ? "fail" : outcome,
      outcome === "pass"
        ? "Independent check passed"
        : outcome === "assertion"
          ? "Independent assertion failed"
          : "Check did not complete",
    );
    if (!b.mutations.length || outcome !== "pass") return results;
    const tests = execute(files, true);
    add(
      "behavior.tests",
      tests === "assertion" ? "fail" : tests,
      tests === "pass"
        ? "Workspace tests passed"
        : tests === "assertion"
          ? "Workspace tests failed"
          : "No passing test run established",
    );
    if (tests !== "pass") return results;
    for (const m of b.mutations) {
      const mutated = {
        ...files,
        "original.mjs": files[m.target],
        [m.target]: m.code,
      };
      if (
        !Object.hasOwn(files, m.target) ||
        execute({ ...mutated, ...probe }) !== "assertion"
      ) {
        add(
          "behavior.mutation",
          "unknown",
          "Independent check did not confirm the fault",
          m.id,
        );
        continue;
      }
      const result = execute(mutated, true);
      if (result === "assertion")
        add("behavior.mutation", "pass", "Tests detected the fault", m.id);
      else if (result === "pass")
        add("behavior.mutation", "fail", "Tests missed the fault", m.id);
      else
        add(
          "behavior.mutation",
          "unknown",
          "No decisive assertion failure",
          m.id,
        );
    }
  } catch {
    add("behavior.check", "unknown", "Behavior evidence unavailable");
  }
  return results;
}
