# Did the agent access the skill?

Read the observation for each required skill in the report. Use automatic discovery to test selection, `skill.visible` to require access and a separate behavior check to verify the result. For a native call specifically, use `skill.loaded`. Codex currently leaves that assertion unknown.

## Live checks on 23 December 2026

We compared claude-agent-acp 0.119.2 and codex-acp 2.17.0 on four prompts each. A fresh code inside the skill independently confirmed access for automatic selection, explicit invocation, direct read and shell output.

| Full access detected | Basset 0.4.0 | 0.5 development |
| --- | ---: | ---: |
| Claude | 2/4 | 4/4 |
| Codex | 1/4 | 4/4 |

An isolated rerun confirmed all eight positives. Claude reported two native calls, one numbered Read and one Bash result. Codex exposed four complete terminal streams. Neither adapter produced a false positive across six controls covering header-only reads, name mentions and requests without tools. These small samples test specific adapter versions and prompts.

Two further trials injected instructions and requested a calculation without tools. Both answers passed the answer check. Requiring `skill.visible` left both trials unknown and the CLI exited with code 2.

## Collie 0.2.0

All 12 local trials passed their existing file checks. The table lists only skills with native or full content evidence. A dash means access was unconfirmed. The primary instructions were injected and there was no cross-review.

| Case | Claude | Codex |
| --- | --- | --- |
| collie/draft | prose (native) | issue, prose |
| refactor/1 | architect (shell) | architect, refactor |
| dev/4 | — | dev |
| dev/5 | — | impact, review |
| dev/7 | — | — |
| dev/8 | — | dev |

For example, both agents exposed architect during refactoring. Neither exposed debug in dev/7. In a separate automatic discovery trial for the split case, neither agent provided evidence for refactor. Missing events cannot establish that an agent skipped a skill.

## Adapter limits

Basset correlates trusted ACP events by session and tool call. A Claude Read must match the staged path and numbered lines. Shell and terminal output can establish visible content without identifying its source. Basset compares up to 512 KiB per stream and requires a distinct full match within one successful call. A recognized prefix can yield partial evidence. Unsupported tools and interrupted sessions stay unknown.

With staged skills, Codex uses terminal deltas without JetBrains Air because Air hid read output in these tests. Without phase tags Basset accepts only one unambiguous trailing answer after the last tool call. Recheck both access and final answers after adapter upgrades.

After building, run `node scripts/check-activation.mjs --live` in a configured isolation environment. This uses seven live calls per adapter. Append `claude` or `codex` to limit the run to one adapter.

## Access order

The `first` field marks the first qualifying call's start and end in the session's tool update stream. A later native load can strengthen the signal without changing that range. [Check ordered access](assertions.md#check-a-handoff) when one skill must inform another.

A compound command can print an entire skill and then fail on an unrelated operation. Basset flags this as `failed-output` and keeps access unknown. A successful separate read resolves it.
