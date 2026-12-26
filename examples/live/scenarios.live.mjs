// Manual integration checks only. Each invocation can spend one live session.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createLiveExecutor } from "../../dist/live/index.js";

const [scenario, profileId, ...args] = process.argv.slice(2);
const approved = ["--live", "--trusted", "--use-login"].every((f) =>
  args.includes(f),
);
const root = new URL("../concept/", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const { profiles, budget } = JSON.parse(read("basset.json"));
const profile = profiles.find((p) => p.id === profileId);
const cases = {
  conversation: "korrektur",
  abort: "korrektur",
  timeout: "korrektur",
  access: "auswahl",
  unrelated: "tuer",
  vanilla: "frist",
};
if (!approved || !profile || !Object.hasOwn(cases, scenario)) {
  throw Error(
    "Choose a scenario and profile, review examples/concept, then pass --live --trusted --use-login",
  );
}
const test = JSON.parse(read("tests/" + cases[scenario] + ".json"));
const condition = scenario === "vanilla" ? "vanilla" : "skill";
const inputs =
  condition === "vanilla"
    ? []
    : [test.skill + "/SKILL.md", ...test.dependsOn].map((path) => ({
        path,
        sha256: createHash("sha256").update(read(path)).digest("hex"),
      }));
const turns = (test.turns ?? [test]).map(({ prompt }) => ({
  prompt,
  files: ["unused.txt"],
}));
const traces = [];
const execute = createLiveExecutor({
  allowLive: true,
  trusted: true,
  useLogin: true,
  onTrace: (t) => traces.push(t),
});
const signal = scenario === "abort" ? AbortSignal.timeout(2400) : undefined;
if (scenario === "timeout")
  budget.secondsPerSession = profile.id === "astra" ? 8 : 2;
const result = await execute(
  {
    root: fileURLToPath(root),
    profile,
    kind: test.kind,
    id: test.id,
    attempt: 1,
    budget,
    condition,
    skill: test.skill,
    inputs,
    turns,
  },
  signal,
);

const checks = result.turns.map((o, i) => {
  const access = o.access?.length > 0;
  let textMatches = null;
  if (scenario === "conversation") {
    const rule = test.turns[i].set.find((r) =>
      r.check.op.startsWith("answer."),
    ).check;
    textMatches =
      typeof o.answer === "string" &&
      (rule.op === "answer.eq"
        ? o.answer === rule.text
        : !o.answer.includes(rule.text));
  }
  return {
    turn: o.turn,
    unchanged: o.unchanged,
    wrote: o.wrote,
    absentFile: o.files?.["unused.txt"] === null,
    loaded: o.access,
    none: access ? "fail" : o.accessComplete ? "pass" : "unclear",
    textMatches,
  };
});
console.log(
  JSON.stringify({
    scenario,
    profile: profile.id,
    blocked: result.blocked,
    tokens: result.tokens,
    checks,
    traces,
  }),
);
const interrupted = scenario === "timeout" || scenario === "abort";
const seen = new Set(traces.map((t) => t.session));
const ok = interrupted
  ? result.blocked?.reason ===
      (scenario === "timeout" ? "deadline" : "aborted") &&
    result.turns.length < turns.length
  : !result.blocked &&
    seen.size === 1 &&
    checks.length === turns.length &&
    checks.every(
      (c) => c.textMatches !== false && c.unchanged && c.absentFile,
    ) &&
    (scenario !== "access" || checks[0].none === "fail") &&
    (scenario !== "vanilla" || checks[0].loaded.length === 0);
if (!ok) process.exitCode = 2;
