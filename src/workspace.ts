import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Event } from "./agent.ts";
import type { Case } from "./plan.ts";

export function stage(task: Case, agent: string) {
  const root = agent === "claude" ? ".claude/skills" : ".agents/skills";
  const files = { ...task.files };
  for (const [path, text] of Object.entries(task.bundle))
    files[root + "/" + path] = text;
  const staged = task.requested.filter((id) =>
    Object.hasOwn(task.bundle, id + "/SKILL.md"),
  );
  return { root, files, staged };
}

// Only sent to the configured reviewer and kept in the private run directory.
export function capture(
  cwd: string,
  originals: Record<string, string>,
  events: Event[],
) {
  const evidence: Record<string, string> = {};
  let remaining = 32000,
    skipped = 0,
    changes = 0,
    fixtures = 0,
    commands = 0;
  function add(key: string, body: string, limit: number) {
    const size = Math.min(limit, remaining);
    if (size < 80) {
      skipped++;
      return;
    }
    if (body.length > size) {
      skipped++;
      body =
        body.slice(0, size / 2) + "\n[truncated]\n" + body.slice(-size / 2);
    }
    remaining -= body.length;
    evidence[key] = body
      .replace(
        /(authorization:\s*(?:bearer\s+)?|(?:password|token|api[_-]?key|secret)\s*[:=]\s*)[^\s,;]+/gi,
        "$1[redacted]",
      )
      .replace(/\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{16,}/g, "[redacted]");
  }
  const { seen, complete, omitted } = scan(cwd, (path, text) => {
    const tracked = Object.hasOwn(originals, path);
    if (!tracked || originals[path] !== text)
      add(
        "change-" + ++changes,
        (tracked ? "Modified " : "Created ") +
          path +
          "\nFinal content:\n" +
          text,
        6000,
      );
  });
  skipped += omitted;
  if (complete)
    for (const path of Object.keys(originals)) {
      if (
        !seen.has(path) &&
        !secret.test(path) &&
        !lstatSync(join(cwd, path), { throwIfNoEntry: false })
      )
        add("change-" + ++changes, "Deleted " + path, 512);
    }
  // Keep the latest command results first when output must be bounded.
  for (const e of [...events].reverse()) {
    if (e.kind !== "execute") continue;
    const raw = (e.rawInput as { command?: unknown })?.command;
    const command =
      typeof raw === "string"
        ? raw
        : Array.isArray(raw)
          ? raw.join(" ")
          : e.title;
    const output =
      e.output ??
      (e.content as { content?: { text?: string } }[] | undefined)
        ?.map((x) => x.content?.text)
        .filter(Boolean)
        .join("\n");
    add(
      "command-" + ++commands,
      "Command: " +
        (command || "unreported") +
        "\nACP status: " +
        (e.status || "unknown") +
        "\nExit code: " +
        (e.exitCode ?? "not reported") +
        "\nOutput:\n" +
        (output || "[not captured]"),
      1800,
    );
  }
  for (const [path, text] of Object.entries(originals)) {
    if (!secret.test(path))
      add("fixture-" + ++fixtures, path + "\n" + text, 5000);
  }
  evidence.coverage =
    "Final workspace compared with starting fixtures. " +
    changes +
    " file changes observed. " +
    commands +
    " ACP execute calls (newest first). " +
    skipped +
    " omissions or truncations. Skill directories, VCS metadata and dependency caches excluded. Tool completion alone does not establish a passing test.";
  return { evidence, summary: { changes, commands, skipped } };
}

const secret =
  /(?:^|\/)(?:\.env(?:\..*)?|credentials(?:\.json)?|id_rsa|.*\.(?:pem|key|p12))$/i;

function scan(cwd: string, visit: (path: string, text: string) => void) {
  let entries = 0,
    skipped = 0;
  const seen = new Set<string>();
  function walk(dir: string, depth: number) {
    if (depth > 10) {
      skipped++;
      return;
    }
    for (const name of readdirSync(join(cwd, dir)).sort()) {
      if (++entries > 512) {
        skipped++;
        break;
      }
      const path = join(dir, name);
      if (
        /(^|\/)(\.agents|\.claude)\/skills$/.test(path) ||
        [".git", "node_modules", "__pycache__", ".venv"].includes(name)
      )
        continue;
      seen.add(path);
      if (secret.test(path)) {
        skipped++;
        continue;
      }
      const full = join(cwd, path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) {
        walk(path, depth + 1);
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128000) {
        skipped++;
        continue;
      }
      const text = readFileSync(full, "utf8");
      if (text.includes("\0") || text.includes("\uFFFD")) {
        skipped++;
        continue;
      }
      visit(path, text);
    }
  }
  try {
    walk("", 0);
  } catch {
    skipped++;
    entries = 513;
  }
  return { seen, complete: entries <= 512, omitted: skipped };
}
export function snapshot(cwd: string) {
  const files: Record<string, string> = Object.create(null);
  const { complete } = scan(cwd, (path, text) => {
    files[path] = text;
  });
  if (!complete) throw Error("Incomplete fixture snapshot");
  return files;
}
