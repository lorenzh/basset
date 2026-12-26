// Public sentences from the concept's §22. No replies or labels leave the runner.
import { readFileSync } from "node:fs";
import { review } from "../../dist/live/review.js";

const args = process.argv.slice(2);
const probe = args.includes("--probe");
const approved = ["--live", "--trusted", "--use-login"].every((flag) =>
  args.includes(flag),
);
const profiles = JSON.parse(
  readFileSync(new URL("../concept/basset.json", import.meta.url)),
).profiles;
const sample = JSON.parse(
  readFileSync(new URL("anchor.json", import.meta.url)),
);
const reviewer = profiles.find(
  (p) => p.id === (args.includes("--astra") ? "astra" : "opus"),
);
const creator = profiles.find((p) => p.id !== reviewer.id);
const budget = {
  sessions: 2,
  secondsPerSession: 120,
  tokens: 300000,
  unknown: "warn",
};
const input = {
  mode: "compare",
  reviewer,
  rubric: {
    text: "In which notice can a customer identify both the place and the earliest pickup day after reading fewer sentences? Compare the position of the last necessary sentence. Quote the pickup day and place in both notices.",
    sanitized: true,
    shareable: true,
  },
  anchors: probe ? [] : [sample],
  limits: { minPerLabel: 1, maxFalseAlarms: 0, maxMissed: 0, maxAbstained: 0 },
  budgets: { calibration: { ...budget, sessions: 6 }, review: budget },
  items: probe
    ? [
        {
          id: "pickup",
          text: { ...sample.text, creator },
          reference: { ...sample.reference, creator },
        },
      ]
    : [],
  ...(probe && { uncalibratedProbe: true }),
};
const result = await review(input, {
  allowLive: approved,
  trusted: approved,
  useLogin: approved,
});
console.log(JSON.stringify({ profile: reviewer.id, ...result }));
if (
  result.blocked ||
  (probe &&
    !result.findings.every(
      (f) => f.reason === "uncalibrated-consistent-readings",
    ))
)
  process.exitCode = 2;
