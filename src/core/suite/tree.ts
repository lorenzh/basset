import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { requireCheck } from "../../checks/parse.ts";
import {
  digest,
  exportPath,
  safeProjectDirectory,
  snapshot,
  type Snapshot,
} from "../../live/files.ts";
import type { SourceCapture } from "../../live/source-policy.ts";
type Content = Record<string, string | Uint8Array>;
type Modes = NonNullable<SourceCapture["modes"]>;

function describe(modes: Modes, data: Content) {
  function list(entries: Record<string, number>, dir: boolean) {
    return Object.keys(entries)
      .sort()
      .map((path) => {
        const mode = entries[path];
        requireCheck(
          Number.isInteger(mode) &&
            mode >= 0 &&
            mode <= 0o7777 &&
            (dir ? safeProjectDirectory(path) : exportPath(path)) &&
            (!path.includes("/") ||
              Object.hasOwn(modes.directories, dirname(path))) &&
            (dir || !Object.hasOwn(modes.directories, path)),
          "Invalid captured mode or path",
        );
        // The top-level directory remains private. Never retain special or shared write bits.
        return { path, mode, applied: (mode & 0o755) | (dir ? 0o500 : 0o400) };
      });
  }
  const files = list(modes.files, false);
  const directories = list(modes.directories, true);
  requireCheck(
    files.length + directories.length <= 512 &&
      isDeepStrictEqual(
        Object.keys(data).sort(),
        files.map((f) => f.path),
      ),
    "Project tree does not match the captured sources",
  );
  function fingerprint(key: "mode" | "applied") {
    return digest(
      [
        ...directories.map((d) => JSON.stringify([d.path, 0o040000 | d[key]])),
        ...files.map((f) =>
          JSON.stringify([
            f.path,
            0o100000 | f[key],
            digest(Buffer.from(data[f.path])),
          ]),
        ),
      ]
        .sort()
        .join("\n"),
    );
  }
  return {
    version: 1 as const,
    directories,
    files,
    sha256: fingerprint("mode"),
    restoredSha256: fingerprint("applied"),
  };
}
export type ProjectTree = ReturnType<typeof describe>;
export function projectTree(p: SourceCapture) {
  if (!p.modes) return;
  return describe(p.modes, {
    ...p.files,
    ...p.local?.pending,
    ...p.local?.images,
    ...p.local?.pdfs,
  });
}
export function checkTree(tree: ProjectTree, data: Content) {
  const values = (rows: ProjectTree["files"]) =>
    Object.fromEntries(rows.map((r) => [r.path, r.mode]));
  const expected = describe(
    { directories: values(tree.directories), files: values(tree.files) },
    data,
  );
  requireCheck(isDeepStrictEqual(tree, expected), "Changed project tree");
}
export function verifyStore(copy: Snapshot) {
  const modes = copy.project!.modes!;
  const parents = new Set<string>();
  for (const [path, mode] of Object.entries(modes.files)) {
    requireCheck(mode === 0o600, "Unexpected private file mode");
    for (let d = dirname(path); d !== "."; d = dirname(d)) parents.add(d);
  }
  requireCheck(
    isDeepStrictEqual(copy.directories, [...parents].sort()) &&
      Object.values(modes.directories).every((m) => m === 0o700),
    "Unexpected private directory or mode",
  );
}
export function restoreTree(stage: string, data: Content, tree?: ProjectTree) {
  if (tree) {
    checkTree(tree, data);
    for (const d of tree.directories)
      mkdirSync(join(stage, d.path), { mode: 0o700 });
  }
  for (const [path, bytes] of Object.entries(data)) {
    requireCheck(exportPath(path), "Invalid local path");
    const file = join(stage, path);
    if (!tree) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
  }
  if (!tree) return;
  for (const f of tree.files) chmodSync(join(stage, f.path), f.applied);
  for (const d of tree.directories.slice().reverse())
    chmodSync(join(stage, d.path), d.applied);
  requireCheck(
    snapshot(stage).hash === tree.restoredSha256,
    "Restored project failed integrity check",
  );
}
