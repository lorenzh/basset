import { group, h, p, steps, table, sh, source, starter, code } from "./common.mjs";

const page = group("CI/CD");
const action = "lorenzh/basset@e594d9002c9237f4fb691f0321c86b21df93a36f";
const workflow = `name: Basset plan
on:
  pull_request:
    branches: [main]
permissions:
  contents: read
jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          repository: DOLLAR{{ github.event.pull_request.head.repo.full_name }}
          ref: DOLLAR{{ github.event.pull_request.head.sha }}
          path: candidate
          persist-credentials: false
      - uses: ACTION
        with:
          repo: candidate
          mode: full
          dry-run: "true"
          artifact: basset-plan`.replaceAll("DOLLAR", "$").replace("ACTION", action);

export const ci = [
  page("github-actions", "GitHub Actions",
    "Validate a proposed change and upload a plan without starting a model. Keep the verifier pinned independently of the candidate project.",
    h("workflow", "Add a pull request workflow"),
    p('Commit your suite with <code>basset.json</code> at the repository root. Save this workflow as <code>.github/workflows/basset-plan.yml</code>. It targets pull requests into main and checks out the exact proposed commit.'),
    code("yaml", workflow),
    p('The pinned Action builds its own CLI and reads the candidate as data. It runs local structure checks and forces built-in reporters. A valid plan for agent tests needs no provider login.'),
    h("inputs", "Select the work"),
    p('The Action defaults to incremental mode. This workflow requests a full plan. Use <code>config</code> for a different suite file and <code>module</code>, <code>skill</code>, <code>scenario</code>, <code>case</code>, <code>variant</code> or <code>profile</code> to narrow the selection. Each filter takes one value. Check the ' + source("action.yml", "Action inputs") + ' and <a href="@pull-request-checks">PR checks</a> before requiring the job.')),

  page("authentication", "Authentication",
    "Offline planning needs no provider account. A live session uses real quota and requires a reviewed project and an authorized login.",
    h("local", "Prepare a trusted local run"),
    steps('Review the prompts, skills, commands, dependencies and any material that an adapter may send to a provider. Check the <a href="@isolation">Linux isolation requirements</a>.',
      'Install the chosen adapter and its dependencies. Use a regular, user-owned login file for each required provider. Keep logins outside the project.',
      'Plan a single case with <code>--dry-run</code>. Confirm the selected profiles, number of sessions, wall-clock limits and <a href="@budgets">token policy</a>.'),
    '<aside class="warning">Starting live sessions requires <code>--live</code>, <code>--trusted</code> and <code>--use-login</code> together in place of <code>--dry-run</code>. A token target cannot guarantee a spending cap. Set limits with the provider. With RC2’s adapters, <code>budget.unknown</code> set to <code>stop</code> blocks every fresh model session.</aside>',
    h("github", "Keep paid work separate"),
    p('The composite Action cannot start live sessions. The inactive ' + source("examples/workflows/trusted-suite.yml", "trusted workflow example") + ' requires manual dispatch on protected main, an approved SHA, independent approval, preinstalled tools and a disposable runner. Use separate short-lived provider accounts.'),
    p('Review the ' + source("docs/suite.md#trusted-github-run", "full deployment requirements") + ' first. Checking job metadata cannot establish that the runner is isolated.')),

  page("artifacts-and-caching", "Artifacts and caching",
    "Keep the result and plan together. Only restore evidence whose origin, revision and digest you have verified.",
    h("outputs", "Find the uploaded files"),
    table(["Action output", "File", "Use"],
      ["report", "report.html", "Browse observations offline."],
      ["json", "result.json", "Replay the result and decision."],
      ["plan", "plan.json", "Check selections and estimates."],
      ["junit", "junit.xml", "Import checks into CI."],
      ["events", "events.ndjson", "Process ordered events."]),
    p('The default artifact name is <code>basset-project</code>. Give each job a distinct name. The repository retention policy applies. Review IDs, timing and measurements before sharing. Leave private project captures and local observation logs out of uploads.'),
    h("restore", "Restore a trusted main snapshot"),
    steps('Record the original commit and immutable <code>image-id</code>, <code>adapter-runtime</code> and <code>evaluator</code>. Retain the approved SHA-256 separately.',
      'In a trusted main job, download the exact result below <code>runner.temp</code>. Set <code>baseline</code> to the relative path of result.json.',
      'Use <code>mode: incremental</code>, the approved <code>baseline-sha256</code>, the previous commit as <code>base</code> and all three matching identities.'),
    p('The Action reuses only structure results. Agent tests stay planned. A pull request cannot restore a snapshot. Use <a href="@incremental-testing">incremental testing</a> locally to diagnose a missed reuse.')),

  page("pull-request-checks", "Pull request checks",
    "Require the full plan when every change must produce a decision. A green plan covers only the local checks you selected.",
    h("local", "Rehearse the check locally"),
    starter(),
    sh`basset run --dry-run --full --reporter console \
  --reporter json --reporter junit --out reports/ci
basset report reports/ci/result.json --gate`,
    p('The starter plans 84 sessions and starts none. Both commands return 0. A required structural failure returns 1. Replay with <code>--gate</code> preserves the recorded decision. See <a href="@exit-codes">all exit codes</a>.'),
    h("filters", "Keep a structure check in scope"),
    p('In the starter, <code>variant: candidate</code> leaves eight planned rows and zero structure checks. The job can still exit 0. Structure uses the variant <code>default</code>. Selecting a scenario or another module also removes structure checks. Keep the full unfiltered job or require a separate job with <code>module: structure</code>.'),
    h("scope", "Decide when to use affected mode"),
    p('For a narrower <a href="@github-actions">workflow</a>, add <code>fetch-depth: 0</code> to the checkout and set the Action’s <code>mode</code> to <code>affected</code>. With no affected tests, expect exit 3 or exit 1 if missing data blocks the run. An unavailable Git base can widen the selection.'),
    h("failure", "Diagnose a failed step"),
    p('If the candidate SHA differs, check out the PR head instead of a generated merge commit. If the Action rejects <code>dry-run: "false"</code>, leave planning enabled. Input errors can stop the job before upload. A completed report with a failed check can still be uploaded.'))
];
