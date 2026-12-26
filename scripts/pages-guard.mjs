import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const read = (file) => readFileSync(file, "utf8");

export function pagesTarget(meta, pkg, env) {
  assert.equal(env.GITHUB_REPOSITORY, "lorenzh/basset");
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.match(env.GITHUB_SHA, /^[a-f0-9]{40}$/);
  assert.equal(meta.name, "@losoft/basset");
  assert.equal(meta.name, pkg.name);
  assert.equal(meta.license, "MIT");
  assert.equal(pkg.license, meta.license);
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(meta.stable, pkg.version);
  if (meta.distTag === "latest") {
    assert.equal(meta.version, pkg.version);
    assert.ok(!env.EXPECTED_SHA && !env.EXPECTED_SHA512);
    return { tag: "latest" };
  }
  assert.equal(meta.distTag, "rc");
  assert.match(meta.version, /^\d+\.\d+\.\d+-rc\.[1-9]\d*$/);
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.EXPECTED_SHA, env.GITHUB_SHA);
  assert.match(env.EXPECTED_SHA512, /^[a-f0-9]{128}$/);
  return {
    tag: "rc",
    integrity:
      "sha512-" + Buffer.from(env.EXPECTED_SHA512, "hex").toString("base64"),
  };
}

export function checkPage(html, meta) {
  for (const [name, value] of [
    ["basset-version", meta.version],
    ["basset-dist-tag", meta.distTag],
  ]) {
    const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
    const key = new RegExp("\\bname\\s*=\\s*['\"]?" + name + "\\b", "i");
    assert.deepEqual(
      tags.filter((tag) => key.test(tag)),
      [`<meta name="${name}" content="${value}">`],
    );
  }
}

async function verify() {
  const pkg = JSON.parse(read("package.json"));
  const text = read("site/dist/release.json");
  assert.equal(read("site/dist/LICENSE.txt"), read("LICENSE"));
  assert.equal(read("site/release.json"), text);
  const meta = JSON.parse(text);
  const target = pagesTarget(meta, pkg, process.env);
  for (const path of ["index.html", "docs/index.html", "reports/index.html"])
    checkPage(read("site/dist/" + path), meta);

  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "HEAD"), process.env.GITHUB_SHA);
  const response = await fetch("https://registry.npmjs.org/@losoft%2Fbasset", {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(response.status, 200);
  const registry = await response.json();
  assert.equal(registry.name, meta.name);
  assert.equal(registry["dist-tags"].latest, meta.stable);
  assert.equal(registry["dist-tags"][target.tag], meta.version);
  if (target.tag === "rc") {
    const current = registry.versions[meta.version];
    assert.equal(current.name, meta.name);
    assert.equal(current.version, meta.version);
    assert.equal(current.license, meta.license);
    assert.equal(current.dist.integrity, target.integrity);
  } else {
    const draft = execFileSync(
      "gh",
      [
        "release",
        "view",
        "v" + pkg.version,
        "--json",
        "isDraft",
        "--jq",
        ".isDraft",
      ],
      { encoding: "utf8" },
    );
    assert.equal(draft.trim(), "false");
  }
  console.log(
    "Verified",
    meta.name,
    target.tag,
    meta.version,
    process.env.GITHUB_SHA,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await verify();
