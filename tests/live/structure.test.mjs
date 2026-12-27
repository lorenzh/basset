// File and policy checks only. No adapter, agent, stored reply or test double.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import {quarantine,checkPdfEntry} from "../../dist/core/suite/archive.js";
import {confirmReview} from "../../dist/core/suite/index.js";
import { restoreTree } from "../../dist/core/suite/tree.js";
import { storeSources, readSources,saveCheckpoint,readProject } from "../../dist/core/suite/capture.js";
import {
  chmodSync, statSync,readdirSync, readFileSync,existsSync,linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policy, checkReview, completedTurn } from "../../dist/live/policy.js";
import { digest, stage, snapshot, applyLayout } from "../../dist/live/files.js";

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
    writeFileSync(join(work, "utf8"), "é\n");
    writeFileSync(join(work, "broken"), Buffer.of(0xff));
    const after = snapshot(work, ["utf8", "missing", "broken"]);
    assert.notEqual(after.hash, before.hash);
    assert.equal(after.files.utf8, "é\n");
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

fsTest(
  "capture keeps program modules, databases schemas and dependency locks but omits runtime data",
  (t) => {
    const { work } = fixture(t);
    const included = {
      "auth.mjs": "const password = request.password",
      "login.js": "const authorization = headers.authorization",
      "lib/session.js": "export const ttl = 200",
      "lib/database.js": "export const db = null",
      "lib/passkeys.js": "export const id = 'public'",
      "schema.sql": "CREATE TABLE items(name TEXT)",
      "package-lock.json": "{}",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'",
      ".gitignore": "node_modules/\n.env\n",
      "index.html": "<p>Ready</p>",
    };
    mkdirSync(join(work, "lib"));
    mkdirSync(join(work, "node_modules"));
    const omitted = {
      "app.sqlite": "SQLite format 3",
      "private.config.json": '{"password":"example-only"}',
      "login.json": "{}",
      "node_modules/dependency.js": "export default 0",
      "binary.ts": Buffer.from([255]),
      "large.ts": "a".repeat(262145),
      "backup.sql": "INSERT INTO data VALUES (1)",
      "old.sql": "INSERT INTO data VALUES (2)",
      "unsafe.js": 'const apiKey = "sample-only"',
      "vault.txt": "-----BEGIN PRIVATE KEY-----",
      "settings.toml": "access_token = sample-only",
    };
    for (const [file, body] of Object.entries({ ...included, ...omitted }))
      writeFileSync(join(work, file), body);
    const result = snapshot(work, [], {}, true);
    assert.deepEqual({ ...result.project.files }, included);
    assert.equal(
      Object.values(result.project.excluded).reduce((a, b) => a + b, 0),
      Object.keys(omitted).length,
    );
    assert.equal(snapshot(work).project, undefined);
    writeFileSync(join(work, ".env"), "");
    assert.throws(
      () => snapshot(work, [], {}, true),
      /unexpected-registration/,
    );
  },
);
fsTest("capture rejects hardlinks, symlinks and private metadata", (t) => {
  for (const operation of [linkSync, symlinkSync]) {
    const { work } = fixture(t);
    const file = join(work, "example.js");
    writeFileSync(file, "public");
    operation(file, join(work, "alias.js"));
    assert.throws(() => snapshot(work, [], {}, true));
  }
  for (const name of [
    "CLAUDE.md",
    "AGENTS.md",
    "credentials.json",
    "key.pem",
    ".agents",
  ]) {
    const { work } = fixture(t);
    writeFileSync(join(work, name), "");
    assert.throws(() => snapshot(work, [], {}, true));
  }
});
fsTest(
  "only the guided subject receives the separately hashed instructions",
  (t) => {
    for (const [provider, file] of [
      ["codex", "AGENTS.md"],
      ["claude", "CLAUDE.md"],
    ]) {
      const { work, request } = fixture(t);
      const body = "Use the local note skill.";
      writeFileSync(join(request.root, "guide.md"), body);
      request.instructions = { path: "guide.md", sha256: digest(body) };
      request.skills = [request.skill];
      const staged = stage(request, provider, work);
      assert.equal(staged[file], body);
      assert.equal(Object.keys(staged).length, 2);
      writeFileSync(join(work, "copied.md"), body);
      const copy = snapshot(work, [], staged, true);
      assert.deepEqual(Object.keys(copy.project.files), []);
      assert.equal(copy.project.excluded.registration, 1);
      writeFileSync(join(work, file), "replacement");
      assert.throws(
        () => snapshot(work, [], staged, true),
        /registration-changed/,
      );
    }
    const { work, request } = fixture(t);
    writeFileSync(join(request.root, "guide.md"), "Replaced");
    request.instructions = { path: "guide.md", sha256: digest("Original") };
    request.skills = [request.skill];
    assert.throws(
      () => stage(request, "codex", work),
      /changed-project-instructions/,
    );
    assert.throws(
      () =>
        stage(
          { ...request, condition: "vanilla", skills: [], inputs: [] },
          "claude",
          work,
        ),
      /invalid-project-instructions/,
    );
  },
);

function seal(t, paths, retain = true, exercise=false) {
  const { request, work } = fixture(t);
  for (const [name, text] of Object.entries(paths)) {
    const parts = name.split("/");
    parts.pop();
    mkdirSync(join(work, ...parts), { recursive: true });
    writeFileSync(join(work, name), text);
  }
  const cap = snapshot(work, [], {}, true, retain,undefined,exercise).project;
  const dir = mkdtempSync(join(request.root, "sealed-"));
  const m = { ...storeSources(dir, cap), excluded: cap.excluded };
  return {
    dir,
    m,
    read: (mode, ...approvals) => readSources(dir, m, approvals, mode),
  };
}

fsTest(
  "a reference to an absent, excluded or unapproved browser script or local module stops release",
  (t) => {
    const website = {
      "public/index.html": '<script defer src="/app.js?v=3"></script>',
      "src/server.mjs": 'import {send} from "./mail.mjs";',
    };
    const missing = seal(t, website);
    assert.equal(missing.m.resources.missing, 2);
    for (const mode of ["review", "local"])
      assert.throws(() => missing.read(mode), /Missing, withheld/);
    const source = {
      ...website,
      "public/app.js": 'const dictionary = {password:"Enter your password"};',
      "src/mail.mjs": "export const send = () => {};",
    };
    assert.equal(seal(t, source, false).m.resources.withheld, 1);
    const first = seal(t, source),
      second = seal(t, source);
    const { localApproval, reviewApproval } = first.m.private.sources[0];
    assert.notEqual(localApproval, reviewApproval);
    assert.notEqual(localApproval, second.m.private.sources[0].localApproval);
    assert.deepEqual({ ...first.read("local", localApproval).files }, source);
    assert.deepEqual(first.read("review", reviewApproval).approved, [
      "public/app.js",
    ]);
    assert.throws(() => first.read("review"), /Missing, withheld/);
    assert.throws(() => first.read("local", reviewApproval), /Inspect/);
    assert.throws(() => first.read("review", localApproval), /does not match/);
    assert.throws(
      () => first.read("local", localApproval, localApproval),
      /duplicate/,
    );
    assert.throws(() => second.read("local", localApproval), /Inspect/);
    writeFileSync(
      join(first.dir, "quarantine/public/app.js"),
      'const dictionary = {password:"New password"};',
    );
    assert.throws(() => first.read("local", localApproval), /Changed/);
    assert.throws(() => first.read("review", reviewApproval), /Changed/);
  },
);

fsTest(
  "hard exclusions survive local opt-in and test credentials stay out of role packets",
  (t) => {
    const cap = seal(t, {
      "main.js": "export const add=(a,b)=>a+b;",
      "example.test.js":
        'test("demo",()=>{const form={password:"example-only"};});',
    });
    const source = cap.m.private.sources[0];
    assert.equal(source.eligibility, "test");
    assert.equal(source.reviewApproval, undefined);
    assert.ok(cap.read("local", source.localApproval).files["example.test.js"]);
    assert.throws(
      () => cap.read("review", source.localApproval),
      /does not match/,
    );
    assert.equal(cap.read("review").excluded.pending, 1);
    const unsafe = seal(t, {
      "index.html": "<p>App</p>",
      "settings.js": 'const config={password:"example-only"};',
      "api.test.js":
        'test("demo",()=>{const x={apiKey:"example-only",password:"Your password"};});',
    });
    assert.equal(unsafe.m.private.sources.length, 0);
    assert.equal(unsafe.m.excluded.sensitive, 2);
    assert.throws(() => unsafe.read("local"), /withheld/);
  },
);

fsTest(
  "package entry points, re-exports, literal require and dynamic imports are checked",
  (t) => {
    const cap = seal(t, {
      "package.json":
        '{"main":"main.js","scripts":{"start":"node src/server.mjs"}}',
      "importer.ts":
        'export * from "./library"; require("./helpers.cjs"); import("./data.js");',
    });
    assert.equal(cap.m.resources.missing, 5);
    assert.throws(() => cap.read("review"), /Missing/);
  },
);

function tinyPng() {
  function chunk(type, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length);
    b.write(type, 4);
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, b.length - 4)), b.length - 4);
    return b;
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from("00000001000000010802000000", "hex")),
    chunk("IDAT", deflateSync(Buffer.from([0, 44, 55, 66]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
fsTest(
  "an integrity-checked PNG is local and its absence limits review evidence",
  (t) => {
    const png = tinyPng();
    const valid = seal(t, {
      "index.html": '<img src="pic.png">',
      "pic.png": png,
    });
    assert.deepEqual(valid.read("local").images["pic.png"], png);
    const review = valid.read("review");
    assert.equal(review.excluded.images, 1);
    assert.equal(review.images, undefined);
    assert.deepEqual(Object.keys(review.files), ["index.html"]);
    const invalid = seal(t, {
      "index.html": '<img src="pic.png">',
      "pic.png": Buffer.concat([png, Buffer.from("junk")]),
    });
    assert.equal(invalid.m.private.images.length, 0);
    assert.throws(() => invalid.read("review"), /withheld/);
  },
);

const sizing={selector:"body",property:"max-height",value:"17em",important:true};
fsTest("an approved sizing rule changes just the parsed local stylesheet, once",t=>{
  const {work}=fixture(t);
  const html='<head><!-- </head> --><link href="/css/app.css?v=1" rel="stylesheet"></head>';
  const before="/* kept */\r\nbody{margin:0}";
  mkdirSync(join(work,"css"));
  writeFileSync(join(work,"index.html"),html);
  writeFileSync(join(work,"css/app.css"),before);
  const prior=snapshot(work,[],{},true,true);
  let intent;
  const {after,receipt}=applyLayout(work,[],{},prior,sizing,v=>{intent=v});
  const expected=before+"\nbody{max-height:17em!important}\n";
  assert.deepEqual(receipt,intent);
  assert.deepEqual(receipt,["perturbation-stylesheet","perturbation-rule-"+digest("body{max-height:17em!important}"),"perturbation-before-"+digest(before),"perturbation-after-"+digest(expected)]);
  assert.equal(after.project.files["css/app.css"],expected);
  assert.equal(after.project.files["index.html"],html);
  assert.equal(after.previousHash,prior.hash);
  assert.throws(()=>applyLayout(work,[],{},after,sizing,assert.fail),/layout-already-present/);
});
fsTest("inline fallback respects comments, UTF-8 bytes and explicit document head",t=>{
  const {work}=fixture(t);
  const prefix='\ufeff<html><head><title>Café</title><!-- </head> -->';
  writeFileSync(join(work,"index.html"),prefix+"</head></html>");
  const prior=snapshot(work,[],{},true,true);
  const {after}=applyLayout(work,[],{},prior,{...sizing,important:false},()=>{});
  assert.equal(after.project.files["index.html"],prefix+"<style>body{max-height:17em}</style></head></html>");
});
fsTest("no writes for unbound or altered project sources",t=>{
  const {work}=fixture(t);
  const file=join(work,"index.html");
  writeFileSync(file,"<head></head>");
  const prior=snapshot(work,[],{},true,true);
  assert.throws(()=>applyLayout(work,[],{},prior,sizing,()=>{throw Error("intent declined")}),/layout-intent-failed/);
  assert.equal(snapshot(work).hash,prior.hash);
  writeFileSync(join(work,"another.txt"),"changed");
  assert.throws(()=>applyLayout(work,[],{},prior,sizing,assert.fail),/layout-preflight-changed/);
  linkSync(file,join(work,"linked.html"));
  assert.throws(()=>applyLayout(work,[],{},prior,sizing,assert.fail));
});

fsTest("changes between authorization and replacement invalidate the entire transition", t => {
  const { work }=fixture(t);
  const target=join(work,"index.html");
  writeFileSync(target,"<head></head>");
  let prior=snapshot(work,[],{},true,true);
  assert.throws(()=>applyLayout(work,[],{},prior,sizing,()=>writeFileSync(target,"<head><title>Concurrent</title></head>")),/layout-replacement-failed/);
  prior=snapshot(work,[],{},true,true);
  assert.equal(prior.project.files["index.html"],"<head><title>Concurrent</title></head>");
  assert.throws(()=>applyLayout(work,[],{},prior,sizing,()=>writeFileSync(join(work,"extra.txt"),"extra")),/layout-verification-failed/);
});

for(const registered of [false,true])fsTest("capture layout keeps the root .gitignore and registrations "+registered,t=>{
 const {work,request}=fixture(t);
 const staged=registered?stage(request,"claude",work):{};
 const prior="p{padding:0}";
 const files={".gitignore":"node_modules/\n*.db\n","index.html":'<head><link href="/main.css" rel="stylesheet"></head>',"main.css":prior};
 for(const [name,text] of Object.entries(files))writeFileSync(join(work,name),text);
 const before=snapshot(work,[],staged,true,true);
 const {after}=applyLayout(work,[],staged,before,sizing,()=>{});
 assert.equal(after.previousHash,before.hash);
 assert.equal(after.project.files[".gitignore"],files[".gitignore"]);
 assert.equal(after.project.files["main.css"],prior+"\nbody{max-height:17em!important}\n");
 assert.equal(after.registrations.size,registered?1:0);
 writeFileSync(join(work,".other"),"must fail");
 assert.throws(()=>applyLayout(work,[],staged,after,sizing,assert.fail),/layout-preflight-unsafe/);
});
fsTest("refused change keeps a private unbound snapshot which cannot be reviewed",t=>{
 const {work,request}=fixture(t);
 const out=join(request.root,"private");
 mkdirSync(out,{mode:0o700});
 writeFileSync(join(work,"index.html"),'<head><link rel="stylesheet" href="missing.css"></head>');
 const before=snapshot(work,[],{},true,true);
 const clean=saveCheckpoint(out,"stage",before.project);
 assert.throws(()=>applyLayout(work,[],{},before,sizing,assert.fail),/layout-sheet-missing/);
 const saved=join(out,".unbound-stage");
 assert.equal(snapshot(work).hash,before.hash);
 assert.equal(readFileSync(join(saved,"files/index.html"),"utf8"),before.project.files["index.html"]);
 assert(!existsSync(join(saved,"manifest.json")));
 const unbound=join(saved,"unbound.json");
 assert.throws(()=>readProject(unbound,digest(readFileSync(unbound))));
 assert.throws(()=>saveCheckpoint(out,"stage",before.project));
 clean();
 assert(!existsSync(saved));
});

function handbook({catalog="", filter="", trailer="", font="F1", map="", more=[], graphics="", data="BT /F1 14 Tf 10 10 Td (Guide) Tj ET"}={}){
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R "+catalog+" >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << /Font << /"+font+" 5 0 R >> "+graphics+" >> >>",
    "<< "+filter+" /Length "+data.length+" >>\nstream\n"+data+"\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica "+(map?"/ToUnicode 6 0 R":"")+" >>",
    ...(map?["<< /Length "+map.length+" >>\nstream\n"+map+"\nendstream"]:[]),
    ...more
  ];
  let pdf="%PDF-1.4\n";
  const xref=["0000000000 65535 f "];
  for(const [i,obj] of objects.entries()){
    xref.push(String(pdf.length).padStart(10,"0")+" 00000 n ");
    pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  }
  return Buffer.from(pdf+"xref\n0 "+xref.length+"\n"+xref.join("\n")+"\ntrailer\n<< /Size "+xref.length+" /Root 1 0 R "+trailer+" >>\nstartxref\n"+pdf.length+"\n%%EOF\n","latin1");
}
fsTest("PDF quarantine needs an individual local digest and never grants review access",t=>{
  const pdf=handbook();
  const files={"readme.md":"Guide","guide.pdf":pdf};
  const item=seal(t,files);
  const local=item.m.private.pdfs[0].localApproval;
  assert.throws(()=>item.read("local"),/approve each local PDF/);
  assert.throws(()=>item.read("review",local),/does not match/);
  assert.throws(()=>item.read("local",local,local),/duplicate/);
  assert.throws(()=>seal(t,files).read("local",local),/approve each local PDF/);
  assert.deepEqual(item.read("local",local).pdfs["guide.pdf"],pdf);
  const review=item.read("review");
  assert.equal(review.excluded.pdfs,1);
  assert.equal(review.pdfs,undefined);
  assert.deepEqual(Object.keys(review.files),["readme.md"]);
  assert.equal(seal(t,files,false).m.excluded.type,1);
  chmodSync(join(item.dir,"quarantine/guide.pdf"),0o644);
  assert.throws(()=>item.read("local",local),/mode/);
});
fsTest("reject unsafe, overlong, compound or unverified PDF containers",t=>{
  const invalid=[
    ...["/J#61vaScript","/OpenAction 4 0 R","/EmbeddedFiles 4 0 R","/Launch 4 0 R"].map(catalog=>handbook({catalog})),
    ...["/Prev 99","/XRefStm 42","/Encrypt 4 0 R"].map(trailer=>handbook({trailer})),
    handbook({filter:"/Filter [/FlateDecode]"}),
    handbook({filter:"/Filter /FlateDecode",data:deflateSync(Buffer.alloc(4194305)).toString("latin1")}),
    Buffer.concat([handbook(),Buffer.from("x")]),
    Buffer.from(handbook().toString().replace("0000000009","0000000008")),
  ];
  for(const data of invalid){
    const c=seal(t,{"main.js":"1","doc.pdf":data});
    assert.equal(c.m.private.pdfs,undefined);
    assert.equal(c.m.excluded.type,1);
  }
});
fsTest("restore real safe modes, empty directories, exact tree hashes and legacy files",t=>{
  const {request,work}=fixture(t);
  mkdirSync(join(work,"data/empty"),{recursive:true});
  const script=join(work,"start.js");
  writeFileSync(script,"export const size=1;");
  chmodSync(script,0o755);
  for (const dir of ["data","data/empty"])chmodSync(join(work,dir),0o750);
  const s=snapshot(work,[],{},true,true);
  const dir=mkdtempSync(join(request.root,"archive-"));
  const m={...storeSources(dir,s.project),excluded:s.project.excluded};
  const copy=readSources(dir,m,[],"local");
  const dest=mkdtempSync(join(request.root,"copy-"));
  restoreTree(dest,copy.files,m.tree);
  assert.equal(statSync(join(dest,"start.js")).mode&0o7777,0o755);
  assert.equal(statSync(join(dest,"data/empty")).mode&0o7777,0o750);
  assert.equal(snapshot(dest).hash,s.hash);
  assert.ok(readSources(dir,{...m,tree:undefined},[],"local").files["start.js"]);
  m.tree.files[0].mode=0o600;
  assert.throws(()=>readSources(dir,m,[],"local"),/tree/);
  chmodSync(script,0o777);
  const cap=snapshot(work,[],{},true,true).project;
  const second=storeSources(mkdtempSync(join(request.root,"other-")),cap);
  assert.equal(second.tree.files[0].applied,0o755);
  assert.notEqual(second.tree.sha256,second.tree.restoredSha256);
});

fsTest("an opted-in empty exercise can seal a fixed header plus a value reference only for private recovery",t=>{
  for(const field of [
    'authorization: "Bearer " + request.value',
    '"Authorization": `Basic ${process.env.CLIENT}`',
    'Authorization: `Bearer ${access}`',
  ]){
    const files={"entry.mjs":'import "./send.mjs";',"send.mjs":"export const headers = {"+field+"};"};
    assert.equal(seal(t,files).m.excluded.sensitive,1);
    const item=seal(t,files,true,true);
    const held=item.m.private.sources[0];
    assert.equal(held.eligibility,"reference");
    assert.equal(held.reviewApproval,undefined);
    assert.throws(()=>item.read("local"),/approve/);
    const copy=item.read("local",held.localApproval);
    assert.deepEqual({...copy.files},files);
    assert.throws(()=>item.read("review",held.localApproval),/does not match/);
    assert.throws(()=>item.read("review"),/Missing, withheld/);
    const subset=readSources(item.dir,item.m,[],"review",["1"],digest("selected"));
    assert.deepEqual(Object.keys(subset.files),["entry.mjs"]);
    assert.equal(subset.selection.excluded,1);
  }
});
fsTest("a private exercise cannot override a secret, unknown document or literal fallback",t=>{
  for(const [name,text,reason] of [
    ["unsafe.js",'const a={authorization:`Bearer ${a || "unsafe"}`};',"authorization-expression"],
    ["unsafe.js",'const a={authorization:"Bearer " + "unsafe"};',"authorization-expression"],
    ["unsafe.js",'const a={authorization:"Bearer " + v + x};',"authorization-expression"],
    ["unsafe.js",'const a={authorization:"Bearer " + v}; const token="unsafe";',"authorization-expression"],
    ["unsafe.js",'const a={authorization:"Bearer " + v}; const passwd="-----BEGIN PRIVATE KEY-----";',"private-key"],
    ["guide.pdf","not PDF bytes","pdf-header"],
    ["unsupported.pdf",handbook({catalog:"/OpenAction 4 0 R"}),"pdf-restricted-objects"],
    ["xref.pdf",handbook({trailer:"/Prev 99"}),"pdf-cross-reference"],
    ["decode.pdf",handbook({filter:"/Filter /LZWDecode"}),"pdf-unsupported-filter"],
    ["large.pdf",Buffer.alloc(262145),"pdf-size"]
  ]){
    const item=seal(t,{"entry.js":"1",[name]:text},true,true);
    assert.equal(item.m.omitted[0].detail,reason);
    assert.equal(item.m.private.sources.length,0);
    assert.equal(existsSync(join(item.dir,"quarantine",name)),false);
    assert.equal(existsSync(join(item.dir,"files",name)),false);
    assert.throws(()=>item.read("local"),/Incomplete private exercise/);
    assert.throws(()=>item.read("review"),/Incomplete private exercise/);
    if(typeof text==="string")assert.ok(!JSON.stringify(item.m).includes(text));
  }
});
fsTest("a limited review uses sealed ordinary sources plus separately approved labels",t=>{
  const item=seal(t,{"a.js":"1","b.js":"2","migration.test.js":"person@example.org","ui.js":'const ui={password:"Enter your password"};'});
  const label=item.m.private.sources[0].reviewApproval;
  const choose=(ids,sha=digest("Example manifest"),approvals=[])=>readSources(item.dir,item.m,approvals,"review",ids,sha);
  const review=choose(["1","2"],undefined,[label]);
  assert.deepEqual(Object.keys(review.files).sort(),["a.js","b.js","ui.js"]);
  assert.equal(review.excluded.withheldForReview,1);
  const s=review.selection;
  assert.equal(s.included,3);
  assert.equal(s.excluded,1);
  assert.equal(s.sha256,choose(["2","1"],undefined,[label]).selection.sha256);
  for(const other of [choose(["1","2"]),choose(["1"],undefined,[label]),choose(["1","2"],digest("other"),[label])])
    assert.notEqual(s.sha256,other.selection.sha256);
  for(const bad of [[],["0"],["-1"],["01"],["4"],["1","1"]])assert.throws(()=>choose(bad));
  assert.throws(()=>confirmReview(s,undefined,true));
  assert.throws(()=>confirmReview(s,digest("wrong"),true));
  assert.throws(()=>confirmReview(undefined,s.sha256,false));
  assert.doesNotThrow(()=>confirmReview(s,undefined,false));
  assert.doesNotThrow(()=>confirmReview(s,s.sha256,true));
  writeFileSync(join(item.dir,"files","migration.test.js"),"modified");
  assert.throws(()=>choose(["1"]),/Changed/);
});

function holdExample(t,bytes=handbook({catalog:"/Lang (en) /MarkInfo << /Marked true >>"})){
  const {request,work}=fixture(t);
  const vault=mkdtempSync(join(request.root,"archive-"));
  const hold=quarantine(vault,digest("local exercise"));
  writeFileSync(join(work,"example.pdf"),bytes);
  writeFileSync(join(work,"app.js"),"1");
  const pending=[];
  const cap=snapshot(work,[],{},true,true,undefined,true,pending).project;
  hold(1,pending);
  return {vault,cap,hold,pending,bytes,request};
}
fsTest("an inert hold verifies exact bytes, never authorizes an app or a review and needs new consent per record",t=>{
  const {vault,cap,hold,pending,bytes,request}=holdExample(t);
  assert.equal(cap.omitted[0].detail,"pdf-held-locally");
  assert.ok(!cap.local.pdfs);
  hold(2,pending);
  assert.equal(readdirSync(vault).length,1);
  const record=join(vault,readdirSync(vault)[0]);
  const receipt=JSON.parse(readFileSync(join(record,"receipt.json")));
  assert.equal(receipt.sha256,digest(bytes));
  assert.equal(receipt.bytes,bytes.length);
  assert.ok(!JSON.stringify(receipt).includes("example.pdf"));
  assert.equal(checkPdfEntry(record),false);
  assert.throws(()=>checkPdfEntry(record,digest("wrong")));
  assert.equal(checkPdfEntry(record,receipt.confirmation),true);
  assert.throws(()=>checkPdfEntry(record,receipt.confirmation));
  assert.deepEqual(readFileSync(join(record,"payload.bin")),bytes);
  const d=mkdtempSync(join(request.root,"sealed-"));
  const m={...storeSources(d,cap),excluded:cap.excluded};
  assert.ok(!JSON.stringify(m).includes(receipt.sha256));
  for (const mode of ["review","local"])assert.throws(()=>readSources(d,m,[],mode),/Incomplete private exercise/);
  writeFileSync(join(record,"payload.bin"),"changed");
  assert.throws(()=>checkPdfEntry(record));
});
fsTest("a private PDF record rejects aliases, permissive modes and interrupted writes",t=>{
  for(const kind of ["link","mode","incomplete"]){
    const {vault}=holdExample(t);
    const dir=join(vault,readdirSync(vault)[0]);
    const file=join(dir,"payload.bin");
    if(kind==="link")linkSync(file,join(vault,"other.bin"));
    if(kind==="mode")chmodSync(file,0o644);
    if(kind==="incomplete")writeFileSync(join(dir,"confirmed.json"),"");
    assert.throws(()=>checkPdfEntry(dir));
    symlinkSync(dir,join(vault,"other"));
    assert.throws(()=>checkPdfEntry(join(vault,"other")));
  }
});
fsTest("a pending exercise archive never retains blocked content or an unverified container",t=>{
  for(const bytes of [
    handbook({catalog:"/A << /S /URI /URI (file) >>"}),
    handbook({catalog:"/OpenAction 4 0 R"}),
    handbook({catalog:"/J#53 4 0 R"}),
    handbook({catalog:"/EmbeddedFiles 4 0 R"}),
    handbook({trailer:"/Encrypt 4 0 R"}),
    handbook({trailer:"/Prev 99"}),
    handbook({data:"BT (password: sample-only) Tj ET"}),
    handbook({data:"BT <"+Buffer.from("password: sample-only").toString("hex")+"> Tj ET"}),
    handbook({filter:"/Filter /FlateDecode",data:deflateSync(Buffer.from("BT (password: sample-only) Tj ET")).toString("latin1")}),
    handbook({filter:"/Filter /FlateDecode",data:deflateSync(Buffer.alloc(4194305)).toString("latin1")}),
    Buffer.concat([handbook(),Buffer.from("x")]),
    Buffer.from(handbook().toString().replace("0000000009","0000000008")),
  ]){
    const item=holdExample(t,bytes);
    assert.deepEqual(readdirSync(item.vault),[]);
    assert.equal(item.cap.omitted.length,1);
    assert.ok(!item.cap.local.pdfs);
  }
  const ordinary=holdExample(t,handbook());
  assert.deepEqual(readdirSync(ordinary.vault),[]);
  assert.deepEqual(ordinary.cap.local.pdfs["example.pdf"],ordinary.bytes);
});

fsTest("review always checks the complete project including pending UI source imports", t=>{
  const paths={"main.js":"export const start=1;", "dialog.js": "import './format.js'; const ui={password:\"Enter your password\"};"};
  const bad=seal(t,paths,true,true);
  assert.equal(bad.m.private.sources[0].eligibility,"label");
  assert.equal(bad.m.resources.missing,1);
  assert.throws(()=>bad.read("review"),/Missing, withheld/);
  assert.throws(()=>readSources(bad.dir,bad.m,[],"review",["1"],digest("manifest")),/Missing, withheld/);
  const good=seal(t,{...paths,"format.js":"export const format=1;"},true,true);
  const partial=good.read("review");
  assert.equal(partial.excluded.pending,1);
  assert.deepEqual(Object.keys(partial.files).sort(),["format.js","main.js"]);
  good.m.resources.missing=1;
  assert.throws(()=>good.read("review"),/integrity check changed/);
  const linked=seal(t,{...paths,"format.js":"export const format=1;","main.js":"import './dialog.js';"},true,true);
  assert.throws(()=>linked.read("review"),/Missing, withheld/);
  assert.equal(Object.keys(linked.read("review",linked.m.private.sources[0].reviewApproval).files).length,3);
});
fsTest("skill registration preserves the exact document bytes accepted by the document check",t=>{
  for(const agent of ["codex","claude"])for(const bom of ["","\uFEFF"])for(const eol of ["\n","\r\n"])for(const gap of [""," \t"]){
    const {dir,request,work}=fixture(t);
    const text=bom+doc.replace(/^---$/gm,"---"+gap).replaceAll("\n",eol);
    writeFileSync(join(dir,"SKILL.md"),text);
    request.inputs[0].sha256=digest(text);
    const files=stage(request,agent,work);
    const key=Object.keys(files)[0];
    assert.equal(files[key],text);
    assert.equal(digest(readFileSync(join(work,key))),digest(text));
  }
  for(const value of ["\uFEFF\uFEFF"+doc," "+doc,doc.replace("---","----"),doc.replace("---","---\u00a0"),"\uFEFF"+doc.replace("name:", "hooks: []\nname:")]){
    const {dir,request,work}=fixture(t);
    writeFileSync(join(dir,"SKILL.md"),value);
    request.inputs[0].sha256=digest(value);
    assert.throws(()=>stage(request,"codex",work),/invalid-skill/);
  }
});

fsTest("TypeScript importer considers corresponding runtime source extensions only",t=>{
  for (const [parent,target,actual,missing] of [
    ["main.ts","a.js","a.ts",0],["main.tsx","a.jsx","a.tsx",0],
    ["main.cts","a.cjs","a.cts",0],["main.mts","a.mjs","a.mts",0],
    ["main.ts","a.mjs","a.ts",1],["main.js","a.js","a.ts",1],
    ["main.ts","a.js","a.d.ts",1],["main.ts","a.mjs","a.d.mts",1],
    ["main.ts","demo.d.js","demo.d.ts",1],["main.ts","demo.d.js","demo.d.js",0],
    ["main.mts","demo.d.mjs","demo.d.mts",1],["main.mts","demo.d.mjs","demo.d.mjs",0],
    ["main.cts","demo.d.cjs","demo.d.cts",1],["main.cts","demo.d.cjs","demo.d.cjs",0],
  ]){
    const files={[parent]:"import './"+target+"';",[actual]:"export const a=1;"};
    const item=seal(t,files);
    assert.equal(item.m.resources.missing,missing,parent+" -> "+actual);
    if(missing) assert.throws(()=>item.read("review"),/Missing/);
    else assert.deepEqual({...item.read("review").files},files);
  }
});


function archiveDecision(t, bytes) {
  const {cap,vault} = holdExample(t,bytes);
  const detail = cap.omitted[0]?.detail;
  assert.ok(detail);
  assert.equal(readdirSync(vault).length,detail === "pdf-held-locally" ? 1 : 0);
  return detail === "pdf-held-locally" ? null : detail;
}

fsTest("the archive resolves each selected font and decodes literal control escapes before its glyph map",t=>{
  const mapping=(hex)=>"/CIDInit /ProcSet findresource begin\nbegincmap\n<00> <ff>\n1 beginbfchar\n<"+hex+"> <0041>\nendbfchar\nendcmap";
  const check=(font,text,hex,select=font)=>archiveDecision(t,handbook({font,map:mapping(hex),data:"BT /"+select+" 12 Tf ("+text+") Tj ET"}));
  for (const name of ["F1","R7","f-0-0","G2"]) {
    assert.equal(check(name,"A","41"),null);
    assert.equal(check(name,"B","41"),"pdf-glyph-missing");
    assert.ok(check(name,"A","41","F22"));
  }
  for(const [letter,hex] of [["n","0a"],["t","09"],["r","0d"],["b","08"],["f","0c"]]){
    assert.equal(check("F1","\\"+letter,hex),null);
    assert.equal(check("F1","\\"+parseInt(hex,16).toString(8).padStart(3,"0"),hex),null);
    assert.equal(check("F1","\\\\"+letter,hex),"pdf-glyph-missing");
  }
  assert.ok(archiveDecision(t,handbook({graphics:"/ExtGState << /G6 << /Font [5 0 R 11] >> >>"})));
  assert.ok(archiveDecision(t,handbook({map:mapping("41"),data:"BT /F1 12 Tf q /R7 12 Tf (B) Tj Q ET"})));
});
fsTest("only the bounded referenced Chromium stroke state can enter the inert archive",t=>{
  const params="/CA 1 /ca 1 /LC 0 /LJ 0 /LW 1 /ML 4 /SA true /BM /Normal";
  const state=(text,extra={})=>handbook({
    graphics:"/ExtGState << /G6 6 0 R >>",more:["<< "+text+" >>"],data:"/G6 gs BT /F1 14 Tf (Guide) Tj ET",...extra
  });
  const doc=state(params);
  assert.equal(archiveDecision(t,doc),null);
  const {cap,vault}=holdExample(t,doc);
  assert.equal(cap.omitted[0].detail,"pdf-held-locally");
  assert.ok(!cap.local.pdfs);
  assert.equal(readdirSync(vault).length,1);
  assert.equal(archiveDecision(t,state(params.replace("/LC 0","/LC 2").replace("/LJ 0","/LJ 1").replace("/LW 1","/LW .5").replace("/SA true","/SA false"))),null);
  for(const [expected,bad] of [
    ["/CA 1","/CA 2"],["/ca 1","/ca -1"],["/LC 0","/LC 3"],["/LJ 0","/LJ .5"],
    ["/LW 1","/LW -1"],["/LW 1","/LW 1e5"],["/ML 4","/ML 0"],["/SA true","/SA 1"],
    ["/LC","/L#43"],["/LC 0","/LC 0 /LC 2"],["/ML 4","/ML 7 0 R"],
    ["/BM /Normal","/BM /Normal /Font [5 0 R 11]"],["/BM /Normal","/BM /Normal /A 1 0 R"]
  ])assert.ok(archiveDecision(t,state(params.replace(expected,bad))),bad);
  assert.ok(archiveDecision(t,state(params,{graphics:""})));
  assert.ok(archiveDecision(t,state(params,{catalog:"/K 6 0 R"})));
  assert.ok(archiveDecision(t,state(params,{data:"BT /F1 12 Tf (password: sample-only) Tj ET"})));
});

fsTest("an archive binds a marked pair of letters to one mapped ligature and checks both text sequences",t=>{
  const span="/Span<</ActualText (fi)>> BDC <002a> Tj EMC";
  function release(text,ligature="FB01",other="") {
    const map="/CIDInit /ProcSet findresource begin\nbegincmap\n<0000> <ffff>\n1 beginbfchar\n<002a> <"+ligature+">\n"+other+"endbfchar\nendcmap";
    return archiveDecision(t,handbook({map,data:"BT /F1 14 Tf "+text+" ET"}));
  }
  for(const [code,letters] of [["FB00","ff"],["FB01","fi"],["FB02","fl"],["FB05","st"],["FB06","st"]]){
    const token=span.replace("(fi)","("+letters+")");
    assert.equal(release(token,code),null);
    assert.equal(release(token.replace("BDC ","BDC 12.5 -4 Td "),code),null);
  }
  for(const invalid of [
    span.replace("(fi)","(fl)"), span.replace("(fi)","(\\146i)"),
    span.replace("(fi)","<6669>"),span.replace("002a","002b"),span.replace("002a","002a002a"),
    span.replace(" Tj"," TJ"),span.replace("BDC ","BDC 50000 0 Td "),
    span.replace(">>"," /K 1 >>"),span.replace(" EMC","")
  ]) assert.ok(release(invalid),invalid);
  assert.ok(release(span,"FB03"));
  assert.ok(release(span,"0041"));
  const body="<0001000200030004> Tj "+span.replace("(fi)","(st)")+" <0005000600070008> Tj";
  const codepoints=Array.from("x@te.org",(ch,n)=>"<000"+(n+1)+"> <00"+ch.charCodeAt(0).toString(16)+">").join("\n");
  assert.equal(release(body,"FB06",codepoints+"\n"),"pdf-restricted-text");
});
