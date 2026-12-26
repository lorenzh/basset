# Basset

Test an agent skill in a small project. Basset checks the files, shows which sessions a live run would need and turns the result into an offline report.

> **Development checkout.** This branch uses project format 1. Its package version still reads `0.8.0`. The registry package with that number has different commands. Build this checkout and use its own CLI.

## Try it without an agent

Use Node.js 22.11.0 or later and npm. Start in the repository root in a Bash shell.

```sh
npm ci --ignore-scripts
npm run build
entry="$PWD/dist/cli.js"
node "$entry" --help
mkdir ../basset-demo
cd ../basset-demo
node "$entry" init
node "$entry" run --full --dry-run
node "$entry" run --full --out reports/first
```

The starter skill writes return slips for borrowed tools. Six cases cover files, skill selection, an answer, a correction and a comparison with the skill removed. The plan estimates **40 sessions and 44 turns** across two profiles. The final command runs only structural checks and marks agent work as skipped. Neither command needs a login.

Open `reports/first/report.html` in a browser. Keep `result.json` so you can export it again. Choose a new output directory each time.

```sh
node "$entry" report reports/first/result.json --reporter junit --out reports/export
node "$entry" watch --id korrektur --profile astra --once
```

The last command shows one planned conversation with three turns. Remove `--once` to refresh the plan as files change.

## Where to go next

- [Build your own project](docs/projects.md). Select cases and profiles, set a policy and interpret exit codes.
- [Move an existing suite](docs/guide.md). Start in a new directory and keep previous results separate.
- [Use the JavaScript API](docs/core/README.md) and [export reports](docs/core/reporters.md). Keep prompts and private answers out of shared findings.
- [Run in CI](docs/ci.md). Collect trusted results from multiple jobs.
- [Prepare live sessions](docs/live/README.md). Live sessions require explicit permission. They can transmit project material and consume a paid model allowance. [Shared budgets](docs/core/shared-budget.md) coordinate local processes. A running turn can exceed a token target.
- [Compare paired sessions and review evidence](docs/core/evaluation.md). Both analyses are experimental.

For a local structural check of this checkout, return to its root and run `npm test`. Build the English website with `npm run site` and open `site/dist/index.html`. Run `node site/test-docs.mjs` after building the CLI to verify the documented examples.
