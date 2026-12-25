import { fixtureBox } from "./isolated.ts";
import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

export type Fixture = { mode: string; cwd?: string };
export type Setup = Fixture & { script: string };

export function fixture(mode: unknown, cwd: unknown): Fixture | undefined {
  if (mode === undefined && cwd === undefined) return;
  if (typeof mode !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(mode))
    throw Error("Invalid named fixture");
  if (
    cwd !== undefined &&
    (typeof cwd !== "string" ||
      cwd
        .split("/")
        .some(
          (part) => !/^[-.\w]+$/.test(part) || part === "." || part === "..",
        ))
  )
    throw Error("Invalid fixture cwd");
  return { mode, cwd };
}

// Only an explicit local CLI path can select executable code. Case data is argv.
export function prepare(root: string, setup: Setup, isolated = false) {
  const project = resolve(root, "project");
  execFileSync(
    isolated ? "/usr/bin/bwrap" : setup.script,
    isolated
      ? fixtureBox(root, setup.script, setup.mode)
      : [project, setup.mode],
    {
      cwd: root,
      timeout: 30000,
      stdio: "ignore",
      env: {
        PATH: isolated ? "/runtime:/usr/bin:/bin" : process.env.PATH,
        HOME: isolated ? "/home/builder" : root,
        LANG: "C.UTF-8",
        npm_config_ignore_scripts: "true",
        npm_config_cache: isolated
          ? "/home/builder/.npm"
          : resolve(root, ".npm"),
      },
    },
  );
  const cwd = resolve(project, setup.cwd ?? "");
  if (
    (cwd !== project && !cwd.startsWith(project + sep)) ||
    realpathSync(cwd) !== cwd ||
    !statSync(cwd).isDirectory()
  )
    throw Error("Unsafe fixture directory");
  return cwd;
}
