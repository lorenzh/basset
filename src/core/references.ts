import { posix } from "node:path";
import { decode, isSafe, type Entry, type Project } from "./paths.ts";

/** What one Markdown file points to. Links are firm references, mentions are paths in running text. */
export interface Scan {
  links: string[];
  folders: string[];
  unresolved: boolean;
  mentions: string[];
  missing: string[];
  /** Line of the first link that may not be opened. */
  unsafe: number | null;
  dynamic: boolean;
}

interface Reference {
  kind: "link" | "mention" | "example";
  target: string;
  line: number;
}

const INLINE_LINK = /(?<!\\)\]\(\s*(?:<([^>]*)>|([^\s()]+(?:\([^\s()]*\)[^\s()]*)*))/g;
const DEFINITION = /^ {0,3}\[(?!\^)[^\]]+\]:\s*(?:<([^>]*)>|(\S+))\s*(?:["'(].*)?$/g;
const HTML_LINK = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const EXTERNAL = /^(?:(?!file:)[a-z][a-z0-9+.-]*:|\/\/|#|$)/i;
const PLACEHOLDER = /[*{}<>$]/;
const TEXT_PATH = /^(?:\.{1,2}\/)*(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)+$/;
/** Resource directories of the Agent Skills format. A missing file here is a broken skill, elsewhere it may be an output. */
const RESOURCE = /^(?:\.\/)?(?:references|scripts|assets)\//;

function extract(text: string): Reference[] {
  const found: Reference[] = [];
  let fence = "";
  for (const [index, source] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(source);
    if (marker && !fence && !marker[2]!.includes("`")) {
      fence = marker[1]!;
      continue;
    }
    if (marker && fence && marker[1]!.startsWith(fence) && !marker[2]!.trim()) {
      fence = "";
      continue;
    }
    let prose = source;
    if (!fence) {
      const visible = source.replace(/(`+)[^`]*\1/g, "");
      for (const pattern of [INLINE_LINK, DEFINITION, HTML_LINK]) {
        for (const match of visible.matchAll(pattern)) {
          const target = (match[1] ?? match[2] ?? "").trim();
          if (!EXTERNAL.test(target)) found.push({ kind: "link", target, line });
        }
        prose = prose.replace(pattern, " ");
      }
    }
    for (const [token] of prose.matchAll(/[^\s`"'()[\],;:|=<>#]+/g)) {
      const target = token.replace(/^\*+|[*.!?]+$/g, "");
      if (target.includes("/") && TEXT_PATH.test(target)) {
        found.push({ kind: fence ? "example" : "mention", target, line });
      }
    }
  }
  return found;
}

/** Project path of a target, or null when it leaves the project or uses characters outside the path contract. */
function resolveTarget(target: string, base: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(target.replace(/[?#].*$/, ""));
  } catch {
    return null;
  }
  if (path.startsWith("/")) return null;
  const resolved = posix.join(base, path).replace(/\/$/, "");
  return isSafe(resolved) ? resolved : null;
}

function inside(path: string, directory: string): boolean {
  return path.startsWith(`${directory}/`);
}

export async function scan(project: Project, file: string, skill: string): Promise<Scan> {
  const result: Scan = {
    links: [],
    folders: [],
    unresolved: false,
    mentions: [],
    missing: [],
    unsafe: null,
    dynamic: false,
  };
  if (!/\.(?:md|markdown)$/i.test(file)) return result;
  const text = decode(await project.read(file));
  if (text === null) return { ...result, dynamic: true, unresolved: true };

  const here = posix.dirname(file);
  const missing = new Set<string>();
  for (const { kind, target, line } of extract(text)) {
    if (kind === "link") {
      if (PLACEHOLDER.test(target)) {
        result.unresolved = true;
        result.dynamic = true;
        continue;
      }
      let path = resolveTarget(target, here);
      let state: Entry = path === null ? "unsafe" : await project.probe(path);
      // The skill format also allows paths from the skill root in nested files.
      if (state === "missing" && inside(file, skill) && !target.startsWith("..")) {
        const fromSkill = resolveTarget(target, skill);
        const other = fromSkill === null ? "missing" : await project.probe(fromSkill);
        if (other !== "missing") [path, state] = [fromSkill, other];
      }
      if (path === null || state === "unsafe") result.unsafe ??= line;
      else if (state === "file") result.links.push(path);
      else if (state === "missing") missing.add(`Line ${line} · Missing local reference · ${path}`);
      else {
        result.folders.push(path);
        if (!inside(`${path}/`, skill)) result.dynamic = true;
      }
      continue;
    }

    const candidates = new Set([here, skill, ""].map((base) => resolveTarget(target, base)));
    candidates.delete(null);
    let known = false;
    for (const path of candidates) {
      const state = await project.probe(path!);
      if (state === "file") result.mentions.push(path!);
      if (state === "unsafe") result.dynamic = true;
      known ||= state !== "missing";
    }
    if (kind === "example" || known) continue;
    if (!candidates.size) result.dynamic = true;
    else if (inside(file, skill) && RESOURCE.test(target)) {
      missing.add(`Line ${line} · Missing local reference · ${posix.join(skill, target)}`);
    }
  }
  result.missing = [...missing];
  return result;
}
