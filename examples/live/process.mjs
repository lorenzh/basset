// Manual Linux check. Only the trusted Node executable runs in the box.
// No credentials, project, network socket, adapter or agent are mounted.
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { limits } from "../../dist/live/isolation.js";
import { verifyBoundary } from "../../dist/live/boundary.js";

const args = [
  ...limits(5),
  "--",
  "/runtime/node",
  "-e",
  'process.stdout.write("ready");process.stdin.resume()',
];
const processInBox = spawn("/usr/bin/prlimit", args, {
  env: {},
  stdio: ["pipe", "pipe", "ignore"],
});
try {
  const started = once(processInBox.stdout, "data", {
    signal: AbortSignal.timeout(6000),
  });
  const [message] = await started;
  assert.equal(String(message), "ready");
  const proof = verifyBoundary(processInBox.pid, 5);
  assert.ok(proof.processes >= 2);
  assert.equal(proof.limits.cpu, 10);
  assert.equal(proof.namespaces.net, "separate");
  // The actual hard CPU limit is ten seconds. A smaller requested ceiling
  // must be rejected even when namespaces and all other limits are valid.
  assert.throws(
    () => verifyBoundary(processInBox.pid, 2),
    /boundary-unverified/,
  );
  console.log(JSON.stringify({ proof, incorrectLimitRejected: true }));
} finally {
  processInBox.stdin.end();
  if (processInBox.exitCode === null && !processInBox.signalCode)
    await once(processInBox, "close", { signal: AbortSignal.timeout(3000) });
}
