import { activationSummary } from "./activation-summary.ts";
import { comparisonSummaries } from "./comparison-summary.ts";
import { supersession } from "./gate.ts";
import { createHash } from "node:crypto";
import { mkdir, open, rm, type FileHandle } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type {
  ExitCode,
  Format,
  ReportOptions,
  ReportSummary,
  Result,
  ResultRow,
  RunEvent,
  Status,
} from "./types.ts";

type Profile = Result["profiles"][number];
type Rework = Result["rework"][number];
type FileFormat = Exclude<Format, "console">;

const FILES: Record<FileFormat, string> = {
  json: "result.json",
  html: "report.html",
  junit: "junit.xml",
  ndjson: "events.ndjson",
};

const RENDER: Record<Format, (result: Result, events?: RunEvent[]) => string> = {
  console: renderConsole,
  html: renderHtml,
  json: (result) => `${JSON.stringify(result, null, 2)}\n`,
  junit: renderJunit,
  ndjson: renderNdjson,
};

const SYMBOL: Record<Status, string> = { pass: "✓", fail: "✗", unclear: "?", blocked: "!", skipped: "-" };

const GATE: Record<ExitCode, string> = {
  0: "All required checks are satisfied, or this is a plan",
  1: "A required rule was violated",
  2: "Configuration, execution or a required reporter failed",
  3: "Required evidence is missing or inconsistent, or a required case was left out",
  4: "A safety policy or budget prevented a required run",
};

/** Writes each requested report on its own. Never prints, sets an exit code or replaces a file. */
export async function exportReports(result: Result, options: ReportOptions): Promise<ReportSummary> {
  const required = new Set(options.required);
  const requested: Format[] = options.formats.length > 0 ? options.formats : ["console"];
  const out = resolve(options.out);
  const source = copyResult(result);
  const summary: ReportSummary = { requiredFailed: false, errors: [], files: [] };
  const fail = (format: Format, error: unknown): void => {
    summary.errors.push(`${plain(format)}: ${message(error)}`);
    if (required.has(format)) summary.requiredFailed = true;
  };

  // Render everything before the first await so later changes by the caller cannot split the reports.
  const pending: { format: FileFormat; text: string }[] = [];
  for (const format of new Set([...requested, ...required])) {
    try {
      if (!Object.hasOwn(RENDER, format)) throw new Error("unknown report format");
      const text = RENDER[format](source, options.events);
      if (format === "console") summary.console = text;
      else pending.push({ format, text });
    } catch (error) {
      fail(format, error);
    }
  }

  for (const { format, text } of pending) {
    const path = resolve(out, FILES[format]);
    try {
      await save(path, text);
      summary.files.push(path);
    } catch (error) {
      fail(format, error);
    }
  }
  return summary;
}

async function save(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  let file: FileHandle;
  try {
    // Exclusive creation also refuses symbolic links, including dangling ones.
    file = await open(path, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(`output already exists and was left unchanged: ${path}`);
  }
  try {
    await file.writeFile(text, "utf8");
    await file.close();
  } catch (error) {
    await file.close().catch(() => {});
    await rm(path, { force: true }).catch(() => {});
    throw error;
  }
}

/** Receives deeply frozen copies. Its deliveries run in order and never overlap. */
export interface ReporterHook {
  name: string;
  required?: boolean;
  /** The run's start event. */
  onStart?(event: Readonly<RunEvent>): void | Promise<void>;
  /** Every other event, including finish. */
  onEvent?(event: Readonly<RunEvent>): void | Promise<void>;
  /** The final result, after all queued events. */
  onFinish?(result: Readonly<Result>): void | Promise<void>;
}

export interface ReporterQueues {
  /** Queues an event without waiting for any hook. */
  publish(event: RunEvent): void;
  /** Drains the queues, delivers the result and reports each hook that failed. */
  close(result: Result): Promise<Pick<ReportSummary, "requiredFailed" | "errors">>;
}

interface Lane {
  hook: ReporterHook;
  waiting: number;
  tail: Promise<void>;
  error?: string;
}

/** Gives each hook its own bounded queue. A hook that fails, overflows or hangs leaves the others running. */
export function openReporters(
  hooks: ReporterHook[],
  options: { limit?: number; timeoutMs?: number } = {},
): ReporterQueues {
  const { limit = 1_000, timeoutMs = 10_000 } = options;
  if (![limit, timeoutMs].every((n) => Number.isSafeInteger(n) && n >= 1) || timeoutMs > 2147483647)
    throw new Error("Invalid reporter queue limits");
  const lanes = hooks.map((hook): Lane => ({ hook, waiting: 0, tail: Promise.resolve() }));
  let closed = false;

  const enqueue = (lane: Lane, deliver: () => unknown): void => {
    lane.waiting++;
    lane.tail = lane.tail.then(async () => {
      try {
        if (lane.error === undefined) await deliver();
      } catch (error) {
        lane.error ??= message(error);
      } finally {
        lane.waiting--;
      }
    });
  };

  return {
    publish(event) {
      if (closed) throw new Error("reporters are already closed");
      const copy = freeze(copyEvent(event));
      for (const lane of lanes) {
        if (lane.error !== undefined) continue;
        // Dropping single events would hide a gap, so an overflow ends this hook with an error.
        if (lane.waiting >= limit) lane.error = `event queue is full (limit ${limit})`;
        else
          enqueue(lane, () =>
            copy.type === "start" ? lane.hook.onStart?.(copy) : lane.hook.onEvent?.(copy),
          );
      }
    },
    async close(result) {
      if (closed) throw new Error("reporters are already closed");
      closed = true;
      const copy = freeze(copyResult(result));
      for (const lane of lanes) enqueue(lane, () => lane.hook.onFinish?.(copy));

      let timer: NodeJS.Timeout | undefined;
      const expired = new Promise<void>((done) => {
        timer = setTimeout(done, timeoutMs);
      });
      await Promise.race([Promise.all(lanes.map((lane) => lane.tail)), expired]);
      clearTimeout(timer);

      for (const lane of lanes) {
        if (lane.waiting > 0) lane.error ??= `did not finish within ${timeoutMs} ms`;
      }
      const failed = lanes.filter((lane) => lane.error !== undefined);
      return {
        requiredFailed: failed.some((lane) => lane.hook.required === true),
        errors: failed.map((lane) => `${plain(lane.hook.name)}: ${lane.error}`),
      };
    },
  };
}

// Exports carry only these fields. The types keep each list in step with types.ts.
const RESULT_FIELDS: Record<keyof Result, true> = {
  version: true,
  runId: true,
  previousRun: true,
  profiles: true,
  rework: true,
  base: true,
  commit: true,
  rows: true,
  exit: true,
};
const PROFILE_FIELDS: Record<keyof Profile, true> = { id: true, adapter: true, model: true, effort: true };
const REWORK_FIELDS: Record<keyof Rework, true> = {
  id: true,
  reason: true,
  minutes: true,
  files: true,
  actions: true,
  sourceRun: true,
};
const ROW_FIELDS: Record<keyof ResultRow, true> = {
  id: true,
  kind: true,
  profile: true,
  attempt: true,
  check: true,
  required: true,
  supersededBy: true,
  origin: true,
  turn: true,
  status: true,
  source: true,
  basis: true,
  reason: true,
  evidence: true,
  tokens: true,
};
const ORIGIN_FIELDS: Record<keyof ResultRow["origin"], true> = { runId: true, recordedAt: true };
const EVENT_FIELDS: Record<keyof RunEvent, true> = {
  runId: true,
  seq: true,
  eventId: true,
  type: true,
  row: true,
  exit: true,
  usage: true,
};

/** Keeps the input's key order so a saved result round-trips unchanged. */
function pick<T extends object>(value: T, fields: Record<keyof T, true>): T {
  return Object.fromEntries(Object.entries(value).filter(([key]) => Object.hasOwn(fields, key))) as T;
}

function copyRow(row: ResultRow): ResultRow {
  return { ...pick(row, ROW_FIELDS), origin: pick(row.origin, ORIGIN_FIELDS), evidence: [...row.evidence] };
}

function copyResult(result: Result): Result {
  return {
    ...pick(result, RESULT_FIELDS),
    profiles: result.profiles.map((profile) => pick(profile, PROFILE_FIELDS)),
    rework: result.rework.map((entry) => ({
      ...pick(entry, REWORK_FIELDS),
      files: [...entry.files],
      actions: [...entry.actions],
    })),
    rows: result.rows.map(copyRow),
  };
}

function copyEvent(event: RunEvent): RunEvent {
  const copy = pick(event, EVENT_FIELDS);
  if (event.row) copy.row = copyRow(event.row);
  if (event.usage)
    copy.usage = {
      ...pick(event.usage, {
        id: true,
        profile: true,
        attempt: true,
        condition: true,
        turn: true,
        elapsedMs: true,
        evidence: true,
        total: true,
        input: true,
        output: true,
        cacheRead: true,
        cacheWrite: true,
        reasoning: true,
        usd: true,
      }),
      evidence: [...event.usage.evidence],
    };
  return copy;
}

function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Replaces control characters, bidi overrides and characters XML forbids. Keeps text on one line. */
function plain(text: string): string {
  return text.replace(/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufffe\uffff]+/gu, " ");
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Safe for text and quoted attributes in both HTML and XML. */
function markup(text: string): string {
  return plain(text).replace(/[&<>"']/g, (character) => ENTITIES[character]);
}

function message(error: unknown): string {
  return plain(error instanceof Error ? error.message : String(error));
}

/** A recorded replacement attempt settles a blocked row. It never hides a violation or missing evidence. */
function isSuperseded(row: ResultRow, result: Result): boolean {
  return row.status === "blocked" && row.supersededBy !== null && supersession(result.rows)(row);
}

function reasonOf(row: ResultRow, result: Result): string {
  return isSuperseded(row, result) ? `${row.reason} (superseded by attempt ${row.supersededBy})` : row.reason;
}

function tally(result: Result): string {
  const labels = result.rows.map((row) => (isSuperseded(row, result) ? "superseded" : row.status));
  const counts = [...Object.keys(SYMBOL), "superseded"].flatMap((label) => {
    const count = labels.filter((other) => other === label).length;
    return count > 0 ? [`${count} ${label}`] : [];
  });
  return counts.join(" · ") || "no findings";
}

function evidenceSummary(result: Result): string[] {
  const lines: string[] = [];
  const sessions = result.rows.filter(
    (row) =>
      row.profile !== null &&
      row.kind !== "effectiveness" &&
      row.kind !== "structure" &&
      row.source !== "plan" &&
      row.supersededBy === null &&
      row.status !== "skipped",
  );
  for (const group of Map.groupBy(sessions, (r) =>
    JSON.stringify([r.id, r.kind, r.profile, r.attempt, r.origin.runId]),
  ).values()) {
    const row = group[0];
    const { execution, access, rules, discovery } = activationSummary(group);
    const parts = [
      `${row.id} / ${row.profile} #${row.attempt}`,
      ...(row.source === "reused" ? ["reused evidence"] : []),
      `model turn ${execution}`,
      `skill access ${access}`,
    ];
    if (discovery !== "not-applicable") parts.push(`discovery ${discovery}`);
    if (rules.pass + rules.fail + rules.unknown)
      parts.push(`rules ${rules.pass} passed, ${rules.fail} failed, ${rules.unknown} unknown`);
    lines.push(parts.join(" · "));
  }
  for (const row of comparisonSummaries(result)) {
    const parts = [
      `${row.id} / ${row.profile} / rule ${row.metric ?? "unknown"}`,
      `${row.complete} complete pairs, ${row.unresolved} unresolved attempts`,
    ];
    if (row.complete) {
      parts.push(
        `${row.bothPassed + row.bothFailed} ties (${row.bothPassed} both passed, ${row.bothFailed} both failed), ${row.skillOnly} skill-only passes, ${row.vanillaOnly} vanilla-only passes`,
        `skill access confirmed in ${row.confirmedAccess}/${row.complete} complete pairs`,
      );
      if (row.unresolved) parts.push("Some attempts lack usable evidence.");
      else if (row.bothPassed === row.complete)
        parts.push("Both arms passed every recorded pair. This check could not show an improvement.");
      else if (row.bothFailed === row.complete)
        parts.push("Both arms failed every recorded pair. Check the task and its rule.");
      else if (!row.skillOnly && !row.vanillaOnly)
        parts.push("The arms tied in every recorded pair. Ties do not establish equivalence.");
      else parts.push("A difference on one rule can reflect formatting alone.");
      if (!row.confirmedAccess) parts.push("No comparison after confirmed access is available.");
    } else parts.push("Insufficient evidence for a comparison.");
    lines.push(parts.join(" · "));
  }
  return lines;
}

function renderConsole(result: Result): string {
  const evidence = evidenceSummary(result);
  const table = result.rows.map((row) =>
    [
      SYMBOL[row.status],
      row.id,
      row.profile ?? "-",
      row.turn === null ? "-" : `T${row.turn}`,
      `#${row.attempt}`,
      row.required ? row.check : `${row.check} (optional)`,
      reasonOf(row, result),
    ].map((cell) => plain(cell)),
  );
  const width = (column: number): number =>
    table.reduce((widest, cells) => Math.max(widest, cells[column].length), 0);
  const widths = [0, 1, 2, 3, 4, 5].map(width);
  const lines = table.map((cells) =>
    cells.map((cell, column) => (column < widths.length ? cell.padEnd(widths[column]) : cell)).join("  "),
  );
  return [
    `Basset  /  ${plain(result.runId)}  /  ${result.rows.length} findings`,
    "",
    ...(evidence.length ? ["Session and comparison evidence", ...evidence.map(plain), ""] : []),
    ...lines,
    "",
    `${tally(result)} · gate ${result.exit}`,
    "",
  ].join("\n");
}

function renderNdjson(result: Result, events?: RunEvent[]): string {
  if (events === undefined) {
    throw new Error(
      "no run events were supplied; a saved result does not contain them, so export during a run",
    );
  }
  if (events.length === 0) throw new Error("the supplied event list is empty");
  const seen = new Set<string>();
  if (events[0].type !== "start" || events.at(-1)?.type !== "finish" || events.at(-1)?.exit !== result.exit)
    throw new Error("event boundaries do not match the result");
  let last = 0;
  let rowIndex = 0;
  const lines = events.map((event) => {
    if (event.runId !== result.runId) {
      throw new Error(`event ${event.eventId} belongs to run ${event.runId}, not ${result.runId}`);
    }
    if (
      event.seq !== last + 1 ||
      !event.eventId ||
      seen.has(event.eventId) ||
      (event.type === "start" && last !== 0) ||
      (event.type === "finish" && event.seq !== events.length)
    ) {
      throw new Error(`event ${event.eventId} is repeated or out of order`);
    }
    if (
      event.type === "row" &&
      (!event.row || JSON.stringify(copyRow(event.row)) !== JSON.stringify(result.rows[rowIndex++]))
    )
      throw new Error("row events do not match the result");
    if ((event.type === "usage") !== !!event.usage || (event.type === "row") !== !!event.row)
      throw new Error("invalid event payload");
    last = event.seq;
    seen.add(event.eventId);
    return JSON.stringify(copyEvent(event));
  });
  if (rowIndex !== result.rows.length) throw new Error("incomplete row events");
  return `${lines.join("\n")}\n`;
}

type Outcome = "pass" | "failure" | "error" | "skipped";

function junitOutcome(row: ResultRow, result: Result): Outcome {
  if (isSuperseded(row, result)) return "skipped";
  switch (row.status) {
    case "pass":
      return "pass";
    case "fail":
      return "failure";
    case "blocked":
      return "error";
    case "unclear":
      return row.required ? "error" : "skipped";
    case "skipped":
      // A plan leaves required cases out by design and keeps gate 0.
      return row.required && result.exit !== 0 ? "error" : "skipped";
  }
}

function renderJunit(result: Result): string {
  const totals = (rows: ResultRow[]): string => {
    const outcomes = rows.map((row) => junitOutcome(row, result));
    const count = (outcome: Outcome): number => outcomes.filter((other) => other === outcome).length;
    return `tests="${rows.length}" failures="${count("failure")}" errors="${count("error")}" skipped="${count("skipped")}"`;
  };

  const suites = [...Map.groupBy(result.rows, (row) => JSON.stringify([row.id, row.profile])).values()].map(
    (rows) => {
      const { id, profile } = rows[0];
      const name = markup(profile === null ? id : `${id} (${profile})`);
      const cases = rows.map((row) => {
        const label = [
          row.check,
          ...(row.turn === null ? [] : [`turn ${row.turn}`]),
          `attempt ${row.attempt}`,
          ...(row.required ? [] : ["optional"]),
        ].join(" · ");
        const start = `    <testcase classname="${name}" name="${markup(label)}"`;
        const outcome = junitOutcome(row, result);
        if (outcome === "pass") return `${start}/>`;
        const type = outcome === "skipped" ? "" : ` type="${markup(row.status)}"`;
        const evidence =
          row.evidence.length > 0 ? `Evidence: ${row.evidence.join(", ")}` : "No evidence recorded";
        return `${start}>
      <${outcome} message="${markup(reasonOf(row, result))}"${type}>${markup(evidence)}</${outcome}>
    </testcase>`;
      });
      return `  <testsuite name="${name}" ${totals(rows)}>
    <properties>
      <property name="runId" value="${markup(result.runId)}"/>
      <property name="exit" value="${result.exit}"/>
    </properties>
${cases.join("\n")}
  </testsuite>
`;
    },
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="basset" ${totals(result.rows)}>
${suites.join("")}</testsuites>
`;
}

const STYLE = `
:root { color-scheme: light dark; font: 1rem/1.5 system-ui, sans-serif; }
body { margin: 0 auto; max-width: 80rem; padding: 1rem; overflow-wrap: anywhere; }
[hidden] { display: none !important; }
h1 { font-size: 1.25rem; margin: 0; }
.gate { font-size: 1.5rem; font-weight: 600; line-height: 1.3; margin: 0.5rem 0 1rem; }
dl { display: grid; gap: 0.25rem 1rem; grid-template-columns: max-content minmax(0, 1fr); }
dd { grid-column: 2; margin: 0; overflow-wrap: anywhere; }
form { align-items: end; display: flex; flex-wrap: wrap; gap: 1rem; }
label { display: grid; grid-template-columns: minmax(0,1fr); min-width: 0; gap: 0.25rem; max-width: 100%; }
select, button { box-sizing: border-box; font: inherit; min-width: 0; max-width: 100%; min-height: 2.75rem; }
#selection:empty { display: none; }
@media (max-width: 32rem) {
  body { padding: .5rem; }
  .gate { font-size: 1.125rem; }
  dl { display: block; }
  dt { font-weight: 600; margin-top: .5rem; }
  label:first-child { width: 100%; }
}
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
caption { text-align: start; }
th, td { border-bottom: 1px solid; padding: 0.5rem; text-align: start; vertical-align: top; }
small { display: block; font-weight: normal; }
`;

const SCRIPT = `
(() => {
  const form = document.getElementById("filters");
  const count = document.getElementById("count");
  const selects = [...form.querySelectorAll("select")];
  const rows = [...document.querySelectorAll("tr[data-case]")];
  const apply = () => {
    let shown = 0;
    for (const row of rows) {
      const visible = selects.every((select) => select.value === "" || select.value === row.dataset[select.name]);
      row.hidden = !visible;
      if (visible) shown += 1;
    }
    count.textContent = shown + " of " + rows.length + " findings shown";
    document.getElementById("selection").textContent = selects
      .filter((select) => select.value !== "")
      .map((select) => select.name + " " + select.selectedOptions[0].textContent).join(" · ");
  };
  form.addEventListener("change", apply);
  document.getElementById("reset").addEventListener("click", () => {
    for (const select of selects) select.value = "";
    apply();
  });
  form.hidden = false;
  apply();
})();
`;

const FACETS: { name: string; label: string; value: (row: ResultRow) => string | number | null }[] = [
  { name: "case", label: "Case", value: (row) => row.id },
  { name: "profile", label: "Profile", value: (row) => row.profile },
  { name: "turn", label: "Turn", value: (row) => row.turn },
];

function renderHtml(result: Result): string {
  const evidence = evidenceSummary(result);
  const hash = (text: string): string => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
  const policy = [
    "default-src 'none'",
    `script-src ${hash(SCRIPT)}`,
    `style-src ${hash(STYLE)}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  // Rows and options share an index, so report text never becomes a filter value.
  const facets = FACETS.map((facet) => {
    const text = (value: string | number | null): string =>
      value === null ? `No ${facet.name}` : String(value);
    const values = [...new Set(result.rows.map((row) => facet.value(row)))].sort((a, b) =>
      text(a).localeCompare(text(b), "en", { numeric: true }),
    );
    return { ...facet, text, values };
  });
  const filters = facets.map(({ name, label, text, values }) => {
    const options = values.map((value, index) => `<option value="${index}">${markup(text(value))}</option>`);
    return `<label>${label} <select name="${name}"><option value="">All</option>${options.join("")}</select></label>`;
  });

  const facts: [string, string[]][] = [
    ["Findings", [tally(result)]],
    ["Run", [result.runId]],
    ["Previous run", [result.previousRun ?? "none"]],
    ["Commit", [result.commit]],
    ["Base", [result.base ?? "none"]],
    [
      "Profiles",
      result.profiles.map(({ id, adapter, model, effort }) => `${id}: ${adapter}, ${model}, ${effort}`),
    ],
  ];

  const rows = result.rows.map((row) => {
    const data = facets
      .map(({ name, value, values }) => ` data-${name}="${values.indexOf(value(row))}"`)
      .join("");
    const details = [
      row.required ? "required" : "optional",
      row.basis,
      row.source,
      row.tokens === null ? "tokens not reported" : `${row.tokens} tokens`,
      `recorded ${row.origin.recordedAt}`,
      ...(row.origin.runId === result.runId ? [] : [`from run ${row.origin.runId}`]),
    ].join(" · ");
    return `<tr${data}>
<td><span aria-hidden="true">${SYMBOL[row.status]}</span> ${markup(row.status)}</td>
<th scope="row">${markup(row.id)} <small>${markup(row.kind)}</small></th>
<td>${markup(row.profile ?? "none")}</td>
<td>${row.turn ?? "none"}</td>
<td>${row.attempt}</td>
<td>${markup(row.check)}</td>
<td>${markup(reasonOf(row, result))} <small>${markup(details)}</small></td>
<td>${row.evidence.map((entry) => markup(entry)).join("<br>") || "none"}</td>
</tr>`;
  });

  const rework = result.rework.map((entry) => {
    const files = entry.files.length > 0 ? ` Files: ${entry.files.join(", ")}.` : "";
    const text = `${entry.id}: ${entry.reason}. ${entry.minutes} minutes. Actions: ${entry.actions.join(", ")}.${files} Source run: ${entry.sourceRun}.`;
    return `<li>${markup(text)}</li>`;
  });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Basset report: ${markup(result.runId)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Basset report</h1>
<p class="gate">Gate ${result.exit}: ${GATE[result.exit]}</p>
<dl>
${facts.map(([term, values]) => `<dt>${term}</dt>${values.map((value) => `<dd>${markup(value)}</dd>`).join("")}`).join("\n")}
</dl>
${evidence.length ? `<section><h2>Session and comparison evidence</h2><ul>${evidence.map((line) => `<li>${markup(line)}</li>`).join("")}</ul></section>` : ""}
<h2 id="findings">Findings</h2>
<form id="filters" aria-label="Filter findings" autocomplete="off" hidden>
${filters.join("\n")}
<button type="button" id="reset">Show all</button>
</form>
<p id="selection"></p>
<p id="count" role="status">${result.rows.length} findings</p>
<div class="scroll" role="region" aria-labelledby="findings" tabindex="0">
<table>
<caption>One row per check, turn and attempt</caption>
<thead>
<tr>${["Status", "Case", "Profile", "Turn", "Attempt", "Check", "Reason", "Evidence"].map((title) => `<th scope="col">${title}</th>`).join("")}</tr>
</thead>
<tbody>
${rows.join("\n")}
</tbody>
</table>
</div>
${rework.length > 0 ? `<h2>Rework</h2>\n<ul>\n${rework.join("\n")}\n</ul>\n` : ""}</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
