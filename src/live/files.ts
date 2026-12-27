import {
  LayoutError,
  layoutChange,
  ruleFor,
  type Perturbation,
} from "../core/suite/perturbation.ts";
import { createHash, randomUUID } from "node:crypto";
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
  renameSync,
  fchmodSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  candidate,
  isHardSecret,
  sensitiveRule,
  plainPng,
  type SourceCapture,
} from "./source-policy.ts";
import type {PendingPdf} from "../core/suite/archive.ts";
import { localPdf, rejectedPdf } from "./pdf.ts";
import { isSafe } from "../core/paths.ts";
import { parseDocument } from "yaml";
import { splitFrontmatter } from "../checks/document.ts";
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
  const target = opendirSync(work);
  try {
    if (target.readSync()) throw Error("nonempty-workspace");
  } finally {
    target.closeSync();
  }
  for (const turn of request.turns)
    for (const path of turn.files) components(path);
  const staged: Record<string, string> = Object.create(null);
  if (request.skills === undefined) {
    Object.assign(staged, registration(request, agent));
  } else {
    const skills = request.skills;
    if (
      !skills.length !== (request.condition === "vanilla") ||
      skills.length > 64 ||
      new Set(skills.map((s) => components(s).at(-1))).size !== skills.length ||
      (request.inputs ?? []).some(
        (row) =>
          skills.filter((s) => row.path.startsWith(s + "/")).length !== 1,
      )
    )
      throw Error("invalid-registrations");
    for (const skill of skills) {
      const inputs = request.inputs?.filter((row) =>
        row.path.startsWith(skill + "/"),
      );
      const files = registration({ ...request, skill, inputs }, agent);
      Object.assign(staged, files);
    }
  }
  if (request.instructions) {
    const { path, sha256 } = request.instructions;
    if (
      request.condition !== "skill" ||
      !request.skills?.length ||
      !isSafe(path) ||
      !path.endsWith(".md")
    )
      throw Error("invalid-project-instructions");
    const text = projectInstructions(request.root, path);
    if (digest(text) !== sha256) throw Error("changed-project-instructions");
    staged[agent === "codex" ? "AGENTS.md" : "CLAUDE.md"] = text;
  }
  if (
    Object.keys(staged).length > maxEntries ||
    Object.values(staged).reduce((size, s) => size + Buffer.byteLength(s), 0) >
      maxTotal
  )
    throw Error("material-limit");
  for (const [file, text] of Object.entries(staged)) {
    const target = join(work, file);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, text, { flag: "wx", mode: 0o600 });
  }
  return staged;
}
function registration(request: LiveRequest, agent: "codex" | "claude") {
  const staged: Record<string, string> = Object.create(null);
  const vanilla = request.condition === "vanilla";
  // A review session deliberately has no project, skill or fixture.
  if (vanilla && !request.inputs?.length) return staged;
  const skill = components(request.skill);
  const name = skill.at(-1)!;
  if (
    (!vanilla && request.condition !== "skill") ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)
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
    const doc = splitFrontmatter(staged[base + "SKILL.md"] ?? "");
    if (typeof doc === "string" || !doc.body.trim()) throw Error("invalid-skill");
    const meta = parseDocument(doc.header);
    if (
      meta.errors.length ||
      meta.warnings.length ||
      meta.get("name") !== name ||
      meta.has("hooks")
    )
      throw Error("invalid-skill");
  }
  return staged;
}

// No model-controlled paths are sent to the reviewer. Reject even an allowed
// extension when the name or contents look private. This is a guardrail;
// the operator must still inspect the exact files before releasing the hash.
const secret =
  /-----BEGIN [^\n]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-|AKIA|ASIA|xox[baprs]-)[A-Za-z0-9_-]{12,}|(?:password|authorization|access[_-]?token|api[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["'\x60][^"'\x60\r\n]{5,}["'\x60]|:\/\/[^/\s:]+:[^/\s@]+@/i;
const extensions =
  /\.(?:html?|css|scss|less|js|jsx|mjs|cjs|ts|tsx|mts|cts|vue|svelte|astro|json|md|txt|svg|webmanifest|py|rb|php|java|go|rs|kt|cs|dart|swift|toml|sql)$/i;
const privateName =
  /(?:^|[._/-])(?:cookies?|secrets?|credentials?|tokens?|oauth|passwords?|passwd|api[-_]?key|login|sessions?|auth|id_rsa|id_ed25519|env|keys?|database|dumps?|data|logs?)(?:[._/-]|$)/i;
const dependencies =
  /(?:^|\/)(?:node_modules|vendor|__pycache__|coverage|bower_components|venv|target)(?:\/|$)/i;
const lockfile =
  /(?:^|\/)(?:yarn\.lock|pnpm-lock\.yaml|bun\.lock|Cargo\.lock|Gemfile\.lock|poetry\.lock|go\.sum)$/;
export const exportPath = (path: string) =>
  path === ".gitignore" || isSafe(path);

export function safeProjectDirectory(path:string){
  return path.length<=512&&path.split("/").every(p=>p.length<=160)&&isSafe(path)&&!dependencies.test(path);
}
export function projectInstructions(root: string, path: string) {
  if (!isSafe(path) || !path.endsWith(".md"))
    throw Error("invalid-project-instructions");
  const data = inDirectory(resolve(root), (fd) =>
    source(fd, components(path), 65536),
  );
  const text = utf8.decode(data);
  if (!text.trim() || text.includes("\0") || secret.test(text))
    throw Error("unsafe-project-instructions");
  return text;
}

type Capture = SourceCapture;
function captureText(
  project: Capture,
  path: string,
  data: Buffer,
  protectedHashes: Set<string>,
  held?:PendingPdf[],
) {
  function omit(reason: string,detail?:string) {
    project.excluded[reason] = (project.excluded[reason] ?? 0) + 1;
    project.omitted?.push({
      rule: reason,
      ...(detail?{detail}:{}),
      bytes: data.length,
      ...(exportPath(path) && reason !== "reserved" ? { path } : {}),
    });
  }
  if (
    !exportPath(path) ||
    path.length > 512 ||
    path.split("/").some((part) => part.length > 160)
  )
    return omit("path");
  if(project.local && /\.pdf$/i.test(path)){
    if(privateName.test(path)||dependencies.test(path))return omit("reserved");
    if(protectedHashes.has(digest(data)))return omit("registration");
    if(!localPdf(data)){
      const detail=rejectedPdf(data);
      omit(data.length>262144?"size":"type",detail);
      if(held && project.local.exercise && detail==="pdf-outside-profile")held.push({data,omission:project.omitted!.at(-1)!});
      return;
    }
    (project.local.pdfs??=Object.create(null))[path]=data;
    return;
  }
  const config = /\.(?:json|txt|toml|webmanifest|md)$/i.test(path);
  if (
    (config && privateName.test(path)) ||
    dependencies.test(path) ||
    /(?:^|\/)(?:db|dump|backup)\.sql$/i.test(path)
  )
    return omit("reserved");
  if (
    project.local &&
    /\.png$/i.test(path) &&
    !protectedHashes.has(digest(data)) &&
    plainPng(data)
  ) {
    project.local.images[path] = data;
    return;
  }
  if (path !== ".gitignore" && !extensions.test(path) && !lockfile.test(path))
    return omit("type");
  if (data.length > 262144) return omit("size");
  if (protectedHashes.has(digest(data))) return omit("registration");
  let text: string;
  try {
    text = utf8.decode(data);
  } catch {
    return omit("binary");
  }
  if (text.includes("\0")) return omit("binary");
  if(isHardSecret(text)){
    if(project.local?.exercise && candidate(path,text,true)==="reference"){
      project.local.pending[path]=text;
      return;
    }
    return omit("sensitive",sensitiveRule(text));
  }
  if (project.local && secret.test(text) && candidate(path, text)) {
    project.local.pending[path] = text;
    return;
  }
  if (
    secret.test(text) ||
    (config &&
      /(?:password|authorization|access[_-]?token|api[_-]?key|client[_-]?secret)\s*[:=]\s*[^\s]{5,}/i.test(
        text,
      )) ||
    (/\.sql$/i.test(path) &&
      /(?:^|\n)\s*(?:-- (?:PostgreSQL|MySQL).*dump|COPY\s|\bINSERT\s+INTO\b)/i.test(
        text,
      ))
  )
    return omit("sensitive",/\.sql$/i.test(path) && !secret.test(text)?"sql-data":sensitiveRule(text));
  project.files[path] = text;
}

export type Snapshot = {
  project?: Capture;
  hash: string;
  previousHash?: string;
  registrations: Set<string>;
  directories: string[];
  files: Record<string, string | null | undefined>;
};

// Include directory entries, file mode and content, including dot directories.
// Absence is established only after a complete traversal.
export function snapshot(
  work: string,
  wanted: string[] = [],
  staged?: Record<string, string>,
  captureProject = false,
  keepSources = false,
  reverse?: { path: string; original: string; changed: string },
  exercise=false,
  held?:PendingPdf[],
): Snapshot {
  const project: Capture | undefined = captureProject
    ? {
        files: Object.create(null),
        excluded: Object.create(null),
        omitted: [],
        modes: {directories:Object.create(null),files:Object.create(null)},
        ...(keepSources
          ? {
              local: {
                ...(exercise?{exercise:true as const}:{}),
                pending: Object.create(null),
                images: Object.create(null),
              },
            }
          : {}),
      }
    : undefined;
  const protectedHashes = new Set(
    project && staged ? Object.values(staged).map(digest) : [],
  );
  const protectedPaths = staged && new Set(Object.keys(staged));
  const files: Snapshot["files"] = Object.create(null);
  for (const p of wanted) {
    components(p);
    files[p] = null;
  }
  const registrations = new Set<string>();
  const directories: string[] = [];
  const manifest: string[] = [];
  let originalEntry: string | undefined, changedEntry: string | undefined;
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
        if (
          staged &&
          !(captureProject && child === ".gitignore" && stat.isFile())
        ) {
          if (child.startsWith(".")) {
            if (
              stat.isDirectory()
                ? !Object.keys(staged).some((p) => p.startsWith(child + "/"))
                : !protectedPaths?.has(child)
            )
              throw Error("unexpected-registration");
          } else if (
            !protectedPaths?.has(child) &&
            (name.startsWith(".") ||
              /^(?:GEMINI|CLAUDE|AGENTS|SKILL)\.md$|^(?:credentials|oauth|secrets)\.json$|\.(?:pem|pfx|key)$/i.test(
                name,
              ))
          )
            throw Error("unsafe-workspace-entry");
        }
        if (stat.isDirectory()) {
          directories.push(child);
          if(project?.modes && safeProjectDirectory(child))project.modes.directories[child]=stat.mode & 0o7777;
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
          if (project && !protectedPaths?.has(child)){
            captureText(project, child, data, protectedHashes,held);
            if(project.modes&&(Object.hasOwn(project.files,child)||Object.hasOwn(project.local?.pending??{},child)||Object.hasOwn(project.local?.images??{},child)||Object.hasOwn(project.local?.pdfs??{},child)))project.modes.files[child]=stat.mode & 0o7777;
          }
          if (
            protectedPaths?.delete(child) &&
            staged &&
            digest(data) !== digest(staged[child])
          )
            throw Error("registration-changed");
          if (Object.hasOwn(files, child)) {
            try {
              files[child] = utf8.decode(data);
            } catch {
              files[child] = undefined;
            }
          }
          const row = JSON.stringify([child, stat.mode, digest(data)]);
          manifest.push(row);
          if (child === reverse?.path) {
            if (digest(data) !== digest(reverse.changed))
              throw Error("unexpected-layout-state");
            originalEntry = JSON.stringify([
              child,
              stat.mode,
              digest(reverse.original),
            ]);
            changedEntry = row;
          }
        } else throw Error("unsafe-entry");
      }
    } finally {
      dir.closeSync();
    }
    if (before.ctimeNs !== fstatSync(fd, { bigint: true }).ctimeNs)
      throw Error("concurrent-change");
  }
  inDirectory(work, (fd) => walk(fd, ""));
  if (protectedPaths?.size) throw Error("registration-missing");
  return {
    ...(project ? { project } : {}),
    ...(changedEntry && originalEntry
      ? {
          previousHash: digest(
            manifest
              .map((e) => (e === changedEntry ? originalEntry! : e))
              .sort()
              .join("\n"),
          ),
        }
      : {}),
    hash: digest(manifest.sort().join("\n")),
    files,
    registrations,
    directories: directories.sort(),
  };
}

/** The sole permitted between-stage change. Inputs come only from the sealed
 * capture. The second snapshot proves that no other entry changed. */
export function applyLayout(
  work: string,
  wanted: string[],
  staged: Record<string, string>,
  prior: Snapshot,
  fixture: Perturbation,
  intend: (evidence: string[]) => void,
) {
  // Use exactly the same policy for all three snapshots, including the
  // permitted regular root .gitignore of a capture exercise.
  let current: Snapshot;
  try {
    current = snapshot(work, wanted, staged, true, true, undefined, prior.project?.local?.exercise);
  } catch {
    throw new LayoutError("layout-preflight-unsafe");
  }
  if (!prior.project?.local || current.hash !== prior.hash)
    throw new LayoutError("layout-preflight-changed");
  const all = { ...prior.project.files, ...prior.project.local.pending };
  const change = layoutChange(all, fixture);
  if (Buffer.byteLength(change.changed) > 262144)
    throw new LayoutError("layout-source-limit");
  const receipt = [
    "perturbation-" + change.mode,
    "perturbation-rule-" + digest(ruleFor(fixture)),
    "perturbation-before-" + digest(change.original),
    "perturbation-after-" + digest(change.changed),
  ];
  try {
    intend([...receipt]);
  } catch {
    throw new LayoutError("layout-intent-failed");
  }
  const pieces = components(change.path);
  function replace(fd: number) {
    const name = pieces.shift()!;
    if (pieces.length) {
      at(fd, name, directory, replace);
      return;
    }
    const stat = at(fd, name, regular, (child) => {
      if (!bytes(child, maxFile).equals(Buffer.from(change.original)))
        throw Error("layout-input-changed");
      return fstatSync(child);
    });
    const base = "/proc/self/fd/" + fd + "/";
    const tmp = base + ".layout-" + randomUUID();
    const out = openSync(
      tmp,
      fs.O_CREAT | fs.O_EXCL | fs.O_NOFOLLOW | fs.O_WRONLY,
      0o600,
    );
    try {
      writeFileSync(out, change.changed);
      fchmodSync(out, stat.mode & 0o777);
    } finally {
      closeSync(out);
    }
    renameSync(tmp, base + name);
  }
  try {
    inDirectory(work, replace);
  } catch {
    throw new LayoutError("layout-replacement-failed");
  }
  let after: Snapshot;
  try {
    after = snapshot(work, wanted, staged, true, true, change, prior.project.local.exercise);
  } catch {
    throw new LayoutError("layout-verification-failed");
  }
  const text =
    after.project?.files[change.path] ??
    after.project?.local?.pending[change.path];
  if (after.previousHash !== prior.hash || text !== change.changed)
    throw new LayoutError("layout-verification-failed");
  return { after, receipt };
}
