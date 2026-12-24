# Basset 0.5 — Skill activation evidence

Planned on 23 December 2026 against Basset 0.4.0. The first priority is to tell whether an agent accessed a required skill. A correct answer alone cannot establish that.

## Evidence from the 0.4 investigation

In 45 local sessions with claude-agent-acp 0.119.2 and codex-acp 2.17.0, Claude returned a fresh code from four full file reads that Basset marked unknown. For Codex read events with a correct code, complete text was visible in 6 of 6 trials without JetBrains Air and 0 of 11 with it. Air also supplied final-answer phase tags. These results cover the tested versions and prompts only.

## Delivery order

1. **Define evidence and preserve compatibility.** Separate prompt injection, autonomous selection, observed access and task behavior. Report native invocation, full content, partial content and unknown. Reserve confirmed absence for environments with complete access coverage. Preserve existing native and content signals for 0.4 consumers. Include adapter version and capability profile in run identity and invalidate incompatible cached evidence.
2. **Normalize ACP events.** Correlate updates by session and tool call. Use a conservative fallback for other adapters. Claude should recognize completed Skill calls, numbered Read results and complete shell output. Codex should compare Air and terminal streaming profiles. Require an unambiguous match to the staged skill before accepting full content. Keep failed, interrupted and unrelated calls separate.
3. **Apply the evidence to assertions and reports.** Require native invocation for `skill.loaded` and native invocation or verified full content for `skill.visible`. Missing required evidence must block a verified pass. Show the access route separately from the behavioral verdict in HTML and JSON. Keep raw events private.
4. **Verify before release.** Replay sanitized fixtures offline and run live checks with both adapters on Collie. Test new adapter versions against the same controls. Keep the current answer handling until a replacement preserves final responses, intermediate messages, command results and interrupted runs.

## Release criteria

- Explicit invocation, automatic discovery and injected instructions are distinguishable. Use fresh random codes as independent controls.
- Header-only reads, names in prompts, paths alone, cancelled calls, permission denials and unrelated MCP output cannot establish full access.
- Compare full reads, shell output and no-access controls on both clients. Report unresolved evidence even when the answer is correct.
- Recheck Collie issue drafting, pricing refactoring and dev routing, including a small change that should skip specialists. Publish dated results with versions, sample sizes and false positives.
