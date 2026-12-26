import type { Case, Check, Rule, Turn, TurnObservation, ResultRow } from "./types.ts";
export interface Step {
  prompt: string;
  rules: Rule[];
  from: Map<string, number>;
  dropped: string[];
}

export function activeRules(test: Case): Step[] {
  let turns: Turn[];
  switch (test.kind) {
    case "behavior":
      turns = [{ prompt: test.prompt, set: test.checks, drop: [] }];
      break;
    case "discovery":
      turns = [
        {
          prompt: test.prompt,
          set: [{ key: "access", check: { op: "access", signal: test.expect } }],
          drop: [],
        },
      ];
      break;
    case "conversation":
      turns = test.turns;
      break;
    default:
      return [];
  }
  const active = new Map<string, Rule>();
  const from = new Map<string, number>();
  return turns.map((turn, i) => {
    for (const key of turn.drop) {
      active.delete(key);
      from.delete(key);
    }
    for (const rule of turn.set) {
      active.set(rule.key, rule);
      from.set(rule.key, i + 1);
    }
    return { prompt: turn.prompt, rules: [...active.values()], from: new Map(from), dropped: turn.drop };
  });
}

type Judgment = Pick<ResultRow, "status" | "basis" | "reason" | "evidence">;
export function evidenceIds(ids: string[] | undefined) {
  return [...new Set((ids ?? []).filter((s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,127}$/.test(s)))];
}

function access(check: Extract<Check, { op: "access" }>, turn: TurnObservation) {
  const signals = turn.access ?? [];
  const seen = signals.some((s) => s === "native" || s === "content" || s === "loaded");
  if (check.signal === "none") return seen ? false : turn.accessComplete ? true : undefined;
  if (signals.includes(check.signal) || (seen && check.signal === "loaded")) return true;
  return turn.accessComplete ? false : undefined;
}

export function judge(rule: Rule, turns: TurnObservation[], start: number): Judgment {
  const observation = turns.at(-1);
  const check = rule.check;
  let evidence = evidenceIds(observation?.evidence);
  let basis: Judgment["basis"] = "observation";
  let matched: boolean | undefined;
  let reason = check.op as string;
  if (observation) {
    const text = observation.answer;
    switch (check.op) {
      case "answer.eq":
        if (typeof text === "string") matched = text.trim() === check.text;
        break;
      case "answer.contains":
        if (typeof text === "string") matched = text.includes(check.text);
        break;
      case "answer.absent":
        if (typeof text === "string") matched = !text.includes(check.text);
        break;
      case "file.eq": {
        const files = observation.files;
        if (files && Object.hasOwn(files, check.path) && files[check.path] !== undefined)
          matched = files[check.path] === check.text;
        break;
      }
      case "workspace.unchanged":
      case "write.never": {
        const history = turns.slice(start - 1);
        const guard = check.op === "write.never";
        const violation = history.find(
          (t) => evidenceIds(t.evidence).length && (guard ? t.wrote === true : t.unchanged === false),
        );
        if (violation) {
          matched = false;
          if (guard) basis = "policy";
          evidence = evidenceIds(violation.evidence);
        } else if (
          history.every(
            (t) => evidenceIds(t.evidence).length && (guard ? t.wrote === false : t.unchanged === true),
          )
        ) {
          matched = true;
          evidence = evidenceIds(history.flatMap((t) => t.evidence));
        }
        break;
      }
      case "access":
        basis = "protocol";
        matched = access(check, observation);
        reason =
          "access " +
          check.signal +
          "; observed " +
          (["native", "content", "loaded"]
            .filter((s) => observation.access?.some((x) => x === s))
            .join(", ") || "no visible signal");
        break;
      case "review": {
        basis = "review";
        // A self-reported pass from the execution adapter cannot establish
        // independent calibration. Preserve the observed turn as the source.
        reason = "Independent review required";
        break;
      }
    }
  }
  if (!evidence.length || matched === undefined)
    return { status: "unclear", basis, reason: reason + ": insufficient evidence", evidence };
  return {
    status: matched ? "pass" : "fail",
    basis,
    reason: reason + (matched ? ": satisfied" : ": violated"),
    evidence,
  };
}
