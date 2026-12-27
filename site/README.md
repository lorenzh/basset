# Basset website

Run `npm run site` from the checkout root and open `site/dist/index.html`. The three pages share the styles, script, fonts and images next to them, so keep the whole `dist` folder together to read them offline.

The look is shared with the sites of Collie and Taube. `base.css` is a copy of `.vitepress/theme/base/base.css` in `lorenzh/taube-site`, so change both together. The colors of this site and everything that only Basset needs are in `style.css`. The animals and logos are in `brand/`. `social-preview.png` is a screenshot of `social-preview.html` at 1280 × 640.

The run on the home page and the table below it come from tests with Basset 0.x. Keep the note about the earlier version until both are repeated with the current one.

The four plan previews in `site/project.mjs` describe the six cases created by `basset init`. Run `npm run build` and then `node site/test-docs.mjs` to check every forecast against the compiled CLI. The same test exercises the JavaScript example through a local package import. It verifies a structural failure, re-export and the saved gate without starting an agent. It needs no other checkout.

Before sharing a preview, check the plan selectors and copy buttons with a keyboard. At 320 CSS pixels and double the default text size, long commands should wrap and all controls should remain reachable. With JavaScript disabled, all four plans and the documentation should stay visible.

## Release checks

`site/release.json` records the package name, candidate version, npm tag, previous stable version and license. The build copies it verbatim to `site/dist/release.json` and embeds the version and tag in each page. The source manifest stays at 0.8.0 for the RC build. Check `@losoft/basset@1.0.0-rc.1` and `@losoft/basset@rc` in fresh installations before enabling Pages. Expect `latest` to stay at 0.8.0.

Building a preview never deploys it. Follow the [release procedure](../docs/releasing.md#website) for publication. Supply the approved main SHA and archive SHA-512 to Pages. Before another candidate or a stable release, update the metadata, installation commands, README, migration advice and release notes together. Update the checks and Pages verification to match the intended npm tags. Remove candidate labels for a stable release.

The website copies the [MIT license](../LICENSE) as `LICENSE.txt`. [Onest](fonts/onest-LICENSE.txt) and [JetBrains Mono](fonts/jetbrains-mono-LICENSE.txt) retain their separate SIL Open Font Licenses.
