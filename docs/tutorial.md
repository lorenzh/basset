# Your first suite

Start with an empty project directory. This tutorial uses RC2 and a sample handoff note. All the commands below work offline after installation and need no provider credentials. Use Bash, npm and Node 24.12 or later to build Basset. Switch to Node 22.11 or later to use the compiled CLI.

## Install into an empty directory

From the directory containing the reviewed candidate, install it into a new temporary directory.

```sh
work=$(mktemp -d)
npm install --prefix "$work" --ignore-scripts --no-audit --no-fund ./losoft-basset-1.0.0-rc.2.tgz
```

Alternatively, build from the source checkout. The checkout uses the stable package version until the release workflow stamps the candidate.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
work=$(mktemp -d)
archive=$(npm pack --silent --ignore-scripts --pack-destination "$work")
npm install --prefix "$work" --ignore-scripts --no-audit --no-fund "$work/$archive"
```

Continue in the same shell.

```sh
cd "$work"
basset() { "$work/node_modules/.bin/basset" "$@"; }
basset init --suite
basset run --dry-run --full --reporter json --out reports/plan
basset report reports/plan/result.json --reporter html --out reports/view
```

Open `reports/view/report.html`. The document check runs locally. Every planned agent task stays marked as skipped. `basset init --suite` adds missing starter files and leaves existing files untouched. Plain `basset init` still creates the earlier RC1 project.

## Read the four tests

| Open this file | What to look for |
| --- | --- |
| [tests/document.json](../examples/suite/tests/document.json) | Structure checks the skill file and local references. |
| [tests/routing.json](../examples/suite/tests/routing.json) | Activation expects the handoff skill to load and the date skill to stay unloaded. The report shows a separate binary observation and verdict for each. |
| [tests/note.json](../examples/suite/tests/note.json) | Behavior checks the invoice number and asks a separate reviewer whether the note keeps approval pending. |
| [tests/correction.json](../examples/suite/tests/correction.json) | Scenario lets a user clarify details. The second request changes the owner and date. The last note should incorporate both changes. |

The starter uses an explicit list. To add files without editing a list, try [automatic discovery](suite.md#discover-test-files) in a separate project. The [project file](../examples/suite/basset.json) lists these JSON files and binds profiles, variants, attempts, a budget and one gate. Choose a single module, test or scenario.

```sh
basset run --module structure
basset run --dry-run --module activation --profile astra --repeat 1
basset run --dry-run --id note --profile astra --repeat 2 \
  --variant previous --variant candidate
basset run --dry-run --scenario correction --profile opus --repeat 1 \
  --variant candidate
```

The two behavior variants deliberately share the same skill name. Compare [previous/handoff-note](../examples/suite/previous/handoff-note/SKILL.md) with [skills/handoff-note](../examples/suite/skills/handoff-note/SKILL.md). Each attempt receives exactly one of these copies. Order rotates on the next attempt. Two attempts with two arms, one subject and one reviewer per arm plan eight sessions. The last command plans three sessions and a range of five to eleven turns.

Try a stack against an empty registration list.

```sh
basset run --dry-run --id note --profile astra --repeat 2 \
  --variant vanilla --variant stack
```

A quality gate that names `candidate` and `previous` now lacks its target observations. The starter warns. Adjust the project gate to compare `stack` against `vanilla` if this is the comparison you want to enforce. For a real comparison, review [the live-session requirements](live/README.md) and [the budget, role and gate settings](suite.md) before authorizing any model calls.

## Install your own reporter

Inspect [the example handler](../examples/suite/reporter/index.js) and its [package metadata](../examples/suite/reporter/package.json). The package is private. Packing it locally requires no publication. It listens for version 1 test completions. [The second project file](../examples/suite/with-reporter.json) names that package and selects only the document check.

```sh
file=$(npm pack ./reporter --ignore-scripts --silent)
npm install --ignore-scripts --no-audit --no-fund "./$file"
basset run --config with-reporter.json --trust-reporters --out reports/plugin
cat reports/plugin/reporter-@example-attempts.txt
```

Expect one line beginning with `attempt document` and ending in `pass fresh`. Edit the prefix in `with-reporter.json` or change the handler and repack it under a new version. Use a fresh output directory each time. Trust only reviewed packages. See [events and isolation limits](suite-reporters.md).
