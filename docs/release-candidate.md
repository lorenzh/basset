# Basset 1.0.0-rc.1

This is the first release candidate for Basset 1.0, licensed under MIT. It uses the npm tag `rc`, while `latest` stays on 0.8.0. There is no Git tag, GitHub release or Action tag for this candidate.

See the [MIT license](../LICENSE) for reuse terms.

## Before you switch

**Existing suites do not carry over.** The v1 loader cannot read older catalogs, results or snapshots. Create a fresh project, rewrite the cases you need and keep old results separately. Custom executors must remove `TurnObservation.reviews`. See [the migration guide](guide.md).

## What changes from 0.8.0

- Projects use a `basset.json` manifest, skill files and one JSON file per test.
- The CLI provides `init`, `run`, `watch`, `report` and `collect`.
- You can preview a plan and check files without a model login.
- A saved `result.json` can be exported again as HTML or JUnit. NDJSON requires the event stream from the original run.

## Install this version

Use Node.js 22.11.0 or later, npm and Bash. Check availability with `npm view @losoft/basset dist-tags`. An existing `rc` tag may point to a later candidate.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund --save-exact @losoft/basset@1.0.0-rc.1
basset() { "$tools/node_modules/.bin/basset" "$@"; }
basset --version
```

Expect `1.0.0-rc.1`. In the same shell, follow the [README](../README.md#run-the-starter-project) from `mkdir "$tools/demo"` onwards. For a lasting project, install the exact version there with `--save-exact` and commit the lockfile. npm resolves dependencies separately.

To return to your previous CLI, run `unset -f basset` or close the shell.

## Limits

- A passing structural check, including exit code 0, says nothing about agent behavior.
- [Live sessions](live/README.md) require a trusted project, explicit permission and a supported Linux x64 environment. They can transmit project material and consume paid quota. A running turn can exceed a token target.
- Paired comparisons and qualitative reviews are experimental.
- The JavaScript API uses ES modules. Interfaces may change before 1.0.0.
- In CI, install the exact npm version. No Action tag points to this candidate.
