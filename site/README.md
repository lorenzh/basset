# Basset website

Run `npm run site` from the checkout root and open `site/dist/index.html`. The English overview, developer guide and report guide each embed the local artwork, fonts, styles and script. Keep the three pages, `release.json`, `LICENSE.txt` and both font licenses together to follow links offline.

The four plan previews in `site/project.mjs` describe the six cases created by `basset init`. Run `npm run build` and then `node site/test-docs.mjs` to check every forecast against the compiled CLI. The same test exercises the JavaScript example through a local package import. It verifies a structural failure, re-export and the saved gate without starting an agent. It needs no other checkout.

Before sharing a preview, check the plan selectors and copy buttons with a keyboard. At 320 CSS pixels and double the default text size, long commands should wrap and all controls should remain reachable. With JavaScript disabled, all four plans and the documentation should stay visible.

## Release checks

`site/release.json` records the package name, candidate version, npm tag, previous stable version and license. The build copies it verbatim to `site/dist/release.json` and embeds the version and tag in each page. The source manifest stays at 0.8.0 for the RC build. Check `@losoft/basset@1.0.0-rc.1` and `@losoft/basset@rc` in fresh installations before enabling Pages. Expect `latest` to stay at 0.8.0.

Building a preview never deploys it. Follow the [release procedure](../docs/releasing.md#website) for publication. Supply the approved main SHA and archive SHA-512 to Pages. Before another candidate or a stable release, update the metadata, installation commands, README, migration advice and release notes together. Update the checks and Pages verification to match the intended npm tags. Remove candidate labels for a stable release.

The website copies the [MIT license](../LICENSE) as `LICENSE.txt`. [DM Sans](fonts/dm-sans-LICENSE.txt) and [Fraunces](fonts/fraunces-LICENSE.txt) retain their separate SIL Open Font Licenses.
