import { createHash } from "node:crypto";
import { constants as fs } from "node:fs";
import {
  lstat,
  open,
  readdir,
  readlink,
  realpath,
  stat,
} from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import { digest } from "./files.ts";
import { checkIsolation, nodeVersion } from "./isolation.ts";
import { packages } from "./policy.ts";

type NonEmpty<T> = readonly [T, ...T[]];

/** An exact ACP option id and the values Basset may set. */
export interface Choice {
  option: string;
  values: NonEmpty<string>;
}

/** Public and hashable. Must not contain host paths or secrets. */
export interface AdapterDeclaration {
  /** Without "@". Names of built-in adapters are reserved. */
  id: string;
  /** Exact version. Profiles select the adapter as `${id}@${version}`. */
  version: string;
  /** Must match what the running program reports about itself. */
  agentInfo: { name: string; version: string };
  /** Must equal the PROTOCOL_VERSION of the ACP SDK. */
  protocol: number;
  runtime:
    { kind: "node"; version: string; sha256: string } | { kind: "native" };
  /** Relative to the installation root. */
  program: string;
  /** Passed literally, without a shell or placeholders. */
  args: readonly string[];
  /** treeDigest() of the installation root. */
  sha256: string;
  skills: ".agents" | ".claude";
  model: Choice;
  /** Null requires the profile effort "none". */
  effort: Choice | null;
  /** Registered adapters run without any network. */
  network: { kind: "none" };
  reports: {
    models: "quota-model-usage" | "none";
    usage: "turn-delta" | "none";
  };
}

/** Private host paths. They never appear in errors, traces or handles. */
export interface AdapterInstallation {
  /** Absolute, resolved directory that contains only this adapter. */
  root: string;
  /** Absolute, resolved Node.js binary. Required for the "node" runtime. */
  node?: string;
}

declare const registered: unique symbol;
export interface RegisteredAdapter {
  readonly [registered]: true;
  readonly adapter: string;
  /** Digest of the declaration. */
  readonly fingerprint: string;
}

/** Internal start plan. Mount sources are host paths, so never report them. */
export interface Launch {
  mounts: readonly { source: string; target: string }[];
  command: NonEmpty<string>;
  env: Readonly<Record<string, string>>;
  /** Always empty for now. registeredBox() refuses anything else. */
  hosts: readonly string[];
  skills: ".agents" | ".claude";
}

export type AdapterCode =
  | "adapter-declaration"
  | "adapter-installation"
  | "adapter-unregistered"
  | "adapter-protocol"
  | "adapter-root"
  | "adapter-tree"
  | "adapter-digest"
  | "adapter-program"
  | "adapter-runtime"
  | "isolation-unavailable"
  | "aborted";

/** Carries a code and at most a field name. Values and paths stay private. */
export class AdapterError extends Error {
  readonly code: AdapterCode;

  constructor(code: AdapterCode, field?: string) {
    super(field ? `${code}: ${field}` : code);
    this.name = "AdapterError";
    this.code = code;
  }
}

// The only valid link from a handle to its installation. A rebuilt or parsed
// object is not a key here, whatever its fields say.
const registry = new WeakMap<
  RegisteredAdapter,
  { declaration: AdapterDeclaration; installation: AdapterInstallation }
>();

/** Checks the form only and throws synchronously. Files are checked later. */
export function registerAdapter(
  declaration: AdapterDeclaration,
  installation: AdapterInstallation,
): RegisteredAdapter {
  const checked = freeze(
    parseDeclaration(copy(declaration, "adapter-declaration")),
  );
  const paths = parseInstallation(
    copy(installation, "adapter-installation"),
    checked.runtime.kind === "node",
  );
  const handle = Object.freeze({
    adapter: `${checked.id}@${checked.version}`,
    fingerprint: digest(JSON.stringify(checked)),
  }) as RegisteredAdapter;
  registry.set(handle, { declaration: checked, installation: paths });
  return handle;
}

/** Returns the frozen declaration of a genuine handle. */
export function describeAdapter(handle: RegisteredAdapter): AdapterDeclaration {
  return lookup(handle).declaration;
}

/** Verifies the installed files and runtime. Call it before every start. */
export async function prepareAdapter(
  handle: RegisteredAdapter,
  signal?: AbortSignal,
): Promise<Launch> {
  const { declaration, installation } = lookup(handle);
  const { runtime, program, args, skills } = declaration;
  const { root } = installation;
  if (declaration.protocol !== PROTOCOL_VERSION)
    throw new AdapterError("adapter-protocol");
  await guarded("adapter-root", signal, () => requireOwnDirectory(root));
  if ((await treeDigest(root, signal)) !== declaration.sha256)
    throw new AdapterError("adapter-digest");
  // The digest walk has already refused links that leave the root.
  await guarded("adapter-program", signal, async () => {
    const info = await stat(join(root, program));
    const runnable = runtime.kind === "node" || (info.mode & 0o111) !== 0;
    if (!info.isFile() || !runnable) throw Error("unusable-program");
  });

  const mounts = [{ source: root, target: "/runtime/adapter" }];
  const entry = "/runtime/adapter/" + program;
  const env = {
    HOME: "/home/agent",
    USER: "agent",
    LANG: "C.UTF-8",
    PATH: "/usr/bin:/bin",
    SHELL: "/bin/bash",
  };
  if (runtime.kind === "native")
    return { mounts, command: [entry, ...args], env, hosts: [], skills };

  const node = installation.node!;
  await guarded("adapter-runtime", signal, async () => {
    if ((await realpath(node)) !== node) throw Error("unresolved-path");
    const { sha256 } = await hashFile(node, maxBytes, signal);
    if (sha256 !== runtime.sha256) throw Error("runtime-changed");
  });
  await guarded("isolation-unavailable", signal, checkIsolation);
  await guarded("adapter-runtime", signal, async () => {
    const version = await nodeVersion(node, signal);
    if (version !== "v" + runtime.version) throw Error("runtime-version");
  });
  return {
    mounts: [...mounts, { source: node, target: "/runtime/node" }],
    command: ["/runtime/node", entry, ...args],
    env: { ...env, PATH: "/runtime:" + env.PATH },
    hosts: [],
    skills,
  };
}

const maxEntries = 100_000;
const maxBytes = 2 * 1024 ** 3;
/** Names that hold logins and have no place in an adapter installation. */
const logins = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".password-store",
  ".netrc",
  ".git-credentials",
  ".credentials.json",
  ".npmrc",
  ".claude",
  ".codex",
  ".config",
  ".docker",
  ".env",
  "auth.json",
];

/**
 * Hashes names, file contents, executable bits and relative links below root.
 * The result does not depend on where the directory is installed. Devices,
 * sockets, known login files and links that leave the root are refused.
 */
export async function treeDigest(
  root: string,
  signal?: AbortSignal,
): Promise<string> {
  return guarded("adapter-tree", signal, async () => {
    if (!isResolved(root) || (await realpath(root)) !== root)
      throw Error("unresolved-path");
    const manifest: string[] = [];
    let remaining = maxBytes;
    async function walk(directory: string, prefix: string): Promise<void> {
      for (const name of await readdir(directory)) {
        signal?.throwIfAborted();
        if (name.includes("\ufffd") || logins.includes(name))
          throw Error("unsafe-name");
        if (manifest.length >= maxEntries) throw Error("too-many-files");
        const path = join(directory, name);
        const relative = prefix + name;
        const info = await lstat(path);
        if (info.isDirectory()) {
          manifest.push(JSON.stringify([relative, "directory"]));
          await walk(path, relative + "/");
        } else if (info.isSymbolicLink()) {
          const target = await readlink(path);
          if (
            isAbsolute(target) ||
            !contains(root, resolve(directory, target)) ||
            !contains(root, await realpath(path))
          )
            throw Error("escaping-link");
          manifest.push(JSON.stringify([relative, "link", target]));
        } else if (info.isFile()) {
          const { sha256, size, executable } = await hashFile(
            path,
            remaining,
            signal,
          );
          remaining -= size;
          manifest.push(JSON.stringify([relative, "file", executable, sha256]));
        } else throw Error("unsafe-entry");
      }
    }
    await walk(root, "");
    return digest(manifest.sort().join("\n"));
  });
}

async function hashFile(path: string, limit: number, signal?: AbortSignal) {
  const file = await open(path, fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size > limit)
      throw Error("unsafe-file");
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(
      Math.min(Number(before.size) + 1, 1024 * 1024),
    );
    let size = 0;
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > limit) throw Error("unsafe-file");
      hash.update(buffer.subarray(0, bytesRead));
    }
    const after = await file.stat({ bigint: true });
    if (size !== Number(before.size) || before.ctimeNs !== after.ctimeNs)
      throw Error("concurrent-change");
    const executable = (before.mode & 0o111n) !== 0n;
    return { sha256: hash.digest("hex"), size, executable };
  } finally {
    await file.close();
  }
}

/** Refuses the home directory, login directories and live system trees. */
async function requireOwnDirectory(root: string) {
  if ((await realpath(root)) !== root || !(await lstat(root)).isDirectory())
    throw Error("unresolved-path");
  const actual = (path: string) => realpath(path).catch(() => path);
  const home = await actual(homedir());
  if (contains(root, home)) throw Error("shared-directory");
  const places = [
    ...[...logins, ".local/share/keyrings"].map((name) => join(home, name)),
    "/etc",
    "/proc",
    "/sys",
    "/dev",
    "/run",
  ];
  for (const place of places) {
    const path = await actual(place);
    if (contains(root, path) || contains(path, root))
      throw Error("shared-directory");
  }
}

function contains(directory: string, path: string) {
  const prefix = directory.endsWith("/") ? directory : directory + "/";
  return path === directory || path.startsWith(prefix);
}

function isResolved(path: unknown): path is string {
  return (
    typeof path === "string" &&
    isAbsolute(path) &&
    resolve(path) === path &&
    !path.includes("\0")
  );
}

function lookup(handle: RegisteredAdapter) {
  const entry = registry.get(handle);
  if (!entry) throw new AdapterError("adapter-unregistered");
  return entry;
}

/** Reduces every failure to a code. File system errors name host paths. */
async function guarded<T>(
  code: AdapterCode,
  signal: AbortSignal | undefined,
  work: () => T | Promise<T>,
): Promise<T> {
  try {
    if (!signal?.aborted) return await work();
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    if (!signal?.aborted) throw new AdapterError(code);
  }
  throw new AdapterError("aborted");
}

// Plain data only. Getters run once here and cannot change their answer later.
function copy(value: unknown, code: AdapterCode): unknown {
  try {
    return structuredClone(value);
  } catch {
    throw new AdapterError(code);
  }
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object")
    for (const child of Object.values(value)) freeze(child);
  Object.freeze(value);
  return value;
}

type Fields = Record<string, unknown>;
const exactVersion = /^\d{1,9}(?:\.\d{1,9})+(?:[-+][0-9A-Za-z.+-]{1,64})?$/;
const hex = /^[0-9a-f]{64}$/;
/** One printable line without outer whitespace. */
const label = /^(?!\s)[^\p{Cc}\p{Zl}\p{Zp}]{1,200}(?<!\s)$/u;

function reject(field: string): never {
  throw new AdapterError("adapter-declaration", field);
}

// The fixed key order below also makes the fingerprint independent of the
// order in which the caller wrote the fields.
function parseDeclaration(input: unknown): AdapterDeclaration {
  const d = fields(input, "declaration", [
    "id",
    "version",
    "agentInfo",
    "protocol",
    "runtime",
    "program",
    "args",
    "sha256",
    "skills",
    "model",
    "effort",
    "network",
    "reports",
  ]);
  const id = text(d.id, "id", /^[a-z0-9][a-z0-9._-]{0,62}$/);
  const builtIn = Object.entries(packages).flatMap(([agent, name]) => [
    agent,
    name.split("@")[0],
  ]);
  if (builtIn.includes(id)) reject("id");
  const info = fields(d.agentInfo, "agentInfo", ["name", "version"]);
  const { protocol } = d;
  if (
    typeof protocol !== "number" ||
    !Number.isSafeInteger(protocol) ||
    protocol < 0
  )
    reject("protocol");
  const program = text(d.program, "program", /^[^\p{Cc}\\]{1,1024}$/u);
  if (program.split("/").some((part) => !part || part === "." || part === ".."))
    reject("program");
  const model = choice(d.model, "model");
  const effort = d.effort === null ? null : choice(d.effort, "effort");
  if (effort?.option === model.option) reject("effort");
  const network = fields(d.network, "network", ["kind"]);
  const reports = fields(d.reports, "reports", ["models", "usage"]);
  return {
    id,
    version: text(d.version, "version", exactVersion),
    agentInfo: {
      name: text(info.name, "agentInfo"),
      version: text(info.version, "agentInfo"),
    },
    protocol,
    runtime: parseRuntime(d.runtime),
    program,
    args: list(d.args, "args").map((arg) =>
      text(arg, "args", /^[^\0]{0,4096}$/),
    ),
    sha256: text(d.sha256, "sha256", hex),
    skills: oneOf(d.skills, "skills", [".agents", ".claude"]),
    model,
    effort,
    network: { kind: oneOf(network.kind, "network", ["none"]) },
    reports: {
      models: oneOf(reports.models, "reports", ["quota-model-usage", "none"]),
      usage: oneOf(reports.usage, "reports", ["turn-delta", "none"]),
    },
  };
}

function parseRuntime(input: unknown): AdapterDeclaration["runtime"] {
  if ((input as Fields | null | undefined)?.kind === "native") {
    fields(input, "runtime", ["kind"]);
    return { kind: "native" };
  }
  const r = fields(input, "runtime", ["kind", "version", "sha256"]);
  return {
    kind: oneOf(r.kind, "runtime", ["node"]),
    version: text(r.version, "runtime", exactVersion),
    sha256: text(r.sha256, "runtime", hex),
  };
}

function parseInstallation(
  input: unknown,
  needsNode: boolean,
): AdapterInstallation {
  const { root, node, ...rest } = (input ?? {}) as Fields;
  if (
    !isResolved(root) ||
    Object.keys(rest).length ||
    (needsNode ? !isResolved(node) : node !== undefined)
  )
    throw new AdapterError("adapter-installation");
  return { root, node: node as string | undefined };
}

function choice(input: unknown, field: string): Choice {
  const c = fields(input, field, ["option", "values"]);
  const values = list(c.values, field).map((value) => text(value, field));
  if (!values.length || new Set(values).size !== values.length) reject(field);
  return {
    option: text(c.option, field),
    values: values as [string, ...string[]],
  };
}

/** Unknown keys are refused, so an unsupported wish is never ignored. */
function fields(input: unknown, field: string, keys: string[]): Fields {
  if (!input || typeof input !== "object" || Array.isArray(input))
    reject(field);
  const own = Object.keys(input);
  if (own.length !== keys.length || own.some((key) => !keys.includes(key)))
    reject(field);
  return input as Fields;
}

function list(input: unknown, field: string): unknown[] {
  if (!Array.isArray(input) || input.length > 256) reject(field);
  return Array.from(input as unknown[]);
}

function text(input: unknown, field: string, pattern = label): string {
  if (
    typeof input !== "string" ||
    !input.isWellFormed() ||
    !pattern.test(input)
  )
    reject(field);
  return input;
}

function oneOf<const T extends string>(
  input: unknown,
  field: string,
  allowed: readonly T[],
): T {
  const found = allowed.find((value) => value === input);
  if (found === undefined) reject(field);
  return found;
}
