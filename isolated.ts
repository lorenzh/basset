import { spawnSync } from "node:child_process";
import { tmpdir, homedir } from "node:os";
import { resolve, dirname } from "node:path";
import { mkdtempSync, rmSync, lstatSync } from "node:fs";
import { adapters } from "./adapters.ts";

export function sandbox(agent: string, work: string) {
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
    "--chdir",
    "/work",
    "--",
    "/runtime/node",
  ];
  return {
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
