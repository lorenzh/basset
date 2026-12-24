# Basset development

Use Node.js 24.12+ and npm. Run `npm ci`, `npm test` and `npm run build` before handing off changes. Check the compiled CLI with `node dist/cli.js --help`. Use Collie as the first integration target when available.

Keep plans free of agent calls. Live runs consume model quota and require trusted cases. Never commit credentials, private outputs or local transcripts. Separate protocol observations, deterministic evidence and advisory review. Test missing evidence and interrupted runs alongside successful cases.

An npm release requires explicit approval.

## Where changes belong

Start at `src/cli.ts`. Keep runtime modules and the bundled smoke case in `src/`. Put tests in `tests/` and run a focused check with `node --test tests/discovery.test.ts`. The GitHub Action starts at `action.yml` and runs `scripts/action.sh` against the source. Keep maintainer tools in `scripts/`, user samples in `examples/` and the website in `site/`.

Build from the repository root. The npm binary must resolve to `dist/cli.js`. Keep tests and generated reports out of the package.

| Change | Implementation | Focused tests |
| --- | --- | --- |
| Benchmark or eval | `src/benchmark.ts`, `src/plan.ts` | `tests/benchmark.test.ts`, `tests/benchmark-transport.test.ts` |
| Discovery | `src/discovery.ts`, `src/discovery-report.ts` | `tests/discovery.test.ts` |
| Smoke evidence and rendering | `src/evidence.ts`, `src/report.ts` | `tests/smoke-helpers.test.ts` |

## User-facing changes

Keep the English site, documentation, runnable examples and lorenzh/skills evaluating-skills guidance aligned when the evaluation contract changes. Use examples/behavior as the source for the developer page. Run node site/test-docs.mjs with the path to the Skills checkout to verify the shared example. Mark development-only behavior until release.
