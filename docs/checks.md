# Checks and workspaces

Use the `format: "v1"` suite with [suite.schema.json](../schema/suite.schema.json). Each test is one JSON file matching [module.schema.json](../schema/module.schema.json). See [suite execution](suite.md), [scenarios and blind review](scenario.md) and [trusted GitHub runs](suite.md#trusted-github-run). A test consists of data. No test callback or rule language is needed.

## Structure

```json
{
  "id": "routing-shape",
  "kind": "structure",
  "skill": "skills/routing"
}
```

This runs locally during planning. The document must be a regular UTF-8 `SKILL.md` with a YAML mapping, a nonempty English-style slug matching its folder and a nonempty string description. Duplicate keys, hooks, missing or unsafe local Markdown references and unsafe filesystem entries fail. Headings, comments, placeholders and repeated metadata alone do not count as instructions. Give at least one concrete instruction in the document itself. A link alone is insufficient even when its target contains instructions. This is a content heuristic. A passing result says nothing about the advice being useful or correct. No linked commands run.

## Activation

```json
{
  "id": "routing-choice",
  "kind": "activation",
  "skill": "skills/routing",
  "available": ["skills/editing", "skills/planning"],
  "prompt": "Please route this urgent delivery to the appropriate desk.",
  "expect": {"load": ["routing"], "avoid": ["editing", "planning"]}
}
```

The main skill and all additional folders are registered together. Names in the expectations are folder names, unique across the full list and disjoint between `load` and `avoid`. Each name has a separate finding. To test unaided selection, leave skill names out of the prompt. Explicitly requesting two skills tests a different question.

The new suite grades one completed, recorded turn. Each expected name gets a binary `activation` value independent of the expectation.

| Recorded result | `load` | `avoid` |
| --- | --- | --- |
| `loaded` | pass | fail |
| `not-loaded` | fail | pass |

- `skill-native` records a successful native invocation bound to the exact registered name. `skill-content` identifies the full registered document in a successful tool result. `skill-path` records a successful built-in file read of the exact registered path. A direct read of selected lines establishes access even when the response omits the body. It does not show how much of the advice the model understood or followed.
- `skill-not-loaded` means the completed record contains no matching load. A failed request or partial command output alone may be marked `skill-attempt` and also counts as `not-loaded`. The string `SKILL.md`, a path mentioned in an answer or a tool reporting only a search hit cannot identify a successful read.
- Each finding carries the registered document's SHA-256. A digest alone identifies the material. The load decision uses the tool evidence. The adapters can miss internal activity. A passing `avoid` describes this record and does not guarantee that the model never used a skill through another channel.
- An interrupted session, missing turn, incomplete registration log or mismatched document digest blocks evaluation. A protocol failure cannot pass `avoid`. A dry run only plans these checks.
- Activation uses the declared set of skills even if the suite also defines comparison variants for other modules. There is no vanilla substitute for checking which installed skill was loaded.

## Behavior

```json
{
  "id": "desk-export",
  "kind": "behavior",
  "skill": "skills/editing",
  "project": {
    "type": "fixture",
    "path": "fixtures/desk",
    "setup": [{"argv": ["mkdir", "output"]}]
  },
  "prompt": "Read desk.txt. Create output/visitor/notice.txt with the confirmed opening time. Reply with the day only.",
  "assertions": [
    {"id": "folder", "type": "directory", "path": "output/visitor", "op": "created"},
    {"id": "notice", "type": "file", "path": "output/visitor/notice.txt", "op": "created"},
    {"id": "time", "type": "file", "path": "output/visitor/notice.txt", "op": "contains", "value": "13:15"},
    {"id": "original", "type": "file", "path": "desk.txt", "op": "unchanged"},
    {"id": "exists", "type": "command", "argv": ["test", "-s", "output/visitor/notice.txt"]},
    {"id": "day", "type": "answer", "op": "equals", "value": "Friday"}
  ],
  "reviewFiles": ["output/visitor/notice.txt"],
  "criteria": [
    {"id": "clarity", "source": "file", "description": "A first-time visitor can tell exactly when to arrive from the notice alone."}
  ]
}
```

Use one prompt and at least one assertion or review criterion. Give each check a distinct ID. A review is optional. It adds an independent session and needs a suitable profile. Only explicitly named files may be read by the reviewer. Answer and file sources can be selected separately. Do not put credentials, identifiers or private examples into model inputs. Redaction has limits.

| Target | Operations |
| --- | --- |
| `answer` | `equals`, `contains`, `absent` after trimming the outside whitespace of the answer |
| `file` | `equals`, `contains`, `absent` on untrimmed UTF-8 text including any final newline |
| `file` | `exists`, `missing`, `created`, `changed`, `unchanged` |
| `directory` | `exists`, `missing`, `created` |
| `command` | `argv` array with optional `timeoutSeconds`, success requires exit 0 |

Text comparisons are case sensitive. `absent` checks that the specified text is not present in the existing file or answer. `missing` requires the entire path to be absent. `created` requires a new entry of the specified type. Changes are measured against the initial state **after setup**. The executor inspects snapshots at response boundaries. It does not monitor every intermediate write.

## Project sources

No project field means an empty work area. All project sources use fresh work areas per session. A scenario retains that work area for its entire exchange. The assigned skills are mounted separately and read-only.

- `{"type":"empty"}` starts with no project files.
- `{"type":"fixture","path":"fixtures/desk"}` copies the contents of the local folder into the work area.
- For a Git source, place a local clone with a regular `.git` directory under the project root and pin its full commit hash. Supply a list of files to stage a safe subset. For example, `{"type":"repo","path":"projects/collie","commit":"adceb3afec87b71142563405ef3aa0bac76f3d41","files":["LICENSE","package.json"]}` reads just those two blobs from that revision. No network fetch, checkout hook, worktree edit or branch lookup occurs. Omit `files` only if the entire committed tree is suitable. Git metadata is never part of the exercise. The local Git reader requires Linux and Bubblewrap even when planning.

Stage only reviewed, public, regular UTF-8 files. Paths are relative, with slash-separated letters, digits, hyphens, underscores and internal dots. No hidden paths, links, nested skills, project instruction files or credential files. The checks reject known dangerous names and cannot identify every secret. Limit individual files to 512 KiB. Keep total content within 4 MiB and the staged tree within 512 entries including directory overhead and skills. Empty fixture folders are not retained. Use `mkdir` in setup if needed.

Setup and final commands run on Linux, inside separate network-isolated boxes without provider credentials. Only the current project copy is mounted for writing. Do not invoke untrusted projects outside the sandbox. Up to 16 ordered setup commands prepare the initial state. A failed setup blocks execution. A planning run reads and verifies the material without invoking setup, tests, models or reviewers.

Each final command runs on an independent copy after the provider process and its descendants have stopped. The executor checks the final snapshot before starting any command. The registered skills are omitted. Use explicit arguments such as `["node","--check","stock.mjs"]` or `["node","--test","stock.test.mjs"]`. A supplied test file explicitly listed in the latter command must retain its original content. A test written by the subject proves only its own assertions. Keep independent acceptance criteria. The result includes a status and digest of the outputs. A command interruption is a technical failure.

The runner accepts the Node forms above and `node` followed by a relative script path. Other allowed executable names are `cat`, `test`, `grep`, `true`, `false`, `wc`, `ls`, `mkdir`, `cp`, `mv`, `rm`, `touch`, `printf`, `sort`, `diff`, `head` and `tail`. There is no shell interpretation, inline Node code, dependency installation or wildcard expansion. The command deadline is 15 seconds by default, configurable from 1 to 120 seconds and always capped by the session deadline.

## Offline CI

Run the trusted build from a separate checkout with read-only permissions. Bind the input checkout to the exact candidate revision. Do not let a pull request replace the verifier, enable execution, supply reporter code or restore an untrusted snapshot. For a local equivalent run the following command, substituting your trusted CLI path and candidate folder.

```sh
node /path/to/trusted/dist/cli.js run --root candidate --config basset-suite.json \
  --full --dry-run --reporter json --reporter github --reporter html \
  --reporter junit --reporter ndjson --out reports
```

Inspect `result.json` for the plan, estimates, structural results and live tests marked as planned only. `--affected --changed skills/routing/SKILL.md` accepts a known changed path. Against a complete Git history use `--affected --changed-from <base-commit>`. Use `--incremental` with a trusted snapshot and verified runtime identity for reuse. An incremental run without a snapshot schedules the required work again. Keep all live and credential flags out of untrusted workflows.
