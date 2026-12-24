import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const server = `
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,params}=JSON.parse(line);
 const send=data=>console.log(JSON.stringify({jsonrpc:"2.0",...data}));
 const update=update=>send({method:"session/update",params:{sessionId:"s",update}});
 const say=text=>update({sessionUpdate:"agent_message_chunk",content:{type:"text",text}});
 let result;
 switch(method){
 case "initialize":result={protocolVersion:params.protocolVersion,agentCapabilities:{},agentInfo:{name:"fixture",version:"1"}};break;
 case "session/new":result={sessionId:"s",configOptions:[{id:"model",category:"model",name:"Model",type:"select",currentValue:"fake",options:[{name:"Fake",value:"fake"}]}]};break;
 case "session/prompt":{
 const prompt=params.prompt[0].text;
 if(prompt.startsWith("No tools.")){
 if(prompt.includes("workspace proof")){
 const input=JSON.parse(prompt.split(String.fromCharCode(10)).at(-1));
 if(input.evidence["change-1"]?.includes("private result") && input.evidence["command-1"]?.includes("private command") && !require("fs").existsSync("result.txt"))
 say(JSON.stringify({verdict:"fail",source:"change-1",quote:"private result",criterion:"workspace proof",reason:"The file does not contain a header."}));
 }else if(prompt.includes("unrated"))say(JSON.stringify({verdict:"unknown"}));
 else if(!prompt.includes("Checking")&&prompt.includes("Export writes a header."))say(JSON.stringify({verdict:"pass",source:"answer",criterion:prompt.includes("updated rubric")?"updated rubric":"scope",reason:"The answer describes the header. <script>private</script>",quote:"Export writes a header."}));
 }else{
 if(prompt.includes("private-assertion"))throw Error("Hidden assertion leaked");
 if(prompt.includes("append-on-repeat"))require("fs").appendFileSync("output.txt","x");
 if(prompt.includes("oversize")){
 const fs=require("fs");
 if(fs.existsSync("seen")){for(let i=0;i<520;i++) fs.writeFileSync("item"+i,"x");}
 else fs.writeFileSync("seen","x");
 }
 if(prompt.includes("write evidence")){
 require("fs").writeFileSync("result.txt","private result");
 update({sessionUpdate:"tool_call",toolCallId:"exec",kind:"execute",title:"Test",rawInput:{command:"node --test"},status:"completed",rawOutput:"private command"});
 }
 say("Checking --csv on Linux and Windows for 1.4.");
 update({sessionUpdate:"tool_call",toolCallId:"a",title:"Read",kind:"read",status:"completed"});
 if(!prompt.includes("ambiguous")){
 say("Export writes a "); say("header.");
 if(prompt.includes("correct")){say(" --c");say("sv Linux Windows 1.4")}
 }}
 result={usage:{totalTokens:7,inputTokens:5,outputTokens:2},stopReason:prompt.includes("interrupt")?"cancelled":"end_turn"};break;}
 default:return;
 }
 send({id,result});
})`;
test("synthetic ACP transport isolates prompt, reviewer and saved answer across CLI comparisons", (t) => {
  const cwd = mkdtempSync(resolve(tmpdir(), "basset-cli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = (path: string) => resolve(cwd, path);
  const put = (path: string, s: string) => writeFileSync(file(path), s);
  const read = (path: string) => readFileSync(file(path), "utf8");
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [resolve("src/cli.ts"), ...args], {
      cwd,
      env: { ...process.env, GITHUB_ACTIONS: "false" },
      encoding: "utf8",
    });
  for (const dir of ["skills/a", "evals/a"])
    mkdirSync(file(dir), { recursive: true });
  const adapter = [process.execPath, "-e", server];
  put("commands.json", JSON.stringify({ fake: adapter, judge: adapter }));
  put(
    "evals/a/evals.json",
    JSON.stringify({
      skill_name: "a",
      evals: [
        {
          id: 1,
          prompt: "describe",
          expected_output: "scope",
          checks: {
            contains: ["--csv", "Linux", "Windows", "1.4"],
            excludes: ["Checking"],
          },
        },
      ],
    }),
  );
  function trial(dir: string, body: string, code: number, ...extra: string[]) {
    put("skills/a/SKILL.md", body);
    const result = cli(
      "benchmark",
      "--local",
      "--mode",
      "full",
      "--adapters",
      "commands.json",
      "--agents",
      "fake",
      "--out",
      dir,
      ...extra,
    );
    assert.equal(result.status, code, result.stderr + result.stdout);
    const json = read(dir + "/run.json");
    assert.doesNotMatch(json, /Checking|Export writes|node:readline/);
    return JSON.parse(json).rows[0];
  }
  trial("good", "correct", 0);
  assert.equal(JSON.parse(read("good/run.json")).timeoutSeconds, 120);
  const stalled = [process.execPath, "-e", "setInterval(()=>{},1000)"];
  put("commands.json", JSON.stringify({ fake: stalled, judge: adapter }));
  const timed = trial("deadline", "correct", 2, "--timeout-seconds", "1");
  assert.equal(timed.status, "incomplete");
  assert.deepEqual(timed.timeout, { phase: "task", seconds: 1 });
  assert.match(read("deadline/index.html"), /task timed out after 1s/);
  put("commands.json", JSON.stringify({ fake: adapter, judge: adapter }));
  const retried = trial(
    "retry-deadline",
    "correct",
    0,
    "--timeout-seconds",
    "600",
  );
  assert.equal(retried.timeout, undefined);
  assert.equal(JSON.parse(read("retry-deadline/run.json")).timeoutSeconds, 600);
  put("commands.json", JSON.stringify({ fake: adapter, judge: stalled }));
  const interrupted = cli(
    "benchmark",
    "--local",
    "--mode",
    "full",
    "--adapters",
    "commands.json",
    "--agents",
    "fake,judge",
    "--review",
    "--timeout-seconds",
    "1",
    "--out",
    "interrupted-review",
  );
  assert.equal(interrupted.status, 2, interrupted.stderr);
  const reviewRows = JSON.parse(read("interrupted-review/run.json")).rows;
  assert.deepEqual(
    reviewRows.map((row: { timeout: { phase: string } }) => row.timeout.phase),
    ["review", "task"],
  );
  put("commands.json", JSON.stringify({ fake: adapter, judge: adapter }));
  const single = read("evals/a/evals.json");
  const multi = JSON.parse(single);
  multi.evals[0].repeat = true;
  multi.evals[0].fixtureDir = "seed";
  multi.evals[0].files = ["fixtures/seed/project.md"];
  put("evals/a/evals.json", JSON.stringify(multi));
  assert.equal(cli("validate").status, 2);
  mkdirSync(file("evals/a/fixtures/seed"), { recursive: true });
  put("evals/a/fixtures/seed/project.md", "example");
  const repeatArgs = [
    "benchmark",
    "--mode",
    "full",
    "--adapters",
    "commands.json",
    "--agents",
    "fake,judge",
    "--review",
    "--out",
    "repeat",
  ];
  assert.equal(cli(...repeatArgs, "--dry-run").status, 0);
  assert.equal(JSON.parse(read("repeat/plan.json")).budget.calls, 6);
  assert.equal(cli(...repeatArgs, "--local", "--max-runs", "5").status, 2);
  assert.equal(cli(...repeatArgs, "--local", "--max-runs", "6").status, 0);
  const repeated = JSON.parse(read("repeat/run.json"));
  assert.equal(repeated.measured.calls, 6);
  assert.equal(repeated.rows[0].repeatChanges, 0);
  assert.equal(repeated.measured.tokens, 42);
  const evidence = JSON.parse(
    read("repeat/private/" + repeated.rows[0].answerId + "-evidence.txt"),
  );
  assert.match(evidence.repeat, /Identical on repeat/);
  assert.match(evidence["fixture-1"], /^project.md/);
  trial("large", "oversize correct", 2);
  const large = JSON.parse(read("large/run.json"));
  assert.equal(large.measured.calls, 2);
  assert.equal(large.measured.tokens, 14);
  assert.equal(large.rows[0].status, "incomplete");
  put("skills/a/SKILL.md", "correct");
  put("evals/a/evals.json", single);
  put("gate.json", JSON.stringify({ minPassRate: 100, minCoverage: 100 }));
  assert.equal(cli("gate", "repeat/plan.json", "gate.json").status, 2);
  assert.equal(cli("gate", "repeat/run.json", "gate.json").status, 0);
  const gated = cli(...repeatArgs, "--local", "--gate", "gate.json");
  assert.equal(gated.status, 0, gated.stdout + gated.stderr);
  assert.match(read("repeat/index.html"), /Quality gate · passed/);
  const original = read("good/run.json");
  const bad = trial("bad", "broken", 1, "--baseline", "good/run.json");
  assert.equal(bad.delta.checks, "regression");
  const reusePolicy = {
    minCoverage: 100,
    minPassRate: 0,
    failOnRegression: true,
  };
  put("strict.json", JSON.stringify(reusePolicy));
  const rerun = cli(
    "benchmark",
    "--local",
    "--mode",
    "incremental",
    "--adapters",
    "commands.json",
    "--agents",
    "fake",
    "--out",
    "reused",
    "--baseline",
    "bad/run.json",
    "--gate",
    "strict.json",
  );
  assert.equal(rerun.status, 1);
  const reuse = JSON.parse(read("reused/run.json"));
  assert.equal(reuse.measured.calls, 0);
  assert.equal(reuse.gate.groups[0].regressions, 1);
  assert.equal(cli("gate", "bad/run.json", "gate.json").status, 1);
  assert.deepEqual(bad.check.failed, [
    "contains[0]",
    "contains[1]",
    "contains[2]",
    "contains[3]",
  ]);
  assert.equal(
    read("bad/private/" + bad.answerId + "-answer.txt"),
    "Export writes a header.",
  );
  assert.equal(
    trial("restored", "correct", 0, "--baseline", "bad/run.json").delta.checks,
    "recovery",
  );
  assert.equal(read("good/run.json"), original);
  assert.equal(cli("report", "bad/run.json").status, 0);
  const report = read("report/index.html");
  assert.match(report, /lang="en"/);
  assert.match(report, /vs. baseline/);
  assert.match(report, /regression/);
  assert.equal(trial("unknown", "ambiguous", 2).status, "unknown");
  assert.equal(trial("cut", "interrupt", 2).status, "incomplete");
  assert.equal(existsSync(file("cut/private")), false);
  const rated = trial(
    "graded",
    "broken",
    1,
    "--agents=fake,judge",
    "--review-needed",
  );
  assert.equal(rated.review.pass, true);
  for (const path of ["graded/index.html", "graded/private/reviews.html"])
    assert.ok(read(path).includes('href="https://basset.losoft.dev/reports/"'));
  assert.match(
    read("graded/private/reviews.html"),
    /The answer describes the header. &lt;script&gt;/,
  );
  assert.doesNotMatch(
    read("graded/index.html") + read("graded/run.json"),
    /The answer describes|Export writes|node:readline/,
  );
  assert.equal(rated.review.source, "answer");
  assert.deepEqual(rated.review.criterion, [0, 5]);
  assert.equal(rated.status, "failed");
  put(
    "evals/a/evals.json",
    read("evals/a/evals.json").replace("scope", "unrated"),
  );
  const unrated = trial(
    "unrated",
    "broken",
    1,
    "--agents=fake,judge",
    "--review",
  );
  assert.equal(unrated.review.usage.totalTokens, 7);
  assert.equal(unrated.review.pass, undefined);
  assert.equal(JSON.parse(read("unrated/run.json")).measured.tokens, 28);
  assert.match(read("unrated/index.html"), /28<\/strong>Measured tokens/);
  assert.match(read("unrated/index.html"), /Unrated/);
  put(
    "evals/a/evals.json",
    read("evals/a/evals.json").replace("unrated", "scope"),
  );
  put(
    "evals/a/evals.json",
    read("evals/a/evals.json").replace("scope", "workspace proof"),
  );
  const proof = trial(
    "proof",
    "correct write evidence",
    0,
    "--agents=fake,judge",
    "--review",
  );
  assert.equal(proof.review.pass, false);
  assert.equal(proof.review.source, "change-1");
  assert.equal(proof.status, "passed");
  assert.deepEqual(proof.evidence, { changes: 1, commands: 1, skipped: 0 });
  assert.match(read("proof/private/reviews.html"), /private result/);
  assert.doesNotMatch(
    read("proof/run.json") + read("proof/index.html"),
    /private result|private command|workspace proof|The file does not contain/,
  );
  put(
    "evals/a/evals.json",
    read("evals/a/evals.json").replace("workspace proof", "scope"),
  );
  put("skills/a/SKILL.md", "broken");
  const incremental = (...extra: string[]) =>
    cli(
      "eval",
      "--local",
      "--adapters",
      "commands.json",
      "--agents",
      "fake",
      "--out",
      "cache",
      ...extra,
    );
  const cached = () => JSON.parse(read("cache/run.json"));
  assert.equal(incremental().status, 2);
  assert.match(read("cache/plan.html"), /No incremental baseline/);
  assert.ok(!existsSync(file("cache/run.json")));
  assert.equal(incremental("--mode", "full").status, 1);
  const measured = cached().rows[0].measuredAt;
  assert.equal(incremental().status, 1);
  assert.equal(cached().budget.calls, 0);
  assert.equal(cached().rows[0].measuredAt, measured);
  assert.equal(cached().rows[0].source, "reused");
  assert.equal(incremental("--mode", "retry").status, 1);
  assert.equal(cached().budget.calls, 1);
  put("skills/a/SKILL.md", "correct");
  assert.equal(incremental().status, 0);
  assert.equal(cached().rows[0].source, "stale");
  put("README.md", "new docs");
  assert.equal(incremental().status, 0);
  assert.equal(cached().saved.calls, 1);
  assert.equal(incremental("--repetitions", "2", "--max-runs", "1").status, 0);
  assert.equal(cached().budget.calls, 1);
  assert.equal(incremental().status, 0);
  assert.equal(cached().retained.length, 1);
  assert.equal(incremental("--repetitions", "2").status, 0);
  assert.equal(cached().saved.calls, 2);
  assert.equal(incremental("--cache-key", "model-2").status, 0);
  assert.equal(cached().budget.calls, 1);
  assert.equal(incremental("--agents=fake,judge", "--review").status, 0);
  assert.equal(cached().budget.calls, 4);
  assert.equal(incremental("--agents=fake,judge", "--review").status, 0);
  assert.equal(cached().saved.calls, 4);
  assert.equal(cached().measured.calls, 0);
  assert.equal(cached().measured.tokens, 0);
  assert.equal(cached().saved.tokens, 28);
  assert.match(read("cache/index.html"), /0<\/strong>Measured tokens/);
  assert.equal(cached().budget.calls, 0);
  put(
    "evals/a/evals.json",
    read("evals/a/evals.json").replace("scope", "updated rubric"),
  );
  assert.equal(
    incremental("--agents=fake,judge", "--review", "--max-runs", "2").status,
    0,
  );
  assert.equal(cached().budget.calls, 2);
  assert.equal(cached().budget.reviews, 2);
  assert.equal(cached().measured.tokens, 14);
  assert.equal(cached().measured.reviews, 2);
  assert.equal(cached().saved.tokens, 14);
  assert.equal(cached().saved.calls, 2);
  assert.equal(cached().rows[0].source, "regrade");
  put("cache/private/" + cached().rows[0].answerId + "-evidence.txt", "{}");
  put(
    "evals/a/evals.json",
    read("evals/a/evals.json").replace("updated rubric", "scope"),
  );
  assert.equal(incremental("--agents=fake,judge", "--review").status, 0);
  assert.equal(cached().budget.calls, 3);
  assert.equal(cached().rows[0].source, "stale");
  assert.equal(incremental("--mode", "invalid").status, 2);
  put("commands.json", JSON.stringify({ fake: [...adapter, "changed"] }));
  assert.equal(
    trial("different", "correct", 0, "--baseline", "good/run.json").delta,
    undefined,
  );
  put("commands.json", JSON.stringify({ fake: adapter, judge: adapter }));
  const behavior = (rules: unknown[]) =>
    put(
      "evals/a/evals.json",
      JSON.stringify({
        skill_name: "a",
        evals: [{ id: 1, prompt: "write evidence", assertions: rules }],
      }),
    );
  const rules = [
    { type: "file.exists", path: "result.txt" },
    { type: "file.absent", path: "private-assertion" },
    { type: "command.executed", pattern: "node --test" },
  ];
  behavior([{ type: "repeat.unchanged" }]);
  assert.equal(cli("validate").status, 2);
  const two = JSON.parse(read("evals/a/evals.json"));
  two.evals[0].repeat = true;
  put("evals/a/evals.json", JSON.stringify(two));
  assert.equal(trial("same", "correct", 0).assertions[0].verdict, "pass");
  assert.equal(
    trial("changed", "append-on-repeat", 1).assertions[0].verdict,
    "fail",
  );
  behavior([
    ...rules,
    { type: "skill.visible", name: "a", severity: "critical" },
  ]);
  const missing = trial("missing-access", "correct", 2);
  assert.equal(missing.status, "unknown");
  assert.deepEqual(
    missing.assertions.map((a: { verdict: string }) => a.verdict),
    ["pass", "pass", "pass", "unknown"],
  );
  behavior(rules);
  const x = trial("behavior", "correct", 0);
  assert.deepEqual(
    x.assertions.map((a: { verdict: string }) => a.verdict),
    ["pass", "pass", "pass"],
  );
  assert.doesNotMatch(
    read("behavior/run.json") + read("behavior/index.html"),
    /private-assertion|private command|private result/,
  );
  const args = [
    "benchmark",
    "--agents",
    "fake",
    "--adapters",
    "commands.json",
    "--local",
    "--out",
    "behavior",
  ];
  assert.equal(cli(...args).status, 0);
  assert.equal(JSON.parse(read("behavior/run.json")).measured.calls, 0);
  behavior([...rules, { type: "command.none", severity: "critical" }]);
  assert.equal(cli(...args).status, 1);
  const broken = JSON.parse(read("behavior/run.json"));
  assert.equal(broken.measured.calls, 1);
  assert.deepEqual(broken.rows[0].check.failed, ["assertions[3]"]);
  behavior([{ type: "skill.loaded", name: "a" }]);
  assert.equal(cli(...args).status, 2);
  assert.equal(JSON.parse(read("behavior/run.json")).rows[0].status, "unknown");
  behavior([...rules, { type: "judge", expected: "workspace proof" }]);
  const noReview = cli(...args);
  assert.equal(noReview.status, 2);
  assert.match(noReview.stderr, /requires --review/);
  const judged = cli(
    ...args.map((a) => (a === "fake" ? "fake,judge" : a)),
    "--review",
  );
  assert.equal(judged.status, 1, judged.stderr);
  const graded = JSON.parse(read("behavior/run.json"));
  assert.equal(graded.measured.calls, 4);
  assert.equal(graded.rows[0].assertions.at(-1).verdict, "fail");
  assert.match(read("behavior/index.html"), /Review rejected/);
  put("evals/a/evals.json", single);
  const denied = cli(
    "benchmark",
    "--local",
    "--adapters",
    "commands.json",
    "--agents",
    "fake",
    "--profile",
    "isolated",
    "--use-login",
    "--out",
    "unsupported",
  );
  assert.notEqual(denied.status, 0);
  assert.equal(existsSync(file("unsupported/run.json")), false);
});

test("benchmark isolates a held-out check and invalidates cached runs on check edits", async (t) => {
  const { preflightBehavior } = await import("../src/behavior.ts");
  try {
    preflightBehavior();
  } catch {
    t.skip("Bubblewrap unavailable");
    return;
  }
  const cwd = mkdtempSync(resolve(tmpdir(), "basset-held-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = (path: string) => resolve(cwd, path);
  const put = (path: string, s: string) => writeFileSync(file(path), s);
  mkdirSync(file("skills/a"), { recursive: true });
  mkdirSync(file("evals/a/checks"), { recursive: true });
  put("skills/a/SKILL.md", "correct");
  put(
    "commands.json",
    JSON.stringify({ fake: [process.execPath, "-e", server] }),
  );
  put(
    "evals/a/evals.json",
    JSON.stringify({
      skill_name: "a",
      evals: [
        {
          id: 1,
          prompt: "write evidence",
          behavior: { check: "checks/output.mjs" },
        },
      ],
    }),
  );
  const probe = "checks/output.mjs";
  put(
    "evals/a/" + probe,
    `import assert from "node:assert/strict"; import {readFileSync} from "node:fs"; assert.equal(readFileSync("result.txt","utf8"),"private result"); // private-assertion`,
  );
  const cli = (...extra: string[]) =>
    spawnSync(
      process.execPath,
      [
        resolve("src/cli.ts"),
        "benchmark",
        "--local",
        "--agents",
        "fake",
        "--adapters",
        "commands.json",
        "--out",
        "out",
        ...extra,
      ],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, GITHUB_ACTIONS: "false" },
      },
    );
  const read = (name: string) => readFileSync(file("out/" + name), "utf8");
  assert.equal(cli("--mode", "full", "--dry-run").status, 0);
  assert.match(read("plan.html"), /Independent Node check/);
  assert.equal(cli("--mode", "full").status, 0);
  assert.equal(
    JSON.parse(read("run.json")).rows[0].assertions[0].type,
    "behavior.check",
  );
  assert.doesNotMatch(
    read("run.json") + read("index.html"),
    /private-assertion|private result|output.mjs/,
  );
  assert.equal(cli().status, 0);
  assert.equal(JSON.parse(read("run.json")).measured.calls, 0);
  put(
    "evals/a/" + probe,
    'import assert from "node:assert/strict";assert.fail("private-assertion")',
  );
  assert.equal(cli().status, 1);
  assert.equal(JSON.parse(read("run.json")).measured.calls, 1);
  assert.match(read("index.html"), /Independent assertion failed/);
});
