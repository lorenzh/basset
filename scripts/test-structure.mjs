import { execFileSync } from "node:child_process";
import {
  cpSync,
  statSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateScope } from "./test-scope.mjs";

// No discovery or fallback glob. Classify each test before compiling or running it.
const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const scope = JSON.parse(readFileSync("scripts/test-scope.json", "utf8"));
const paths = [];
function inventory(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = dir + "/" + entry.name;
    if (entry.isSymbolicLink())
      throw Error("Unexpected link under tests: " + path);
    if (entry.isDirectory()) inventory(path);
    else if (/\.[cm]?[jt]sx?$/.test(path)) paths.push(path);
  }
}
inventory("tests");
const files = validateScope(scope, paths, process.argv.slice(2), (name) =>
  readFileSync(name, "utf8"),
);
const home = mkdtempSync(join(tmpdir(), "basset-test-home-"));
const out = mkdtempSync(resolve("build-structure-"));
function node(args) {
  execFileSync(process.execPath, args, {
    env: {
      HOME: home,
      TMPDIR: home,
      PATH: process.env.PATH,
      LANG: "C.UTF-8",
      TZ: "UTC",
    },
    stdio: "inherit",
  });
}
try {
  console.log("Structure only. No live sessions or agent coverage.");
  const tsc = resolve("node_modules/typescript/bin/tsc");
  node([tsc, "-p", "tsconfig.build.json"]);
  const ts = files.filter((f) => f.endsWith(".ts"));
  if (ts.length) {
    node([tsc, "-p", "tsconfig.tests.json", "--outDir", out]);
    cpSync("schema", join(out, "schema"), { recursive: true });
  }
  const targets = files.map((f) =>
    f.endsWith(".ts") ? join(out, f.replace(/\.ts$/, ".js")) : f,
  );
  for (const path of targets)
    if (!statSync(path, { throwIfNoEntry: false })?.isFile())
      throw Error("Missing compiled test: " + path);
  node(["--test", ...targets]);
} catch (error) {
  if (error.status === null || error.status === undefined) throw error;
  process.exitCode = error.status;
} finally {
  rmSync(out, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}
