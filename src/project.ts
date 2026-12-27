import { comparisonProgress } from "./core/comparison-summary.ts";
import { resolve, sep } from "node:path";
import { preflightOutputs } from "./project-files.ts";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import {
  SharedSessionBudget,
  exportReports,
  loadResult,
  plan,
  run,
  snapshot,
  summarizePlan,
  type Format,
  type PlanOptions,
  type ReportSummary,
  type RunEvent,
} from "./index.ts";
import type { LiveTrace } from "./live/index.ts";
import {
  checkDirectory,
  formats,
  initProject,
  readPolicy,
  readSnapshot,
  saveDocument,
} from "./project-files.ts";

const input = { type: "string" } as const;
const flag = { type: "boolean" } as const;
const list = { ...input, multiple: true } as const;
const output = { out: input, reporter: list, policy: input } as const;

function print(summary: ReportSummary) {
  if (summary.console)
    process.stdout.write(
      summary.console.endsWith("\n") ? summary.console : summary.console + "\n",
    );
  for (const error of summary.errors) console.error(error);
  for (const file of summary.files) console.error("Wrote", file);
}

export async function projectReport(args: string[]) {
  const { values: v, positionals } = parseArgs({
    args,
    options: { ...output, gate: flag },
    allowPositionals: true,
  });
  if (positionals.length !== 1)
    throw Error(
      "Usage: basset report result.json [--reporter NAME] [--out DIR] [--gate]",
    );
  const { replay } = await import("./core/suite/replay.ts");
  if (await replay(positionals[0], v.reporter, v.out, v.gate, v.policy)) return;
  const policy = readPolicy(v.policy);
  const selected: Format[] = formats(v.reporter) ?? ["console"];
  const result = await loadResult(positionals[0]);
  const summary = await exportReports(result, {
    formats: selected,
    out: checkDirectory(v.out ?? "."),
    required: [...selected, ...(policy.requiredReporters ?? [])],
  });
  print(summary);
  process.exitCode = summary.requiredFailed ? 2 : v.gate ? result.exit : 0;
}

function integer(value?: string) {
  if (value === undefined) return;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("--repeat needs a positive integer");
  return Number(value);
}

async function observe(options: PlanOptions, once: boolean) {
  let last = "";
  const stop = new AbortController();
  const close = () => stop.abort();
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  try {
    do {
      try {
        const summary = summarizePlan(await plan(options));
        const text = JSON.stringify(summary);
        if (text !== last) console.log(text);
        last = text;
        process.exitCode = summary.structureFailures.some(
          (issue) => issue.required,
        )
          ? 1
          : 0;
      } catch (error) {
        if (once) throw error;
        const text = error instanceof Error ? error.message : "Unable to plan";
        if (text !== last) console.error(text);
        last = text;
        process.exitCode = 2;
      }
      if (once || stop.signal.aborted) break;
      try {
        await delay(1000, undefined, { signal: stop.signal });
      } catch (e) {
        if (!stop.signal.aborted) throw e;
      }
    } while (!stop.signal.aborted);
  } finally {
    process.off("SIGINT", close);
    process.off("SIGTERM", close);
  }
}

export async function project(
  command: "init" | "run" | "watch",
  args: string[],
) {
  if (command === "init") {
    const { values } = parseArgs({ args, options: { root: input, suite: flag } });
    const added = initProject(checkDirectory(values.root ?? "."), values.suite);
    console.log(
      "Created " + added.length + " files. Existing files are unchanged.",
    );
    return;
  }
  const { values: v, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      ...output,
      root: input,
      config: input,
      full: flag,
      "changed-from": input,
      changed: list,
      id: list,
      profile: list,
      repeat: input,
      scope: input,
      previous: input,
      "dry-run": flag,
      live: flag,
      trusted: flag,
      "use-login": flag,
      trace: input,
      once: flag,
      snapshot: input,
      "snapshot-sha256": input,
      "save-snapshot": input,
      image: input,
      "adapter-runtime": input,
      evaluator: input,
      "budget-dir": input,
      "budget-job": input,
    },
  });
  const names = new Set<string>();
  for (const token of tokens)
    if (token.kind === "option") {
      if (typeof token.value === "string" && !token.value.trim())
        throw Error("Empty --" + token.name);
      if (
        names.has(token.name) &&
        !["id", "profile", "changed", "reporter"].includes(token.name)
      )
        throw Error("Duplicate --" + token.name);
      names.add(token.name);
    }
  if (v.once && command !== "watch") throw Error("--once requires watch");
  if (
    (v.full && (v.scope || v["changed-from"] || v.changed)) ||
    (v.changed && v["changed-from"])
  )
    throw Error("Conflicting change selectors");
  if (v.scope && v.scope !== "affected" && v.scope !== "full")
    throw Error("Choose --scope affected or full");
  if (v.scope === "full" && (v["changed-from"] || v.changed))
    throw Error("Full selection conflicts with changed paths");
  if (v.id && (v.full || v.scope === "full"))
    throw Error("Choose --full or an explicit --id");
  if (v.live && (v["dry-run"] || command === "watch"))
    throw Error("Planning cannot start live sessions");
  if (!v.live && (v.trusted || v["use-login"] || v.trace || v["save-snapshot"]))
    throw Error("Live permissions and traces require --live");
  if ((command === "watch" || v["dry-run"]) && v.out)
    throw Error("Plans use standard output. Remove --out");
  const policy = readPolicy(v.policy);
  const explicit = formats(v.reporter);
  if (explicit)
    policy.requiredReporters = [
      ...new Set([...explicit, ...(policy.requiredReporters ?? [])]),
    ];
  const budgetDir = v["budget-dir"];
  const budgetJob = v["budget-job"];
  if (
    (budgetDir || budgetJob) &&
    !(
      budgetDir &&
      budgetJob &&
      v.live &&
      v.trusted &&
      v["use-login"] &&
      policy.allowLive !== false
    )
  )
    throw Error(
      "A shared budget requires --budget-dir, --budget-job and authorization for new sessions",
    );
  const cache = readSnapshot(v.snapshot, v["snapshot-sha256"]);
  const environment =
    v.image && v["adapter-runtime"] && v.evaluator
      ? {
          image: v.image,
          adapterRuntime: v["adapter-runtime"],
          evaluator: v.evaluator,
        }
      : undefined;
  if (
    !environment &&
    (cache ||
      v["save-snapshot"] ||
      v.image ||
      v["adapter-runtime"] ||
      v.evaluator)
  )
    throw Error("Pin --image, --adapter-runtime and --evaluator for snapshots");
  const root = checkDirectory(v.root ?? ".");
  const options: PlanOptions = {
    root,
    config: v.config,
    baseline: v["changed-from"],
    scope: v.full || v.scope === "full" ? "full" : "affected",
    ids: v.id,
    profiles: v.profile,
    repeat: integer(v.repeat),
    live: !!v.live,
    changedFiles: v.changed,
    policy,
    reporters: explicit,
    environment,
    cache,
    previous: v.previous ? await loadResult(v.previous) : undefined,
  };
  if (command === "watch" || v["dry-run"])
    return observe(options, command !== "watch" || !!v.once);
  const selected = await plan(options);
  const out = v.out ? checkDirectory(v.out) : undefined;
  if (
    v.changed &&
    !selected.cases.some((c) => c.kind !== "structure" && c.selected)
  )
    console.error(
      "No live case matched the supplied paths. Check paths relative to the project root or use --full.",
    );
  if (selected.live && selected.sessions)
    preflightOutputs(
      out,
      selected.reporters,
      [v.trace, v["save-snapshot"]],
      resolve(root, "results"),
    );
  let coordinator: SharedSessionBudget | undefined;
  if (
    budgetDir &&
    budgetJob &&
    !summarizePlan(selected).structureFailures.some((issue) => issue.required)
  ) {
    if (!selected.sessions)
      throw Error("No new sessions require a shared budget");
    let directory: string;
    try {
      directory = checkDirectory(budgetDir);
    } catch {
      throw Error("Invalid shared budget directory");
    }
    const below = (file: string, parent: string) =>
      file === parent ||
      file.startsWith(parent.endsWith(sep) ? parent : parent + sep);
    if (below(directory, root) || below(root, directory))
      throw Error("Keep the shared budget outside the project");
    try {
      coordinator = SharedSessionBudget.open(directory, budgetJob);
    } catch {
      throw Error("Shared budget unavailable or job already claimed");
    }
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    const trace: LiveTrace[] = [];
    const executor =
      selected.live && selected.sessions
        ? (await import("./live/index.ts")).createLiveExecutor({
            allowLive: policy.allowLive !== false,
            trusted: v.trusted,
            useLogin: v["use-login"],
            onTrace: v.trace ? (record) => trace.push(record) : undefined,
          })
        : undefined;
    if (selected.live && selected.sessions && (!v.trusted || !v["use-login"]))
      console.error(
        "New local sessions need both --trusted and --use-login. No workspace or login is granted automatically.",
      );
    const started = await run(selected, {
      executor,
      coordinator,
      signal: controller.signal,
    });
    const events: RunEvent[] = [];
    const progress =
      selected.live &&
      selected.reporters.includes("console") &&
      process.stderr.isTTY &&
      !process.env.CI
        ? comparisonProgress(selected)
        : undefined;
    const collect = (async () => {
      for await (const event of started.events) {
        events.push(event);
        const notice = progress?.(event);
        if (notice) console.error(notice);
      }
    })();
    const [result] = await Promise.all([started.result, collect]);
    const summary = await exportReports(result, {
      formats: selected.reporters,
      out: out ?? checkDirectory(resolve(root, "results", result.runId)),
      required: selected.requiredReporters,
      events,
    });
    print(summary);
    process.exitCode = summary.requiredFailed ? 2 : result.exit;
    if (v.trace) saveDocument(v.trace, { runId: result.runId, turns: trace });
    if (v["save-snapshot"] && process.exitCode === 0) {
      const digest = saveDocument(
        v["save-snapshot"],
        snapshot(selected, result),
      );
      console.error("Snapshot SHA-256", digest);
    }
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}
