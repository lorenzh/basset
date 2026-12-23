# Collie routing on 23 December 2026

Basset development build 9b9e85e tested all 24 skills in Collie 0.2.0 (5e0b6b9) as one catalog. Each trial used a fresh isolated ACP session with claude-agent-acp 0.119.2 (Opus 5.6, sometimes with Haiku) or codex-acp 2.17.0 (GPT 6.3 Astra). The catalog was identical across conditions.

## Short requests

The [short suite](../examples/collie.json) has 11 software requests and one arithmetic control. Catalog choices used both skill orders. Native left selection to the client. Guided added the original collie-setup block to AGENTS.md and CLAUDE.md. Each execution condition ran once per request and agent.

| Client | Catalog choices | Native hits | Guided hits | Native tokens | Guided tokens | Median seconds, Native → Guided |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Claude | 20/22 | 4/11 | 9/11 | 443,450 | 636,530 | 4.7 → 5.5 |
| Codex | 20/22 | 2/11 | 10/11 | 211,339 | 498,667 | 4.9 → 15.1 |

All arithmetic controls stayed quiet. The study covered 140 live calls. Guided improved observed access on short requests at a higher token cost. The single runs per execution condition provide a snapshot.

Hits require the expected skill and no unexpected skills. Counts exclude arithmetic controls. Token totals include controls and use adapter-reported totals, including cached context where reported. They cannot establish billed cost. Catalog choices measure stated intent only. Execution requires native invocation or full visible text. Missing evidence leaves access unresolved.

- **dev and refactor.** The split example expects refactor for a local helper. All four catalog choices selected dev, consistent with its description. Guided split between dev and refactor. We retained the original score. With the local helper classified as dev and pricing ownership as refactor, both agents chose correctly in both catalog orders. Both also chose debug for the search failure.
- **review and verify.** Guided exposed review on both patch requests. Neither agent exposed verify for the short age question. Both exposed verify when given an API test log and a release criterion, and when explicitly asked to use verify. A standalone question can legitimately bypass skills under Guided.

## Working with other skills

The [six routing cases](../examples/collie-routing.json) reuse prompts and fixtures from Collie. The named variant prepended “Use the X skill.” with the skill owning each eval. The original draft prompt already addresses Collie. Direct controls explicitly requested debug for search or dev, impact and review for permissions.

| Case | Original prompt, Claude / Codex | Named entry, Claude / Codex |
| --- | --- | --- |
| Draft | issue / collie + issue + prose | both collie + issue + prose |
| Local helper | dev / — | both dev |
| Search | impact / debug | dev / — |
| Pricing | both refactor + architect | both refactor + architect |
| Affected paths | both impact | both dev |
| Permissions | dev / architect + dev + impact | dev / — |

A dash means no confirmed access. Co-access cannot prove execution order or whether one skill used another's output. No answer-quality review was performed.

Both agents showed all requested skills in both direct controls. Naming dev alone did not reliably surface the relevant specialists. Before expanding its routing rules, test whether the agent can resolve competing causes, alternate entry points and permission checks independently. Require access only where the workflow calls for it.

## Reproduce the original routing cases

Build Basset and use a trusted Collie checkout. This command makes 12 live calls.

```sh
node dist/cli.js discovery --repo ../collie --suite examples/collie-routing.json \
  --agents claude,codex --local --use-login --max-runs 12 --out results/routing-cases
```

Some expected accesses remained unconfirmed, so discovery returned exit code 2. See [activation evidence](activation.md) for adapter limitations.

## Follow-up · first access and behavior, 23 December 2026

We reran the 11 short requests and arithmetic control with four Guided variants. The selected rule skips workspace exploration when all facts are supplied. Exact hits rose from 9 to 10 on Claude and from 10 to 11 on Codex. Both controls stayed quiet. Total reported tokens rose from 1,135,197 to 1,217,196 (+7.2%). Tokens per exact hit fell 3.0%. The lowest-token complete variant missed more required skills. One earlier candidate had a Codex session unavailable. Single trials and candidate selection limit generalization.

The final rule also ran on six tasks per client in isolated sessions. We reconstructed the changed text files from private workspace evidence and ran held-out Node checks separately in offline, disposable sandboxes. We inspected the two text tasks per client against their rubrics. No model judge was used.

| Task | Observed outcome | Access limits |
| --- | --- | --- |
| Local extraction | Both extracted a named predicate and preserved both public functions across six limits. | Claude accessed dev, Codex accessed refactor. |
| Imported orders | Both blocked cancel through menu, shortcut, direct and mixed batch paths. Tests rejected a batch bypass. | Claude accessed dev, impact and review in order. Codex exposed dev, architect and impact. Review stayed unconfirmed. |
| Stale search | Both respected the latest query in either completion order. Tests rejected the original and both injected faults. | Both exposed debug. |
| Impact analysis | Both identified all four entry points and left the workspace unchanged. | Both exposed impact directly. |
| Receipt pricing | Both separated pricing and preserved 301 receipt outputs. | The architect and refactor accesses overlapped. |
| Assessment and draft | Both recommended a cheaper CSV guide and drafted a matching issue with two criteria under 130 words. | Both exposed assess and issue. Their order was unresolved. |

These observations establish outcomes on specific inputs. A skill's causal contribution remains unknown. No completed ACP edit was visible in the implementation trials. A shell write cannot satisfy an edit step. In the ten final trials with strict sequence assertions, all ten sequences remained unknown even where the behavior passed.

In two separate positive controls we requested impact first, then review, for a patch that hid a menu item but left two cancellation paths open. Both agents rejected the patch and identified missing tests. Basset accepted the requested sequence and failed its reverse on the same captured calls. The [sequence assertion](assertions.md#check-a-handoff) checks observable order independently of answer quality.
