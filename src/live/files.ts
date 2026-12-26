import { createHash } from "node:crypto";
import {
  constants as fs,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseDocument } from "yaml";
import type { LiveRequest } from "../core/types.ts";

export function digest(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

const maxEntries = 512;
const maxFile = 512 * 1024;
const maxTotal = 4 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const directory = fs.O_RDONLY | fs.O_DIRECTORY | fs.O_NOFOLLOW;
const regular = fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK;

function components(path: string) {
  const parts = path.split("/");
  if (
    !path ||
    parts.length > 32 ||
    path.length > 1024 ||
    parts.some((p) => !p || p === "." || p === ".." || /[\x00-\x1f\\:]/.test(p))
  )
    throw Error("unsafe-path");
  return parts;
}

// Linux openat equivalent. Keep every parent pinned, even when an agent
// renames a directory while the runner inspects a file between turns.
function at<T>(
  fd: number,
  name: string,
  flags: number,
  inspect: (child: number) => T,
) {
  const child = openSync("/proc/self/fd/" + fd + "/" + name, flags);
  try {
    return inspect(child);
  } finally {
    closeSync(child);
  }
}
function inDirectory<T>(root: string, inspect: (fd: number) => T) {
  const fd = openSync(root, directory);
  try {
    return inspect(fd);
  } finally {
    closeSync(fd);
  }
}
function bytes(fd: number, remaining: number) {
  const before = fstatSync(fd, { bigint: true });
  if (
    !before.isFile() ||
    before.nlink !== 1n ||
    before.size > Math.min(remaining, maxFile)
  )
    throw Error("unsafe-file");
  const buffer = Buffer.alloc(Number(before.size) + 1);
  let length = 0;
  while (length < buffer.length) {
    const n = readSync(fd, buffer, length, buffer.length - length, null);
    if (!n) break;
    length += n;
  }
  const after = fstatSync(fd, { bigint: true });
  if (length !== Number(before.size) || before.ctimeNs !== after.ctimeNs)
    throw Error("concurrent-change");
  return buffer.subarray(0, length);
}

function source(fd: number, parts: string[], remaining: number): Buffer {
  const [name, ...rest] = parts;
  return rest.length
    ? at(fd, name, directory, (child) => source(child, rest, remaining))
    : at(fd, name, regular, (child) => bytes(child, remaining));
}

export function stage(
  request: LiveRequest,
  agent: "codex" | "claude",
  work: string,
) {
  const staged: Record<string, string> = Object.create(null);
  const target = opendirSync(work);
  try {
    if (target.readSync()) throw Error("nonempty-workspace");
  } finally {
    target.closeSync();
  }
  for (const turn of request.turns)
    for (const path of turn.files) components(path);
  const vanilla = request.condition === "vanilla";
  // A review session deliberately has no project, skill or fixture.
  if (vanilla && !request.inputs?.length) return staged;
  const skill = components(request.skill);
  const name = skill.at(-1)!;
  if (
    (!vanilla && request.condition !== "skill") ||
    !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)
  )
    throw Error("skill-name");
  const base =
    (agent === "claude" ? ".claude" : ".agents") + "/skills/" + name + "/";
  const entry = request.skill + "/SKILL.md";
  const inputs = request.inputs ?? [{ path: entry, sha256: undefined }];
  if (!inputs.length || inputs.length > maxEntries)
    throw Error("missing-material");
  let remaining = maxTotal;
  inDirectory(resolve(request.root), (fd) => {
    for (const { path, sha256 } of inputs) {
      const parts = components(path);
      const targeted = path.startsWith(request.skill + "/");
      if (targeted && vanilla) throw Error("unexpected-material");
      // Shared inputs are explicit public files from the same manifest in both arms.
      const shared = /^(assets|fixtures|inputs)\//.test(path);
      if (
        (!targeted && !shared) ||
        (targeted ? parts.slice(skill.length) : parts).some((part) =>
          part.startsWith("."),
        ) ||
        parts.some((part) => /^(?:AGENTS|CLAUDE|GEMINI)\.md$/i.test(part)) ||
        (path !== entry && /\/SKILL\.md$/i.test(path))
      )
        throw Error("extraneous-material");
      const data = source(fd, parts, remaining);
      remaining -= data.length;
      if (request.inputs && digest(data) !== sha256)
        throw Error("material-changed");
      const dst = targeted ? base + path.slice(request.skill.length + 1) : path;
      const text = utf8.decode(data);
      if (Object.hasOwn(staged, dst) || text.includes("\0"))
        throw Error("ambiguous-material");
      staged[dst] = text;
    }
  });
  if (!vanilla) {
    const doc = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\s*\S/.exec(
      staged[base + "SKILL.md"] ?? "",
    );
    if (!doc) throw Error("invalid-skill");
    const meta = parseDocument(doc[1]);
    if (
      meta.errors.length ||
      meta.warnings.length ||
      meta.get("name") !== name ||
      meta.has("hooks")
    )
      throw Error("invalid-skill");
  }
  for (const [file, text] of Object.entries(staged)) {
    const target = join(work, file);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, text, { flag: "wx", mode: 0o600 });
  }
  return staged;
}

export type Snapshot = {
  hash: string;
  registrations: Set<string>;
  files: Record<string, string | null | undefined>;
};

// Include directory entries, file mode and content, including dot directories.
// Absence is established only after a complete traversal.
export function snapshot(work: string, wanted: string[] = []): Snapshot {
  const files: Snapshot["files"] = Object.create(null);
  for (const p of wanted) {
    components(p);
    files[p] = null;
  }
  const registrations = new Set<string>();
  const manifest: string[] = [];
  let remaining = maxTotal;
  function walk(fd: number, path: string) {
    const parent = "/proc/self/fd/" + fd;
    const before = fstatSync(fd, { bigint: true });
    const dir = opendirSync(parent);
    try {
      for (let item; (item = dir.readSync());) {
        const name = item.name;
        if (name.includes("\ufffd")) throw Error("unsafe-name");
        const child = path ? path + "/" + name : name;
        components(child);
        if (manifest.length >= maxEntries) throw Error("too-many-files");
        const stat = lstatSync(parent + "/" + name);
        if (stat.isDirectory()) {
          if (Object.hasOwn(files, child)) files[child] = undefined;
          manifest.push(JSON.stringify([child, stat.mode]));
          at(fd, name, directory, (childFD) => walk(childFD, child));
        } else if (stat.isFile()) {
          const reg = /^\.(?:claude|agents)\/skills\/([^/]+)\/SKILL\.md$/.exec(
            child,
          );
          if (reg) registrations.add(reg[1]);
          const data = at(fd, name, regular, (childFD) =>
            bytes(childFD, remaining),
          );
          remaining -= data.length;
          if (Object.hasOwn(files, child)) {
            try {
              files[child] = utf8.decode(data);
            } catch {
              files[child] = undefined;
            }
          }
          manifest.push(JSON.stringify([child, stat.mode, digest(data)]));
        } else throw Error("unsafe-entry");
      }
    } finally {
      dir.closeSync();
    }
    if (before.ctimeNs !== fstatSync(fd, { bigint: true }).ctimeNs)
      throw Error("concurrent-change");
  }
  inDirectory(work, (fd) => walk(fd, ""));
  return { hash: digest(manifest.sort().join("\n")), files, registrations };
}
