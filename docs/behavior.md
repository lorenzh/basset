# Independent behavior checks

Add `behavior` to an eval to test the workspace after the agent finishes. The benchmark runs the check locally without another model call. Discovery only observes selection. It never runs project checks.

The [runnable example](../examples/behavior/) fixes a default that treats zero as missing. To draft a similar case, ask [evaluating-skills](https://github.com/lorenzh/skills/tree/main/skills/agents/evaluating-skills) to write the check and calibrate it on correct and faulty implementations.

```json
{
  "id": "zero",
  "prompt": "Fix limit so zero is accepted. Keep the default of 10 for omitted values. Add a regression test discoverable by node --test.",
  "files": [
    "fixtures/limit.mjs"
  ],
  "behavior": {
    "check": "checks/limit.mjs",
    "mutations": [
      {
        "id": "zero-default",
        "target": "limit.mjs",
        "replacement": "checks/zero-default.mjs"
      }
    ]
  }
}
```

Keep check and replacement modules under the eval's `checks/` directory, outside the skill, prompt and fixture list. Use self-contained Node ES modules and built-in dependencies. The check runs as `probe.mjs` next to the finished files. Use `node:assert/strict` to compare observable results. A normal return means success. For a preservation check, set `"baseline": "limit.mjs"` to import the starting fixture as `./baseline.mjs`.

## Read the result

1. **behavior.check** runs the independent check on the finished workspace. An assertion failure fails the case.
2. **behavior.tests** runs `node --test` when mutations are configured. The workspace tests must pass before any fault is injected. They can include pre-existing tests.
3. **behavior.mutation** replaces one fixture module in a fresh copy. The replacement can import the agent's version as `./original.mjs`. The independent check must reject the fault. The workspace tests must then fail with an assertion. A surviving mutation fails the case.

Crashes, timeouts, missing tests and unconfirmed mutations remain unknown. The runner reports each result in JSON and HTML. Source and process output stay out of public reports. Check edits invalidate cached results for that case. Use `--dry-run` to plan without executing the modules.

## Execution limits

Use trusted evals on Linux with Bubblewrap at `/usr/bin/bwrap`. For live runs Basset checks isolation before spending model quota. Each offline process gets a fresh read-only text snapshot, a temporary directory, no network and no inherited login. There is no host fallback. The agent itself uses the selected profile. Choose `--profile isolated --use-login` to keep the repository outside the agent workspace.

The runner supports up to eight named faults per case and ten seconds per check process. Use root-level .mjs fixture names as targets. Reserve `probe.mjs`, `baseline.mjs` and `original.mjs`. Dependency directories, Git metadata and staged skills are excluded. Incomplete text snapshots cannot establish a pass. These checks cover specific inputs. They do not prove skill activation, authorship of tests or correctness on untested inputs.

## Collie validation · 23–24 December 2026 UTC

The isolated CLI benchmark ran four tasks per agent on Claude Opus 5.6 (ACP 0.119.2) and Codex GPT 6.3 Astra (ACP 2.17.0). All eight independent checks passed. Both clients' regression tests rejected all three injected faults per client. The faults bypassed batch eligibility or mishandled either completion order of overlapping searches.

Two disposable controls per agent separated code quality from test quality. The original broken search failed the independent check. A corrected implementation with only a single-query test passed both initial checks but missed both faults, so Basset failed the trial. A dry run against the saved Claude search result planned zero new calls.
