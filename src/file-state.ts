import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readlinkSync,
} from "node:fs";
import { join } from "node:path";

export type FileState =
  | { kind: "file"; digest?: string }
  | { kind: "directory" | "absent" | "unknown" };

const maxBytes = 1024 * 1024;

const safe = (path: string) =>
  !/[\\\0]|^[a-z]:/i.test(path) &&
  path.split("/").every((part) => part && part !== "." && part !== "..");

/**
 * Inspect one path without following links. Anything unsafe or unreadable is
 * "unknown". Files over 1 MiB are reported without a digest.
 */
export function fileState(
  root: string,
  relativePath: string,
  linkOnly = false,
): FileState {
  if (!safe(relativePath)) return { kind: "unknown" };
  let fd: number | undefined;
  try {
    let path = root;
    let stat = lstatSync(root);
    for (const part of relativePath.split("/")) {
      if (!stat.isDirectory()) return { kind: "unknown" };
      path = join(path, part);
      const next = lstatSync(path, { throwIfNoEntry: false });
      if (!next) return { kind: "absent" };
      stat = next;
    }
    if (linkOnly) {
      if (!stat.isSymbolicLink()) return { kind: "absent" };
      return {
        kind: "file",
        digest: createHash("sha256")
          .update(readlinkSync(path, { encoding: "buffer" }))
          .digest("hex"),
      };
    }
    if (stat.isDirectory()) return { kind: "directory" };
    if (!stat.isFile() || stat.nlink !== 1) return { kind: "unknown" };
    if (stat.size > maxBytes) return { kind: "file" };

    fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.size !== stat.size
    )
      return { kind: "unknown" };

    // One spare byte detects a file that grows while it is being read.
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== stat.size) return { kind: "unknown" };
    return {
      kind: "file",
      digest: createHash("sha256")
        .update(buffer.subarray(0, length))
        .digest("hex"),
    };
  } catch {
    return { kind: "unknown" };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
