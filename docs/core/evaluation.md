# Experimental comparisons and reviews

Both experimental analyses add optional information. They leave the source result, its gate and its recorded evidence intact.

RC2 adds a [descriptive comparison summary](reporters.md#read-session-and-comparison-evidence) for live runs and saved v1 results. It separates the selected rule from [skill access](activation.md). The summary does not require or replace a registered study.

## Compare matched sessions

A comparison case names a behavior subject, an objective rule, an even pair count, a margin and balanced first-arm order. For `order: "balanced"`, `pairs` must be an even integer from 2 through 4,503,599,627,370,494. The upper bound keeps two sessions per pair within JavaScript's safe integer range for one profile. The planner also checks the profile count and overall sessions and turns before a run. These arithmetic limits give no permission to spend. The first pair starts with the skill, the second with the vanilla condition. Each arm uses a fresh session. The runner reserves both places together and assigns the same token target to both arms. Without a coordinator, the target is half the remaining local balance, rounded down. With a coordinator, each arm also needs its own share of the shared budget. If the remaining balance cannot cover that target, the second arm is blocked. Known usage is charged after each session, and any unmeasured remainder of a reserved share stays bound. See [shared budgets](shared-budget.md) for what the provider can actually enforce.

Before starting, choose the skill, metric, task population, minimum sample, confidence, family size and margin. Use independent tasks representative of the question being asked. Repetitions of one task share its subject ID and count once. Cases for different skills, operations or margins require separate designs. Reusing the same normalized prompt under two subject IDs is rejected. Different wording does not establish independence.

```js
import { plan, prepareComparison } from "@losoft/basset";

const job = await plan({
  root: process.cwd(),
  ids: ["benefit"],
  profiles: ["opus"],
});
const study = prepareComparison(job, {
  ids: ["benefit"],
  profile: "opus",
  minimumTasks: 10,
  confidence: 0.95,
  familySize: 1,
});
console.log(study.tasks, study.pairs, study.advantagePossible);
```

The example prints `1 8 false`. Nothing starts. The starter suite covers one task whose answer depends on information found only in the skill. Use `privateMarkers` when planning to detect confidential reference strings in a vanilla answer. Keep them out of agent inputs. The caller must attest with `independent: true` only if all tasks are genuinely independent and the chosen family size includes every planned statistical claim.

For an authorized experiment, prepare a new plan with `live: true` and a new study, then pass that original study to `run(job, { executor, coordinator, study })`. Read `evaluateComparison(study, await work.result)` on the returned run. A study can enroll only one run. A saved result with a compatible base, commit and profile can be inspected with a fresh design. It remains descriptive. The caller authenticates the loaded artifacts and verifies source compatibility, including local modifications.

The analysis checks ordered arms, session identifiers, blockages and the registered metric. It counts complete, tied and missing pairs. A group reports its descriptive difference among complete pairs. The overall point estimate is withheld if any pair is missing. Each subject has equal weight regardless of repetition count.

For each task with `m` planned pairs, the lower contribution is `(better − worse − incomplete) / m`, and the upper contribution is `(better − worse + incomplete) / m`. Average each contribution over all planned tasks. For independent task scores in [−1, 1], a two-sided Hoeffding bound with Bonferroni correction adds and subtracts

```text
sqrt(2 * log(2 * familySize / (1 - confidence)) / tasks)
```

Clip the interval to [−1, 1]. This conservative method can require many tasks. At 95% confidence with one claim and a 0.1 margin, even a perfect observed difference needs at least ten independent tasks for a lower bound above the margin. A policy block, unverified independence, retrospective analysis or too few complete tasks leaves the verdict open. A lower bound above the margin supports a practical advantage. An upper bound below zero supports a disadvantage, below the negative margin a practical one. An open verdict does not establish equivalence.

## Attach an independent review

A review rule refers to a local rubric. It is always optional. The original observation records the session evidence and remains unclear. A separate, authorized reviewer can assess a sanitized excerpt. The caller vouches for the source, releases only material that may be shared, and obtains the expected calibration fingerprint from an independently checked calibration of the same criterion, anchors, model and limits.

```js
import { prepareReviewTarget, evaluateReview } from "@losoft/basset";
import { review } from "@losoft/basset/review";

export async function inspectTurn(job, result, selector, pin, input, excerpt, live, signal, coordinator) {
  const target = prepareReviewTarget(job, result, selector, pin);
  const item = {
    id: target.itemId,
    text: { ...excerpt, source: target.itemId, creator: target.creator },
  };
  const report = await review(
    { ...input, mode: "single", items: [item] },
    live, signal, coordinator,
  );
  return evaluateReview(target, report);
}
```

The selector contains `id`, `profile`, `attempt`, `turn` and `check`. The item identifier binds the exact run, turn, criterion, evidence, rubric digest and calibration pin. The excerpt must match this turn and have the explicit release fields required by the review API. Keep raw answers, private instructions, credentials and personal information out of public artifacts. Only use reports from a trusted review process. An identifier correlates evidence and cannot authenticate the provider or the excerpt by itself.

The separate review API verifies the actual text of each quote and runs two independent readings. The linker checks the fingerprint, calibration counts, matching item, session IDs, cited source and positive agreement. Any missing, disputed or uncalibrated finding stays unclear. The linker accepts single-item review only. A blind comparison review has two sources and stays separate.

For human rework, retain the original result. In a later `plan`, pass `previous: result` and a `rework` entry with the annotation's `itemId` as `id`, its `sourceRun`, a sanitized reason, the actions performed, active minutes and changed project files. This creates a separate run with a traceable predecessor.
