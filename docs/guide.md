# Move to Basset project format 1

Keep the previous suite and its results. Start a new project alongside it and decide what each test should prove before comparing results. The commands below start no agent sessions.

## Use the right program

Install the [local candidate archive](release-candidate.md) or, after publication, `@losoft/basset@1.0.0-rc.2` with Node.js 22.11.0 or later. Follow [Set up the command](projects.md#set-up-the-command) and verify `basset --version` before continuing. During the candidate phase, npm `latest` still selects 0.8.0 and its earlier commands. Keep your previous installation available for reading older results.

## Create a fresh project

Keep the old project for reference. Run this in an empty directory beside it.

```sh
basset init
basset run --full --out reports/first
```

The report should pass and mark the agent cases as `skipped`. Open `reports/first/report.html` offline. This confirms the project structure only. No agent has answered anything yet.

## Rewrite your cases

v1 cannot read old case catalogs. Take one old case, note what it should show and write a new file for it in `tests/`. The sample `tests/benefit.json` compares answers with and without a skill. This excerpt shows three fields in that file. Keep its other fields, including the objective rule named by `metric`.

```json
{
  "subject": "deadline",
  "pairs": 8,
  "order": "balanced"
}
```

`subject` names the case whose answers are compared. `pairs` must be an even number of at least 2. `order` must be `balanced`.

## Check the plan

```sh
basset run --full --dry-run
```

The JSON output shows the planned sessions for each case. In the sample, `benefit` needs 32 because eight pairs with two answers each run on two profiles. With `pairs` set to 2 it needs 8. Repeating one task gives no evidence about other tasks.

To focus on Git changes, name the branch or commit to compare with.

```sh
basset run --changed-from main --dry-run
```

If Git cannot resolve the revision, check the selection before trusting the forecast. Basset may include the whole project.

## Leave old results behind

A result from the old CLI cannot serve as a project result or a reusable snapshot. `--previous` needs a complete earlier result, so wait until you have one from v1.

## Update custom executors

Remove `TurnObservation.reviews` from TypeScript adapters. Basset ignored this field, and it has now been removed from the type. Record the observed turn and its evidence. Use the [separate review API](core/evaluation.md) for a calibrated assessment tied to that evidence.

## Finish the move

The new project is ready for review when every old case you still need has its own file and appears in the plan. Check that the rules still cover the original requirement. Keep any gaps visible, especially conditions that require a human review.

The other commands are `watch` with optional `--once`, `report` and `collect`. Run `basset --help` for details. Continue with the [core documentation](core/README.md) or [CI](ci.md).
