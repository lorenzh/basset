import { readFileSync } from "node:fs";
import {
  section,
  code,
  table,
  block,
  anchor,
  link,
  reference,
  version,
} from "./html.mjs";
const declarations = JSON.parse(
  readFileSync(new URL("./declarations.json", import.meta.url)),
);
const help = {
  planSuite:
    "Resolve inputs and return the plan without starting model sessions or publishing reports.",
  runSuite:
    "Run the selection and publish the chosen reports. Read the exit field even when the promise resolves.",
  suiteCli:
    "Handle arguments after the CLI run command. Writes output and sets the process exit code.",
  confirmReview:
    "Bind a limited project review to its selected digest. A missing or mismatched live confirmation throws.",
  reviewProjectCli:
    "Validate the private manifest and perform a separate project review using CLI arguments.",
  materializeCli:
    "Restore a private project to a new local directory from approved files.",
  defineReporter:
    "Return a versioned event handler. It may return text, synchronously or in a promise. The parent owns all output paths.",
  createLiveExecutor:
    "Create an executor for trusted live requests. Options control permissions. An optional dialogue hook supplies follow-up requests.",
  registerAdapter:
    "Bind a checked adapter declaration to its local installation for the low-level executor.",
  treeDigest: "Hash a local adapter tree for the installation check.",
  review:
    "Run the low-level independent review protocol. The caller supplies live authorization and can supply cancellation and budget coordination.",
  attemptGate: "Evaluate matrix retries and preserve outstanding failures.",
  checkProtectedPlan:
    "Validate a protected execution binding at a given time. Null means no refusal.",
  collect:
    "Verify expected matrix cells and report received and missing artifacts.",
  createProtectedExecutor:
    "Create a bound executor for a protected evaluation plan.",
  jobGate: "Combine the collected outcome and the producing job status.",
  restoreBaseline:
    "Load a snapshot only when the expected baseline identity matches.",
  saveBaseline:
    "Persist a validated source result for later reuse and return its digest.",
  verifyEvidence:
    "Check one profile against the expected execution mode. Invalid evidence throws.",
  SessionBudget:
    "Coordinate reservations for concurrent work inside one process.",
  SharedSessionBudget:
    "Create a private budget once, then claim one named job per local process.",
  activationSummary:
    "Summarize access, observed turns, discovery and rules separately for related rows.",
  activeRules: "Expand the active rule set at each turn of an earlier case.",
  calibratedReview:
    "Test a review against its expected calibration fingerprint.",
  classifyInterval:
    "Classify an effect interval using the requested margin and independent task count.",
  combineExit: "Combine earlier result exit codes using the gate precedence.",
  comparisonSummaries:
    "Summarize measured comparisons without starting additional sessions.",
  evaluateComparison:
    "Evaluate the prespecified study. Its conclusion is advisory.",
  evaluateReview:
    "Assess review evidence against the prepared target. Missing or unbound review evidence stays unresolved.",
  exportReports: "Write earlier project reports and return publication status.",
  gate: "Calculate the earlier result gate from check rows.",
  loadResult: "Read and validate an earlier result file.",
  loadSuite:
    "Load the earlier project configuration and case files. For format v1 use planSuite.",
  matrixGate: "Check the required cells against the received matrix results.",
  openReporters: "Open bounded reporting queues for earlier project hooks.",
  pairedDelta:
    "Count wins, losses, ties and unresolved pairs, then compute the observed difference.",
  plan: "Prepare an earlier project plan from the supplied inputs.",
  prepareComparison:
    "Bind a comparison to its planned cases, metric and margin.",
  prepareReviewTarget:
    "Select a review target and expected calibration before interpreting evidence.",
  run: "Execute the earlier plan under the supplied run options.",
  snapshot:
    "Derive a reusable evidence snapshot from a compatible plan and result.",
  summarizePlan:
    "Read projected sessions and structural failures without executing a plan.",
  usageTotals:
    "Aggregate token categories from usage records and preserve unknown totals.",
};
const publicNames = Object.values(declarations).flatMap((o) => Object.keys(o));
if (
  publicNames.some((k) => !help[k]) ||
  Object.keys(help).length !== publicNames.length
)
  throw Error("Document all package exports");
function exportsTable(path, title, intro) {
  const rows = Object.entries(declarations[path]).map(
    ([name, { path: source, signature }]) => [
      anchor(link(source), name),
      "<p>" + help[name] + "</p>" + code(signature),
    ],
  );
  return section(
    path.slice(1) || "core",
    title,
    "<p>Import from " +
      code("@losoft/basset" + path) +
      ". " +
      intro +
      "</p>" +
      table(["Export", "Purpose and typed signature"], rows),
  );
}
export const program =
  'import { planSuite, runSuite } from "@losoft/basset/suite"\n\nconst options = { root: ".", modules: ["structure"], dryRun: true }\nconst plan = await planSuite(options)\nconsole.log(plan.estimate.sessions)\nconst report = await runSuite(options)\nprocess.exitCode = report.exit';
export const apiPage = reference(
  "node-api",
  "Node.js API",
  "Use the ESM suite entry point to plan and run JSON tests from Node.js. The root entry point supports the earlier project format.",
  section(
    "first-run",
    "Plan and run a structural test",
    "<p>Install <code>@losoft/basset@" +
      version +
      "</code> locally. In a project with an existing Structure test, save this example as <code>check.mjs</code> and run <code>node check.mjs</code>. Use Node.js 22.11 or newer. An npm global install alone does not provide a local ESM dependency.</p>" +
      block("js", program) +
      '<p>The first call plans. The second runs offline checks. Neither contacts a model. Handle rejected promises as configuration or execution errors and preserve <a href="@exit-codes">the reported exit code</a> for completed reports.</p>',
  ) +
    section(
      "options",
      "SuiteOptions",
      '<p>Only <code>root</code> is required by the TypeScript signature. Other properties follow <a href="@cli">CLI</a> semantics. Use project-relative paths for inputs. The API defaults to full mode. Set <code>mode</code> explicitly when supplying changes.</p>' +
        table(
          ["Options", "Usage"],
          [
            [
              "root, config",
              "Project path and optional configuration filename.",
            ],
            [
              "mode, base, changed",
              "Choose full, affected or incremental. Supply the Git base or an array of changed paths in affected mode.",
            ],
            [
              "ids, modules, scenarios, skills, profiles, variants",
              "Arrays of selectors. Each group narrows the plan.",
            ],
            [
              "repeat",
              "Number of attempts per selected model-backed combination.",
            ],
            [
              "live, trusted, useLogin, dryRun",
              "Model work requires all three live permissions. Keep dryRun separate.",
            ],
            [
              "reporters, trustReporters, out",
              "Reporter array, explicit npm extension consent and output folder.",
            ],
            [
              "snapshot, snapshotSha256, saveSnapshot",
              "Incremental input, pinned digest and new snapshot destination.",
            ],
            [
              "environment",
              "Object with image, adapterRuntime and evaluator identities for reproducible reuse.",
            ],
            [
              "projectOut, keepProjectSources, privateExercise, archivePdf, allowPerturbation",
              "Private capture controls. Follow the local-only restrictions of the corresponding CLI options.",
            ],
            [
              "signal",
              "AbortSignal for cancellation. Verify the resulting status before using any partial evidence.",
            ],
            [
              "onObservation",
              "Private callback receiving role, request and result. These can contain prompts, responses and workspace contents. Keep them out of reporters and logs.",
            ],
          ],
        ) +
        "<p>Read the " +
        anchor(
          link("src/core/suite/api.ts"),
          "complete SuiteConfig, SuiteOptions, SuitePlan, SuiteReport and TestResult declarations",
        ) +
        '. The suite entry exports these five types. A report contains version, format, runId, plan, tests, series, comparisons, gates, warnings, exit and outcome. For individual field definitions see <a href="@configuration-schema#plan-root">plan</a> and <a href="@configuration-schema#rows-root">test results</a>.</p>',
    ) +
    exportsTable(
      "/suite",
      "Suite entry point",
      "Use the two high-level promises in application code. The CLI helpers take argument arrays or validated review inputs.",
    ) +
    exportsTable(
      "/reporter",
      "Reporter contract",
      'Read <a href="@custom-reporters">Custom Reporters</a> for packaging and examples. Events carry version 1 and a run ID. In order they are runStarted with plan, testCompleted with test and runCompleted with report.',
    ) +
    exportsTable(
      "/live",
      "Live execution",
      "Low-level adapters require separate trust and isolation checks. Creating an executor does not itself call an agent.",
    ) +
    exportsTable(
      "/review",
      "Independent review",
      "This is a low-level review protocol. Use suite criteria for ordinary Behavior or Scenario tests.",
    ) +
    exportsTable(
      "/ci",
      "CI helpers",
      "These helpers support the protected matrix and baseline interfaces. Avoid mixing them with suite reports.",
    ) +
    exportsTable(
      "",
      "Earlier project entry point",
      "Use this entry for the earlier configuration and check rows. Suite code uses the separate /suite entry point.",
    ) +
    section(
      "package",
      "Package metadata and schemas",
      '<p>Inspect <code>@losoft/basset/package.json</code> for the installed version and export map. Resolve <code>@losoft/basset/schema/suite.schema.json</code> and <code>@losoft/basset/schema/module.schema.json</code> as data. The <a href="@configuration-schema">Configuration Schema</a> and <a href="@test-schema">Test Schema</a> pages link to the source files. Signatures above come from built declarations. Named types may be internal and can be inspected through the linked sources.</p>',
    ),
);
