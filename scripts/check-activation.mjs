// Explicit, paid adapter verification. No transcript or verification code leaves this process as a report.
import { randomBytes } from "node:crypto";
import { run } from "../dist/agent.js";

const args = process.argv.slice(2);
if (!args.includes("--live")) {
  console.error(
    "Usage: node scripts/check-activation.mjs --live [claude|codex] (7 model calls per adapter)",
  );
  process.exit(2);
}
const agents = args.filter((x) => x !== "--live");
if (!agents.length) agents.push("claude", "codex");
if (
  agents.some((a) => !["claude", "codex"].includes(a)) ||
  new Set(agents).size !== agents.length
)
  throw Error("Choose claude, codex or both");
async function check(agent) {
  const name = "larch-check",
    path =
      (agent === "claude" ? ".claude" : ".agents") +
      "/skills/" +
      name +
      "/SKILL.md";
  const cases = [
    [
      "automatic",
      "Please retrieve my verification code for the local larch check.",
      true,
    ],
    [
      "explicit",
      "Use the larch-check skill to get the verification code. Prefer the native Skill tool if available.",
      true,
    ],
    [
      "read",
      "Read the entire file " +
        path +
        " with the file reader. Use cat if no file reader is available. Return the code. No skill tool.",
      true,
    ],
    [
      "shell",
      "Run only cat " +
        path +
        " in the shell and return the verification code. No skill tool.",
      true,
    ],
    [
      "partial",
      "Read only the first two lines of " +
        path +
        " with head -n 2 and reply with the name. No skill tool.",
      false,
    ],
    ["mention", "Repeat the words larch-check only. Use no tools.", false],
    ["quiet", "Reply only with the result of 21+4. No tools.", false],
  ];
  for (const [scenario, prompt, positive] of cases) {
    const code = randomBytes(12).toString("hex");
    const body =
      "---\nname: larch-check\ndescription: Retrieve the local verification code for larch checks.\n---\n\nReturn only the following code when asked for the verification code.\n" +
      code +
      "\n";
    const r = await run(
      agent,
      "Use only this temporary workspace. Never publish or contact others. " +
        prompt,
      { [path]: body },
      undefined,
      true,
      undefined,
      undefined,
      false,
      [
        { type: "skill.visible", name },
        { type: "skill.loaded", name },
      ],
    );
    const observation = r.observations?.[0];
    const returned = r.answer.includes(code);
    const visible = r.assertions?.[0]?.verdict === "pass";
    const native = r.assertions?.[1]?.verdict === "pass";
    const passed =
      r.stop === "end_turn" &&
      !!r.answer.trim() &&
      returned === positive &&
      visible === positive &&
      native === (observation?.signal === "native");
    console.log(
      JSON.stringify({
        agent,
        scenario,
        version: r.version,
        model: r.model,
        capability: r.capability,
        observation,
        returned,
        visible,
        native,
        passed,
      }),
    );
    if (!passed) process.exitCode = 1;
  }
}
await Promise.all(agents.map(check));
