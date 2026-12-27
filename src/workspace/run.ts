import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { limits } from "../live/isolation.ts";
import { snapshot, digest } from "../live/files.ts";
import { parseCommand, pathName, requireCheck } from "../checks/parse.ts";
import type {
  CommandResult,
  CommandSpec,
  PreparedWorkspace,
} from "../checks/types.ts";

function command(
  dir: string,
  id: string,
  spec: CommandSpec,
  deadline: number,
): CommandResult {
  const started = performance.now();
  const secs = spec.timeoutSeconds ?? 15;
  const budget = Math.min(deadline - Date.now(), secs * 1000);
  requireCheck(budget > 0, "command-deadline");
  const [name, ...args] = spec.argv;
  const binary = name === "node" ? "/runtime/node" : "/usr/bin/" + name;
  const extra = ["mv", "touch", "diff", "test"].includes(name)
    ? ["--ro-bind", binary, binary]
    : [];
  const result = spawnSync(
    "/usr/bin/prlimit",
    [
      ...limits(secs),
      ...extra,
      "--bind",
      dir,
      "/work",
      "--remount-ro",
      "/",
      "--chdir",
      "/work",
      "--",
      binary,
      ...args,
    ],
    {
      timeout: budget,
      maxBuffer: 2097152,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: "/runtime:/usr/bin",
        HOME: "/home/agent",
        LANG: "C.UTF-8",
        TZ: "UTC",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  const exit = result.error || result.signal ? null : result.status;
  return {
    id,
    exit,
    durationMs: Math.round(performance.now() - started),
    outputHash: digest(
      JSON.stringify([
        digest(result.stdout ?? ""),
        digest(result.stderr ?? ""),
      ]),
    ),
    reason:
      exit === 0
        ? "command-passed"
        : exit === null
          ? "command-incomplete"
          : "command-failed",
  };
}

// Setup cannot see or replace a skill directory. Reject symlinks, instructions
// and hidden paths before merging any staged data into the agent workspace.
export function setupProject(
  work: string,
  plan: PreparedWorkspace,
  deadline: number,
) {
  const stage = mkdtempSync(join(dirname(work), "setup-"));
  try {
    requireCheck(
      plan.files.length <= 512 &&
        plan.setup.length <= 16 &&
        plan.checks.length <= 64,
      "material-limit",
    );
    for (const spec of plan.checks) parseCommand(spec, true);
    for (const file of plan.files) {
      const path = join(stage, pathName(file.path));
      requireCheck(
        digest(file.text) === file.sha256 && !file.text.includes("\0"),
        "changed-workspace-material",
      );
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, file.text, { flag: "wx", mode: 0o600 });
    }
    snapshot(stage);
    for (const spec of plan.setup) {
      requireCheck(
        command(stage, "setup", parseCommand(spec), deadline).exit === 0,
        "setup-failed",
      );
      snapshot(stage);
    }
    function transfer(from: string, to: string) {
      for (const entry of readdirSync(from)) {
        requireCheck(
          !/^(?:AGENTS|GEMINI|CLAUDE|SKILL)\.md$|\.(?:pem|pfx|key)$/i.test(
            entry,
          ),
          "unexpected-registration",
        );
        pathName(entry);
        const dst = join(to, entry),
          src = join(from, entry);
        if (lstatSync(src).isDirectory()) {
          mkdirSync(dst, { mode: 0o700 });
          transfer(src, dst);
        } else cpSync(src, dst, { errorOnExist: true, force: false });
      }
    }
    transfer(stage, work);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// Recheck the sealed snapshot after the provider process and its descendants
// have exited. Commands run on independent copies without the active skills.
export function finishProject(
  work: string,
  plan: PreparedWorkspace,
  hash: string,
  deadline: number,
  signal?: AbortSignal,
): CommandResult[] {
  requireCheck(snapshot(work).hash === hash, "workspace-changed-after-turn");
  return plan.checks.map((spec) => {
    requireCheck(!signal?.aborted, "command-cancelled");
    const dir = mkdtempSync(join(dirname(work), "check-"));
    try {
      for (const name of readdirSync(work)) {
        if ([".agents", ".claude", "AGENTS.md", "CLAUDE.md"].includes(name)) continue;
        cpSync(join(work, name), join(dir, name), {
          recursive: true,
          force: false,
          errorOnExist: true,
        });
      }
      // A test suite supplied by the project may not be rewritten into an easier one.
      if (spec.argv[0] === "node" && spec.argv[1] === "--test") {
        for (const path of spec.argv.slice(2)) {
          const fixture = plan.files.find((f) => f.path === path);
          if (!fixture) continue;
          const source = join(dir, path);
          if (
            !lstatSync(source, { throwIfNoEntry: false })?.isFile() ||
            digest(readFileSync(source)) !== fixture.sha256
          )
            return {
              id: spec.id,
              exit: 1,
              durationMs: 0,
              outputHash: digest("test-source-changed"),
              reason: "test-source-changed",
            };
        }
      }
      const result = command(dir, spec.id, parseCommand(spec, true), deadline);
      requireCheck(result.exit !== null, "command-interrupted");
      return result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
