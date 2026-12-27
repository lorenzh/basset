# Running trusted ACP cases

> RC2 includes a separate [manual GitHub workflow](../suite.md#trusted-github-run) for reviewed suites on dedicated ephemeral runners. The direct executor and published RC1 retain their default CI refusal.

Live runs start real models and spend provider quota. A plan or an offline check needs neither a login nor a provider call. Offline live tests cover file staging, permissions, the runner digest and manual string comparisons. The manual scenarios stay in [examples/live](../../examples/live/).

## Start with a reviewed case

Read the prompts, skill and every declared dependency first. Use a disposable project and the expected local account. Do not approve arbitrary forks or unfamiliar case files. Use the [installed CLI](../projects.md#set-up-the-command) on Linux x64 with Bubblewrap and prlimit. The built-in login adapters are `codex-acp@2.17.0` and `claude-agent-acp@0.119.2`. Each adapter needs its own installed dependencies and a regular, user-owned local login file. The base Node.js requirement of 22.11.0 applies to Basset. Verify each adapter's own runtime requirements separately.

The CLI flags are `--live --trusted --use-login`. The API equivalent uses three independent permissions. Each call processes one session, even for multiple turns.

```ts
import { createLiveExecutor } from "@losoft/basset/live";

const executor = createLiveExecutor({
  allowLive: true,
  trusted: true,
  useLogin: true,
  onTrace(trace) {
    console.log(trace.session, trace.turn, trace.usage.total);
  },
});
```

Pass the executor to the core runner. Review the selected plan, local budgets and provider policy before enabling it. An explicit `AbortSignal` cancels a running prompt. One wall-clock deadline covers startup and all turns. Cancellation can take up to three more seconds, followed by up to five seconds to confirm closure. A refusal counts as an answer. After an interruption Basset keeps completed turns and leaves later turns blocked. A new attempt starts at the first turn.

## What the boundary covers

- Only `local-box` is available. The runner refuses root, CI, missing permissions, unsupported profiles, unavailable isolation and cost policies requiring a provider hard cap. No host fallback exists.
- Each arm gets a fresh workspace, empty home directories, its own process and network namespaces and a minimal environment. Only declared skill files with the expected hashes are staged when the core provides the manifest. For direct calls without a manifest the sole input is the skill entry. Both arms accept the same declared, hash-verified files under the public assets/, fixtures/ and inputs/ directories. The vanilla arm rejects the entire target skill. No setup script runs on the host. A mounted registration is read-only. Undeclared project files, tests and expected answers stay outside.
- Each built-in adapter sees its own provider's login read-only. Linux mount information can also reveal local installation paths. A tool running in that process boundary might also read it. Use this implementation only for trusted cases. A separate credential service and disposable VMs would be necessary for riskier workloads. The direct executor rejects CI. The development suite can additionally authorize a [manual dispatch](../suite.md#trusted-github-run). A PR cannot authorize model calls.
- For built-in adapters, only a local socket crosses the network boundary. A CONNECT proxy accepts TCP 443 to `api.anthropic.com`, `platform.claude.com` and `claude.ai` for Claude or `api.openai.com`, `chatgpt.com` and `auth.openai.com` for Codex. It checks destinations, without inspecting encrypted request content. The adapter may contact several endpoints or retry. Traffic counters count connections.
- Linux limits cover CPU, 4 GiB of process data, 32 MiB per output file, 1,024 open descriptors and 2,048 processes per real user ID. These per-process and per-user bounds do not cap total job memory. Temporary home and scratch filesystems are limited to 128 MiB apiece. The transport stops after 16 MiB of ACP output. File capture accepts up to 512 entries, 512 KiB per file and 4 MiB total. It rejects links, devices and unsafe names.
- The built-in session configures and reads back the model and effort. A changed binding, missing usage model IDs or a foreign model in the reported usage blocks the session. A running provider request may exceed the token target. Usage is counted once per prompt, including provider cache counters in the total. Prices without a price source stay unknown. A stop between fully measured turns preserves the measured total. If any turn lacks reliable usage or a request is interrupted, the total stays unknown. The runner still charges the known lower bound from completed turns. Never add that bound to the total.

Immediately after model binding and before the first prompt, Basset checks the running process tree from the host. A missing mandatory namespace, elevated permissions, an excessive process limit or unreadable mandatory evidence stops the session. The trace records the number of boxed processes, verified ceilings, privilege status and namespace separation. User and cgroup namespace separation are diagnostic. The other five namespace checks are mandatory. This is a startup observation. It provides neither a continuous audit nor an aggregate memory guarantee.

## Register a separate offline adapter

Use the trusted TypeScript API. Project JSON can select a registered profile by ID and version. It cannot supply an executable, installation path or command. Review the adapter, pin its installation and Node digests independently and keep the installation immutable throughout the run. Mounting a directory makes its entire content readable to the agent. Use a dedicated, self-contained distribution with no secrets, runtime credentials or setup steps. The installation checks reject known login files, shared hard links, devices and escaping symlinks. They cannot detect arbitrary secrets or defend against concurrent changes by another host program with the same permissions.

```ts
import {
  createLiveExecutor,
  registerAdapter,
  type AdapterDeclaration,
  type AdapterInstallation,
} from "@losoft/basset/live";

function forLocalModel(
  approved: AdapterDeclaration,
  installed: AdapterInstallation,
) {
  const handle = registerAdapter(approved, installed);
  const execute = createLiveExecutor({
    allowLive: true,
    trusted: true,
    adapters: [handle],
  });
  return { execute, adapter: handle.adapter, adapterRuntime: handle.fingerprint };
}
```

The [registration check](../../examples/live/registration.mjs) shows every declaration field. Use the exact program relative to the installation root, literal arguments, agent name and version, SDK protocol number, a skill directory prefix, the exact model and effort selectors and values, and declared event formats. For adapters without effort selection, use `effort: null` and configure the profile with `effort: "none"`. For a self-contained executable use `runtime: { kind: "native" }`. For Node, provide its version, binary hash and resolved binary path separately. Basset checks the executable inside a box. A missing runtime or a changed hash blocks this profile before the first prompt. `treeDigest` computes a portable directory digest. It does not establish who built the package. Bind the declaration fingerprint to `environment.adapterRuntime` for snapshot reuse. When using several runtimes, hash their sorted identifiers and fingerprints together.

Only offline local models can use the registered path. They receive no network, proxy, host environment, account mount or procfs. They must support the requested ACP configuration options. A declared lack of model reports remains a gap. A foreign reported model blocks the turn. Usage stays unknown unless declared as per-turn deltas. Generic ACP events cannot establish skill access in this version. Rules that need those events remain unclear. The two built-in login adapters have their own launch policy. Never place secrets in declarations, arguments or traces.

Run `node examples/live/registration.mjs` to test registration against the installed Claude adapter package, the isolated Node version check and rejection of changed or missing runtime inputs. It does not execute the adapter or establish that a third model can answer. Run `node examples/live/process.mjs` to verify the kernel limits and the rejection of a deliberately lower expected CPU ceiling. Both manual checks use real local processes and no provider quota.

## Read the evidence

The executor returns private, in-memory fields for the core to check exact answers and requested files. Do not serialize the entire observation. The optional trace contains session and profile digests, the turn number, model binding, elapsed time, connection and tool counts, gaps, and separate usage deltas. It contains no prompts, answer text, file contents or original session IDs. Use the session digest and turn to associate a trace with a rule. A synchronous exception from the trace hook stops reporting with code 2 and leaves observed usage intact.

A successful native invocation is specific to the installed registration. A complete matching read can support content access. A partial read or missing signal cannot prove nonactivation. End-state hashes include hidden files. An observed edit attempt violates `write.never`, even when denied. A clean final state cannot prove that no write was attempted. Without a continuous monitor, `none` and `write.never` can therefore remain unclear.

## Reproduce the checks

After building, run `node --test tests/live/structure.test.mjs tests/live/acceptance.test.mjs` for offline file and permission checks. Each following command starts **one real session** and prints only reduced observations. Substitute `astra` or `opus` to choose another configured profile.

```sh
node examples/live/scenarios.live.mjs conversation opus --live --trusted --use-login
node examples/live/scenarios.live.mjs access astra --live --trusted --use-login
node examples/live/scenarios.live.mjs unrelated opus --live --trusted --use-login
node examples/live/scenarios.live.mjs vanilla opus --live --trusted --use-login
node examples/live/scenarios.live.mjs abort opus --live --trusted --use-login
node examples/live/scenarios.live.mjs timeout astra --live --trusted --use-login
```

The `access` scenario checks whether `none` fails when Basset observes access to the skill. In the unrelated case a missing signal stays unclear. A slow startup can consume the deadline before the first prompt. Neither timing nor a particular answer is guaranteed. Vanilla results alone say nothing about the skill's benefit. Use the core's paired plan and independent tasks for that comparison.

## Which signals count

The built-in clients reject permission requests. The transport binds each denial to its tool call in the same session and turn. Denied, failed or contradictory events cannot establish a successful skill load. A nonzero exit can still mean a command ran. This version offers no `command.executed`, `command.none` or event-order assertion. A blocked access event does not imply a blocked session. Missing access evidence stays unclear.

The manual conversation compares the final text using the same rule as the core. `answer.eq` removes outer whitespace from the answer only. The expected value and literal substring checks stay unchanged. Unsupported text operations fail the check. The built-in scenario evaluates the answer check set in each turn of the supplied example. Use the full project runner for inherited rules and general suites.

## Check the runner with a controlled change

This maintainer check requires a fresh built **source checkout**, its lockfile and a trusted local Collie repository containing commit `08980fccaed245b5838698bb3b360d6255313aa9`. The npm package omits maintainer scripts. Review the two public inputs and the added instruction before requesting live access. The script checks the SHA-256 digests of the pinned `collie-prose` skill and its source text in that external repository. It stages the original text at `fixtures/draft.md` and asks the agent to rewrite it in concise English. The historical source stays unchanged. The script creates a private v1 project in a temporary directory, changes only that copy and removes it on exit.

From the Basset source root, plan all three phases without an adapter.

```sh
node scripts/acceptance.mjs --root ../collie --repeat 1 --max-sessions 6
```

Adding all three permissions starts **six real sessions per repetition**, one per phase and profile. This uses the Astra and Opus bindings shown in the example project. Each phase allows 180 seconds per session and a token target of 500,000 per repetition for the two profiles together. Unknown provider prices permit a warning in the live check. A running turn may exceed its token target.

```sh
node scripts/acceptance.mjs --root ../collie --repeat 1 --max-sessions 6 --live --trusted --use-login
```

The check compares the original, an instruction to replace `--csv` with `--tsv`, and the restored original. It records text-rule results and observed access separately. For a profile, `reproduced` means every original and restored trial preserved the version, platforms and flag, and both flag rules failed only in the changed phase. `survived` means all five rules passed in all three phases. Both are conclusive outcomes for this literal check and return 0 when both profiles are conclusive. Mixed or missing results are `inconclusive` and return 3. Technical and input problems return 2. A permission or policy block returns 4. A single repetition cannot establish a general effect, and no literal check establishes writing quality.

The runner digest covers every regular file under `dist/` and `schema/` plus `package.json`, with byte-sorted relative paths, file lengths, exact contents and executable bits. Symlinks and special files in this scope are rejected. Compare the same operating system and a stable checkout. Checks before and after each phase cannot detect a change that was reversed between observations. Node version and lockfile digest are recorded separately. The digest does not cover installed dependencies, maintainer scripts, credentials or other files in the package. Verify the archive and installation separately.

The old activation and host-decoy probes used the retired runner. Use the access, unrelated and vanilla scenarios above for v1 evidence. They do not replicate the earlier host-decoy experiment. A missing signal cannot prove that no skill was used.

## Optional blind reviews

The [blank rating sheet](../../examples/live/anchor.json) uses English translations of two pickup notices from the original exercise. These are sample texts for human review. They carry no measured verdict. Judge which notice establishes both place and earliest pickup day after fewer sentences. Only the reviewer should enter the label. A smaller number for `text` means `better`, a larger number means `worse`, equality means `tie`. Leave unresolved cases unlabelled. Enter the human rationale in `why` and set `humanChecked` only after a real human review. Keep labelled copies and reviewer notes private.

Use `node examples/live/review.live.mjs` to check the blank form without a model call. It rejects the missing label. The optional `--probe --live --trusted --use-login` starts two fresh readings with swapped order and random IDs. Adding `--astra` switches reviewers. A probe cannot pass or provide a calibrated judgment. The copies preserve the sentence order from the original exercise. The reviewer sees neither model IDs nor condition labels.

For a real calibration import `review` and `ReviewInput` from `@losoft/basset/review`. Use the [example input](../../examples/live/review.live.mjs) as a template. Supply `anchors` as an array of independently labelled objects in the sheet format and remove `uncalibratedProbe`. Set `minPerLabel` and error limits in advance. Include each label at least that many times. A mirrored pair is a duplicate. Never reuse a calibration pair as an evaluation item. For a single excerpt omit the reference and use `met`, `violated` and `unclear` anchors. Supply a separate `items` array with unique IDs, reviewed public excerpts and each creator's model and adapter. Set `sanitized` and `shareable` only after checking each text. Give calibration and review separate budgets of at least two sessions per task.

The reviewer must use a different model and provider. Every call calibrates afresh against the exact prompt, rubric and profile. Basset checks quoted text and source positions, counts errors and abstentions per label, and requires matching readings. Quote positions alone cannot prove the interpretation. Refer disputed reasons to a human. Review is experimental, stays outside the mandatory gate, and produces only `pass` or `unclear`.

A shared coordinator may also limit both phases. Pass it as the fourth argument to `review(input, permissions, signal, coordinator)`. Each pair reserves two places and two equal token allowances together before the first reading. A complete report releases the unused share. An incomplete report keeps the unknown remainder reserved. Without a shared coordinator the review budget still splits the remaining tokens evenly between the two readings. A missing reservation blocks with code 4. A coordinator operation that throws blocks with code 2. Usage already observed remains in the report. An in-flight provider call can exceed the remaining token target.
