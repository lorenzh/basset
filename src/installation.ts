import { readFileSync, realpathSync } from "node:fs";
import { resolve, posix } from "node:path";
import { parseArgs } from "node:util";
import { catalog, skillFiles } from "./plan.ts";

type Access = "expected" | "other" | "different-content" | "unknown";
type Target = { skill: string; path: string; text: string; cwd: string };

// Parse only direct file reads. Never evaluate shell text from a transcript.
function codex(
  item:
    | {
        type?: string;
        exit_code?: number;
        command?: string;
        aggregated_output?: string;
      }
    | undefined,
  t: Target,
): Access[] {
  if (
    item?.type !== "command_execution" ||
    item.exit_code !== 0 ||
    typeof item.command !== "string"
  )
    return [];
  let command =
    item.command.match(/^(?:\/[^ ]+\/)?(?:bash|sh|zsh) -l?c '([^']+)'$/)?.[1] ??
    item.command;
  if (!command.includes("SKILL.md")) return [];
  const head =
    command.match(/^head -(?:n )?\d+ ([\w./-]+)$/) ??
    command.match(/^cat ([\w./-]+) \| head -(?:n )?\d+$/);
  if (head) command = "cat " + head[1];
  if (!/^cat (?:-- )?[\w./ -]+$/.test(command))
    return command.includes("/" + t.skill + "/SKILL.md") ? ["unknown"] : [];
  const paths = command.replace(/^cat (?:-- )?/, "").split(/ +/);
  const out = item.aggregated_output;
  const results: Access[] = [];
  const sections =
    typeof out === "string" ? out.split(/(?=^---\r?\nname: )/m) : [];
  for (const [index, file] of paths.entries()) {
    const dir = posix.dirname(posix.resolve(t.cwd, file));
    if (posix.basename(file) !== "SKILL.md" || posix.basename(dir) !== t.skill)
      continue;
    if (dir !== t.path) results.push("other");
    else if (
      typeof out !== "string" ||
      !out.trim() ||
      /\[truncated\]|output truncated/i.test(out)
    )
      results.push("unknown");
    else if (paths.length === 1)
      results.push(
        out.trim() === t.text.trim()
          ? "expected"
          : head
            ? "unknown"
            : "different-content",
      );
    else
      results.push(
        sections.length === paths.length &&
          sections[index].trim() === t.text.trim()
          ? "expected"
          : "unknown",
      );
  }
  return results;
}

export function inspected(trace: string, client: string, t: Target) {
  const reads: Access[] = [];
  const calls = new Map<string, string>();
  const files = new Map<string, string>();
  let pending = false,
    finished = false;
  const body = t.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
  for (const line of trace.split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      throw Error("Invalid private JSONL transcript");
    }
    if (!e || typeof e !== "object" || finished)
      throw Error("Expected one client session");
    if (client === "codex") {
      if (e.type === "item.completed") reads.push(...codex(e.item, t));
      if (e.type === "turn.completed") finished = true;
      continue;
    }
    if (e.type === "result") {
      finished = e.subtype === "success" && !e.is_error;
      continue;
    }
    const blocks = e.message?.content;
    if (!Array.isArray(blocks)) continue;
    if (e.type === "assistant") {
      for (const b of blocks)
        if (
          b?.type === "tool_use" &&
          b.name === "Skill" &&
          typeof b.input?.skill === "string" &&
          typeof b.id === "string"
        )
          calls.set(b.id, b.input.skill);
        else if (
          b?.type === "tool_use" &&
          b.name === "Read" &&
          typeof b.id === "string" &&
          typeof b.input?.file_path === "string"
        ) {
          const path = posix.resolve(t.cwd, b.input.file_path);
          if (path.endsWith("/" + t.skill + "/SKILL.md")) files.set(b.id, path);
        }
    }
    if (e.type !== "user") continue;
    for (const b of blocks) {
      if (b?.type === "tool_result") {
        const path = files.get(b.tool_use_id);
        if (path) {
          files.delete(b.tool_use_id);
          const f = e.tool_use_result?.file;
          if (
            b.is_error ||
            f?.filePath !== path ||
            typeof f.content !== "string" ||
            !f.content.trim()
          )
            reads.push("unknown");
          else if (posix.dirname(path) !== t.path) reads.push("other");
          else if (f.startLine !== 1 || f.numLines !== f.totalLines)
            reads.push("unknown");
          else
            reads.push(
              f.content.trim() === t.text.trim()
                ? "expected"
                : "different-content",
            );
          continue;
        }
        const name = calls.get(b.tool_use_id);
        calls.delete(b.tool_use_id);
        if (name?.split(":").at(-1) !== t.skill) continue;
        if (pending) reads.push("unknown");
        pending =
          !!name &&
          !b.is_error &&
          e.tool_use_result?.success === true &&
          e.tool_use_result.commandName === name;
        if (!pending) reads.push("unknown");
      } else if (pending && b?.type === "text" && typeof b.text === "string") {
        const m =
          /^Base directory for this skill: ([^\r\n]+)\r?\n\r?\n([\s\S]*)$/.exec(
            b.text,
          );
        pending = false;
        if (!m) reads.push("unknown");
        else if (posix.resolve(t.cwd, m[1]) !== t.path) reads.push("other");
        else
          reads.push(
            body &&
              (m[2].trim() === body ||
                (m[2].trim().startsWith(body) &&
                  /^\s*\n\s*ARGUMENTS:/.test(m[2].trim().slice(body.length))))
              ? "expected"
              : "different-content",
          );
      }
    }
  }
  if (
    pending ||
    files.size ||
    [...calls.values()].some((name) => name.split(":").at(-1) === t.skill)
  )
    reads.push("unknown");
  const wrong = reads.some((r) => r === "other" || r === "different-content");
  const status = wrong
    ? "conflict"
    : finished && reads.length && !reads.includes("unknown")
      ? "verified"
      : "unknown";
  return { status, reads };
}

export function installation(args: string[]) {
  const str = { type: "string" } as const;
  const { values: v } = parseArgs({
    args,
    options: {
      repo: str,
      installed: str,
      skill: str,
      trace: str,
      client: str,
      "client-path": str,
      cwd: str,
    },
  });
  if (
    !v.skill ||
    !v.installed ||
    !v.trace !== !v.client ||
    (v.client && !["claude", "codex"].includes(v.client))
  )
    throw Error(
      "Supply --skill and --installed, plus --client claude|codex for a trace",
    );
  const root = resolve(v.repo ?? ".");
  const suite = catalog(root).get(v.skill);
  if (!suite) throw Error("Unknown skill");
  const expected = skillFiles(root, suite.dir);
  let matches = false;
  try {
    const actual = skillFiles(realpathSync(v.installed), ".");
    matches =
      Object.keys(actual).length === Object.keys(expected).length &&
      Object.entries(expected).every(([k, s]) => actual[k] === s);
  } catch {
    throw Error("Cannot inspect installed skill files");
  }
  const cwd = resolve(v.cwd ?? ".");
  const target = {
    skill: v.skill,
    path: resolve(cwd, v["client-path"] ?? resolve(v.installed)),
    text: expected["SKILL.md"],
    cwd,
  };
  if (posix.basename(target.path) !== v.skill)
    throw Error("Client directory must end with the requested skill name");
  const access = v.trace
    ? inspected(readFileSync(v.trace, "utf8"), v.client!, target)
    : undefined;
  const status = !matches ? "modified" : (access?.status ?? "installed");
  console.log(
    JSON.stringify({ skill: v.skill, status, filesMatch: matches, access }),
  );
  process.exitCode =
    status === "unknown"
      ? 2
      : status === "modified" || status === "conflict"
        ? 1
        : 0;
}
