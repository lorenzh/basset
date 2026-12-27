# Start with one developer and a skill folder

Run the following in a built checkout on Linux x64. No provider is contacted.

```sh
node dist/cli.js run --root examples/discovery
node dist/cli.js run --root examples/practice --variant b --dry-run
```

The first command checks a skill document offline. The second plans [a two-stage exercise](../examples/practice/evals/layout.test.json). Both read a file called `basset.json`. Omitting `tests` and `include` selects `evals/**/*.test.json` and `evals/**/*.spec.json`, including files directly in `evals`. See [suite configuration](suite.md) for exclusions, explicit paths and report options.

## Pick the participants

[The sample](../examples/practice/basset.json) has one developer, an independent coordinator and an optional later reviewer. This excerpt is itself a complete configuration.

```json
{
  "format": "v1",
  "version": 1,
  "roles": { "subject": "opus", "coordinator": "astra", "judge": "astra" },
  "variants": [
    { "id": "a", "skills": [] },
    { "id": "b", "skillsFrom": "skills" }
  ]
}
```

`roles.subject` sets the sole developer profile. A profile used for support roles does not become an extra developer. With `roles`, a `--profile` filter must match the subject. Each role starts a separate session even if two roles use the same profile. A Scenario needs two sessions, one each for the developer and coordinator. Direct criteria add a judge session. A later `review-project` uses its own single-session plan and budget. A Structure check needs no model.

| Preset | ACP adapter | Model | Effort |
| --- | --- | --- | --- |
| opus | claude-agent-acp@0.119.2 | claude-opus-5-6 | medium |
| astra | codex-acp@2.17.0 | gpt-6.3-astra | xhigh |

Both presets use `local-box`. They do not install an agent, sign in, check quota or grant permission. The offline plan shows the profiles needed for this invocation and whether each is a preset or explicit. A named profile in `profiles` overrides an identically named preset. The following configuration exercises that path with an operator-defined ID.

```json
{
  "format": "v1",
  "version": 1,
  "profiles": [
    { "id": "writer", "adapter": "claude-agent-acp@0.119.2", "model": "claude-opus-5-6", "effort": "xhigh", "isolation": "local-box" }
  ],
  "roles": { "subject": "writer", "coordinator": "astra" }
}
```

Use IDs that describe real profiles with available adapters. A custom name does not authorize an arbitrary external command. The suite CLI uses its built-in ACP adapters. Other adapters require the separate registered-adapter API. The limit is 16 resolved profiles. Without `roles`, the existing profile matrix, top-level `judge`, top-level `coordinator` and `--profile` filtering continue to work. Move those top-level keys into `roles` if you adopt the shortcut.

If you specify a coordinator but omit the judge, that profile also supplies the judge in a **fresh** session. Otherwise an unspecified role prefers a profile with a different adapter. The coordinator can fall back to the subject profile. A missing judge for a required review blocks planning. Specify both role IDs to make model choice predictable.

## Compare one stack with an empty workspace

Behavior and Scenario use one variant per **stack**. `skillsFrom` takes one reviewed, project-relative directory. Basset finds the directories containing `SKILL.md` at or below it and sorts the paths. All those skills are available to the same developer in a single session. A count of 29 means 29 registered skills in a live, successfully staged workspace. The plan alone establishes selection. A recorded load and following the instructions are separate questions.

Choose either `skills` or `skillsFrom` per variant. Use `skills: []` for a clean baseline. Add `instructions` only to a nonempty variant. Structure and Activation retain their own selection rules. See [check contracts](checks.md). Basset rejects an empty stack directory, duplicate folder names ignoring case, nested skills, hidden or unsafe paths, links, special files and `node_modules`. The search allows 64 skills, 32 directory levels from the root and 10,000 entries. The existing per-material and workspace limits still apply. Changes under the stack root affect that variant, including removed skills. Hashes of the resolved skill files, profiles, test and declared inputs contribute to the attempt fingerprint.

The default console shows the planned session count, total turn range and budget. Use `--reporter console --reporter json --out reports` to keep a machine-readable copy. For both named roles and profile matrices, a live session budget below the selected plan is rejected before the first session. Narrow the selection or increase the stated budget deliberately. Provider cost and token consumption are unknown until execution. Check model availability and the [login and isolation requirements](live/README.md) independently.

## Introduce a controlled layout defect

A capture exercise can include exactly one optional `perturbation` in a milestone **after** the first. Put the declarative rule next to that milestone’s `request`. Keep the initial request free of later requirements. For example, [the sample](../examples/practice/evals/layout.test.json) requests a change in document width to make a responsive-layout regression reproducible.

```json
{ "selector": "body", "property": "min-width", "value": "640px", "important": true }
```

Selectors are `html`, `body`, `main`, `header`, `footer`, `nav`, `section` or `form`. Choose `width`, `height`, `min-width`, `min-height`, `max-width`, `max-height`, `padding`, `margin` or `gap`. The value is an integer from 1 to 9999 followed by `px`, `em`, `rem` or `%`. The `important` field is a required boolean. The rule cannot contain arbitrary script, stylesheet text or URLs.

Basset applies the rule only after the previous milestone has closed and just before the new request. An answer to a clarification never triggers a new stage. Basset inspects the captured files for a single `index.html`. It appends a newline, the rule and a newline to the sole local stylesheet referenced by that page, resolving paths from the index directory. Without a linked stylesheet it inserts a style element immediately before the parsed closing head tag. Missing, ambiguous or unsupported targets stop the run. Dynamic asset routing, additional CSS, ineffective declarations and browser policy can affect the real outcome.

Only use this option with a disposable, empty, local synthetic exercise. Verify that the application does not leave background writers. The runner compares snapshots and checks each file it replaces, but it does not freeze unrelated processes. Never use a workspace containing originals or secrets. You must consent separately to keeping eligible sources in private quarantine and to the one layout change.

The following starts real sessions and may incur costs. Review the [sample inputs](../examples/practice/basset.json) and [private capture rules](project-export.md) first. Use a new owner-only directory outside Git and any reports.

```sh
work=$(mktemp -d)
node dist/cli.js run --root examples/practice --variant b \
  --live --trusted --use-login --project-out "$work/private" \
  --keep-project-sources --allow-perturbation \
  --reporter console --reporter json --out "$work/report"
```

The private `.layout-intent.json` records intent only. The new milestone records `perturbation-rule-`, `perturbation-before-` and `perturbation-after-` digests after a real turn. Verify a copy of the prior stage and independently reconstruct the one change from the JSON. Compare every path and digest before judging the fix. At the same screen sizes check the intact, modified and repaired states, including whether the controls remain usable. A matching file digest does not establish a visible effect.

A refused layout change blocks the run. After both sessions close and verify, earlier completed milestones can still be exported. Look for a specific reason such as `layout-page-missing`, `layout-sheets-ambiguous`, `layout-preflight-unsafe` or `layout-verification-failed`. The blocked attempt cannot stand in for the final solution. For an explicitly authorized layout exercise only, each closed milestone is first saved in a private `.unbound-<milestone>` directory. Successful binding and export remove that temporary copy. Late session failures can leave these recovery copies without a valid manifest. They must stay private and cannot be submitted for review. Keep any partial evidence private and start a fresh run if necessary. Read [private materialization and source approval](project-export.md) before running code or sending sources to a reviewer. Project capture does not support CI, plugins, snapshot reuse or automatic code review.
