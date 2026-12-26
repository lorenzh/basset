// Manual Linux check. Inspect an installed ACP package, without starting it.
// The only executable under test is the current trusted Node.js runtime.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import {
  createLiveExecutor,
  registerAdapter,
  treeDigest,
} from "../../dist/live/index.js";
import { describeAdapter, prepareAdapter } from "../../dist/live/adapters.js";
import { registeredBox } from "../../dist/live/isolation.js";

const metadata = createRequire(import.meta.url).resolve(
  "@agentclientprotocol/claude-agent-acp/package.json",
);
const pkg = JSON.parse(readFileSync(metadata, "utf8"));
const node = realpathSync(process.execPath);
const root = realpathSync(dirname(metadata));
const install = { root, node };
const declaration = {
  id: "inspect-acp",
  version: pkg.version,
  agentInfo: { name: pkg.name, version: pkg.version },
  protocol: PROTOCOL_VERSION,
  runtime: {
    kind: "node",
    version: process.versions.node,
    sha256: createHash("sha256").update(readFileSync(node)).digest("hex"),
  },
  program: pkg.bin["claude-agent-acp"],
  args: [],
  sha256: await treeDigest(root),
  skills: ".claude",
  model: { option: "model", values: ["claude-opus-5-6"] },
  effort: { option: "effort", values: ["xhigh"] },
  network: { kind: "none" },
  reports: { models: "quota-model-usage", usage: "turn-delta" },
};
const trusted = registerAdapter(declaration, install);
assert.equal(trusted.adapter, "inspect-acp@" + pkg.version);
assert.match(trusted.fingerprint, /^[a-f0-9]{64}$/);
assert.deepEqual(Object.keys(trusted).sort(), ["adapter", "fingerprint"]);
assert.throws(
  () => createLiveExecutor({ adapters: [{ ...trusted }] }),
  /adapter-unregistered/,
);
assert.throws(
  () => createLiveExecutor({ adapters: [trusted, trusted] }),
  /duplicate-adapter/,
);
for (const change of [
  { id: "claude-agent-acp" },
  { id: "codex" },
  { program: "../outside" },
  { network: { kind: "all" } },
  { env: {} },
  { args: ["bad\0arg"] },
])
  assert.throws(
    () => registerAdapter({ ...declaration, ...change }, install),
    /adapter-declaration/,
  );
const changed = structuredClone(declaration);
const locked = registerAdapter(changed, install);
changed.model.values[0] = "changed";
assert.deepEqual(describeAdapter(locked), declaration);
assert.ok(Object.isFrozen(describeAdapter(locked).model.values));
const launch = await prepareAdapter(trusted);
assert.equal(launch.hosts.length, 0);
assert.deepEqual(launch.command, [
  "/runtime/node",
  "/runtime/adapter/" + declaration.program,
]);
const dir = mkdtempSync(join(tmpdir(), "basset-inspect-"));
try {
  const box = registeredBox(launch, dir, 5);
  assert.equal(box.args.includes("/egress.sock"), false);
  assert.deepEqual(Object.keys(box.env).sort(), [
    "HOME",
    "LANG",
    "PATH",
    "SHELL",
    "USER",
  ]);
  // Exercise that exact mount plan with just the independently pinned Node.
  const check = spawnSync(
    box.exe,
    [
      ...box.args,
      "/runtime/node",
      "-e",
      [
        'const fs=require("node:fs"),os=require("node:os")',
        'if(fs.existsSync("/proc/self/mountinfo") || fs.existsSync("/egress.sock") || fs.readdirSync("/home/agent").length || fs.readdirSync("/work").length) process.exit(1)',
        'if(Object.keys(os.networkInterfaces()).some(n=>n!=="lo")) process.exit(1)',
        'if(!fs.existsSync("/runtime/adapter/package.json")) process.exit(1)',
        "process.stdout.write(process.version)",
      ].join(";"),
    ],
    { env: box.env, encoding: "utf8", timeout: 5000 },
  );
  assert.equal(check.status, 0);
  assert.equal(check.stdout, process.version);
  symlinkSync("../", join(dir, "outside"));
  await assert.rejects(treeDigest(dir), /adapter-tree/);

  // The missing executable and the changed program digest must both block
  // before the adapter starts. No permission to use a login is supplied.
  const sample = {
    root: "",
    id: "inspect",
    kind: "behavior",
    attempt: 1,
    condition: "vanilla",
    skill: "",
    inputs: [],
    profile: {
      id: "inspect",
      adapter: trusted.adapter,
      model: declaration.model.values[0],
      effort: declaration.effort.values[0],
      isolation: "local-box",
    },
    budget: {
      sessions: 1,
      secondsPerSession: 10,
      tokens: 1000,
      unknown: "warn",
    },
    turns: [{ prompt: "Check adapter availability.", files: [] }],
  };
  const missing = registerAdapter(declaration, {
    ...install,
    node: join(dir, "missing-node"),
  });
  const mismatch = registerAdapter(
    { ...declaration, sha256: declaration.runtime.sha256 },
    install,
  );
  for (const [handle, reason] of [
    [missing, "adapter-runtime"],
    [mismatch, "adapter-digest"],
  ]) {
    const run = createLiveExecutor({
      allowLive: true,
      trusted: true,
      adapters: [handle],
    });
    const result = await run(sample);
    assert.deepEqual(result.blocked, { code: 4, reason });
    assert.deepEqual(result.turns, []);
  }
  console.log(
    JSON.stringify({
      version: process.version,
      adapter: trusted.adapter,
      fingerprint: trusted.fingerprint,
      network: "none",
      rejected: ["adapter-runtime", "adapter-digest", "adapter-tree"],
    }),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
