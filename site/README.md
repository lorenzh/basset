# Basset website

Run `npm run site` from the checkout root and open `site/dist/index.html`. The English overview, developer guide and report guide each embed the local artwork, fonts, styles and script. Keep the three pages and font licences together to follow links offline.

The four plan previews in `site/project.mjs` describe the six cases created by `basset init`. Run `npm run build` and then `node site/test-docs.mjs` to check every forecast against the compiled CLI. The same test exercises the JavaScript example through a local package import. It verifies a structural failure, re-export and the saved gate without starting an agent. It needs no other checkout.

Before sharing a preview, check the plan selectors and copy buttons with a keyboard. At 320 CSS pixels and double the default text size, long commands should wrap and all controls should remain reachable. With JavaScript disabled, all four plans and the documentation should stay visible.

This is a development preview. The npm package currently numbered 0.8.0 is a different program. Building these pages does not publish them.
