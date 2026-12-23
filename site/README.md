# Basset Pages

Run `npm run site` at the repository root and open `site/dist/index.html`. The English page embeds the artwork, styles, scripts and DM Sans font for offline use.

The standalone Reading reports page at `site/dist/reports/index.html` is generated from `docs/guide.md`. Keep the headings, simple tables, lists and shell examples compatible with `site/guide.mjs`. Run `npm run site` after editing the guide.

The scope planner illustrates Collie bc6308d with two clients and cross-review. A simulated baseline covers all 120 cases, including one failed trial. Editing prose affects 14 cases including dependents. Basset 0.2.0 plans 56 new calls and saves 424. It does not read user files or contact model providers.

Pull requests build a downloadable preview. Publishing requires GitHub Pages set to GitHub Actions and a manual Pages run on main with publish enabled. Keep the site unpublished until the owner approves the preview.
