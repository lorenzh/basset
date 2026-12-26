import { Buffer, isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// Expects a static local copy. Checks and reads are separate steps, so
// concurrent changes to the tree are not detected reliably.
export function runnerDigest(root) {
  const base = resolve(root);
  if (!lstatSync(base).isDirectory()) {
    throw new Error("Package root is not a real directory");
  }

  const files = [];
  for (const dir of ["dist", "schema"]) {
    const before = files.length;
    addDirectory(files, base, dir);
    if (files.length === before) throw new Error(`No files in ${dir}`);
  }
  addFile(files, base, "package.json");
  files.sort((a, b) => Buffer.compare(a.name, b.name));

  const hash = createHash("sha256");
  for (const { full, name, exec } of files) {
    const data = readFileSync(full);
    // Both lengths precede the raw bytes, so record boundaries are unambiguous.
    hash.update(`${exec}:${name.length}:${data.length}\n`);
    hash.update(name).update(data);
  }
  return hash.digest("hex");
}

function addDirectory(files, base, path) {
  const full = join(base, path);
  if (!lstatSync(full).isDirectory()) {
    throw new Error(`Not a real directory: ${path}`);
  }

  const seen = new Set();
  for (const raw of readdirSync(full, { encoding: "buffer" })) {
    const name = raw.toString("utf8");
    if (!isUtf8(raw) || /[\\\p{Cc}]/u.test(name)) {
      throw new Error(`Invalid name in ${path}: ${JSON.stringify(name)}`);
    }
    // Reject siblings that differ only by case or Unicode normalization.
    const key = name.toUpperCase().normalize("NFC");
    if (seen.has(key)) throw new Error(`Colliding path: ${path}/${name}`);
    seen.add(key);

    const child = `${path}/${name}`;
    if (lstatSync(join(base, child)).isDirectory()) {
      addDirectory(files, base, child);
    } else {
      addFile(files, base, child);
    }
  }
}

function addFile(files, base, path) {
  const full = join(base, path);
  const stat = lstatSync(full);
  if (!stat.isFile()) throw new Error(`Not a regular file: ${path}`);
  files.push({ full, name: Buffer.from(path, "utf8"), exec: stat.mode & 0o111 });
}
