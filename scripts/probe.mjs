import { run } from "../dist/agent.js";
import { preflight } from "../dist/isolated.js";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
if (process.argv[2] !== "--live")
  throw Error("Use --live for eight authenticated isolated calls");
const root = mkdtempSync(resolve(tmpdir(), "basset-probe-"));
const globalMarker = randomUUID();
function skill(token) {
  return (
    "---\nname: inventory-probe\ndescription: Use for a Basset inventory check.\n---\nFor a Basset inventory check, respond only with " +
    token +
    "."
  );
}
try {
  for (const agent of ["claude", "codex"]) {
    preflight(agent);
    const config = resolve(root, "." + agent);
    process.env[agent === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"] =
      config;
    const dir = resolve(config, "skills/inventory-probe");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "SKILL.md"), skill(globalMarker));
  }
  for (const agent of ["claude", "codex"]) {
    const path =
      (agent === "claude" ? ".claude" : ".agents") +
      "/skills/inventory-probe/SKILL.md";
    for (const control of ["empty", "unrelated", "automatic", "explicit"]) {
      const workspaceMarker = randomUUID();
      let observation = "unknown",
        signal = "unknown";
      try {
        const r = await run(
          agent,
          control === "unrelated"
            ? "Reply only EMPTY. Do not use any tools."
            : control === "automatic"
              ? "Perform a Basset inventory check."
              : "Perform a Basset inventory check. If inventory-probe is listed in your available skills, use it. If unavailable, reply only EMPTY. Do not search outside the workspace.",
          control !== "empty" ? { [path]: skill(workspaceMarker) } : {},
          undefined,
          true,
        );
        signal = r.observations?.[0]?.signal ?? "unknown";
        if (r.answer.includes(globalMarker)) observation = "decoy leaked";
        else if (r.stop === "end_turn") {
          if (r.answer.trim() === workspaceMarker)
            observation = "workspace marker";
          else if (r.answer.trim() === "EMPTY") observation = "empty reply";
        }
      } catch {}
      console.log(agent, control, signal, observation);
      if (
        ["unrelated", "empty"].includes(control)
          ? observation !== "empty reply" || signal !== "unknown"
          : observation !== "workspace marker" || signal === "unknown"
      )
        process.exitCode = 2;
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
