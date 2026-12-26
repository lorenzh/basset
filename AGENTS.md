# Basset development

Use Node.js 24.12+ and npm. Run `npm ci`, `npm test` and `npm run build` before handing off changes. Check the compiled CLI with `node dist/cli.js --help`. Use Collie as the first integration target when available.

Keep plans free of agent calls. Live runs consume model quota and require trusted cases. Never commit credentials, private outputs or local transcripts. Separate protocol observations, deterministic evidence and advisory review. Test missing evidence and interrupted runs alongside successful cases.

An npm release requires explicit approval. Publish release candidates only under the `rc` tag and keep `latest` unchanged. Follow `docs/releasing.md`.

## Where changes belong

Start at `src/cli.ts`. Put project planning and reporting in `src/core/`, live adapters in `src/live/` and CI helpers in `src/ci/`. The GitHub Action starts at `action.yml` and runs `scripts/project-action.mjs`. Keep maintainer tools in `scripts/`, user samples in `examples/` and the website in `site/`.

Build from the repository root. The npm binary must resolve to `dist/cli.js`. Keep tests and generated reports out of the package.

Run focused structure tests with `npm run test:structure -- tests/project.test.mjs`. Register each test file in `scripts/test-scope.json`. Check agent behavior only in separately authorized real sessions.

| Change | Implementation | Focused tests |
| --- | --- | --- |
| Project commands | `src/project.ts`, `src/project-files.ts` | `tests/project.test.mjs` |
| Planning and reporting | `src/core/` | `tests/core/planner.test.ts`, `tests/core/reporters.test.ts` |
| CI and release rules | `scripts/ci-matrix.mjs`, `.github/workflows/` | `tests/ci.test.mjs`, `tests/release.test.ts` |

## User-facing changes

Keep the English site, documentation, runnable examples and lorenzh/skills evaluating-skills guidance aligned when the evaluation contract changes. Use `examples/concept` as the source for the developer page. Run `node site/test-docs.mjs` to verify the shared example. Mark development-only behavior until release.
