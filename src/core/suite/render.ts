import type { GateResult, SuiteReport, TestResult, Usage } from "./api.ts";
const n = (x: number | null) =>
  x === null ? "unknown" : String(Number(x.toFixed(5)));
const identity = (t: TestResult) =>
  [t.module, t.id, t.profile ?? "offline", t.variant, "#" + t.attempt].join(
    " / ",
  );
function esc(x: string) {
  return x
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
function fresh(r: SuiteReport) {
  const rows = r.tests.filter(
    (t) => t.source === "fresh" && t.usage.sessions > 0,
  );
  const total = (key: keyof Usage) => {
    const data = rows.map((t) => t.usage[key]);
    return data.every((v): v is number => v !== null)
      ? data.reduce((a, b) => a + b, 0)
      : null;
  };
  return [
    "New usage",
    n(total("sessions")) + " sessions",
    n(total("turns")) + " turns",
    n(total("tokens")) + " tokens",
    n(total("cacheRead")) + " cache reads",
    n(total("costUsd")) + " USD",
  ].join(" · ");
}
function activation(rows: TestResult[]) {
  const tests = rows.filter(
    (t) => t.module === "activation" && t.source !== "plan",
  );
  if (!tests.length) return [];
  const binary = tests.filter((t) =>
    t.findings.every((f) => f.activation !== undefined),
  );
  const blocked = tests.filter((t) => t.status === "blocked").length;
  const legacy = tests.length - binary.length - blocked;
  const score = (prefix: string) => {
    const checks = binary.flatMap((t) =>
      t.findings.filter((f) => f.id.startsWith(prefix + "-")),
    );
    return checks.length
      ? checks.filter((f) => f.status === "pass").length + "/" + checks.length
      : "n/a";
  };
  return [
    "Activation · expected loads " +
      score("load") +
      " · expected non-loads " +
      score("avoid") +
      " · " +
      blocked +
      " technical failures" +
      (legacy ? " · " + legacy + " historical cases (original grading)" : ""),
  ];
}
function heading(r: SuiteReport) {
  const { estimate: e, mode, live, budget } = r.plan;
  const count = (source: string) =>
    r.tests.filter((t) => t.source === source).length;
  return [
    "Basset  /  " +
      mode +
      "  /  " +
      (live ? "live" : "offline") +
      "  /  " +
      r.outcome.toUpperCase() +
      "  /  exit " +
      r.exit,
    count("fresh") +
      " fresh · " +
      count("reused") +
      " reused · " +
      count("plan") +
      " planned",
    "Planned work · " +
      e.sessions +
      " sessions · " +
      e.minTurns +
      "–" +
      e.maxTurns +
      " turns if completed",
    "Budget · " +
      budget.sessions +
      " sessions · " +
      budget.tokens +
      " tokens · " +
      budget.secondsPerSession +
      " seconds per session",
    ...(e.sessions
      ? [
          "Projection · tokens and provider cost unknown · " +
            e.sessions * budget.secondsPerSession +
            " cumulative session seconds at the timeout limit",
        ]
      : []),
    ...(r.plan.presetProfiles
      ? (r.plan.profiles ?? []).map((p) =>
          [
            p.id,
            r.plan.presetProfiles!.includes(p.id) ? "preset" : "explicit",
            p.adapter,
            p.model,
            p.effort,
            p.isolation,
          ].join(" · "),
        )
      : []),
    ...[
      ...new Set(
        r.plan.tests
          .filter((t) => r.plan.presetProfiles || t.skillCount !== undefined)
          .map((t) =>
            [
              t.variant,
              t.profile && "subject " + t.profile,
              t.coordinator && "coordinator " + t.coordinator,
              t.judge && "judge " + t.judge,
              t.skillCount !== undefined &&
                t.skillCount + (t.skillCount === 1 ? " skill" : " skills"),
            ]
              .filter(Boolean)
              .join(" · "),
          ),
      ),
    ],
    fresh(r),
    ...activation(r.tests),
    ...(r.plan.reviewSelection
      ? [
          "Limited review · " +
            r.plan.reviewSelection.included +
            " included · " +
            r.plan.reviewSelection.excluded +
            " excluded · selection SHA-256 " +
            r.plan.reviewSelection.sha256,
        ]
      : []),
    ...(r.plan.projectReview
      ? ["Independent source review · manifest SHA-256 " + r.plan.projectReview]
      : []),
    ...(r.plan.tests.some((t) => t.captureProject)
      ? ["Private project capture · source review is a separate command."]
      : []),
    ...r.plan.tests
      .filter((t) => t.perturbationSha256)
      .map(
        (t) =>
          t.variant +
          " · synthetic layout change scheduled · rule SHA-256 " +
          t.perturbationSha256,
      ),
    ...r.plan.tests
      .filter((t) => t.instructionsSha256)
      .map(
        (t) =>
          t.variant + " · project instructions SHA-256 " + t.instructionsSha256,
      ),
    ...(r.tests.some((t) => t.findings.some((f) => f.basis === "review"))
      ? ["Agent ratings are advisory unless used by a gate."]
      : []),
  ];
}
function gate(g: GateResult) {
  const bound = [
    g.min !== undefined ? "min " + g.min : "",
    g.max !== undefined ? "max " + g.max : "",
  ]
    .filter(Boolean)
    .join(" ");
  const delta = g.baseline
    ? " · " +
      g.variant +
      " " +
      n(g.measured) +
      " minus " +
      g.baseline +
      " " +
      n(g.reference)
    : "";
  return [
    g.decision.toUpperCase(),
    g.id,
    g.metric + " " + n(g.value) + delta,
    bound,
    g.reason,
    "missing → " + g.missing,
  ].join(" · ");
}
function comparisons(r: SuiteReport) {
  return r.comparisons.map((p) =>
    [
      p.id,
      p.profile,
      p.variant + " vs " + p.baseline,
      p.pairs + " paired",
      p.missing + " incomplete",
      p.wins + " wins",
      p.losses + " losses",
      p.tiedPass + " both pass",
      p.tiedFail + " both fail",
      "pass Δ " + n(p.delta),
      "review Δ " + n(p.reviewDelta),
      p.warning,
    ]
      .filter(Boolean)
      .join(" · "),
  );
}
function series(r: SuiteReport) {
  return r.series
    .filter((s) => s.attempts > 1 || s.reviewScore !== null)
    .map((s) =>
      [
        s.id,
        s.profile,
        s.variant,
        s.completed + "/" + s.attempts + " complete",
        "pass " + n(s.passRate),
        "review " + n(s.reviewScore),
        s.reviewRange ? "review range " + s.reviewRange.map(n).join("–") : null,
        s.inconsistent ? "inconsistent" : null,
      ]
        .filter(Boolean)
        .join(" · "),
    );
}
function stageLines(t: TestResult) {
  return (t.stages ?? []).map((s) =>
    [
      "Stage " + s.milestone,
      s.role,
      s.turns + (s.turns === 1 ? " turn" : " turns"),
      n(s.durationMs) + " prompt ms",
      n(s.tokens) + " tokens",
      n(s.cacheRead) + " cache reads",
      (s.costUsd === null ? "unknown" : String(s.costUsd)) + " USD",
    ].join(" · "),
  );
}
function details(t: TestResult) {
  const rows = t.findings.map((f) =>
    [
      f.basis,
      f.id,
      f.turn ? "turn " + f.turn : "",
      f.status,
      f.verdict,
      f.activation?.replace("-", " "),
      f.evidence?.find((e) => /^manifest-[a-f0-9]{64}$/.test(e)),
      f.evidence
        ?.filter((e) =>
          /^project-(pending|missing|withheld|unresolved|excluded|pdfs)-[1-9]/.test(
            e,
          ),
        )
        .join(" · "),
      f.evidence?.filter((e) => e.startsWith("perturbation-")).join(" · "),
      f.reason,
      f.reason === "private-project-incomplete"
        ? "Inspect omitted[].detail in the private manifest. No local copy or review is allowed."
        : "",
      f.score !== undefined ? "score " + f.score : "",
    ]
      .filter(Boolean)
      .join(" · "),
  );
  if (t.source === "reused")
    rows.unshift("Reused evidence from " + t.runId + " · " + t.recordedAt);
  for (const x of t.receipts)
    rows.push(
      [
        x.role,
        x.profile,
        x.session ? "bound" : "unconfirmed",
        x.reported ? "model reported" : "model not reported",
        x.turns + (x.turns === 1 ? " turn" : " turns"),
        n(x.tokens) + " tokens",
        ...(x.durationMs !== undefined
          ? [
              n(x.durationMs) + " prompt ms",
              n(x.cacheRead ?? null) + " cache reads",
              (x.costUsd == null ? "unknown" : String(x.costUsd)) + " USD",
            ]
          : []),
        x.reason,
      ]
        .filter(Boolean)
        .join(" · "),
    );
  return [...rows, ...stageLines(t)];
}
function warnings(r: SuiteReport) {
  return r.warnings.map((x) =>
    /^unmatched-include-[0-9]+$/.test(x)
      ? "Include pattern " + x.split("-").at(-1) + " selected no test files."
      : ((
          {
            "partial-project-review":
              "Limited review. Files were withheld by the operator. This cannot establish a full pass.",
            "session-budget-too-small":
              "Insufficient sessions. The selection needs " +
              r.plan.estimate.sessions +
              " sessions and budget.sessions allows " +
              r.plan.budget.sessions +
              ". A live run will stop before starting. Select one --variant or --profile, reduce --repeat or increase budget.sessions.",
            "token-budget-too-small":
              "A live run needs at least one token per session. Narrow the selection or increase budget.tokens.",
            "layout-perturbation-needs-separate-live-consent":
              "No layout change made. A live exercise requires one selection, --project-out NEWDIR, --keep-project-sources and --allow-perturbation.",
            "all-pass":
              "Both variants passed every pair. Try a case that separates them.",
            "all-fail":
              "Both variants failed every pair. Check whether the task can be completed.",
            "incomplete-pair": "Incomplete pairs leave the comparison open.",
            "single-pair": "One pair cannot establish repeatability.",
            "project-approval-pending":
              "Source files need individual local inspection and approval before use.",
            "project-partial":
              "Some files were excluded. Inspect the private manifest before accepting the project.",
            "review-needs-attention":
              "A review was mixed, negative or incomplete. Review decisions are advisory unless gated.",
            "unknown-base-full-fallback":
              "Change base unavailable. The plan includes every selected test.",
          } as Record<string, string>
        )[x] ?? x),
  );
}
export function consoleReport(r: SuiteReport) {
  const lines = heading(r);
  for (const t of r.tests) {
    lines.push(
      "",
      "  " +
        t.status.toUpperCase().padEnd(8) +
        " " +
        identity(t) +
        " · " +
        t.source,
    );
    lines.push(...details(t).map((d) => "    " + d));
  }
  for (const [title, entries] of [
    ["Attempts", series(r)],
    ["Paired outcomes", comparisons(r)],
    ["Gates", r.gates.map(gate)],
    ["Attention", warnings(r)],
  ] as const)
    if (entries.length) lines.push("", title, ...entries.map((d) => "  " + d));
  if (r.comparisons.length)
    lines.push(
      "",
      "A measured difference can reflect formatting. Check access and the criteria before inferring benefit.",
    );
  return lines.join("\n") + "\n";
}
export function htmlReport(r: SuiteReport) {
  const [title, ...summary] = heading(r);
  const list = (text: string[]) =>
    text.map((s) => "<p>" + esc(s) + "</p>").join("");
  const section = (title: string, text: string[]) =>
    text.length
      ? "<section><h2>" + title + "</h2>" + list(text) + "</section>"
      : "";
  const rows = r.tests
    .map(
      (t) =>
        '<details><summary><b class="' +
        t.status +
        '">' +
        t.status +
        "</b> " +
        esc(identity(t)) +
        " · " +
        t.source +
        "</summary>" +
        list(details(t)) +
        "</details>",
    )
    .join("");
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>' +
    esc(title) +
    "</title>" +
    "<style>body{font:1rem/1.6 system-ui;color:#17283c;background:#f8fafc;max-width:70rem;margin:auto;padding:2rem 5%;overflow-wrap:anywhere}header{color:white;background:#123249;padding:2rem;border-radius:1rem}h1{font-size:clamp(1.3rem,4vw,2rem);margin:0}p{margin:.4rem 0}section,details{background:white;border:1px solid #d6dfe7;border-radius:.6rem;padding:1rem 1.4rem;margin:1rem 0}h2{font-size:1.2rem}summary{cursor:pointer}b{text-transform:uppercase;display:inline-block;min-width:6rem;color:#764200}.pass{color:#086246}.fail,.blocked{color:#a12718}details p{margin-left:1rem;font-family:monospace}</style><header><h1>" +
    esc(title) +
    "</h1>" +
    list(summary) +
    "</header><main>" +
    section("Attention", warnings(r)) +
    section("Gates", r.gates.map(gate)) +
    section("Paired outcomes", comparisons(r)) +
    section("Attempts", series(r)) +
    "<h2>Tests</h2>" +
    rows +
    "</main></html>\n"
  );
}
export function githubReport(r: SuiteReport) {
  const [title, ...summary] = heading(r);
  const findings = r.tests.map(
    (t) =>
      "- `" +
      identity(t) +
      "` · " +
      t.source +
      " · **" +
      t.status +
      "**" +
      t.findings
        .filter((f) => f.activation)
        .map(
          (f) =>
            " · `" +
            f.id +
            "` " +
            f.activation?.replace("-", " ") +
            " (" +
            f.status +
            ")",
        )
        .join("") +
      stageLines(t)
        .map((s) => "\n  - " + s)
        .join(""),
  );
  return (
    [
      "## " + title,
      ...summary,
      ...warnings(r).map((w) => "⚠ " + w),
      ...r.gates.map(gate),
      ...comparisons(r),
      ...series(r),
      "### Tests",
      ...findings,
    ].join("\n\n") + "\n"
  );
}
export function annotations(r: SuiteReport) {
  const messages = [
    ...warnings(r).map((text) => "::warning title=Basset::" + text),
  ];
  for (const g of r.gates)
    if (["block", "warn"].includes(g.decision))
      messages.push(
        (g.decision === "block" ? "::error" : "::warning") +
          " title=Basset gate::" +
          gate(g),
      );
  for (const [i, t] of r.tests.entries()) {
    if (t.status === "pass" || t.source === "plan") continue;
    const hard =
      r.plan.tests[i].required &&
      t.findings.some((f) => f.basis !== "review" && f.status !== "pass");
    messages.push(
      (hard ? "::error" : "::warning") +
        " title=Basset::" +
        identity(t) +
        " · " +
        t.status,
    );
  }
  return messages.slice(0, 100);
}
export function junitReport(r: SuiteReport) {
  let failures = 0,
    skipped = 0;
  const cases: string[] = [];
  function add(
    kind: string,
    name: string,
    status: "ok" | "failed" | "skipped",
    body: string,
  ) {
    if (status === "failed") failures++;
    if (status === "skipped") skipped++;
    const element =
      status === "failed"
        ? "failure"
        : status === "skipped"
          ? "skipped"
          : "system-out";
    cases.push(
      '<testcase classname="basset.' +
        kind +
        '" name="' +
        esc(name) +
        '"><' +
        element +
        ">" +
        esc(body) +
        "</" +
        element +
        "></testcase>",
    );
  }
  for (const [i, t] of r.tests.entries()) {
    const hard = t.findings.some(
      (f) =>
        f.status === "blocked" ||
        (r.plan.tests[i].required &&
          f.basis !== "review" &&
          f.status !== "pass"),
    );
    add(
      t.module,
      identity(t),
      t.source === "plan"
        ? "skipped"
        : hard
          ? "failed"
          : t.status === "pass"
            ? "ok"
            : "skipped",
      [t.source, t.status, ...details(t)].join("\n"),
    );
  }
  for (const g of r.gates)
    add(
      "gate",
      g.id,
      g.decision === "block"
        ? "failed"
        : g.decision === "pass"
          ? "ok"
          : "skipped",
      gate(g),
    );
  if (!r.tests.length)
    add("selection", "coverage", "failed", "No affected tests");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Basset" tests="' +
    cases.length +
    '" failures="' +
    failures +
    '" skipped="' +
    skipped +
    '">\n' +
    cases.join("\n") +
    "\n<system-out>" +
    esc(consoleReport(r)) +
    "</system-out>\n</testsuite>\n"
  );
}
