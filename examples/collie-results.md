# Collie discovery pilot

The inventory was [Collie 647d4de](https://github.com/lorenzh/collie/tree/647d4de), with 24 skills. Each trial started a new isolated session. Claude reported Opus 5.6, sometimes alongside Haiku 5.5. Codex reported GPT-6.3 Astra. The adapters were claude-agent-acp 0.119.2 and codex-acp 2.17.0.

## Selection and access

| Question | Claude | Codex |
| --- | ---: | ---: |
| Did the model select the intended primary from 24 names and descriptions? | 24/24 | 24/24 |
| Did a short standalone task show the expected access? | 4/11 | 0/11 |
| Did a task with project files show the expected access? | 6/6 | 3/6 |

For the first row, use the two prompt suites in this folder in descriptions mode. Each skill was targeted once. Both models also selected none for the arithmetic control. For the second row, run collie.json in automatic mode. The same control showed no unexpected access. Claude invoked assess, issue, triage and architect. The third row uses collie-files.json. These tasks have different prompts, so the difference cannot be attributed to files alone.

Codex exposed the full prose, docs and review text. On both attempts for each remaining task, verify and architect had no confirmed target access. The refactor task exposed the allowed architect helper on both attempts. Missing signals do not establish that the agent skipped a skill. Claude native calls and Codex terminal evidence have different visibility.

## Competing descriptions

The split, defect and proof prompts ran three times per client in descriptions mode, including one reversed catalog order. All primary choices matched.

| Prompt | Primary | Claude alternative | Codex alternative |
| --- | --- | --- | --- |
| Extract formatting from the sending function | refactor | simplify 3/3 | dev 3/3 |
| Find a boundary bug in a patch | review | verify 2/3 | verify 3/3 |
| Identify a missing boundary test | verify | none | none |

Single observations also paired ship with verify and collie-setup with collie-help. These are leads for more cases.

## Candidate wording

A disposable copy changed three English descriptions together.

- **dev** — Implement a feature, fix a bug with a known cause, or trace how existing code works. For a behavior-preserving restructuring use refactor. For local cleanup use simplify. For unexplained failures use debug.
- **simplify** — Remove redundant state, branches or abstractions within an existing responsibility while preserving behavior. Use refactor when extracting a responsibility or moving logic between functions or modules.
- **verify** — Check whether evidence demonstrates a specific acceptance criterion. Reproduce a claimed result or identify missing tests. Use review to inspect a patch for defects or decide whether to merge it.

The cleanup, split, defect and proof prompts ran twice per client with the candidate. One Codex defect trial was incomplete. Both additional retries were valid. All 17 usable primary choices matched. Codex stopped naming dev for split (0/2). Neither client named verify for defect across five usable trials. Claude still named simplify for split (2/2). The evidence supports testing the dev and verify edits separately. It gives little reason to change simplify yet.

The descriptions experiment measured stated choices. It did not establish improved automatic activation or implementation quality.
