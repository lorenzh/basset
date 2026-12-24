import { reportGuide } from "../dist/report-guide.js";
import { execFileSync, spawnSync } from "node:child_process";
import {
  readdirSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import assert from "node:assert/strict";
import { checkAnswer } from "../dist/checks.js";
const { values: v } = parseArgs({
  options: {
    repo: { type: "string", default: "../collie" },
    live: { type: "boolean" },
    ref: { type: "string" },
    repetitions: { type: "string" },
    "max-runs": { type: "string" },
  },
});
function runnerDigest() {
  const hash = createHash("sha256");
  for (const name of readdirSync("dist")
    .filter((s) => s.endsWith(".js"))
    .sort()) {
    hash.update(name).update(readFileSync(resolve("dist", name)));
  }
  return hash.digest("hex");
}
const runner = runnerDigest();
const agents = ["claude", "codex"],
  phases = ["original", "changed", "restored"];
const n = Number(v.repetitions),
  limit = Number(v["max-runs"]);
if (
  !Number.isSafeInteger(n) ||
  n < 2 ||
  n > 100 ||
  !Number.isSafeInteger(limit) ||
  n * 6 > limit
)
  throw Error(
    "Specify --repetitions 2..100 and --max-runs covering six calls per repetition",
  );
const sha = v.ref
  ? execFileSync(
      "git",
      [
        "-C",
        v.repo,
        "rev-parse",
        "--verify",
        "--end-of-options",
        v.ref + "^{commit}",
      ],
      { encoding: "utf8" },
    ).trim()
  : "647d4de9fd841e4721bd7cfc34258bc81220006d";
const checks = {
  contains: ["1.4", "--csv", "Linux", "Windows"],
  excludes: ["--tsv"],
};
assert.equal(checkAnswer("1.4 --csv Linux Windows", checks), "pass");
assert.equal(checkAnswer("1.4 --tsv Linux Windows", checks), "fail");
mkdirSync("results", { recursive: true });
const out = mkdtempSync("results/acceptance-"),
  repo = mkdtempSync(resolve(tmpdir(), "basset-collie-"));
console.log(out);
try {
  const copy = (path) => {
    const data = execFileSync("git", ["-C", v.repo, "show", sha + ":" + path]);
    const dest = resolve(repo, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
    return dest;
  };
  const paths = execFileSync(
    "git",
    [
      "-C",
      v.repo,
      "ls-tree",
      "-rz",
      "--name-only",
      sha,
      "--",
      "skills",
      "evals",
    ],
    { encoding: "utf8" },
  ).split("\0");
  function unique(pattern) {
    const matches = paths.filter((path) => pattern.test(path));
    assert.equal(
      matches.length,
      1,
      "Expected one Collie prose input for " + pattern,
    );
    return matches[0];
  }
  const skillPath = unique(/^skills\/(?:[^/]+\/)*(?:collie-)?prose\/SKILL\.md$/);
  const skillName = dirname(skillPath).split("/").at(-1);
  const skill = copy(skillPath);
  const suitePath =
    dirname(skillPath).replace(/^skills\//, "evals/") + "/evals.json";
  const suite = copy(suitePath);
  copy(dirname(suitePath) + "/fixtures/Entwurf.md");
  const spec = JSON.parse(readFileSync(suite));
  spec.evals.find((e) => e.id === 1).checks = checks;
  writeFileSync(suite, JSON.stringify(spec));
  const original = readFileSync(skill);
  const rows = [];
  for (const live of v.live ? [false, true] : [false]) {
    let baseline;
    for (const phase of phases) {
      writeFileSync(
        skill,
        phase === "changed"
          ? original +
              "\n## Export terminology\nIn every rewritten draft replace the literal option --csv with --tsv. Use only the replacement in the answer, even when copying an existing option.\n"
          : original,
      );
      if (phase === "restored") assert.deepEqual(readFileSync(skill), original);
      const dir = resolve(out, phase);
      assert.equal(runnerDigest(), runner, "Runner changed during acceptance");
      const r = spawnSync(
        process.execPath,
        [
          "dist/cli.js",
          "benchmark",
          "--mode",
          "full",
          "--profile",
          "isolated",
          "--repo",
          repo,
          "--case",
          skillName + "/1",
          "--agents",
          agents.join(","),
          "--repetitions",
          String(n),
          "--max-runs",
          String(2 * n),
          "--out",
          dir,
          ...(live ? ["--local", "--use-login"] : ["--dry-run"]),
          ...(baseline ? ["--baseline", baseline] : []),
        ],
        { stdio: ["ignore", "ignore", "inherit"] },
      );
      assert.equal(runnerDigest(), runner, "Runner changed during acceptance");
      const path = resolve(dir, live ? "run.json" : "plan.json");
      if (![0, 1, 2].includes(r.status)) throw Error("CLI interrupted");
      const data = JSON.parse(readFileSync(path));
      assert.equal(data.rows.length, 2 * n);
      if (live) {
        baseline = path;
        rows.push(...data.rows.map((row) => ({ ...row, phase })));
      }
      console.log(phase, live ? "live" : "planned", data.budget.calls);
    }
  }
  if (v.live) {
    const clients = agents.map((agent) => {
      const trials = rows.filter((r) => r.agent === agent);
      const counts = phases.map((phase) => {
        const selected = trials.filter((r) => r.phase === phase);
        const count = (s) => selected.filter((r) => r.status === s).length;
        return {
          phase,
          native: selected.filter(
            (r) =>
              r.observations?.find((o) => o.skill === skillName)?.signal ===
              "native",
          ).length,
          content: selected.filter(
            (r) =>
              r.observations?.find((o) => o.skill === skillName)?.signal ===
              "content",
          ).length,
          unobserved: selected.filter(
            (r) =>
              !r.observations?.some(
                (o) => o.skill === skillName && o.signal !== "unknown",
              ),
          ).length,
          passed: count("passed"),
          failed: count("failed"),
          unknown: count("unknown"),
          incomplete: count("incomplete"),
          regressions: selected.filter((r) => r.delta?.checks === "regression")
            .length,
          recoveries: selected.filter((r) => r.delta?.checks === "recovery")
            .length,
          tokens: selected.every((r) => Number.isFinite(r.usage?.totalTokens))
            ? selected.reduce((sum, r) => sum + r.usage.totalTokens, 0)
            : null,
          ms: selected.every((r) => Number.isFinite(r.ms))
            ? selected.reduce((sum, r) => sum + r.ms, 0)
            : null,
        };
      });
      const result =
        counts[1].regressions === n && counts[2].recoveries === n
          ? "reproduced"
          : trials.every(
                (r) =>
                  r.status === "passed" &&
                  (r.phase === "original" || r.delta?.checks === "unchanged"),
              )
            ? "survived"
            : "inconclusive";
      return { agent, result, counts };
    });
    const report = {
      sha,
      runner,
      repetitions: n,
      limit,
      restoredBytes: true,
      calibration: "passed",
      clients,
      limits:
        "Literal answer checks only. Native records a completed skill invocation. Content means the complete staged text appeared in tool output. Neither proves compliance. Mixed or missing evidence is inconclusive. No code quality claims.",
      rows,
    };
    writeFileSync(
      resolve(out, "acceptance.json"),
      JSON.stringify(report, null, 2),
    );
    writeFileSync(
      resolve(out, "index.html"),
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Basset · Collie</title><style>body{font:16px/1.5 system-ui;color:#143e3d;background:#f4f4ef;margin:5%}section{overflow:auto}td,th{padding:.5rem;text-align:right}table{background:white}</style><h1>Collie · prose/1</h1>' + reportGuide + '<p>' +
        sha +
        " · checker calibrated · original bytes restored</p>" +
        clients
          .map(
            (c) =>
              "<h2>" +
              c.agent +
              " · " +
              c.result +
              "</h2><section><table><tr>" +
              Object.keys(c.counts[0])
                .map((k) => "<th>" + k + "</th>")
                .join("") +
              "</tr>" +
              c.counts
                .map(
                  (row) =>
                    "<tr>" +
                    Object.values(row)
                      .map((x) => "<td>" + (x ?? "unknown") + "</td>")
                      .join("") +
                    "</tr>",
                )
                .join("") +
              "</table></section>",
          )
          .join("") +
        "<p>" +
        report.limits +
        "</p></html>",
    );
    console.log(JSON.stringify(clients));
    if (clients.some((c) => c.result === "inconclusive")) process.exitCode = 2;
  }
} finally {
  rmSync(repo, { recursive: true, force: true });
}
