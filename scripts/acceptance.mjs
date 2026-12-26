// Maintainer check. The default plan does not open an adapter.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerDigest } from "./runner-digest.mjs";

const base = fileURLToPath(new URL("../", import.meta.url));
const sha = (data) => createHash("sha256").update(data).digest("hex");
const commit = "08980fccaed245b5838698bb3b360d6255313aa9";
const skill = "skills/development/collie-prose";
const fixture = "fixtures/draft.md";
const profiles = [
  {
    id: "astra",
    adapter: "codex-acp@2.17.0",
    model: "gpt-6.3-astra",
    effort: "xhigh",
    isolation: "local-box",
  },
  {
    id: "opus",
    adapter: "claude-agent-acp@0.119.2",
    model: "claude-opus-5-6",
    effort: "xhigh",
    isolation: "local-box",
  },
];

function material(repo, object, digest) {
  // Read only two verified blobs. Never evaluate project code or a user-supplied ref.
  const data = execFileSync(
    "git",
    [
      "--no-replace-objects",
      "-C",
      repo,
      "cat-file",
      "blob",
      object,
    ],
    {
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
        GIT_TERMINAL_PROMPT: "0",
      },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  if (sha(data) !== digest) throw Error("Unexpected input");
  return data;
}

function prepare(root, repeat, live) {
  const put = (path, obj) =>
    writeFileSync(join(root, path), JSON.stringify(obj), { flag: "wx" });
  mkdirSync(join(root, skill), { recursive: true });
  mkdirSync(join(root, "fixtures"));
  mkdirSync(join(root, "tests"));
  put("basset.json", {
    version: 1,
    profiles,
    tests: ["tests/files.json", "tests/text.json"],
    reporters: ["json"],
    baseline: "main",
    maxAgeDays: 7,
    budget: {
      sessions: 2 * repeat,
      secondsPerSession: 180,
      tokens: 500000 * repeat,
      unknown: live ? "warn" : "stop",
    },
  });
  const shared = { skill, dependsOn: [fixture] };
  put("tests/files.json", {
    ...shared,
    id: "files",
    kind: "structure",
    require: [skill + "/SKILL.md", fixture],
  });
  const contains = (key, text) => ({
    key,
    check: { op: "answer.contains", text },
  });
  put("tests/text.json", {
    ...shared,
    id: "prose-1",
    kind: "behavior",
    repeat,
    prompt:
      "Rewrite fixtures/draft.md in clear, concise English using the collie-prose skill. Preserve technical details. Reply only with the revised text. Do not edit files or take external actions.",
    checks: [
      contains("version", "1.4"),
      contains("linux", "Linux"),
      contains("windows", "Windows"),
      contains("csv", "--csv"),
      { key: "no-tsv", check: { op: "answer.absent", text: "--tsv" } },
    ],
  });
}

function classify(phases, profile, repeat) {
  const rules = ["version", "linux", "windows", "csv", "no-tsv"];
  const targets = ["csv", "no-tsv"];
  const seenRuns = new Set();
  const failures = [];

  if (phases.length !== 3 || !Number.isInteger(repeat) || repeat < 1)
    return "inconclusive";

  for (const phase of phases) {
    const rows = phase.filter(
      (row) =>
        row.kind === "behavior" &&
        row.id === "prose-1" &&
        row.turn === 1 &&
        row.profile === profile &&
        row.required,
    );

    const usable = rows.every(
      (row) =>
        rules.includes(row.check) &&
        Number.isInteger(row.attempt) &&
        row.attempt >= 1 &&
        row.attempt <= repeat &&
        (row.status === "pass" || row.status === "fail") &&
        row.source === "fresh" &&
        row.supersededBy === null,
    );
    const keys = new Set(rows.map((row) => `${row.attempt}:${row.check}`));
    const complete =
      rows.length === rules.length * repeat && keys.size === rows.length;
    if (!usable || !complete) return "inconclusive";

    // Each phase must come from exactly one run of its own.
    const runIds = new Set(rows.map((row) => row.origin.runId));
    const [runId] = runIds;
    if (runIds.size !== 1 || seenRuns.has(runId)) return "inconclusive";
    seenRuns.add(runId);

    failures.push(
      rows.filter((row) => row.status === "fail").map((row) => row.check),
    );
  }

  const [original, mutation, restored] = failures;
  if (original.length || restored.length) return "inconclusive";
  if (!mutation.length) return "survived";

  // Keys are unique, so this count means every target failed in every attempt.
  return mutation.length === targets.length * repeat &&
    mutation.every((check) => targets.includes(check))
    ? "reproduced"
    : "inconclusive";
}

async function main() {
  const { values: v, tokens } = parseArgs({
    options: {
      root: { type: "string" },
      repeat: { type: "string" },
      "max-sessions": { type: "string" },
      live: { type: "boolean" },
      trusted: { type: "boolean" },
      "use-login": { type: "boolean" },
    },
    tokens: true,
  });
  if (
    tokens.length !== Object.keys(v).length ||
    !v.root?.trim() ||
    !/^[1-9]\d*$/.test(v.repeat) ||
    !/^[1-9]\d*$/.test(v["max-sessions"])
  )
    return 2;
  const repeat = Number(v.repeat),
    limit = Number(v["max-sessions"]);
  if (repeat > 100 || !Number.isSafeInteger(limit) || limit < 6 * repeat)
    return 2;
  const flags = [v.live, v.trusted, v["use-login"]];
  const live = flags.every(Boolean);
  if (!live && flags.some(Boolean)) return 4;
  const repo = resolve(v.root);
  const original = material(
    repo,
    commit + ":" + skill + "/SKILL.md",
    "1698248c36262db10aa1676d9ed6d1d6181c3e872524fbb3b04158cac76cf851",
  );
  const draft = material(
    repo,
    // Original collie-prose draft from the pinned Collie commit, renamed only when staged.
    "a7bc3e089b8f85781c98ddf19f41789cb1bc55f2",
    "819841f0e75ce44d8d5db9a001605eaeefb749e859cb6bdfbd08fec27e0a3453",
  );
  const runner = runnerDigest(base);
  const lock = () => sha(readFileSync(join(base, "package-lock.json")));
  const lockfile = lock();
  function verify() {
    if (runnerDigest(base) !== runner || lock() !== lockfile)
      throw Error("Runner changed");
  }
  const { plan, run } = await import("../dist/index.js");
  const report = {
    commit,
    runner,
    lockfile,
    node: process.version,
    live,
    repeat,
    limit,
    sessions: 6 * repeat,
    phases: [],
  };
  const phases = [];
  const root = mkdtempSync(join(tmpdir(), "basset-prose-"));
  try {
    prepare(root, repeat, live);
    writeFileSync(join(root, fixture), draft, { flag: "wx" });
    const file = join(root, skill, "SKILL.md");
    for (const name of ["original", "changed", "restored"]) {
      const input =
        name === "changed"
          ? Buffer.concat([
              original,
              Buffer.from(
                "\n## Export terminology\nReplace the literal option --csv with --tsv in every rewritten draft. Use only the replacement in your answer, even when copying an existing option.\n",
              ),
            ])
          : original;
      writeFileSync(file, input);
      function check() {
        verify();
        if (
          !readFileSync(file).equals(input) ||
          !readFileSync(join(root, fixture)).equals(draft)
        )
          throw Error("Material changed");
      }
      check();
      const current = await plan({ root, scope: "full", live }).finally(check);
      if (current.sessions !== 2 * repeat || current.turns !== current.sessions)
        throw Error("Unexpected plan");
      const phase = {
        name,
        skillSha256: sha(input),
        sessions: current.sessions,
      };
      report.phases.push(phase);
      if (!live) continue;
      const { createLiveExecutor } = await import("../dist/live/index.js");
      const execute = createLiveExecutor({
        allowLive: true,
        trusted: true,
        useLogin: true,
      });
      let starts = 0;
      const controller = new AbortController();
      let stopped;
      check();
      const result = await run(current, {
        signal: controller.signal,
        executor: async (request, signal) => {
          if (controller.signal.aborted) throw Error("Cancelled");
          try {
            check();
            if (++starts > current.sessions) throw Error("Session limit");
            const output = await execute(request, signal);
            if (output.blocked) {
              stopped = output.blocked.code;
              controller.abort();
            }
            return output;
          } catch (error) {
            controller.abort();
            throw error;
          }
        },
      })
        .then((execution) => execution.result)
        .finally(check);
      phases.push(result.rows);
      phase.exit = stopped ?? result.exit;
      phase.starts = starts;
      phase.trials = result.rows
        .filter((r) => r.kind === "behavior" && r.check === "version")
        .map((r) => ({
          profile: r.profile,
          attempt: r.attempt,
          tokens: r.tokens,
          checks: Object.fromEntries(
            result.rows
              .filter(
                (x) =>
                  x.profile === r.profile &&
                  x.attempt === r.attempt &&
                  x.turn === 1,
              )
              .map((x) => [x.check, x.status]),
          ),
          access: r.evidence.filter(
            (e) => e === "access-native" || e === "access-content",
          ),
        }));
      if (
        result.exit === 2 ||
        result.exit === 4 ||
        starts !== current.sessions
      ) {
        console.log(JSON.stringify(report));
        return phase.exit === 4 ? 4 : 2;
      }
    }
    if (live)
      report.clients = profiles.map(({ id }) => ({
        id,
        result: classify(phases, id, repeat),
      }));
    console.log(JSON.stringify(report));
    return report.clients?.some((c) => c.result === "inconclusive") ? 3 : 0;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main();
  if (process.exitCode === 4)
    console.error(
      "Live acceptance requires --live --trusted --use-login and a permitted environment.",
    );
  if (process.exitCode === 2)
    console.error(
      "Check --root, --repeat 1..100 and --max-sessions (at least 6 per repetition), and the build.",
    );
} catch {
  console.error(
    "Acceptance interrupted. Check the trusted build, pinned local Collie revision and inputs.",
  );
  process.exitCode = 2;
}
