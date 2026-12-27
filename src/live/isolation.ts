import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { packages } from "./policy.ts";
import { createRequire } from "node:module";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { bridge } from "./network.ts";
import type { Profile } from "../core/types.ts";
import type { Launch } from "./adapters.ts";
import type { Box } from "./transport.ts";

export type Agent = "claude" | "codex";
function bind(path: string, target = path) {
  return ["--ro-bind", path, target];
}

// Expose only the installed adapter and its runtime dependencies. Mounting
// a whole node_modules can accidentally expose the user's own packages.
function runtime(agent: Agent) {
  const [pkg, version] = packages[agent].split("@");
  const name = "@agentclientprotocol/" + pkg;
  const manifest = createRequire(import.meta.url).resolve(
    name + "/package.json",
  );
  const modules = resolve(dirname(manifest), "../..");
  if (!modules.endsWith("/node_modules")) throw Error("unsafe-layout");
  const paths = new Set<string>();
  function visit(path: string) {
    if (paths.has(path)) return;
    if (
      paths.size >= 256 ||
      !path.startsWith(modules + "/") ||
      realpathSync(path) !== path
    )
      throw Error("unsafe-runtime");
    const info = JSON.parse(readFileSync(path + "/package.json", "utf8"));
    if (
      path === dirname(manifest) &&
      (info.name !== name || info.version !== version)
    )
      throw Error("adapter-version");
    paths.add(path);
    for (const id of Object.keys({
      ...info.dependencies,
      ...info.optionalDependencies,
    })) {
      if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(id))
        throw Error("unsupported-package");
      const dep = createRequire(path + "/package.json")
        .resolve.paths(id)
        ?.map((p) => resolve(p, id))
        .find(
          (p) =>
            p.startsWith(modules + "/") &&
            lstatSync(p + "/package.json", { throwIfNoEntry: false })?.isFile(),
        );
      if (dep) visit(dep);
      else if (!info.optionalDependencies?.[id])
        throw Error("missing-dependency");
    }
  }
  visit(dirname(manifest));
  const root = "/runtime/node_modules/";
  return {
    args: [...paths].flatMap((p) => bind(p, root + relative(modules, p))),
    entry: root + name + "/dist/index.js",
  };
}

const commands =
  "bash sh env git rg cat ls head tail cp mkdir rm chmod pwd find cut sed grep sort tr wc printf xargs date dirname basename readlink realpath uname hostname mktemp id which true false".split(
    " ",
  );
/** Mounts Basset's own Node.js unless the caller names another or none. */
export function limits(
  seconds: number,
  node: string | null = process.execPath,
  proc = true,
) {
  return [
    "--cpu=" + (seconds + 5),
    "--nofile=1024",
    "--nproc=2048",
    "--core=0",
    "--data=4294967296",
    "--fsize=33554432",
    "--",
    "/usr/bin/bwrap",
    "--unshare-all",
    "--new-session",
    "--die-with-parent",
    "--cap-drop",
    "ALL",
    // A mounted procfs can disclose source paths in /proc/self/mountinfo.
    // Registered programs and their Node check need no procfs.
    ...(proc ? ["--proc", "/proc"] : []),
    "--dev",
    "/dev",
    "--size",
    "134217728",
    "--tmpfs",
    "/tmp",
    "--size",
    "134217728",
    "--tmpfs",
    "/home",
    "--dir",
    "/home/agent",
    "--symlink",
    "usr/bin",
    "/bin",
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/lib64",
    "/lib64",
    ...["/usr/lib", "/usr/lib64", "/etc/ssl/certs"].flatMap((path) =>
      bind(path),
    ),
    ...commands.flatMap((name) =>
      bind(realpathSync("/usr/bin/" + name), "/usr/bin/" + name),
    ),
    ...(node === null ? [] : bind(node, "/runtime/node")),
  ];
}

// Fail before mounting a login when the kernel, namespace or resource limits
// are unavailable. A failed provider handshake is a different failure class.
export function checkIsolation() {
  const script = [
    "if (!process.getuid() || process.env.HOME || process.env.NODE_OPTIONS) process.exit(1)",
    'if (Object.keys(require("node:os").networkInterfaces()).some(n=>n!=="lo")) process.exit(1)',
    'if (require("node:fs").readdirSync("/home/agent").length) process.exit(1)',
  ].join(";");
  const check = spawnSync(
    "/usr/bin/prlimit",
    [...limits(5), "--", "/runtime/node", "-e", script],
    { stdio: "ignore", env: {}, timeout: 5000, killSignal: "SIGKILL" },
  );
  if (check.status !== 0) throw Error("isolation-unavailable");
}

/** Asks a foreign Node.js for its version. No network, workspace or login. */
export async function nodeVersion(node: string, signal?: AbortSignal) {
  const { stdout } = await promisify(execFile)(
    "/usr/bin/prlimit",
    [...limits(5, node, false), "--", "/runtime/node", "--version"],
    {
      encoding: "utf8",
      env: {},
      timeout: 5000,
      killSignal: "SIGKILL",
      maxBuffer: 4096,
      signal,
    },
  );
  return stdout.trim();
}

/** Mounts the workspace, keeps its registered skills read-only and enters it. */
function workspace(work: string, registrations: Launch["skills"]) {
  const skills = join(work, registrations, "skills");
  return [
    "--bind",
    work,
    "/work",
    ...(lstatSync(skills, { throwIfNoEntry: false })
      ? bind(skills, "/work/" + registrations + "/skills")
      : []),
    ...["AGENTS.md", "CLAUDE.md"].flatMap((name) => {
      const file = join(work, name);
      return lstatSync(file, { throwIfNoEntry: false })?.isFile()
        ? bind(file, "/work/" + name)
        : [];
    }),
    // Keep only the explicit workspace and ephemeral runtime mounts writable.
    "--remount-ro",
    "/",
    "--chdir",
    "/work",
    "--",
  ];
}

/**
 * Box for a registered adapter. It has no login, socket or network, and the
 * only runtime files are the mounts that prepareAdapter() has verified.
 */
export function registeredBox(
  launch: Launch,
  work: string,
  seconds: number,
): Box {
  if (launch.hosts.length) throw Error("unsupported-network");
  checkIsolation();
  return {
    exe: "/usr/bin/prlimit",
    args: [
      ...limits(seconds, null, false),
      ...launch.mounts.flatMap(({ source, target }) => bind(source, target)),
      ...workspace(work, launch.skills),
    ],
    cwd: "/work",
    env: { ...launch.env },
    entry: launch.command,
  };
}

export function localBox(
  agent: Agent,
  profile: Profile,
  work: string,
  socket: string,
  seconds: number,
) {
  checkIsolation();
  const login =
    agent === "codex" ? ".codex/auth.json" : ".claude/.credentials.json";
  const auth = join(homedir(), login);
  const info = lstatSync(auth);
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    realpathSync(auth) !== auth ||
    info.uid !== process.getuid?.()
  )
    throw Error("unavailable-login");
  const home = "/home/agent";
  const env = {
    HOME: home,
    USER: "agent",
    LANG: "C.UTF-8",
    PATH: "/runtime:/usr/bin:/bin",
    SHELL: "/bin/bash",
    CODEX_HOME: home + "/.codex",
    CLAUDE_CONFIG_DIR: home + "/.claude",
    ...(agent === "claude"
      ? {
          ANTHROPIC_MODEL: profile.model,
          ANTHROPIC_CUSTOM_MODEL_OPTION: profile.model,
          ANTHROPIC_SMALL_FAST_MODEL: profile.model,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: profile.model,
          ANTHROPIC_DEFAULT_SONNET_MODEL: profile.model,
          ANTHROPIC_DEFAULT_OPUS_MODEL: profile.model,
          CLAUDE_CODE_EFFORT_LEVEL: profile.effort,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        }
      : {}),
  };
  const runtimeFiles = runtime(agent);
  const args = [
    ...limits(seconds),
    ...runtimeFiles.args,
    ...bind(socket, "/egress.sock"),
    ...bind(auth, home + "/" + login),
    ...workspace(work, agent === "codex" ? ".agents" : ".claude"),
    "/runtime/node",
    "-e",
    bridge,
  ];
  return {
    exe: "/usr/bin/prlimit",
    args,
    cwd: "/work",
    env,
    entry: runtimeFiles.entry,
  };
}
