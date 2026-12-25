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
  // Mask whole values before head/tail sampling can separate a secret from its key.
  function redact(text: string) {
    return text
      .replace(
        /((?:authorization|password|token|api[_-]?key|secret)["']?\s*[:=]\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:bearer\s+)?[^\s,;]+)/gi,
        "$1[redacted]",
      )
      .replace(/\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{16,}/g, "[redacted]");
  }
  function add(key: string, body: string, limit: number) {
    const size = Math.min(limit, remaining);
    if (size < 80) {
      skipped++;
      return;
    }
    body = redact(body);
    if (body.length > size) {
      skipped++;
      body =
        body.slice(0, size / 2) + "\n[truncated]\n" + body.slice(-size / 2);
    }
    remaining -= body.length;
    evidence[key] = body;
  }
  const executions = events.filter((e) => e.kind === "execute");
  // Leave room for execution results even after a large diff.
  const reserve = Math.min(16000, executions.length * 3600);
  remaining -= reserve;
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
  remaining += reserve;
  for (const e of executions) {
    const raw = (e.rawInput as { command?: unknown })?.command;
    const command =
      typeof raw === "string"
        ? raw
        : Array.isArray(raw)
          ? raw.join(" ")
          : e.title;
    const parts: [string, string][] = [];
    for (const [label, value] of [
      ["Stdout", e.stdout],
      ["Stderr", e.stderr],
      ["Terminal", e.output],
      ["Result", e.resultText],
    ] as const) {
      if (value === null) {
        skipped++;
        parts.push([label, "[omitted, too large]"]);
      } else if (value && !parts.some(([, v]) => v === value))
        parts.push([label, value]);
    }
    if (!parts.length && Array.isArray(e.content)) {
      const text = e.content
        .map((x) => x?.content?.text)
        .filter((x) => typeof x === "string")
        .join("\n");
      if (text) parts.push(["Output", text]);
    }
    if (!parts.length) parts.push(["Output", "[not captured]"]);
    // Bound each part independently. A long shell script must never clip
    // the adapter status, exit code or a short diagnostic on stderr.
    const budget = Math.min(
      3600,
      Math.floor(remaining / (executions.length - commands)),
    );
    const clip = (value: string, limit: number, output = false) => {
      value = redact(value);
      if (value.length <= limit) return value;
      skipped++;
      // Preserve short named results from the middle of verbose test output.
      // Keep them verbatim, bounded and explicitly separate from the exit status.
      if (output && limit >= 360) {
        const edge = Math.floor(limit / 4);
        const middle = value.slice(edge, -edge).split("\n").slice(1, -1);
        const checks = middle.filter(
          (line) =>
            /^\s*(?:PASS|FAIL|CHECK|ASSERT|ok|not ok|✓|✗)(?:\s|:)/i.test(
              line,
            ) && line.length <= 220,
        );
        const selected: string[] = [];
        let room = limit - 2 * edge - 40;
        for (const line of checks) {
          if (line.length + 1 > room) continue;
          selected.push(line);
          room -= line.length + 1;
        }
        if (selected.length)
          return [
            value.slice(0, edge),
            "[truncated]",
            ...selected,
            "[truncated]",
            value.slice(-edge),
          ].join("\n");
      }
      const half = Math.floor((limit - 16) / 2);
      return value.slice(0, half) + "\n[truncated]\n" + value.slice(-half);
    };
    const header =
      "Command: " +
      clip(command || "unreported", Math.max(40, Math.floor(budget / 3))) +
      "\nACP status: " +
      (e.status || "unknown") +
      "\nExit code: " +
      (e.exitCode ?? "not reported");
    const limit = Math.max(
      40,
      Math.floor((budget - header.length) / parts.length) - 14,
    );
    add(
      "command-" + ++commands,
      header +
        parts
          .map(
            ([label, value]) => "\n" + label + ":\n" + clip(value, limit, true),
          )
          .join(""),
      budget,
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
    " ACP execute calls (oldest first). " +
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
export function snapshot(cwd: string, strict = false) {
  const files: Record<string, string> = Object.create(null);
  const { complete, omitted } = scan(cwd, (path, text) => {
    files[path] = text;
  });
  if (!complete || (strict && omitted))
    throw Error("Incomplete fixture snapshot");
  return files;
}
