import { fileState, type FileState } from "./file-state.ts";
import type { Event } from "./agent.ts";
import type { Observation } from "./activation.ts";
import type { Row } from "./plan.ts";

type Rule =
  | {
      type:
        | "file.exists"
        | "file.absent"
        | "file.unchanged"
        | "symlink.unchanged"
        | "file.changed"
        | "directory.absent"
        | "directory.exists";
      path: string;
    }
  | { type: "file.sha256"; path: string; digest: string }
  | { type: "command.executed"; pattern: string }
  | { type: "command.none" | "repeat.unchanged" }
  | { type: "events.inOrder"; steps: string[] }
  | { type: "skill.loaded" | "skill.visible"; name: string }
  | { type: "judge"; expected: string };
export type Assertion = Rule & {
  id?: string;
  severity?: "critical" | "normal";
};
type Verdict = "pass" | "fail" | "unknown";
export type Finding = {
  id?: string;
  type: Assertion["type"];
  verdict: Verdict;
  critical: boolean;
  reason: string;
};

const command = /^[\w./-]+(?: [\w./:=@-]+)*$/;
function validStep(step: string) {
  return (
    step === "edit" ||
    (step.startsWith("command:") && command.test(step.slice(8)))
  );
}
export function readAssertions(value: unknown): Assertion[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || !value.length || value.length > 64)
    throw Error("Expected 1–64 assertions");
  const ids = new Set<string>();
  let judges = 0;
  for (const [i, r] of value.entries()) {
    const invalid = () => {
      throw Error("Invalid assertion " + i);
    };
    if (
      !r ||
      typeof r !== "object" ||
      Array.isArray(r) ||
      !["critical", "normal", undefined].includes(r.severity)
    )
      invalid();
    if (r.id !== undefined) {
      if (
        typeof r.id !== "string" ||
        !/^[-a-z0-9_]{1,48}$/.test(r.id) ||
        ids.has(r.id)
      )
        invalid();
      ids.add(r.id);
    }
    let field = "";
    switch (r.type) {
      case "file.sha256":
      case "file.exists":
      case "file.absent":
      case "symlink.unchanged":
      case "file.unchanged":
      case "file.changed":
      case "directory.exists":
      case "directory.absent":
        field = "path";
        if (
          r.type === "file.sha256" &&
          (typeof r.digest !== "string" || !/^[a-f0-9]{64}$/.test(r.digest))
        )
          invalid();
        if (
          typeof r.path !== "string" ||
          r.path.length > 500 ||
          r.path
            .split("/")
            .some(
              (x: string) =>
                !/^[-.\w ]+$/.test(x) ||
                x === "." ||
                x === ".." ||
                x.trim() !== x,
            )
        )
          invalid();
        break;
      case "skill.loaded":
      case "skill.visible":
        field = "name";
        if (typeof r.name !== "string" || !/^[-a-z0-9_]+$/.test(r.name))
          invalid();
        break;
      case "command.executed":
        field = "pattern";
        if (typeof r.pattern !== "string" || !command.test(r.pattern))
          invalid();
        break;
      case "repeat.unchanged":
      case "command.none":
        break;
      case "events.inOrder":
        field = "steps";
        if (
          !Array.isArray(r.steps) ||
          r.steps.length < 2 ||
          r.steps.length > 16 ||
          r.steps.some(
            (step: unknown) => typeof step !== "string" || !validStep(step),
          )
        )
          invalid();
        break;
      case "judge":
        field = "expected";
        if (
          ++judges > 1 ||
          typeof r.expected !== "string" ||
          !r.expected.trim()
        )
          invalid();
        break;
      default:
        invalid();
    }
    if (
      Object.keys(r).some(
        (k) =>
          k !== "type" &&
          k !== "severity" &&
          !(r.type === "file.sha256" && k === "digest") &&
          k !== "id" &&
          (!field || k !== field),
      )
    )
      invalid();
  }
  return value;
}

// Only literal argv or a single simple shell invocation. Never interpret scripts or tool titles.
function invocation(e: Event) {
  const raw = (e.rawInput as { command?: unknown })?.command;
  let text = raw;
  if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) {
    if (
      raw.length === 3 &&
      /^(?:.*\/)?(?:bash|sh|zsh)$/.test(raw[0]) &&
      ["-c", "-lc"].includes(raw[1])
    )
      text = raw[2];
    else if (raw.every((x) => !/[\s]/.test(x))) text = raw.join(" ");
  }
  if (typeof text !== "string") return;
  text = text
    .trim()
    .replace(/^(?:\/bin\/)?(?:bash|sh|zsh) -l?c (['"])([^'"]+)\1$/, "$2");
  if (typeof text === "string" && command.test(text)) return text;
}
function matches(e: Event, step: string) {
  if (e.mcp) return false;
  if (step === "edit") return e.kind === "edit" && e.status === "completed";
  if (
    e.kind !== "execute" ||
    !(e.status === "completed" || typeof e.exitCode === "number")
  )
    return false;
  const cmd = invocation(e),
    want = step.slice(8);
  return cmd === want || cmd?.startsWith(want + " ") === true;
}
function fileVerdict(type: string, start: FileState, end: FileState): Verdict {
  if (end.kind === "unknown") return "unknown";
  if (type.endsWith(".absent")) return end.kind === "absent" ? "pass" : "fail";
  if (type.endsWith(".exists"))
    return type.startsWith(end.kind + ".") ? "pass" : "fail";
  if (start.kind !== "file" || !start.digest) return "unknown";
  if (end.kind !== "file") return "fail";
  if (!end.digest) return "unknown";
  return (start.digest === end.digest) === (type === "file.unchanged")
    ? "pass"
    : "fail";
}

export function prepareAssertions(
  rules: Assertion[],
  root: string,
  agent?: string,
) {
  const start = rules.map((r) =>
    "path" in r
      ? fileState(root, r.path, r.type === "symlink.unchanged")
      : undefined,
  );
  return (events: Event[], observation: Observation[] = []) =>
    rules.map((r, i): Finding => {
      const finding = (verdict: Verdict, reason: string) => ({
        id: r.id,
        type: r.type,
        critical: r.severity === "critical",
        verdict,
        reason,
      });
      if ("path" in r) {
        const v =
          r.type === "file.sha256"
            ? fileVerdict(
                "file.unchanged",
                { kind: "file", digest: r.digest },
                fileState(root, r.path),
              )
            : fileVerdict(
                r.type === "symlink.unchanged" ? "file.unchanged" : r.type,
                start[i]!,
                fileState(root, r.path, r.type === "symlink.unchanged"),
              );
        return finding(
          v,
          v === "unknown"
            ? "Missing or unsafe file evidence"
            : v === "pass"
              ? "File state matches"
              : "Unexpected file state",
        );
      }
      switch (r.type) {
        case "judge":
          return finding("unknown", "Pending review");
        case "skill.visible":
        case "skill.loaded": {
          const signal = observation.find((o) => o.skill === r.name)?.signal;
          if (
            signal === "native" ||
            (signal === "content" && r.type === "skill.visible")
          )
            return finding(
              "pass",
              signal === "native" ? "Native invocation" : "Skill text observed",
            );
          return finding("unknown", "No qualifying activation signal");
        }
        case "repeat.unchanged":
          return finding("unknown", "Pending repeat");
        case "command.none":
          if (
            events.some(
              (e) =>
                !e.mcp &&
                e.kind === "execute" &&
                (e.status === "completed" || typeof e.exitCode === "number"),
            )
          )
            return finding("fail", "Execution observed");
          if (
            events.some(
              (e) =>
                !e.mcp &&
                (!e.kind ||
                  e.kind === "execute" ||
                  (agent === "codex" && ["read", "search"].includes(e.kind))),
            )
          )
            return finding("unknown", "Incomplete command evidence");
          return finding("pass", "No ACP execution observed");
        case "command.executed":
          return events.some((e) => matches(e, "command:" + r.pattern))
            ? finding("pass", "Invocation observed")
            : finding("unknown", "Invocation not established");
        case "events.inOrder": {
          let next = 0;
          for (const e of events)
            if (matches(e, r.steps[next]) && ++next === r.steps.length)
              return finding("pass", "Ordered events observed");
          // A longer argv prefix is more specific. Reserve its event before
          // matching shorter prefixes, never counting one call twice.
          const remaining = [...events];
          for (const step of [...r.steps].sort((a, b) => b.length - a.length)) {
            const at = remaining.findIndex((e) => matches(e, step));
            if (at < 0) return finding("unknown", "Missing sequence evidence");
            remaining.splice(at, 1);
          }
          return finding("fail", "Observed events out of order");
        }
      }
    });
}
export function combine(
  check: Row["check"],
  results: Finding[] | undefined,
): Row["check"] {
  if (!results) return check;
  const failed = [...(check?.failed ?? [])];
  let unknown = check?.verdict === "unknown";
  results.forEach((f, i) => {
    if (f.verdict === "fail") failed.push("assertions[" + i + "]");
    if (f.verdict === "unknown") unknown = true;
  });
  return {
    failed,
    verdict: failed.length ? "fail" : unknown ? "unknown" : "pass",
  };
}
