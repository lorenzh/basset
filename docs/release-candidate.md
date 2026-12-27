# Basset 1.0.0-rc.2

This second candidate is available as a local build for testing. Check npm before using registry commands. The intended tag is `rc`, while `latest` remains on 0.8.0. There is no Git tag, GitHub release or Action tag for this candidate. See the [MIT license](../LICENSE).

## Upgrading from 1.0.0-rc.1

Keep your existing project. Its commands, including plain `basset init`, remain available. Try a [new suite](tutorial.md) in a separate empty directory with `basset init --suite`. The top-level `"format": "v1"` selects the new runner. Keep each version's original reports and snapshots with its input data.

- [Four JSON modules](suite.md) cover structure, recorded skill activation, a single request and a changing scenario. Choose full, incremental or affected runs. Put cases under `evals/` for automatic discovery, or configure paths explicitly.
- Compare versions of a skill or a stack with another stack or an empty baseline. Choose one subject and a separate reviewer. Use the dry run to check scope and the session budget. A planned test makes no behavioral claim.
- [Activation](checks.md#activation) grades a completed, logged attempt by the presence of a matching recorded load. A missing log or interrupted execution is a technical limitation. A model turn alone does not establish that the skill was used.
- [Reports and extensions](suite-reporters.md) share the same gate decisions. A missing-data block takes priority over an empty affected set. Saved comparisons preserve their original baseline.
- [Private local projects](project-export.md) can retain milestones, file permissions, empty directories and per-stage measurements. Source review is a separate approval. An optional private PDF archive grants no permission to open, publish or submit files. Request a separate Markdown guide when a readable manual is required.
- The package adds `@losoft/basset/suite` and `@losoft/basset/reporter` entry points. Treat these interfaces and qualitative reviews as experimental.

## Upgrading from 0.8.0

Start a fresh project. The v1 loader cannot read older catalogs, results or snapshots. Keep the old CLI and results separately. Custom executors must remove `TurnObservation.reviews`. See [the migration guide](guide.md).

## What changes from 0.8.0

- Projects use a `basset.json` manifest, skill files and one JSON file per test.
- The CLI provides `init`, `run`, `watch`, `report` and `collect`.
- You can preview a plan and check files without a model login.
- A saved `result.json` can be exported again as HTML or JUnit. For the earlier project format, NDJSON requires the event stream from the original run.

## Install this version

Use Node.js 22.11.0 or later, npm and Bash. Run the following in the directory containing your verified tarball. After publication you can replace the archive path with `@losoft/basset@1.0.0-rc.2`. The moving tag can select a different package.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund --save-exact ./losoft-basset-1.0.0-rc.2.tgz
basset() { "$tools/node_modules/.bin/basset" "$@"; }
basset --version
```

Expect `1.0.0-rc.2`. In the same shell, follow the [README](../README.md#run-the-starter-project) from `mkdir "$tools/demo"` onwards. For a lasting project, install the exact version there with `--save-exact` and commit the lockfile. npm resolves dependencies separately.

To return to your previous CLI, run `unset -f basset` or close the shell.

## Limits

- A passing structural check, including exit code 0, says nothing about agent behavior.
- [Live sessions](live/README.md) require a trusted project, explicit permission and a supported Linux x64 environment. They can transmit project material and consume paid quota. A running turn can exceed a token target.
- Paired comparisons and qualitative reviews are experimental.
- The JavaScript API uses ES modules. Interfaces may change before 1.0.0.
- In CI, install the exact npm version. No Action tag points to this candidate.
