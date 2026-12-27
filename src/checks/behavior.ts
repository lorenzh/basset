import type { LiveObservation } from "../core/types.ts";
import { basename } from "node:path";
import type {
  Activation,
  Assertion,
  Finding,
  Material,
  SkillActivation,
} from "./types.ts";

/** Score the recorded load, independently of adapter coverage. */
export function gradeActivation(
  expectation: keyof Activation,
  state: SkillActivation["state"],
): Pick<Finding, "activation" | "status" | "reason"> {
  const loaded = state === "native" || state === "content" || state === "path";
  return {
    activation: loaded ? "loaded" : "not-loaded",
    status: (expectation === "load") === loaded ? "pass" : "fail",
    reason: loaded
      ? "skill-" + state
      : state === "attempt"
        ? "skill-attempt"
        : "skill-not-loaded",
  };
}

export function checkActivation(
  expect: Activation,
  session: LiveObservation,
  material: Pick<Material, "skills" | "inputs">,
): Finding[] {
  const blocked = (reason: string): Finding[] => [
    { id: "execution", basis: "protocol", status: "blocked", reason },
  ];
  if (session.blocked) return blocked(session.blocked.reason);
  const turn = session.turns[0];
  if (session.turns.length !== 1 || turn?.turn !== 1)
    return blocked("missing-turn");

  // A complete registration record is required even if no access matched.
  // Never score a missing, duplicate or unbound record as a successful avoid.
  const entries = turn.activation;
  if (!entries || entries.length !== material.skills.length)
    return blocked("incomplete-activation-log");
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  if (byName.size !== entries.length)
    return blocked("ambiguous-activation-log");
  for (const dir of material.skills) {
    const entry = byName.get(basename(dir));
    const input = material.inputs.find((row) => row.path === dir + "/SKILL.md");
    if (
      !entry ||
      !input ||
      !/^[a-f0-9]{64}$/.test(input.sha256) ||
      entry.digest !== input.sha256 ||
      !turn.evidence.includes("skill-" + entry.digest) ||
      !["native", "content", "path", "attempt", "unknown"].includes(entry.state)
    )
      return blocked("unbound-activation-log");
  }

  const rows: Finding[] = [];
  for (const key of ["load", "avoid"] as const) {
    for (const name of expect[key] ?? []) {
      const match = byName.get(name);
      if (!match) return blocked("unbound-activation-log");
      rows.push({
        id: key + "-" + name,
        basis: "access",
        turn: turn.turn,
        ...gradeActivation(key, match.state),
        evidence: ["skill-" + match.digest],
      });
    }
  }
  return rows;
}

function textMatches(
  value: string,
  op: "contains" | "equals" | "absent",
  expected: string,
) {
  return op === "equals"
    ? value === expected
    : op === "contains"
      ? value.includes(expected)
      : !value.includes(expected);
}

export function checkBehavior(
  assertions: Assertion[],
  session: LiveObservation,
): Finding[] {
  const turn = session.turns.at(-1);
  return assertions.map((rule): Finding => {
    const row = (status: boolean | undefined, reason: string): Finding => ({
      id: rule.id,
      basis: "observation",
      turn: turn?.turn,
      status: status === undefined ? "unknown" : status ? "pass" : "fail",
      reason,
    });
    if (!turn || session.blocked) return row(undefined, "incomplete-session");
    if (rule.type === "command") {
      const match =
        session.commandResults?.filter((c) => c.id === rule.id) ?? [];
      if (match.length !== 1) return row(undefined, "command-unobserved");
      const result = match[0];
      return {
        ...row(
          result.exit === null ? undefined : result.exit === 0,
          result.reason,
        ),
        evidence: ["output-" + result.outputHash],
      };
    }
    const reason = rule.type + "-" + rule.op;
    if (rule.type === "answer")
      return typeof turn.answer === "string"
        ? row(textMatches(turn.answer.trim(), rule.op, rule.value), reason)
        : row(undefined, "answer-unobserved");
    const path = rule.path;
    if (!turn.files || !Object.hasOwn(turn.files, path) || !turn.directories)
      return row(undefined, "path-unobserved");
    const after = turn.files[path],
      before = turn.beforeFiles?.[path];
    const dir = turn.directories.includes(path);
    if (rule.op === "missing") return row(after === null && !dir, reason);
    if (
      rule.op === "created" &&
      (!turn.beforeFiles || !Object.hasOwn(turn.beforeFiles, path))
    )
      return row(undefined, "initial-path-unobserved");
    if (rule.type === "directory")
      return row(dir && (rule.op === "exists" || before === null), reason);
    if (dir || after === null) return row(false, "file-not-found");
    if (rule.op === "exists") return row(true, reason);
    if (rule.op === "created") return row(before === null, reason);
    if (typeof after !== "string") return row(undefined, "unreadable-text");
    if ("value" in rule)
      return row(textMatches(after, rule.op, rule.value), reason);
    if (before === null || turn.beforeDirectories?.includes(path))
      return row(false, "initial-file-not-found");
    return row(
      typeof before === "string"
        ? (after !== before) === (rule.op === "changed")
        : undefined,
      reason,
    );
  });
}
