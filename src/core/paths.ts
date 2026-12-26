import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

/**
 * Alphabet of the path pattern in schema/, applied per segment. It rules out "..", hidden names, spaces and control
 * characters. Unlike the schema it accepts dots in directory names, which occur inside skill trees.
 */
const SEGMENT = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/;

export type Entry = "file" | "directory" | "missing" | "unsafe";

export function isSafe(path: string): boolean {
  return path.split("/").every((segment) => SEGMENT.test(segment));
}

/** Messages carry a place and a fixed reason. Never attach a cause, Node errors quote absolute paths. */
export function fail(place: string, reason: string): Error {
  return new Error(`${place} · ${reason}`);
}

export async function readRegular(file: string, label: string): Promise<Buffer> {
  let handle: FileHandle | undefined;
  try {
    // NOFOLLOW and NONBLOCK are missing on Windows. NONBLOCK keeps a named pipe from hanging the run.
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    if ((await handle.stat()).isFile()) return await handle.readFile();
  } catch {
    // Reported below without the original message.
  } finally {
    await handle?.close();
  }
  throw fail(label, "fehlt oder ist nicht als reguläre Datei lesbar");
}

export function decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Reads below one project root. Every file is read once, so its hash and its parsed content belong together. */
export class Project {
  readonly root: string;
  readonly hashes = new Map<string, string>();
  readonly #content = new Map<string, Buffer>();

  constructor(root: string) {
    this.root = root;
  }

  /** Checks each path component without following links. */
  async probe(path: string): Promise<Entry> {
    if (!isSafe(path)) return "unsafe";
    const segments = path.split("/");
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const last = depth === segments.length;
      try {
        const stat = await lstat(join(this.root, ...segments.slice(0, depth)));
        if (stat.isDirectory()) {
          if (last) return "directory";
        } else if (stat.isFile()) {
          return last ? "file" : "missing";
        } else {
          return "unsafe";
        }
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unsafe";
      }
    }
    return "missing";
  }

  async entry(path: string): Promise<Exclude<Entry, "unsafe">> {
    if (!isSafe(path)) throw new Error("Unzulässiger relativer Projektpfad");
    const state = await this.probe(path);
    if (state === "unsafe") throw fail(path, "Link, Sonderdatei oder kein Zugriff");
    return state;
  }

  async read(path: string): Promise<Buffer> {
    const known = this.#content.get(path);
    if (known) return known;
    if ((await this.entry(path)) !== "file") throw fail(path, "Datei fehlt oder ist nicht regulär");
    const bytes = await readRegular(join(this.root, path), path);
    this.#content.set(path, bytes);
    this.hashes.set(path, createHash("sha256").update(bytes).digest("hex"));
    return bytes;
  }

  async tree(directory: string): Promise<string[]> {
    const names = await readdir(join(this.root, directory)).catch(() => {
      throw fail(directory, "Verzeichnis nicht lesbar");
    });
    const files: string[] = [];
    for (const name of names.sort()) {
      if (!SEGMENT.test(name)) {
        throw fail(directory, "enthält einen versteckten Eintrag oder einen Namen mit unzulässigen Zeichen");
      }
      const child = `${directory}/${name}`;
      if ((await this.entry(child)) === "directory") files.push(...(await this.tree(child)));
      else files.push(child);
    }
    return files;
  }
}
