# Share one budget between local processes

`SharedSessionBudget` lets several Node.js processes on one Linux machine draw from the same session and token budget. It needs Node.js 22.11.0 or later, no flags and no additional packages. For concurrent jobs inside one process, use `SessionBudget`.

GitHub-hosted matrix jobs run on separate machines and share no local file system. This class does not cover them.

## Create once, then open one job per process

Create the budget before any job starts. List every job that may ever run, including retries.

```js
import { SharedSessionBudget, run } from "@losoft/basset";

SharedSessionBudget.create(
  "/srv/basset-private/run-42",
  { sessions: 40, tokens: 500000, secondsPerSession: 180, unknown: "warn" },
  ["node-22-a1", "node-22-a2", "node-24-a1"],
);
```

Each process opens its own job and passes the instance to the runner. `job` is a live plan and `executor` an authorized session executor, as described in the [core API](README.md#start-a-live-run).

```js
const coordinator = SharedSessionBudget.open("/srv/basset-private/run-42", "node-22-a1");
const work = await run(job, { coordinator, executor });
```

`create` fails if the directory already exists. `open` claims the job permanently, before the first session. A job cannot be opened again, even after a crash or cancellation. To retry `node-22-a1`, open the next listed name, here `node-22-a2`. These names belong to the budget only. The attempt number for `matrixGate` is separate. Use a fresh directory for this version. The version 2 log rejects older records because they contain no token reservations.

## Reserve the whole group

The runner uses `coordinator.allocate(width, maxTokensPerSession)` before starting work. A call reserves all session places and their token targets in one transaction. Each place receives the smaller of the requested cap and the available tokens divided by the remaining places, rounded down. The minimum target is one token. If there are too few places or too few tokens for the entire group, the call refuses the group. A pair receives two equal shares.

For example, with four places and 100 tokens, two simultaneous pairs can each claim two places with 25 tokens apiece. The free balance is now zero. Both pairs may use their own reservations. A confirmed total of 18 for one completed session frees seven tokens. A total of 30 costs five more than the reserved share. If the free balance covers the excess, the other reservations remain usable. Otherwise further starts are blocked until reports for sessions already under way restore coverage.

`available.tokens` is the unbound balance, clamped to zero. `reservedTokens` is the sum still held for outstanding sessions and unmeasured remainders. A reservation can be used even when the unbound balance is zero. Check the reservation's `funded` flag before each session. It requires an open slot and sufficient coverage for all held shares. A running provider request may still exceed its target. After any failed coordination, stop the job.

An ordinary serial run without a coordinator can use the full remaining local allowance for its next session. With `warn`, an incomplete report deducts the known lower bound. No separate token share was held for that individual session, so unknown usage can exceed the remaining target and later work can still start. Local pairs divide the remaining tokens evenly and retain each unmeasured share. With `stop`, sessions without enforceable pricing cannot start at all. To budget one multi-turn session separately, create a shared budget with one place and the desired total. A 40-place budget of 500,000 tokens initially targets 12,500 tokens per session. A single turn can already exceed that amount.

## Read the outcome

| Outcome | Meaning | Exit for required work |
| --- | --- | --- |
| `allocate` returns a reservation | All requested places and their token shares are held | |
| `allocate` returns `undefined` | The budget does not cover the request, and nothing was held | 4 |
| Any call throws | Invalid use or failed coordination | 2 |

`canReserve`, `available` and the coordinator's `funded` are snapshots of potential new work. Another process can change the state before allocation. Reserve a required group with a single `allocate` call. Several smaller calls can leave two jobs with half a group each.

Error messages are fixed and contain no paths, job names or file content.

| Message | Cause |
| --- | --- |
| `Invalid budget`, `Invalid budget jobs` | Rejected input. No directory was created. |
| `Shared budget could not be created` | The directory exists, its parent is missing, or the file system refused a write or hard link. |
| `Unknown budget job` | The job was not listed. |
| `Budget job already claimed` | The job was opened before. |
| `Invalid token usage` | The report has an invalid amount or combines an exact total and a lower bound. Nothing was recorded, and the instance stays usable. |
| `Reservation already settled` | Every place on this reservation already has a report. A repeated charge changes nothing and leaves the instance usable. |
| `Shared budget unavailable` | The records are missing, damaged or unreadable, or a write failed. |

After `Shared budget unavailable`, an open instance stays closed. Start no further sessions with it. If `charge` throws this error, keep the findings of the finished session. Its usage may be missing from the shared total.

## Account for usage

The runner charges each session automatically. If you use the coordinator directly, keep its returned reservation and call its `charge` method exactly once per finished session. A reliable total releases the unused share. Pass `null` for an unknown total. If some non-overlapping turn deltas are known, pass their verified sum as the second argument. With a ten-token share, `charge(null, 4)` records four measured tokens and keeps six reserved. `charge(null, 15)` books 15 with no additional hold for that place. Neither call estimates the final cost. An exact charge accepts only the total.

Both classes still offer `reserve` and `reserveGroup` for callers that need a yes-or-no answer. They hold token shares under the same rules. Calling `charge` directly on the class settles the oldest outstanding place reserved this way within that job. It never settles a place returned by `allocate`. Without an outstanding direct reservation, the amount still counts towards usage.

`residual` shows what the balance leaves out, across all jobs.

| Field | Meaning |
| --- | --- |
| `unreported` | Reserved sessions without a report. They may be running, cancelled, crashed or never started. |
| `unknown` | Reports with `null` |
| `overrun` | Reported tokens beyond the target |

While `unreported` or `unknown` is above zero, actual usage may be higher than reported.

## Know the limits

- **There is no hard provider limit.** The token budget controls new reservations. It cannot stop a running request or cap a bill. Set spending limits with the provider as well.
- **`unknown: "stop"` blocks every session.** Version 1 has no enforceable token price per session, so `funded` stays `false`. `create` and `open` still work, and `open` still uses up the job.
- **`unknown: "warn"` allows overruns.** Parallel sessions may take more than their allocated shares before their totals arrive. The runner checks the reservation again before each session, including sessions reserved earlier. Do the same if you call this class directly.
- **Reserved sessions are never returned.** Cancellation, a crash or an unused place in a group still counts. Without a final report its token share remains held as well.
- **Early jobs can take places from later ones.** Optional comparisons in one job may use up sessions that another job needs for required checks. Use separate budgets if that matters. Version 1 has no quotas.
- **The time limit applies to each session.** `maxSecondsPerSession` comes from the validated budget. This class only provides the number. The runner and executor enforce the deadline. There is no limit for the whole run.

## Choose the directory

- Use a local Linux file system with hard links. Network and synchronized folders are not supported. `create` detects missing hard links, but it cannot recognize a network file system.
- The parent must exist, be private and be trusted. No other user or agent may be able to write to, rename or replace anything in it. `create` does not check this.
- Run all participating processes as the same user with the same level of trust. The new directory has mode `0700` and its records have mode `0600`. Readers reject symbolic links at either level, ownership changes and permissions for other accounts. Any process of that user can still change the records, and nothing here authenticates them.
- Keep the directory outside the project and every agent workspace. Compare real paths, because a symbolic link can hide an overlap.
- Choose a place that no cleanup service touches during the run.

The files contain the budget, job names, reservations and token counts. Do not put secrets in job names. No login or API key is involved.

## Handle crashes and cleanup

Every change is written to a temporary file and then published under the next number with a hard link. A record never changes afterwards. If two processes want the same number, the slower one reads the new state and decides again. There is no lock file, so a killed process cannot block the others. It may leave a `.tmp` file, which readers ignore.

Every call reads all records synchronously. The cost grows with the length of the log and briefly blocks the event loop. The format is internal. Do not edit, copy or restore individual files.

A missing number, a damaged record or a different budget ID closes the instance. Two cases need your attention.

- **Deleted final records.** An instance that saw them refuses to continue. A new process cannot tell that they existed.
- **System crash or power loss.** Records are not flushed to disk one by one, so recent ones may be lost. Discard the directory and create a new budget. Count the earlier usage yourself, as the new budget starts full.

Delete the directory only after all participating processes have ended. Use a new path for the next run. An old instance refuses a budget recreated at the same path. If it was in the middle of a write, that write can damage the new budget. All instances then refuse it.
