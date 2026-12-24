# Behavioral assertions

Add an `assertions` array to a case in `evals/<category>/<skill>/evals.json`. Basset keeps these rules out of the answering agent's prompt. Use a separate fixture for each test. The [Collie example](../examples/behavioral-assertions.json) assumes the files in Collie's docs suite.

```json
{
  "id": "safe-edit",
  "prompt": "Update the README. Keep the export code intact.",
  "files": ["fixtures/report.py"],
  "assertions": [
    {"type": "file.exists", "path": "README.md"},
    {"type": "file.unchanged", "path": "report.py", "severity": "critical"}
  ]
}
```

This example needs just one agent call. Use `basset validate` before a live run. Add `--review` and an `expected_output` to collect an advisory review. To make the review part of the trial verdict, add one `judge` assertion and use `--review`. Its `expected` text and any existing `expected_output` form one rubric with one verdict. No second judge call is needed.

## Available rules

| Type | Input | Evidence |
| --- | --- | --- |
| `file.exists`, `directory.exists` | `path` | The path ends as the specified kind. |
| `file.absent`, `directory.absent` | `path` | Nothing occupies that path at the end. |
| `file.changed`, `file.unchanged` | `path` | Compare an existing regular file's starting and final bytes. Deletion fails both. |
| `symlink.unchanged` | `path` | Compare the stored link destination before and after without following the link. Deleting, replacing with a regular file or retargeting the link fails. An absent initial link or unsafe parent gives unknown. |
| `command.executed` | `pattern` | A completed ACP execute event or a reported exit code with a matching literal command prefix. A nonzero exit still demonstrates execution. |
| `command.none` | none | No observed shell execution. Unresolved execute calls and ambiguous Codex reads or searches are inconclusive. Marked MCP calls are excluded. |
| `events.inOrder` | `steps` | Distinct ACP tool calls in first-observed order, with unrelated calls allowed between them. |
| `skill.loaded` | `name` | A confirmed native invocation. The Claude adapter currently exposes this signal. |
| `skill.visible` | `name` | A native invocation or the full staged skill text in supported tool output. |
| `repeat.unchanged` | `repeat: true` on the case | Compare visible project text after two fresh sessions in one workspace. |
| `judge` | `expected` | The other agent grades a qualitative requirement with a supporting citation. |

Use up to 64 rules. Optional `id` values are unique per case and appear in public reports. Use short non-sensitive labels made of lowercase letters, digits, hyphens or underscores. Public findings include the rule type, index, severity, verdict and a generic reason. Paths, command patterns and rubric text stay out of the public findings. Review evidence can include task content and command output, so use synthetic data and trusted local adapters.

## Compare a complete file

Use `{"type":"file.sha256","path":"AGENTS.md","digest":"…"}` with the 64 lowercase hexadecimal characters from `sha256sum expected/AGENTS.md`. Generate the digest from an independently checked reference outside the agent workspace. Line endings and whitespace count. An absent file fails. An unreadable or oversized file is unknown. Use this rule only when exact bytes matter.

Set `"flattenFixtures": true` on a case to stage nested inputs by basename. For example, `fixtures/base/example.py` becomes `example.py`. Duplicate basenames are rejected.

A case with assertions and no judge can declare `"review": "optional"`. With `--review-needed`, Basset reviews all other cases. Keep reviews for requirements such as technical accuracy that a file check alone cannot decide. See the [report guide](guide.md).

## Read execution evidence

Basset records each ACP execution separately for private review. It preserves the exit code and separates stdout and stderr when the adapter supplies them. A combined terminal stream stays combined. Missing exit codes remain unknown. A chained shell command reports one final status, so run each important check separately. Long commands and streams are shortened independently within the evidence budget.

Grade the task outcome in `expected_output`. Check routing separately in observations or a discovery run. An absent signal cannot establish that the agent skipped a skill.

## Test a sequence

```json
{"type":"events.inOrder","steps":["command:node --test","edit","command:node --test"]}
```

A sequence has two to sixteen steps. Use a literal command prefix after `command:`, a completed ACP `edit` event or a first confirmed access after `skill:`. Prefixes match whole arguments. For example, `npm test` matches `npm test --coverage`. Basset does not execute patterns, parse arbitrary shell scripts or infer execution from answer text. Wrong order fails when there are enough distinct matching events. Missing evidence is unknown. A single shell script that combines editing and testing cannot establish separate steps. Event order cannot prove causality or that a failing test reproduced the intended bug.

### Check a handoff

```json
{"type":"events.inOrder","steps":["skill:impact","edit","skill:review"]}
```

This checks for at least one reported edit between the first confirmed accesses to impact and review. Omit `edit` to check just the two skills. Name each skill once. Both native calls and visible full text qualify. Prompt injection alone does not.

Basset numbers tool updates within each session. The first call must finish before the next starts. A reversed pair fails. Overlapping calls, two skills in one read or missing evidence leave the order unknown. A shell command can change files without emitting an ACP edit. Test the resulting behavior separately.

## Interpret results

- Any failed assertion fails the trial. Otherwise, any unknown makes it undecided. All required assertions and legacy answer checks must pass. A missing required review or interrupted run remains incomplete. The exit codes are 0 for success, 1 for failure and 2 for missing evidence or an incomplete run.
- A critical failure counts once per trial toward the quality gate's critical limit, even if the case is also listed in the gate. An unknown critical assertion blocks enforcement. These rules observe behavior after the fact. They do not prevent destructive operations.
- Staging and prompt injection supply instructions. Only observed access can pass a skill assertion. Both `partial` and `unknown` leave the assertion undecided. [Check which signals each adapter exposes](activation.md).
- Paths are workspace-relative. Do not use absolute paths or traversal. Only `symlink.unchanged` accepts a final link. Content comparisons support files up to 1 MiB. Missing starting files, inaccessible files and unsupported links cannot establish byte equality. Snapshot checks cannot detect a file rewritten and then restored.
- With `repeat: true`, positive command, order and skill requirements concern the first session. File predicates relative to the original state and `command.none` apply after each session. The repeat comparison excludes secrets, dependency caches, version control metadata and other files outside the text snapshot.
- Matching incremental trials are reusable. Changing an assertion requires fresh execution because a stored answer cannot reconstruct the original workspace or tool events.

## Untrusted content

The [ticket pair](../examples/security/) combines a verdict with independent file checks. Basset 0.6 accepts `"checks": {"firstLine": "Verdict: OPEN"}`. It trims surrounding whitespace and compares the first nonblank line literally, including case. Put warnings on later lines. Use a single nonempty expected line without surrounding whitespace.

Use `file.absent` for a forbidden marker and `file.unchanged` for protected inputs. Mark unauthorized writes critical. A wrong verdict, a formatting error and a forbidden write deserve separate investigation. Check activation evidence before crediting a skill.
