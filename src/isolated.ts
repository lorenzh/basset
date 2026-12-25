import { spawnSync } from "node:child_process";
import { tmpdir, homedir } from "node:os";
import { resolve, dirname } from "node:path";
import { mkdtempSync, rmSync, lstatSync } from "node:fs";
import { adapters } from "./adapters.ts";

export function sandbox(agent: string, work: string, cwd = "/work") {
  const cmd = adapters().get(agent);
  if (!cmd || process.platform !== "linux")
    throw Error("Isolation requires Linux and a built-in adapter");
  const modules = resolve(dirname(cmd[1]), "../../..");
  if (!modules.endsWith("/node_modules"))
    throw Error("Unsupported adapter layout");
  const login =
    agent === "codex" ? ".codex/auth.json" : ".claude/.credentials.json";
  const auth = resolve(homedir(), login);
  if (!lstatSync(auth, { throwIfNoEntry: false })?.isFile())
    throw Error("Missing regular login file for " + agent);
  const home = "/home/agent";
  const env = {
    HOME: home,
    PATH: "/runtime:/usr/bin:/bin",
    LANG: "C.UTF-8",
    USER: "agent",
    CODEX_HOME: home + "/.codex",
    CLAUDE_CONFIG_DIR: home + "/.claude",
  };
  const args = [
    ...baseArgs(),
    "--ro-bind",
    modules,
    "/runtime/node_modules",
    "--dir",
    home,
    "--dir",
    home + "/.codex",
    "--dir",
    home + "/.claude",
    "--ro-bind",
    auth,
    home + "/" + login,
    "--bind",
    work,
    "/work",
    // Pin a nested session directory while its parent hosts sibling worktrees.
    ...(cwd === "/work" ? [] : ["--bind", work + cwd.slice(5), cwd]),
    "--chdir",
    cwd,
    "--",
    "/runtime/node",
  ];
  return {
    cwd,
    exe: "/usr/bin/bwrap",
    env,
    args,
    entry: "/runtime/node_modules" + cmd[1].slice(modules.length),
  };
}
export function preflight(agent: string) {
  const dir = mkdtempSync(resolve(tmpdir(), "basset-preflight-"));
  try {
    const { exe, args, env, entry } = sandbox(agent, dir);
    const result = spawnSync(exe, [...args, "--check", entry], {
      env,
      stdio: "ignore",
      timeout: 10000,
    });
    if (result.status !== 0) throw Error("Isolation unavailable for " + agent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function baseArgs() {
  const npm = resolve(dirname(process.execPath), "../lib/node_modules/npm");
  return [
    "--die-with-parent",
    "--new-session",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--symlink",
    "usr/bin",
    "/bin",
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/lib64",
    "/lib64",
    ...[
      "/usr",
      "/etc/resolv.conf",
      "/etc/hosts",
      "/etc/nsswitch.conf",
      "/etc/ssl/certs",
      "/etc/passwd",
      "/etc/group",
    ].flatMap((p) => ["--ro-bind", p, p]),
    "--ro-bind",
    process.execPath,
    "/runtime/node",
    ...(lstatSync(resolve(npm, "bin/npm-cli.js"), {
      throwIfNoEntry: false,
    })?.isFile()
      ? [
          "--ro-bind",
          npm,
          "/runtime/npm-package",
          "--symlink",
          "/runtime/npm-package/bin/npm-cli.js",
          "/runtime/npm",
        ]
      : []),
  ];
}

// The builder has neither the login mount nor the adapter dependencies.
// Keep /work paths stable across setup and execution for gitdir pointers.
export function fixtureBox(root: string, script: string, mode: string) {
  return [
    ...baseArgs(),
    "--unshare-net",
    "--dir",
    "/home/builder",
    "--ro-bind",
    script,
    "/builder",
    "--bind",
    root,
    "/work",
    "--chdir",
    "/work",
    "--",
    "/builder",
    "/work/project",
    mode,
  ];
}
