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
 if(!prompt.includes("Checking")&&prompt.includes("Export writes a header."))say(JSON.stringify({verdict:"pass",quote:"Export writes a header."}));
 }else{
 say("Checking --csv on Linux and Windows for 1.4.");
 update({sessionUpdate:"tool_call",toolCallId:"a",title:"Read",kind:"read",status:"completed"});
 if(!prompt.includes("ambiguous")){
 say("Export writes a "); say("header.");
 if(prompt.includes("correct")){say(" --c");say("sv Linux Windows 1.4")}
 }}
 result={stopReason:prompt.includes("interrupt")?"cancelled":"end_turn"};break;}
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
  const original = read("good/run.json");
  const bad = trial("bad", "broken", 1, "--baseline", "good/run.json");
  assert.equal(bad.delta.checks, "regression");
  assert.deepEqual(bad.check.failed, [
    "contains[0]",
    "contains[1]",
    "contains[2]",
    "contains[3]",
  ]);
  assert.equal(read("bad/private/0-answer.txt"), "Export writes a header.");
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
  assert.equal(existsSync(file("cut/private/0-answer.txt")), false);
  const rated = trial("graded", "broken", 1, "--agents=fake,judge", "--review");
  assert.equal(rated.review.pass, true);
  assert.equal(rated.status, "failed");
  put("commands.json", JSON.stringify({ fake: [...adapter, "changed"] }));
  assert.equal(
    trial("different", "correct", 0, "--baseline", "good/run.json").delta,
    undefined,
  );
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
