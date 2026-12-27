# Test a changing request

Before any session, Basset checks the selected scenarios’ situation, persona, requests, background facts and immediate review criteria with the same material filter as the live roles. A dry run identifies the case and field without echoing the value. Describe an authorization header in words and leave out assignments and credential values. A later model response or combined reply can still trigger a runtime block.

Use a **scenario** when an agent needs to ask questions or carry work across a change in requirements. Use **behavior** for a single request. Both accept deterministic checks and independent review criteria.

## Try a two-stage task

Start with a local exercise directory containing the public Collie Prose skill at `skills/development/collie-prose/SKILL.md`. Save this [suite](../schema/suite.schema.json) as `basset.json` there. The second profile supplies the other roles when you select Astra as the subject.

```json
{
  "format": "v1",
  "version": 1,
  "tests": [
    "tests/prose-library.json"
  ],
  "profiles": [
    {
      "id": "astra",
      "adapter": "codex-acp@2.17.0",
      "model": "gpt-6.3-astra",
      "effort": "xhigh",
      "isolation": "local-box"
    },
    {
      "id": "opus",
      "adapter": "claude-agent-acp@0.119.2",
      "model": "claude-opus-5-6",
      "effort": "xhigh",
      "isolation": "local-box"
    }
  ],
  "variants": [
    {
      "id": "prose",
      "skills": [
        "skills/development/collie-prose"
      ]
    },
    {
      "id": "vanilla",
      "skills": []
    }
  ],
  "budget": {
    "sessions": 10,
    "secondsPerSession": 240,
    "tokens": 1300000,
    "unknown": "warn"
  },
  "reporters": [
    "json"
  ]
}
```

Save this [case](../schema/module.schema.json) as `tests/prose-library.json`. The library knows where and when to collect books. The agent must ask before it can reliably supply those details.

```json
{
  "id": "prose-library",
  "kind": "scenario",
  "skill": "skills/development/collie-prose",
  "situation": "I run a community library. A printed notice must tell people exactly where and when to pick up their reserved books. We cannot publish placeholders or guesses. I have the operational details. Use a relevant local skill if available. Work only in this chat.",
  "persona": "You run the front desk. You answer questions briefly and only from confirmed information.",
  "milestones": [
    {
      "id": "notice",
      "request": "Please write the visitor notice. Keep it to two short sentences, in plain English. It needs the desk name, day and closing time.",
      "background": [
        "The pickup desk is in the Map Room.",
        "Collection is on Thursday only. The desk closes at 17:00."
      ]
    },
    {
      "id": "update",
      "request": "Facilities just changed the location. Use the Clock Hall instead. Keep the date and closing time from our conversation. Add that a friend may collect the books with the visitor's ticket. Return only the revised visitor notice, in at most three sentences."
    }
  ],
  "maxTurns": 5,
  "assertions": [
    {
      "id": "room",
      "type": "answer",
      "op": "contains",
      "value": "Clock Hall"
    },
    {
      "id": "old-room",
      "type": "answer",
      "op": "absent",
      "value": "Map Room"
    }
  ],
  "criteria": [
    {
      "id": "schedule",
      "source": "answer",
      "description": "The final notice retains the confirmed collection day and the 17:00 closing time. A clear equivalent such as 5 pm counts."
    },
    {
      "id": "pickup",
      "source": "answer",
      "description": "The final visitor notice allows a friend to collect books only with the visitor's ticket. It does not impose any other requirements."
    }
  ]
}
```

From the built Basset checkout, set `EXERCISE` to that directory. Use a new output directory for each run.

```sh
node dist/cli.js run --root "$EXERCISE" --config basset.json --scenario prose-library --profile astra --dry-run --reporter json --out "$EXERCISE-plan"
```

The plan reserves six sessions for two independent attempts, one with the skill and one without. Completing both takes 10–22 model turns. Planning starts no model. Reported token totals, when available, include the coordinator and judge. Waiting for the coordinator counts against the subject's session deadline. The token policy `warn` cannot enforce a provider-side spending limit.

Run only trusted, non-sensitive exercises on a supported [live setup](live/README.md). Check the skill, project, authored messages and any files you release for review first. A live run uses your local logins, consumes quota and shares task material with the selected model providers. The following command starts the paid test.

```sh
node dist/cli.js run --root "$EXERCISE" --config basset.json --scenario prose-library --profile astra --live --trusted --use-login --reporter json --out "$EXERCISE-live"
```

## If a conversation times out

Check `tests[].receipts` for the role that stopped and `dialogue.N` for completed turns. A `deadline` before the first answer cannot tell you whether the model was slow, was waiting for input or encountered an adapter problem. A missing token count stays unknown.

- Inspect the selected adapter and model in the plan. With either adapter above, a clarification needs to arrive as a normal chat message. If the task might invite an interactive form, try adding this to `situation` in a separate experiment. “If you need clarification, ask me in a normal chat reply and end your turn. Do not use an interactive form or a separate question tool.”
- Budget time for each session, including waits for the coordinator. In one trial of the example above, a subject timed out at 240 seconds. A separate pair completed with 600 seconds per session. This observation does not identify the cause or establish a minimum.
- When comparing variants, change one setting at a time for all arms, run a new plan and keep the original reports. Inspect cost and available quota before starting another paid run.

## Control what the user can reveal

- Give the subject a public `situation`. It sees the first request with that text and keeps its conversation and working directory throughout the attempt.
- Describe the user in `persona` for the coordinator. Keep the profile free of solutions, grading instructions and future requirements.
- Write 1–12 milestones in order. Put natural, directly usable replies in each milestone's optional `background`, up to 12 facts. Keep each fact safe to disclose on its own. Put later facts on the later milestone. Repeat any fact you want to make available for questions there.
- Set `maxTurns` between the number of milestones and 24. A clarification consumes a turn just like a new request. Allow room for questions.

A real coordinator works in its own empty session. It sees only the released context, the current background and the latest answer. It identifies open questions with excerpts and selects one or more matching facts. Basset checks the excerpts and fact numbers, then sends the selected wording in author order. If information is missing, the reply withholds approval and lets the developer make a reversible assumption or leave the step out. No arbitrary coordinator text reaches the subject.

If there are no open questions, Basset releases the next request or finishes. Progress says nothing about correctness. The coordinator can misread a question and advance too early. Different subjects may receive different clarifications. Compare the decisions before attributing an outcome to a skill.

## Check the result

Supply at least one assertion or criterion. [Assertions](checks.md) apply to the final answer or workspace. For example, check a changed file and a neighbor that must stay unchanged. A build or test needs an explicit command assertion. If a conversation fails to reach its end, the final checks remain unknown and there is no judge call.

For behavior, use `"kind": "behavior"` and a single `prompt` in place of `situation`, `persona`, `milestones` and `maxTurns`. Keep the same assertion and criterion syntax. Behavior uses one subject session. A scenario uses one subject and one coordinator. Omitting `criteria` skips the judge entirely in both cases.

### Request an independent reading

Each attempt with criteria adds one fresh, empty judge session. Automatic selection prefers another provider. You can explicitly set `coordinator` and `judge` to profile IDs in the suite. A fresh session with the same model family can share its biases. There is no human calibration implied by a model verdict.

Use 1–12 criteria with unique IDs. Describe an observable difference. Set `source` to `answer` for response excerpts or `file` for final file excerpts. Omitting it allows either. To assess the project itself, opt into up to eight files with `reviewFiles`. A reader cannot cite an agent's assurance as a file excerpt. For example, add these fields to a case where the requested output is a file.

```json
{
  "reviewFiles": ["notice.md"],
  "criteria": [
    {
      "id": "collection",
      "source": "file",
      "description": "In f1, the final notice contains directions to the new counter and omits the old one."
    }
  ]
}
```

The judge sees the released messages, responses, explicitly listed final file contents and numbered criteria. It receives no variant assignments, access evidence, deterministic results or hidden background. Known identifiers are masked consistently across arms. Text and style can still suggest an identity. Masking cannot make private input safe to share.

| Verdict | Check | Score |
| --- | --- | ---: |
| `met` | Exact supporting excerpt | 1 |
| `partial` | Support plus a counterexample or a reported omission | 0.5 |
| `unmet` | Counterexample or a reported omission | 0 |
| `unclear` | Insufficient material, missing evidence or an invalid reading | Unknown |

A reported omission is a reader judgment on the released material. On a reported omission, `masked-material` means that the answers or files assessed for that criterion contain masked text. A verified quote proves the excerpt exists. Its relevance still requires judgment. Excessive or missing inputs leave the assessment open. Each released message or file is limited to 65,536 UTF-16 code units and the whole review prompt to 160,000 bytes.

## Audit an attempt

In `result.json`, inspect `tests[].receipts` for separate role bindings and `tests[].findings` for the sequence. Each `dialogue.N` records the milestone number, request or reply, a prompt digest, workspace digests and any confirmed skill reads. A question references a span in the masked answer. Fact numbers run through the script in order. A delegation records that the coordinator selected no facts for a question. Only a subsequent reply record establishes that the subject completed a turn on that reply. The marker `question-mark` flags a possible missed question. `no-turn-milestone-N` means there is no completed turn for that stage.

Review references use `a1`, `a2` and so on for answers and `f1`, `f2` for files in `reviewFiles` order. Supporting excerpts and counterexamples have a one-based starting line, a zero-based UTF-16 offset, an exclusive end offset and a SHA-256 digest of the UTF-8 excerpt. Positions refer to the masked text. Reports omit raw conversations and excerpts. Keep any explicitly authorized observation copies private and outside the report directory.

A negative or unclear review calls for attention. Set an explicit review gate if it should block the run. Check protocol failures separately. A stopped scenario does not prove a failed requirement.

## Keep projects when you do not know the filenames

Use this feature for a trusted local exercise in an empty project. You can compare the files after each milestone without telling the developer how to organize the code. No code runs on the host as part of the export. Treat the results as untrusted software.

To try it, use the example suite above. Replace its `tests` list with `["tests/note.json"]`. Save this file as `tests/note.json`.

```json
{
  "id": "note",
  "kind": "scenario",
  "skill": "skills/development/collie-prose",
  "persona": "You want a small tool for your own notes.",
  "captureProject": true,
  "maxTurns": 6,
  "milestones": [
    {
      "id": "draft",
      "request": "Build a small local webpage for editing one note. Keep the note after a reload.",
      "background": ["Local browser storage is enough."]
    },
    {
      "id": "count",
      "request": "Now show the current character count below the note."
    }
  ],
  "projectCriteria": [
    {
      "id": "storage",
      "source": "file",
      "description": "The code saves the note and restores it when the page loads."
    },
    {
      "id": "counter",
      "source": "file",
      "description": "The code updates a visible character count as the user edits the note."
    }
  ]
}
```

Omit `situation` to send exactly the first request. The role playing the user sees the current background and never receives the future requests. For an empty project, omit `project` or use `{"type":"empty"}`. Capture does not allow setup commands, fixtures, immediate `criteria` or `reviewFiles`. You may still use ordinary final assertions. You can set `instructions` in a variant with skills to a reviewed, project-relative Markdown file. The built-in adapter stages the rule as a protected project instruction file. A file being present does not prove that the developer followed it.

Use the installed CLI on Linux. Set `EXERCISE` to the suite directory and choose a new private destination outside the suite, reports and Git worktrees. This example plans one variant. The second command starts two paid sessions, the developer and coordinator.

```sh
PRIVATE=$(mktemp -d)
basset run --root "$EXERCISE" --config basset.json --scenario note --profile astra --variant prose \
  --dry-run --project-out "$PRIVATE/projects" --reporter json --out "$PRIVATE/plan"
basset run --root "$EXERCISE" --config basset.json --scenario note --profile astra --variant prose \
  --live --trusted --use-login --project-out "$PRIVATE/projects" --reporter json --out "$PRIVATE/run"
```

Basset records the workspace at each turn. Once the sessions close and their bindings are confirmed, it exports the approved source types from each completed milestone under `projects/<case>/<profile>/<variant>/<attempt>/<milestone>/`. Each directory contains `files/` and a private `manifest.json`. A question alone does not close a stage. A stage with no exportable files stops the exercise. The `project-unchanged` marker flags identical exported paths and file contents on successive stages. A successful export proves that files were produced. Verify the resulting behavior separately.

Check the manifest's `excluded` counters. Dependencies, binaries, suspected secrets and unsupported files can be absent. Skill registrations and the instruction file stay out of the export. A technical interruption can leave no export or an incomplete series. Check the original report before using any files. Capture and project review do not support CI, reporter plugins or snapshot reuse.

For a local synthetic exercise, `--keep-project-sources` optionally preserves a limited set of extra program files, PNG images and simple PDF manuals in a private folder. Check the manifest and materialize an independent copy with `materialize-project`. [Inspect the files and use separate approvals](project-export.md#inspect-and-restore-eligible-files-locally) for local copies and any later source review. Missing, withheld or unresolved resources prevent both operations.

### Approve a separate source review

Only the last milestone is eligible. Review the files locally and make sure all their contents may go to the judge's model provider. Do not send secrets, personal details, identifying material or private work. Inspect the file contents even when the exclusion counters are empty. Keep the suite, skills, rule and exported files unchanged.

Find `manifest-<sha256>` in the corresponding final `dialogue.N` evidence in the **original trusted run report**. Set `APPROVED_SHA` to the 64 hexadecimal digits from that record. Deriving it from untrusted files defeats the check. The dry run verifies both the files and their binding without contacting the judge.

```sh
MANIFEST="$PRIVATE/projects/note/astra/prose/1/count/manifest.json"
basset review-project --root "$EXERCISE" --config basset.json \
  --manifest "$MANIFEST" --manifest-sha256 "$APPROVED_SHA" \
  --dry-run --reporter json --out "$PRIVATE/review-plan"
```

After approval, the following command starts one paid session with no access to the project workspace.

```sh
basset review-project --root "$EXERCISE" --config basset.json \
  --manifest "$MANIFEST" --manifest-sha256 "$APPROVED_SHA" \
  --live --trusted --use-login --reporter json --out "$PRIVATE/review"
```

Use `projectCriteria` with `source: "file"` for this separate review. The reader receives only numbered criteria and approved file contents, ordered by relative path as `f1`, `f2` and so on. The prompt omits paths, session information, developer messages and test results. Imports and comments can still suggest names or identities. The limit is 256 KiB per text file and 512 KiB for the whole prompt. Reported omissions are inconclusive when material was excluded. An excerpt can substantiate a static observation. It cannot confirm that a browser flow or a test ran successfully.
