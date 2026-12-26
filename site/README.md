# Basset Pages

Run `npm run site` at the repository root and open `site/dist/index.html`. The English page embeds the artwork, styles, scripts and DM Sans font for offline use.

The Projects and reports chapter in `site/project.mjs` describes the source checkout. Keep its development label separate from the released npm commands. Test filtering, keyboard navigation and small-screen wrapping after changes.

The standalone Reading reports page at `site/dist/reports/index.html` is generated from `docs/guide.md`. Keep the headings, simple tables, lists and shell examples compatible with `site/guide.mjs`. Run `npm run site` after editing the guide.

The scope planner illustrates Collie bc6308d with two clients and cross-review. Call estimates assume 120 prior cases and one retry. Editing prose affects 14 cases including dependents. The example plans 56 new calls and saves 424. It does not read user files or contact model providers.

Pull requests supply data to the structure checker. Build the page locally or run a trusted manual preview. The release workflow publishes the same revision after npm and GitHub release verification. For a docs update or deployment retry, run Pages on main with publish enabled. The site checks the release tag and npm latest before deployment.

The docs/1 tutorial compares two public Basset HTML reports in `site/examples/`. The first run used an intentionally modified skill. The second used the original skill with identical test inputs and four assertions. The retest snapshot includes the same gate applied offline with the CLI. Keep private evidence, transcripts and raw workspaces out of the site. Update the comparison and its checks together when replacing a snapshot.

The developer reference at `site/dist/docs/index.html` shares its sample files with `site/test-docs.mjs`. After `npm run build`, run `node site/test-docs.mjs` to validate the examples and preview calls without model credentials.

The developer page embeds the files in [examples/behavior](../examples/behavior/). Run `node site/test-docs.mjs <skills-checkout>` to compare the live sample with the documentation and evaluating-skills snippets. The offline suite checks the definition only. Verifying a submitted change requires a real agent session.
