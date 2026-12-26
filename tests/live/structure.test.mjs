// File and policy checks only. No adapter, agent, stored reply or test double.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policy, checkReview, completedTurn } from "../../dist/live/policy.js";
import { digest, stage, snapshot } from "../../dist/live/files.js";

const fsTest = process.platform === "linux" ? test : test.skip;
const doc =
  "---\nname: note\ndescription: A short notice.\n---\nSummarize in a sentence.";
const profile = {
  adapter: "codex-acp@2.17.0",
  model: "gpt-6.3-astra",
  effort: "xhigh",
  id: "a",
  isolation: "local-box",
};
const budget = {
  sessions: 8,
  tokens: 100,
  secondsPerSession: 15,
  unknown: "warn",
};
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "basset-preflight-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, "work");
  const dir = join(root, "skills", "note");
  mkdirSync(work);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), doc);
  const request = {
    root,
    profile,
    budget,
    condition: "skill",
    skill: "skills/note",
    id: "notice",
    turns: [{ prompt: "Write a notice.", files: [] }],
    inputs: [{ path: "skills/note/SKILL.md", sha256: digest(doc) }],
  };
  return { request, dir, work };
}

fsTest("copy only declared, verified skill files to a fresh workspace", (t) => {
  const { request, dir, work } = fixture(t);
  writeFileSync(join(dir, "unlisted.txt"), "withheld");
  const staged = stage(request, "codex", work);
  assert.deepEqual(Object.keys(staged), [".agents/skills/note/SKILL.md"]);
  const files = snapshot(work, [".agents/skills/note/unlisted.txt"]).files;
  assert.equal(files[".agents/skills/note/unlisted.txt"], null);
  assert.throws(() => stage(request, "codex", work), /nonempty-workspace/);
});

fsTest(
  "two registrations of the same name cannot share a live workspace",
  (t) => {
    const { request, work } = fixture(t);
    const second = join(work, ".claude", "skills", "note");
    mkdirSync(second, { recursive: true });
    writeFileSync(join(second, "SKILL.md"), doc);
    assert.throws(() => stage(request, "claude", work), /nonempty-workspace/);
    assert.ok(snapshot(work).registrations.has("note"));
  },
);

fsTest("the vanilla arm receives neither skill nor helper files", (t) => {
  const { request, work } = fixture(t);
  request.condition = "vanilla";
  assert.throws(() => stage(request, "claude", work), /unexpected-material/);
  request.inputs = [];
  const empty = snapshot(work);
  assert.deepEqual(Object.keys(stage(request, "claude", work)), []);
  assert.equal(snapshot(work).hash, empty.hash);
});

fsTest(
  "changed inputs, parent paths and executable frontmatter fail closed",
  (t) => {
    const { request, dir, work } = fixture(t);
    const hooks = doc.replace("name: note", "name: note\nhooks: {}");
    writeFileSync(join(dir, "SKILL.md"), hooks);
    assert.throws(() => stage(request, "codex", work), /material-changed/);
    request.inputs[0].sha256 = digest(hooks);
    assert.throws(() => stage(request, "codex", work), /invalid-skill/);
    request.inputs[0].path = "skills/note/../note/SKILL.md";
    assert.throws(() => stage(request, "codex", work), /unsafe-path/);
  },
);

fsTest(
  "input symlinks, directory symlinks and hard links are rejected",
  (t) => {
    const { request, dir, work } = fixture(t);
    symlinkSync("SKILL.md", join(dir, "alias"));
    request.inputs.push({ path: "skills/note/alias", sha256: digest(doc) });
    assert.throws(() => stage(request, "codex", work));
    linkSync(join(dir, "SKILL.md"), join(work, "linked"));
    assert.throws(() => snapshot(work), /unsafe-file/);
    rmSync(join(work, "linked"));
    symlinkSync(dir, join(work, "linked-dir"));
    assert.throws(() => snapshot(work));
  },
);

fsTest(
  "all hidden changes count, and captures distinguish missing from unreadable",
  (t) => {
    const { work } = fixture(t);
    const before = snapshot(work);
    mkdirSync(join(work, ".git"));
    writeFileSync(join(work, "utf8"), "Ä\n");
    writeFileSync(join(work, "broken"), Buffer.of(0xff));
    const after = snapshot(work, ["utf8", "missing", "broken"]);
    assert.notEqual(after.hash, before.hash);
    assert.equal(after.files.utf8, "Ä\n");
    assert.equal(after.files.missing, null);
    assert.equal(after.files.broken, undefined);
    assert.throws(() => snapshot(work, ["../outside"]));
  },
);

fsTest("large workspace files cannot be captured", (t) => {
  const { work } = fixture(t);
  writeFileSync(join(work, "extra"), Buffer.alloc(512 * 1024 + 1));
  assert.throws(() => snapshot(work), /unsafe-file/);
});

test("each missing permission blocks before the filesystem or provider", () => {
  for (const key of ["allowLive", "trusted", "useLogin"]) {
    const permissions = {
      allowLive: true,
      trusted: true,
      useLogin: true,
      [key]: false,
    };
    const result = policy(permissions, {});
    assert.equal(result.blocked.code, 4);
    assert.equal(result.blocked.reason, "live-permission-required");
    assert.equal(result.tokens, null);
  }
});

test("unsupported isolation blocks a session before it starts", () => {
  const permissions = { allowLive: true, trusted: true, useLogin: true };
  const iso = policy(permissions, {
    profile: { ...profile, isolation: "hosted-vm" },
  });
  assert.equal(iso.blocked.code, 4);
});

test("an unlabelled review and an unapproved review are never calibrated", () => {
  const text = { text: "Location and time", sanitized: true, shareable: true };
  const input = {
    mode: "single",
    rubric: text,
    reviewer: profile,
    anchors: [],
    items: [],
    limits: {
      minPerLabel: 1,
      maxFalseAlarms: 0,
      maxMissed: 0,
      maxAbstained: 0,
    },
    budgets: { calibration: budget, review: budget },
  };
  const report = checkReview(input);
  assert.equal(report.reason, "too-few-anchors");
  const privateRubric = checkReview({
    ...input,
    rubric: { ...text, shareable: false },
  });
  assert.equal(privateRubric.code, 4);
});

test("a reviewer cannot assess their own output, even in a probe", () => {
  const text = { text: "Location and time", sanitized: true, shareable: true };
  const result = checkReview({
    mode: "single",
    uncalibratedProbe: true,
    rubric: text,
    reviewer: profile,
    anchors: [],
    items: [
      { id: "item", text: { ...text, source: "sample", creator: profile } },
    ],
    budgets: { calibration: budget, review: budget },
  });
  assert.equal(result.reason, "reviewer-not-independent");
});

test("the ACP stop vocabulary includes refusals among completed replies", () => {
  assert.equal(completedTurn("end_turn"), true);
  assert.equal(completedTurn("refusal"), true);
  for (const reason of [
    "cancelled",
    "max_tokens",
    "max_turn_requests",
    "incomplete",
    "",
  ]) {
    assert.equal(completedTurn(reason), false);
  }
});

fsTest(
  "both arms receive identical declared public inputs in separate copies",
  (t) => {
    for (const condition of ["skill", "vanilla"]) {
      const { request, work } = fixture(t);
      const path = "inputs/common.txt",
        text = "Shared public context.";
      request.condition = condition;
      if (condition === "vanilla") request.inputs = [];
      mkdirSync(join(request.root, "inputs"));
      writeFileSync(join(request.root, path), text);
      request.inputs.push({ path, sha256: digest(text) });
      stage(request, "claude", work);
      const result = snapshot(work, [path]);
      assert.equal(result.files[path], text);
      assert.equal(result.registrations.has("note"), condition === "skill");
    }
  },
);

fsTest(
  "a shared input cannot introduce a skill, project policy or tests",
  (t) => {
    const { request, work } = fixture(t);
    request.condition = "vanilla";
    for (const path of [
      "assets/SKILL.md",
      "fixtures/AGENTS.md",
      "inputs/.mcp.json",
      "tests/case.json",
      "skills/note/SKILL.md",
      "basset.json",
    ]) {
      request.inputs = [{ path, sha256: digest(doc) }];
      assert.throws(
        () => stage(request, "codex", work),
        /unexpected-material|extraneous-material/,
      );
    }
  },
);

test("unknown cost blocks single and multi-turn work on both local profiles", () => {
  const alternate = {
    ...profile,
    adapter: "claude-agent-acp@0.119.2",
    model: "claude-opus-5-6",
    id: "opus",
  };
  const supported =
    process.platform === "linux" &&
    process.arch === "x64" &&
    !!process.getuid?.() &&
    !process.env.CI &&
    !process.env.GITHUB_ACTIONS;
  const permissions = { allowLive: true, trusted: true, useLogin: true };
  for (const candidate of [profile, alternate]) {
    for (const count of [1, 3]) {
      const turns = Array.from({ length: count }, () => ({
        prompt: "Check cost before starting.",
        files: [],
      }));
      const input = { profile: candidate, budget, turns };
      const allow = policy(permissions, input);
      const denied = policy(permissions, {
        ...input,
        budget: { ...budget, unknown: "stop" },
      });
      assert.equal(denied.blocked.code, 4);
      assert.equal(denied.turns.length, 0);
      if (supported) {
        assert.equal(allow, undefined);
        assert.equal(denied.blocked.reason, "unbounded-provider-cost");
      } else {
        assert.equal(allow.blocked.reason, "unsupported-isolation");
        assert.equal(denied.blocked.reason, "unsupported-isolation");
      }
    }
  }
});
