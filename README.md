# Basset

> **New in RC2.** [Build your first suite](docs/tutorial.md), [discover JSON tests automatically](docs/suite.md#discover-test-files), [try four JSON modules](docs/suite.md), compare skill versions, set gates and [choose reporters](docs/suite-reporters.md). Use [binary activation checks](docs/checks.md#activation) or [save private project milestones and approve local copies or a separate source review](docs/project-export.md). The existing RC1 project commands remain available.

Test an agent skill in a small project. Basset checks the files, shows which sessions a live run would need and turns the result into an offline report.

> **Release candidate.** This README covers Basset 1.0.0-rc.2. Candidates use the npm tag `rc`. During the candidate phase, `latest` stays on 0.8.0, which has different commands.

## Try it without an agent

Use Node.js 22.11.0 or later, npm and a Bash shell. For a local preview, install the downloaded archive from its directory. For a registry installation, check the exact version first.

```sh
npm view @losoft/basset dist-tags
```

The registry tag may still point to RC1. Use it for this guide only if it resolves to `1.0.0-rc.2`. See the [candidate notes](docs/release-candidate.md) for breaking changes.

Choose one installation. Each uses a temporary directory and leaves global packages untouched.

**Local archive.**

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund ./losoft-basset-1.0.0-rc.2.tgz
```

**Current candidate after publication.** The `rc` tag can move to a later candidate.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund @losoft/basset@rc
```

**Exact registry version after publication.** This pins Basset. npm still resolves its dependencies during installation.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund --save-exact @losoft/basset@1.0.0-rc.2
```

## Run the starter project

Continue in the same Bash shell. Check that the CLI reports `1.0.0-rc.2`.

```sh
basset() { "$tools/node_modules/.bin/basset" "$@"; }
basset --version
mkdir "$tools/demo"
cd "$tools/demo"
basset init
basset run --full --dry-run
basset run --full --out reports/first
printf '%s\n' "$PWD/reports/first/report.html"
```

Open the printed path in a browser. The starter skill writes return slips for borrowed tools. Its plan estimates **40 sessions and 44 turns** across two profiles. The second run performs only structural checks and marks agent work as skipped. Neither run needs a login.

Scripts saved in the demo directory can import `@losoft/basset`. Your system may delete temporary files, so copy any project or `result.json` you want to keep.

Use a fresh output directory for each report. To re-export your saved result or preview a three-turn conversation, run these commands.

```sh
basset report reports/first/result.json --reporter junit --out reports/export
basset watch --id correction --profile astra --once
```

Remove `--once` to refresh the plan as files change. Run `unset -f basset` to restore your usual command or close the shell.

## Work from a checkout

Run these commands in the repository root.

```sh
npm ci --ignore-scripts
npm run build
entry="$PWD/dist/cli.js"
basset() { node "$entry" "$@"; }
```

During the candidate phase, a checkout reports version `0.8.0` but contains the new commands. To try the CLI demo, keep the function above, run `tools=$(mktemp -d)` and start at `mkdir "$tools/demo"` in [Run the starter project](#run-the-starter-project).

## Where to go next

- [Build your own project](docs/projects.md). Select cases and profiles, set a policy and interpret exit codes.
- [Move an existing suite](docs/guide.md). Start in a new directory and keep previous results separate.
- [Use the JavaScript API](docs/core/README.md) and [export reports](docs/core/reporters.md). Keep prompts and private answers out of shared findings.
- [Run in CI](docs/ci.md). Collect trusted results from multiple jobs.
- [Prepare live sessions](docs/live/README.md). Live sessions require explicit permission and a supported Linux x64 host. They can transmit project material and consume a paid model allowance. [Shared budgets](docs/core/shared-budget.md) coordinate local processes. A running turn can exceed a token target.
- [Read skill access and paired outcomes](docs/core/reporters.md#read-session-and-comparison-evidence) in RC2.
- [Compare paired sessions and review evidence](docs/core/evaluation.md). Both analyses are experimental.

For a local structural check of this checkout, return to its root and run `npm test`. Build the English website with `npm run site` and open `site/dist/index.html`. Run `node site/test-docs.mjs` after building the CLI to verify the website examples.

## License

Basset is available under the [MIT License](LICENSE). The website uses Onest and JetBrains Mono under their own SIL Open Font Licenses.
