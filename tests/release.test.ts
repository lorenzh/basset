import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// Run the production shell scripts against a disposable Git remote.
// npm and gh are offline doubles. The virtual clock advances without sleeping.
function fixture(t: TestContext) {
  const cwd = mkdtempSync(resolve(tmpdir(), "basset-release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = (file: string) => resolve(cwd, file);
  const write = (file: string, text: string) =>
    writeFileSync(path(file), text, { mode: 0o755 });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  write("package.json", '{"name":"@losoft/basset","version":"1.0.0"}');
  git("init", "-q", "-b", "main");
  git("add", "package.json");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org",
    "commit", "-qm", "release");
  git("clone", "-q", "--bare", ".", "remote.git");
  git("remote", "add", "origin", path("remote.git"));
  mkdirSync(path("bin"));
  mkdirSync(path("candidate"));
  write("candidate/losoft-basset-1.0.0.tgz", "package");
  write("clock", "0");
  write("calls", "");
  write("bin/sleep", '#!/bin/bash\necho $(( $(cat clock) + $1 )) > clock\n');
  write("bin/npm", `#!/bin/bash
set -eu
echo "npm $*" >> calls
case "$1" in
  ci|test|run|pack) ;;
  publish) [[ "$*" == *--dry-run* && "$MODE" == preview ]] ;;
  view)
    now=$(cat clock)
    if [[ "$3" == dist.integrity ]]; then
      if (( now < VISIBLE )); then exit 1; fi
      echo "$INTEGRITY"
    elif [[ "$3" == dist-tags.latest ]]; then
      if (( now < LATEST )); then echo 0.9.0; else echo "$VERSION"; fi
    else exit 2; fi ;;
  install)
    mkdir -p "$3/node_modules/.bin" "$3/plan"
    echo '{"dryRun":true,"rows":[{},{}],"budget":{"calls":2}}' > "$3/plan/plan.json"
    echo ok > "$3/plan/plan.html"
    printf '#!/bin/bash\\necho 1.0.0\\n' > "$3/node_modules/.bin/basset"
    chmod +x "$3/node_modules/.bin/basset" ;;
  *) exit 2 ;;
esac`);
  write("bin/gh", `#!/bin/bash
set -eu
echo "gh $*" >> calls
case "$2" in
  view) test -f released ;;
  create) test ! -f released && cp "$4" released || exit 1 ;;
  download) cat released ;;
  *) exit 2 ;;
esac`);
  const hash = () => createHash("sha512").update("package");
  function run(script: string, extra: Record<string, string> = {}) {
    const result = spawnSync("bash", [resolve("scripts/release-" + script + ".sh")], {
      cwd, encoding: "utf8", timeout: 10000,
      env: {
        PATH: path("bin") + ":" + process.env.PATH, HOME: cwd, RUNNER_TEMP: cwd,
        TMPDIR: cwd, GITHUB_SHA: git("rev-parse", "HEAD"), VERSION: "1.0.0",
        GITHUB_OUTPUT: path("output"), GITHUB_STEP_SUMMARY: path("summary"),
        DIGEST: hash().digest("hex"), INTEGRITY: "sha512-" + hash().digest("base64"),
        MODE: "finish", BUMP: "current", VISIBLE: "0", LATEST: "0", ...extra,
      },
    });
    assert.ifError(result.error);
    return result;
  }
  return { run, git, write, calls: () => readFileSync(path("calls"), "utf8") };
}

test("a delayed version and a later latest tag can converge in one run", t => {
  const f = fixture(t);
  const result = f.run("finish", { VISIBLE: "95", LATEST: "160" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(f.calls(), /gh release create v1.0.0/);
});

test("after a timeout, finish validates the package without a second publish", t => {
  const f = fixture(t);
  assert.equal(f.run("finish", { VISIBLE: "9999" }).status, 1);
  assert.equal(f.git("ls-remote", "origin", "refs/tags/*"), "");
  assert.doesNotMatch(f.calls(), /gh release create/);
  for (const script of ["pack", "finish", "finish"]) {
    const result = f.run(script);
    assert.equal(result.status, 0, result.stderr);
  }
  assert.doesNotMatch(f.calls(), /npm publish/);
  assert.equal(f.calls().match(/gh release create/g)?.length, 1);
  assert.match(f.git("ls-remote", "origin", "refs/tags/*"), /refs\/tags\/v1.0.0/);
  f.write("released", "different");
  assert.notEqual(f.run("finish").status, 0);
});

test("preview still checks publish eligibility", t => {
  const f = fixture(t);
  assert.equal(f.run("pack", { MODE: "preview" }).status, 0);
  assert.match(f.calls(), /npm publish .*--dry-run/);
});

test("wrong package or stale latest blocks tagging", t => {
  const f = fixture(t);
  assert.equal(f.run("finish", { INTEGRITY: "different" }).status, 1);
  assert.equal(f.run("finish", { LATEST: "9999" }).status, 1);
  assert.doesNotMatch(f.calls(), /gh release create|npm install/);
  assert.equal(f.git("ls-remote", "origin", "refs/tags/*"), "");
});
