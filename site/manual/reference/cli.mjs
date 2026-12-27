import {
  section,
  table,
  code,
  anchor,
  link,
  reference,
  shell,
  version,
} from "./html.mjs";
const options = (id, title, rows, body = "") =>
  section(
    id,
    title,
    body +
      table(
        ["Option", "Meaning and default"],
        rows.map(([flag, text]) => [code(flag), text]),
      ),
  );
export const cliPage = reference(
  "cli",
  "CLI",
  "Plan a suite, select the exact tests and review outputs. Start offline and opt in separately for model calls.",
  section(
    "version",
    "Check your installation",
    shell("node --version\nbasset --version\nbasset --help") +
      "<p>This manual covers " +
      anchor(
        "https://www.npmjs.com/package/@losoft/basset/v/" + version,
        "@losoft/basset " + version,
      ) +
      ". Use Node.js 22.11 or newer. The CLI reports the installed package version. A development checkout can carry a different manifest version. Use <code>basset help</code> or no arguments to display the command list.</p>",
  ) +
    section(
      "commands",
      "Start a suite",
      shell(
        "basset init --suite\nbasset run --dry-run\nbasset run --module structure",
      ) +
        '<p>Run the first command once in a new project. <code>--suite</code> creates the version 1 starter. Without it, init creates the earlier project format. The run command chooses the suite reader when it sees <code>"format": "v1"</code>. A plain suite run executes Structure and plans the model-backed tests. Dry runs still check structural inputs and write selected reports.</p>',
    ) +
    options(
      "selection",
      "Select tests and repetitions",
      [
        [
          "--root DIR",
          "Project directory, default current directory. Also available to init and review-project.",
        ],
        [
          "--config FILE",
          "Project-relative configuration file, default basset.json. Also available to review-project.",
        ],
        [
          "--module NAME",
          "Choose structure, activation, behavior or scenario.",
        ],
        [
          "--skill DIR",
          "Match the target skill directory declared by the test.",
        ],
        ["--scenario ID", "Select a scenario by ID."],
        ["--id ID", "Select a test by its unique ID."],
        [
          "--profile ID",
          "Choose a subject from the matrix or confirm the subject selected by roles.",
        ],
        [
          "--variant ID",
          "Choose an installation by ID. Structure and Activation use default. A variant filter excluding default drops those rows.",
        ],
        [
          "--repeat N",
          "Override attempts with an integer from 1 to 100. Structure still runs once.",
        ],
      ],
      "<p>Repeat any selector from module to variant for a union within that dimension. Selectors in different dimensions intersect. Without a selector all applicable rows participate. A selector that matches nothing is an error. A valid affected comparison can select zero tests.</p>",
    ) +
    options(
      "modes",
      "Choose one run mode",
      [
        [
          "--full",
          "Default. Run the entire selection without incremental reuse.",
        ],
        [
          "--affected",
          "Select changed dependencies. If the Git base cannot be established, broaden the run and inspect the warning.",
        ],
        [
          "--changed-from REF",
          "Set the Git base instead of the configured baseline. Implies affected when no mode is given.",
        ],
        [
          "--changed PATH",
          "Repeat for a complete explicit change list. Implies affected.",
        ],
        [
          "--incremental",
          "Reuse only verified compatible outcomes. No snapshot means fresh work.",
        ],
        [
          "--snapshot FILE",
          "Read prior evidence in incremental mode. Requires --snapshot-sha256.",
        ],
        [
          "--snapshot-sha256 HASH",
          "Expected SHA-256 from an independently trusted source. Pair with --snapshot.",
        ],
        [
          "--save-snapshot FILE",
          "Write a separate snapshot. Keep its digest alongside the trusted run record.",
        ],
        [
          "--image ID",
          "Immutable execution image identity for stable live reuse.",
        ],
        [
          "--adapter-runtime ID",
          "Immutable adapter environment identity. Supply all three identities together.",
        ],
        [
          "--evaluator ID",
          "Immutable evaluator identity. Use the same values when generating and consuming live evidence.",
        ],
      ],
      '<p>Use change flags only in affected mode. Consult <a href="@incremental-testing">Incremental Testing</a> for cache conditions.</p>',
    ) +
    options(
      "execution",
      "Control execution and output",
      [
        [
          "--dry-run",
          "Plan without starting agents. This is incompatible with live permissions.",
        ],
        [
          "--live",
          "Request real sessions. Requires --trusted and --use-login.",
        ],
        [
          "--trusted",
          "Confirm that the selected tasks, skills and fixtures are trusted. Use only with --live.",
        ],
        [
          "--use-login",
          "Allow the local runner to use approved provider login material. Use only with --live.",
        ],
        [
          "--trusted-workflow",
          "Opt in to the strictly checked manual GitHub workflow. Local-only features remain unavailable.",
        ],
        [
          "--reporter NAME",
          "Choose console, html, json, junit, ndjson or github. Repeat to replace the entire configured list.",
        ],
        [
          "--out DIR",
          "Report destination, default reports/ under the project root. Explicit paths resolve from the working directory. Use a fresh destination.",
        ],
        [
          "--trust-reporters",
          "Permit reviewed npm reporter packages from the suite configuration. Omit for built-in reporters.",
        ],
      ],
      '<aside class="warning">Model sessions can consume paid quota. Inspect the dry run and apply a <a href="@budgets">budget</a> first. A dry run may still invoke explicitly trusted reporter code.</aside>',
    ) +
    options(
      "capture",
      "Capture private projects",
      [
        [
          "--project-out NEWDIR",
          "New private destination for captureProject scenarios. Keep it outside the suite and reports.",
        ],
        [
          "--keep-project-sources",
          "Retain additional permitted local sources for inspection. Requires a synthetic project capture with --project-out.",
        ],
        [
          "--private-exercise",
          "Opt in to the restricted empty-project exercise policy. Use only for synthetic content and with source retention.",
        ],
        [
          "--allow-perturbation",
          "Permit the declared layout change for one isolated live attempt with project capture and source retention.",
        ],
        [
          "--archive-pdf ABSOLUTE-NEWDIR",
          "Separate private quarantine for eligible PDFs. Requires --private-exercise. No automatic release to a project, report or judge.",
        ],
      ],
      "<p>These are local options for <code>basset run</code>. Read " +
        anchor(link("docs/project-export.md"), "the private export procedure") +
        " before working with generated files.</p>",
    ) +
    options(
      "review",
      "Restore or review an inspected project",
      [
        [
          "--manifest FILE",
          "Required original project manifest for both commands.",
        ],
        [
          "--manifest-sha256 HASH",
          "Required independently verified digest of that manifest.",
        ],
        [
          "--approve-source DIGEST",
          "Repeat for each inspected pending item. Restoration and review have separate eligibility rules. Approval does not waive hard restrictions.",
        ],
        [
          "--out NEWDIR",
          "Required fresh restoration destination for materialize-project. In review-project, --out selects the report directory.",
        ],
        [
          "--review-file N",
          "Review only. Repeat using one-based indices from manifest.files for a limited selection.",
        ],
        [
          "--review-sha256 HASH",
          "Review only. Confirm the exact selection digest shown in the dry review before a limited live review.",
        ],
      ],
      "<p><code>basset materialize-project</code> restores inspected files locally. <code>basset review-project</code> uses the final milestone and the configured project criteria. Start with <code>--dry-run</code>. Only this second command accepts the project, reporter and three live permission switches. A live review sends approved material to a separate judge.</p>",
    ) +
    options("pdf", "Check PDF retention", [
      [
        "--entry ABSOLUTE-PRIVATE-DIRECTORY",
        "Required entry directory for basset pdf-archive. Validate its private record.",
      ],
      [
        "--confirm DIGEST",
        "After local inspection, record the retention decision using the receipt digest. Without it, only check status. This never approves display, execution or review.",
      ],
    ]) +
    section(
      "replay",
      "Render a saved result",
      shell(
        "basset report reports/run-01/result.json --gate\nbasset report reports/run-01/result.json --reporter html --reporter junit --out reports/replay",
      ) +
        '<p>First generate a JSON report, for example with the <a href="@reporters#override">reporter override</a>. A suite replay checks the stored result before writing the selected built-in formats. Without <code>--reporter</code> it prints a console view. Explicit file formats default to the current directory. With <code>--gate</code> the process returns the saved exit. Without it a successful replay returns 0. A suite uses its recorded gate policy and rejects <code>--policy</code>. No models run.</p>',
    ) +
    section(
      "earlier-commands",
      "Earlier projects and CI collection",
      '<p>Use <code>basset init</code> without <code>--suite</code> to create an earlier project. Its run command accepts the project path, selection by ID or profile, repetition, live permissions, full or changed selection, built-in reporters except github, snapshots and identity options. See <a href="@migration">Migration</a>.</p>' +
        table(
          ["Command or switch", "Use"],
          [
            [
              "watch, --once",
              "Recheck an earlier project after changes, or once only. No live sessions.",
            ],
            [
              "--previous RESULT",
              "Connect an earlier result and its rework history.",
            ],
            ["--policy FILE", "Apply the earlier project policy file."],
            [
              "--trace FILE",
              "Local live trace destination for the earlier runner. Treat it as private.",
            ],
            [
              "--budget-dir DIR, --budget-job ID",
              "Bind an earlier live job to a prepared shared local budget and its named slot.",
            ],
            [
              "report result.json, --gate",
              "Render an earlier result with console, json, html or junit. With --gate, propagate its recorded exit.",
            ],
            [
              "collect EXPECTED.json DIRECTORY",
              "Verify the CI matrix against the expected cells and print its collection result.",
            ],
          ].map(([name, value]) => [code(name), value]),
        ),
    ),
);
export const exitPage = reference(
  "exit-codes",
  "Exit Codes",
  "Treat a process exit as a decision about the selected work. Inspect the report to see which evidence contributed.",
  section(
    "outcomes",
    "Interpret a suite run",
    table(
      ["Code", "Meaning", "Next step"],
      [
        [
          "0",
          "Completed, warning only or planned.",
          "Check outcome and planned rows before claiming a live pass.",
        ],
        [
          "1",
          "A required objective check failed or a gate blocked the result.",
          "Inspect the matching finding or the measured and missing-data gate rules.",
        ],
        [
          "2",
          "Command, input, validation or required output error.",
          "Fix the invocation, configuration or output destination. Recheck the plan.",
        ],
        [
          "3",
          "Unresolved required evidence or no affected tests.",
          "Check for missing observations, the change base and empty selections.",
        ],
        [
          "4",
          "Technical block or interrupted evaluation.",
          "Inspect isolation, session receipts and budget. Never count the row as a successful avoidance check.",
        ],
      ],
    ),
  ) +
    section(
      "precedence",
      "Resolve competing outcomes",
      '<p>For a completed suite report, a technical block takes precedence, followed by a required objective failure or blocking gate, then unresolved required evidence or zero affected tests. Command errors can stop the run separately with code 2.</p><p>If a change affects no tests and the scoped gate has <code>missing: "warn"</code>, the coverage gap yields 3. With <code>missing: "block"</code>, the gate yields 1. An ordinary warning with complete results can leave the exit at 0. An advisory review finding can fail or remain unclear on a required row and produce a warning with exit 0 if all required objective checks pass. An unavailable review score with missing set to block yields exit 1. A separate technical block still takes priority. Apply a <a href="@quality-gates">quality gate</a> if a score must block.</p>',
    ),
);
export const envPage = reference(
  "environment-variables",
  "Environment Variables",
  "Suite behavior comes from JSON and explicit command flags. The runtime also checks host and workflow context.",
  section(
    "local",
    "Local execution",
    table(
      ["Name", "Use"],
      [
        [
          "PATH",
          "Locate host tools. Isolated workspaces receive a controlled search path.",
        ],
        [
          "HOME",
          "Use the approved local login context. Isolated agent sessions receive separate homes.",
        ],
        [
          "CODEX_HOME, CLAUDE_CONFIG_DIR",
          "Set inside the isolated runner for the appropriate provider configuration. Do not copy entire personal configuration trees.",
        ],
        [
          "NODE_OPTIONS",
          "The isolation check verifies that ambient Node options cannot leak into the clean process.",
        ],
        [
          "CI, GITHUB_ACTIONS",
          "A nonempty marker restricts ordinary local live execution and private project capture. This includes the string false. Do not unset runner markers to bypass a restriction.",
        ],
        [
          "GITHUB_STEP_SUMMARY",
          "With GITHUB_ACTIONS=true, the github reporter can append to the existing regular summary file. Local runs still write summary.md.",
        ],
      ].map(([k, v]) => [code(k), v]),
    ) +
      '<p>Setting an environment variable cannot supply the live trust flags. Read <a href="@authentication">Authentication</a> before authorizing a provider login.</p>',
  ) +
    section(
      "workflow",
      "Manual workflow guard",
      "<p>The following conditions apply together with <code>--trusted-workflow</code>. Basset checks the context but cannot establish that the runner is disposable or that an independent person reviewed the commit. Enforce those controls in repository and runner policy.</p>" +
        table(
          ["Name", "Required relationship"],
          [
            [
              "BASSET_APPROVED_REPOSITORY, GITHUB_REPOSITORY",
              "Same exact owner/repository. Set the approved value in the protected environment.",
            ],
            ["BASSET_RUNNER_POLICY", "disposable-login."],
            [
              "BASSET_REVIEWED_SHA, GITHUB_SHA, GITHUB_WORKFLOW_SHA",
              "Same reviewed 40-character lowercase commit as the checked-out project.",
            ],
            ["GITHUB_REF, GITHUB_REF_PROTECTED", "refs/heads/main and true."],
            [
              "GITHUB_WORKFLOW_REF",
              "The approved repository followed by /.github/workflows/trusted-suite.yml@refs/heads/main.",
            ],
            [
              "CI, GITHUB_ACTIONS, GITHUB_EVENT_NAME",
              "true, true and workflow_dispatch.",
            ],
            [
              "GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT",
              "Positive numeric GitHub run and attempt IDs.",
            ],
            ["RUNNER_ENVIRONMENT", "self-hosted."],
            [
              "GITHUB_WORKSPACE, RUNNER_TEMP",
              "Project inside the workspace. Separate temporary tree outside it with an explicit output directory inside the temporary tree.",
            ],
          ].map(([k, v]) => [code(k), v]),
        ) +
        "<p>Select exactly one subject profile and built-in reporters. The workflow rejects private projects, snapshots and private observation hooks. The guard checks for nonempty <code>GITHUB_TOKEN</code>, <code>GH_TOKEN</code>, <code>ACTIONS_ID_TOKEN_REQUEST_TOKEN</code>, <code>AWS_ACCESS_KEY_ID</code>, <code>AWS_SECRET_ACCESS_KEY</code>, <code>AWS_SESSION_TOKEN</code>, <code>GOOGLE_APPLICATION_CREDENTIALS</code> and <code>AZURE_CLIENT_SECRET</code> and rejects the job if present. Other secrets can still exist, so isolate the entire host.</p><p>Read the " +
        anchor(link("src/core/suite/github.ts"), "workflow checks") +
        ' and <a href="@github-actions">GitHub Actions guide</a>.</p>',
    ),
);
