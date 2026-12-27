import { group, h, p, steps, table, sh, starter } from "./common.mjs";

const page = group("Benchmarking");

export const benchmarks = [
  page("comparing-skills", "Comparing skills",
    "Give two skill versions the same task and compare their outcomes. First check that the plan isolates the change you care about.",
    h("versions", "Compare two handoff skills"),
    starter(),
    sh`basset run --dry-run --id note --profile astra --repeat 2 \
  --variant previous --variant candidate`,
    p('Expect eight sessions. Each variant gets two attempts. Each attempt needs one subject and one judge because <code>note</code> requests a review. Planning produces no quality scores.'),
    table(["Variant", "Registered directory", "Purpose"],
      ["previous", "previous/handoff-note", "Keep a frozen copy of the earlier instructions."],
      ["candidate", "skills/handoff-note", "Measure the revised instructions under the same name."]),
    h("constant", "Keep the comparison fair"),
    p('Keep the model, task, fixtures, limits and scoring rules fixed. Use separate parent folders so both SKILL.md names match their directories. <a href="@variants">Variants</a> apply to Behavior and Scenario.'),
    p('Inspect matched wins, ties, losses and missing pairs. For scenarios, check whether different questions exposed different facts. A <a href="@baselines">gate</a> can compare the candidate with a named reference.')),

  page("vanilla-vs-guided", "Vanilla vs. guided",
    "Use an empty registration list to see what the model can do on its own. Add one skill at a time to locate a change in performance.",
    h("arms", "Plan three variants"),
    starter(),
    sh`basset run --dry-run --id note --profile astra --repeat 2 \
  --variant candidate --variant stack --variant vanilla`,
    p('Expect twelve sessions. Each of three variants gets two attempts, each with a writer and a reader.'),
    table(["Pair in a completed report", "Question"],
      ["stack vs. candidate", "What changes when date-check is also available?"],
      ["vanilla vs. candidate", "What changes when handoff-note is removed?"]),
    p('Candidate comes first in project order. A positive delta favors the other variant in each row. This selection omits <code>previous</code>, so the starter’s quality gate lacks its reference. The gate stays planned here. After live work, the missing-data rule would warn.'),
    h("pair", "Compare the stack directly with Vanilla"),
    sh`basset run --dry-run --id note --profile astra --repeat 2 \
  --variant stack --variant vanilla`,
    p('Now stack is the reference. Expect eight planned sessions. The starter warns because this selection omits both variants in the quality gate. To use Vanilla as the reference instead, put it first in <code>variants</code>.'),
    h("controls", "Interpret the control"),
    p('Vanilla has <code>skills: []</code>. The subject still receives the task and starting project. Check any extra instructions before describing a variant as an unguided control. Use <a href="@activation">Activation</a> to measure recorded reads separately.'),
    p('Only candidate is required in this starter. Failed objective checks on the control variants produce warnings. Technical interruptions and blocking gates still matter.')),

  page("baselines", "Baselines",
    "Choose the reference that matches your question. A paired comparison, a gate and an incremental run each use a different reference.",
    h("types", "Find the comparison reference"),
    table(["Use", "How Basset selects the reference"],
      ["Paired summary", "The first selected variant in project order. Changing the order of CLI flags leaves it unchanged."],
      ["Quality gate", "The variant named in the gate’s baseline field."],
      ["Reuse", 'A verified <a href="@incremental-testing">snapshot</a> of a previous run.']),
    h("drop", "Allow a small score drop"),
    starter(),
    sh`basset run --dry-run --id note --profile astra --repeat 1 \
  --variant candidate --variant previous`,
    p('The paired reference stays <code>previous</code>. The starter’s <code>quality</code> gate also names <code>previous</code>. It subtracts the reference mean review score from the candidate mean. A minimum of −0.05 allows a change from 0.85 to 0.80. A change to 0.79 fails the limit.'),
    p('The gate is planned here. Missing or duplicate pairs cannot yield a valid difference. Inspect <a href="@quality-gates">missing-data behavior</a> before excluding a variant. To use Vanilla for paired comparisons, place it first in the configured list.')),

  page("repeated-runs", "Repeated runs",
    "Choose the number of trials before collecting results. Repeating the same task reveals inconsistent outcomes that a single pair can hide.",
    h("order", "Read the order of attempts"),
    starter(),
    sh`basset run --dry-run --id note --profile astra --repeat 2 \
  --variant candidate --variant vanilla \
  --reporter json --out reports/order`,
    p('Open <code>reports/order/result.json</code> and read <code>plan.tests</code>. The first attempt starts with candidate, the second with vanilla. Each row has an attempt number and a variant. Eight sessions are planned.'),
    h("count", "Decide when you have enough evidence"),
    p('The starter sets <code>attempts</code> to 2. Omitting it gives one trial. <code>--repeat</code> accepts 1–100. Each extra attempt increases the <a href="@budgets">session budget</a> needed for a fresh run.'),
    p('Read complete counts and mixed outcomes in <code>series</code>. Two identical pairs can trigger an early warning when more trials remain. Work continues. Agreement can mean that the task is too easy or that the check misses a useful difference.')),

  page("incremental-testing", "Incremental testing",
    "Reuse matching results from an approved snapshot. Use affected mode when you only want to select tests touched by a change.",
    h("snapshot", "Reuse a local structure check"),
    starter(),
    p('Use Bash and <code>sha256sum</code> in a directory with no existing first.json. This example trusts a result you just created.'),
    sh`basset run --dry-run --module structure --save-snapshot first.json
digest=$(sha256sum first.json | cut -d' ' -f1)
basset run --dry-run --module structure --incremental \
  --snapshot first.json --snapshot-sha256 "$digest" \
  --reporter json --out reports/reuse`,
    p('Find <code>source</code> equal to <code>reused</code> on the document test in <code>reports/reuse/result.json</code>. The untouched starter can warn about its absent review population. For a downloaded result, obtain the approved digest independently.'),
    h("miss", "Explain a fresh result"),
    steps('Check the age. The default limit is seven days. Without a snapshot an incremental run starts fresh.',
      'Check paths, exact test bytes, input files, roles, variants, attempts and limits. Changing any relevant input can invalidate reuse.',
      'For live reuse, match the image, adapter runtime and evaluator identities and supply a complete set of variants for the attempt. A dry run never reuses a model observation.'),
    p('See <a href="@regression-testing">affected runs</a> for change selection and <a href="@artifacts-and-caching">CI snapshots</a> for trusted restoration.'))
];
