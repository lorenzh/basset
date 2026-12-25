import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { capabilityProfile } from "./activation.ts";
import { agents, type Command } from "./adapters.ts";
import { hash, json, type Job, type Row } from "./plan.ts";

function trialId(row: Row) {
  return JSON.stringify([row.key, row.agent, row.n]);
}

// Avoid installation paths in keys for bundled adapters on ephemeral runners.
function runtimeKeys(commands: Map<string, Command>, salt?: string) {
  const keys = new Map<string, string>();
  return (name: string) => {
    if (!keys.has(name)) {
      const [exe, ...args] = commands.get(name)!;
      const bundled = Object.hasOwn(agents, name);
      const files = bundled ? args : [exe, ...args];
      const inputs = files.map((arg) => {
        if (arg === process.execPath) return process.version;
        if (isAbsolute(arg) && existsSync(arg) && statSync(arg).isFile())
          return [
            bundled ? null : arg,
            createHash("sha256").update(readFileSync(arg)).digest("hex"),
          ];
        return arg;
      });
      keys.set(
        name,
        hash([
          name,
          process.platform,
          process.arch,
          process.version,
          inputs,
          bundled
            ? json(resolve(args[0], "../../package.json")).version
            : undefined,
          salt || undefined,
          process.env.ANTHROPIC_MODEL,
          process.env.CLAUDE_MODEL,
          process.env.CODEX_MODEL,
        ]),
      );
    }
    return keys.get(name)!;
  };
}

export function select(
  rows: Row[],
  jobs: Job[],
  out: string,
  previous: Row[],
  mode: string,
  commands: Map<string, Command>,
  salt?: string,
) {
  const prior = new Map(previous.map((row) => [trialId(row), row]));
  const runtime = runtimeKeys(commands, salt);
  const evidence = new Map<number, Record<string, string>>();
  const answers = new Map<number, string>();
  for (const [i, row] of rows.entries()) {
    const id = trialId(row);
    const old = prior.get(id);
    prior.delete(id);
    // Increment when the prompt, grading or delivery contract changes.
    row.execution = hash([
      "benchmark-v3-sequence",
      jobs[i].task.fixture ? "access-v3-fixture" : "access-v2",
      capabilityProfile(row.agent, true),
      ...(row.judge ? ["command-evidence-v3"] : []),
      ...(jobs[i].task.assertions
        ? [
            jobs[i].task.assertions?.some(
              (a) =>
                a.type.startsWith("command.") || a.type === "events.inOrder",
            )
              ? "behavior-v2"
              : "behavior-v1",
            jobs[i].task.assertions,
          ]
        : []),
      ...(jobs[i].task.behavior
        ? ["offline-node-v1", jobs[i].task.behavior]
        : []),
      jobs[i].task.repeat,
      id,
      row.revision,
      jobs[i].task.question,
      jobs[i].task.files,
      ...(jobs[i].task.fixture ? [jobs[i].task.fixture] : []),
      row.profile,
      row.delivery,
      runtime(row.agent),
    ]);
    row.fingerprint = hash([
      row.execution,
      row.test,
      row.judge && [runtime(row.judge), capabilityProfile(row.judge, false)],
    ]);
    if (
      mode === "incremental" &&
      old?.fingerprint === row.fingerprint &&
      old.test === row.test &&
      old.revision === row.revision &&
      old.judge === row.judge &&
      old.measuredAt
    ) {
      Object.assign(row, old, {
        source: "reused",
        reusedRegression:
          old.reusedRegression ||
          old.delta?.checks === "regression" ||
          old.delta?.quality === -1 ||
          undefined,
        delta: undefined,
        note: undefined,
      });
    } else if (
      mode === "incremental" &&
      !jobs[i].task.assertions &&
      !jobs[i].task.behavior &&
      old?.execution === row.execution &&
      old.measuredAt &&
      old.test !== row.test &&
      old.answerId &&
      /^[a-f0-9]{64}$/.test(old.answerId) &&
      existsSync(resolve(out, "private", old.answerId + "-answer.txt"))
    ) {
      const answer = readFileSync(
        resolve(out, "private", old.answerId + "-answer.txt"),
        "utf8",
      );
      const path = resolve(out, "private", old.answerId + "-evidence.txt");
      let records: Record<string, string> | undefined;
      if (old.evidenceId && existsSync(path)) {
        try {
          records = json(path);
        } catch {
          /* Corrupt evidence requires a fresh run. */
        }
      }
      if (
        (!row.judge || (records && hash(records) === old.evidenceId)) &&
        hash([row.execution, old.measuredAt, answer]) === old.answerId
      ) {
        if (records && hash(records) === old.evidenceId)
          evidence.set(i, records);
        answers.set(i, answer);
        Object.assign(row, {
          source: "regrade",
          evidence: old.evidence,
          evidenceId: old.evidenceId,
          measuredAt: old.measuredAt,
          answerId: old.answerId,
          activation: old.activation,
          capability: old.capability,
          observations: old.observations,
          inputsComplete: old.inputsComplete,
          adapter: old.adapter,
          staged: old.staged,
          ms: old.ms,
          usage: old.usage,
          repeatUsage: old.repeatUsage,
          repeatChanges: old.repeatChanges,
          version: old.version,
          model: old.model,
        });
      } else row.source = "stale";
    } else {
      row.source = !old ? "new" : mode === "incremental" ? "stale" : "rerun";
    }
  }
  return { retained: [...prior.values()], answers, evidence };
}
