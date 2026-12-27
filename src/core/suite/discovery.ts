import { opendir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { fail, isSafe, type Project } from "../paths.ts";
import type { SuiteConfig } from "./api.ts";

const defaults = ["evals/**/*.test.json", "evals/**/*.spec.json"];
const depthLimit = 64;
const entryLimit = 50000;
const testLimit = 1000;

// Match one segment without interpreting user input as a regular expression.
// Retry only the most recent star. A wildcard never crosses a slash.
function match(part: string, name: string) {
  let i = 0,
    j = 0,
    star = -1,
    retry = 0;
  while (j < name.length) {
    if (part[i] === "?" || part[i] === name[j]) {
      i++;
      j++;
    } else if (part[i] === "*") {
      star = i++;
      retry = j;
    } else if (star >= 0) {
      i = star + 1;
      j = ++retry;
    } else return false;
  }
  while (part[i] === "*") i++;
  return i === part.length;
}

interface Pattern {
  parts: string[];
  index: number;
  positions: Set<number>;
}
function compile(glob: string, index: number): Pattern {
  const parts = glob.split("/");
  if (
    parts.length > depthLimit ||
    parts.some(
      (p) =>
        p.toLowerCase() === "node_modules" ||
        !isSafe(p.replace(/[*?]/g, "x")) ||
        (p.includes("**") && p !== "**"),
    )
  )
    throw Error(
      "Invalid test pattern: use safe relative segments, *, ? or a whole ** segment",
    );
  return { parts, index, positions: new Set([0]) };
}

// Carry only viable prefixes into each directory. ** can skip a segment
// of the pattern or consume another component of the path.
function advance(patterns: Pattern[], name: string) {
  const hits: number[] = [];
  const next: Pattern[] = [];
  for (const { parts, index, positions } of patterns) {
    const following = new Set<number>();
    for (let i of positions) {
      while (parts[i] === "**") following.add(i++);
      if (i < parts.length && match(parts[i], name)) following.add(i + 1);
    }
    for (const i of following) if (parts[i] === "**") following.add(i + 1);
    if (following.delete(parts.length)) hits.push(index);
    if (following.size) next.push({ parts, index, positions: following });
  }
  return { hits, next };
}

async function namesIn(project: Project, dir: string, remaining: number) {
  const names: { name: string; regular: boolean }[] = [];
  try {
    const entries = await opendir(join(project.root, dir));
    for await (const entry of entries) {
      if (names.length >= remaining) break;
      names.push({ name: entry.name, regular: entry.isFile() });
    }
  } catch {
    throw fail(dir || "Project", "Cannot read test directory");
  }
  return names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export async function testPaths(project: Project, cfg: SuiteConfig) {
  if (cfg.tests) return { paths: cfg.tests, warnings: [] as string[] };
  const patterns = cfg.include ?? defaults;
  const found = new Set<number>();
  const paths: string[] = [];
  let scanned = 0;
  async function visit(
    dir: string,
    include: Pattern[],
    exclude: Pattern[],
    depth: number,
  ) {
    if (depth > depthLimit)
      throw Error("Test discovery exceeds 64 path segments");
    const names = await namesIn(project, dir, entryLimit + 1 - scanned);
    scanned += names.length;
    if (scanned > entryLimit)
      throw Error("Test discovery exceeds 50000 directory entries");
    for (const { name, regular } of names) {
      if (name.startsWith(".") || name.toLowerCase() === "node_modules")
        continue;
      const selected = advance(include, name);
      const json = name.endsWith(".json") && selected.hits.length > 0;
      if (!json && (regular || !selected.next.length)) continue;
      const ignored = advance(exclude, name);
      if (ignored.hits.length) continue;
      const path = dir ? dir + "/" + name : name;
      if (path.length > 1024 || !isSafe(name))
        throw fail(dir || "Project", "Unsafe test discovery path");
      const st = await lstat(join(project.root, path)).catch(() => {
        throw fail(path, "Cannot inspect test path");
      });
      if (st.isDirectory()) {
        if (selected.next.length)
          await visit(path, selected.next, ignored.next, depth + 1);
      } else if (!st.isFile() || st.nlink !== 1) {
        throw fail(path, "Discovery refuses links and special files");
      } else if (json) {
        for (const i of selected.hits) found.add(i);
        paths.push(path);
        if (paths.length > testLimit)
          throw Error("Test discovery exceeds 1000 files");
      }
    }
  }
  await visit("", patterns.map(compile), (cfg.exclude ?? []).map(compile), 1);
  if (!paths.length)
    throw Error(
      "No test files found. Check include and exclude or add evals/**/*.test.json or evals/**/*.spec.json.",
    );
  const warnings = patterns.flatMap((p, i) =>
    found.has(i) || defaults.includes(p)
      ? []
      : ["unmatched-include-" + (i + 1)],
  );
  // Safe paths are ASCII, so code-unit and UTF-8 byte order agree.
  return { paths: paths.sort(), warnings };
}
