import { test } from "node:test";
import assert from "node:assert/strict";
import { adapters, reviewer } from "../src/adapters.ts";
import { run } from "../src/agent.ts";
test("extra ACP commands require explicit names and argv arrays", () => {
  for (const bad of [
    { a: "exec" },
    { claude: ["x"] },
    { x: [] },
    { x: [" "] },
    { x: ["ok", 42] },
  ])
    assert.throws(() => adapters(bad));
  assert.equal(adapters().size, 2);
  assert.equal(reviewer("local", ["another", "local"]), "another");
  assert.throws(() => reviewer("local", ["local"]));
});
test("custom stdio adapter exchanges real ACP messages without a shell", async () => {
  const fixture = `
 const lines=require('node:readline').createInterface({input:process.stdin})
 lines.on('line',line=>{
  const {id,method,params}=JSON.parse(line)
  let result
  switch(method){
   case 'initialize': result={protocolVersion:params.protocolVersion,agentInfo:{name:'example',version:'1.0'},agentCapabilities:{},authMethods:[]};break
   case 'session/new':result={sessionId:'demo'};break
   case 'session/prompt':
    console.log(JSON.stringify({jsonrpc:'2.0',method:'session/update',params:{sessionId:'demo',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:process.argv[1]+' '+params.prompt[0].text}}}}))
    result={stopReason:'end_turn'};break
   default:return
  }
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
 })
 `;
  const commands = adapters({
    example: [process.execPath, "-e", fixture, "literal $HOME"],
  });
  const sample = await run("example", "hello", {}, commands.get("example"));
  assert.equal(sample.answer, "literal $HOME hello");
  assert.equal(sample.version, "1.0");
  assert.equal(sample.usage, undefined);
});
test("missing adapter fails cleanly", async () => {
  await assert.rejects(
    run("missing", "hi", {}, ["/missing-basset-test/agent"]),
  );
});

test("Codex negotiates phase metadata without guessing for other ACP agents", async () => {
  const fixture = `
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params}=JSON.parse(line);
  const send=data=>console.log(JSON.stringify({jsonrpc:"2.0",...data}));
  let result;
  if(method==="initialize"){
   global.air=!!params.clientCapabilities?._meta?.jetbrains?.air;
   result={protocolVersion:params.protocolVersion,agentCapabilities:{}};
  }else if(method==="session/new")result={sessionId:"s"};
  else if(method==="session/prompt"){
   for(const [phase,text] of [["commentary","Working"],["final_answer","Done"],["commentary","More progress"]]){
    send({method:"session/update",params:{sessionId:"s",update:{sessionUpdate:"agent_message_chunk",messageId:text,content:{type:"text",text},_meta:global.air?{jetbrains:{air:{phase}}}:{}}}});
   }
   result={stopReason:"end_turn"};
  }else return;
  send({id,result});
 })`;
  const cmd: [string, string, string] = [process.execPath, "-e", fixture];
  assert.equal((await run("codex", "test", {}, cmd)).answer, "Done");
  assert.equal((await run("custom", "test", {}, cmd)).answer, "");
});

test("ACP command evidence is captured before cleanup and excludes skill files", async () => {
  const fixture = `
 const fs=require('node:fs');
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params}=JSON.parse(line);
  const send=data=>console.log(JSON.stringify({jsonrpc:"2.0",...data}));
  const update=value=>send({method:"session/update",params:{sessionId:"s",update:value}});
  let result;
  if(method==="initialize"){
   if(!params.clientCapabilities._meta.terminal_output_delta)process.exit(1)
   result={protocolVersion:params.protocolVersion,agentCapabilities:{}};
  }else if(method==="session/new")result={sessionId:"s"};
  else if(method==="session/prompt"){
   fs.writeFileSync("main.js","changed");
   update({sessionUpdate:"tool_call",toolCallId:"exec",kind:"execute",title:"Test",rawInput:{command:"node --test"},status:"in_progress"});
   update({sessionUpdate:"tool_call_update",toolCallId:"exec",_meta:{terminal_output_delta:{terminal_id:"other",data:"foreign"}}});
   update({sessionUpdate:"tool_call_update",toolCallId:"exec",_meta:{terminal_output_delta:{terminal_id:"exec",data:"test failure"}}});
   update({sessionUpdate:"tool_call_update",toolCallId:"exec",status:"failed",rawOutput:{stdout:"2 tests",stderr:"1 error",exit_code:0},_meta:{terminal_exit:{terminal_id:"exec",exit_code:1}}});
   result={stopReason:"end_turn"};
  }else return;
  send({id,result});
 })`;
  const original = { "main.js": "original" };
  const result = await run(
    "codex",
    "read",
    { ...original, ".agents/skills/a/SKILL.md": "private skill" },
    [process.execPath, "-e", fixture],
    false,
    original,
  );
  assert.equal(result.events[0].output, undefined);
  assert.equal(result.events[0].stderr, undefined);
  assert.match(
    result.workspace!.evidence["command-1"],
    /Stdout:.*2 tests.*Stderr:.*1 error/s,
  );
  assert.deepEqual(result.workspace?.summary, {
    changes: 1,
    commands: 1,
    skipped: 0,
  });
  assert.match(
    result.workspace!.evidence["command-1"],
    /node --test.*failed.*Exit code: 1.*test failure/s,
  );
  assert.match(result.workspace!.evidence["change-1"], /main.js.*changed/s);
  assert.doesNotMatch(
    JSON.stringify(result.workspace),
    /foreign|private skill/,
  );
  const repeat = await run(
    "codex",
    "read",
    original,
    [
      process.execPath,
      "-e",
      fixture
        .replace(
          'fs.writeFileSync("main.js","changed");',
          'if (fs.existsSync("marker")) fs.writeFileSync("main.js","changed"); else fs.writeFileSync("marker","1");',
        )
        .replace(
          "result={stopReason:",
          'update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"Done"}}); result={stopReason:',
        ),
    ],
    false,
    original,
    undefined,
    true,
    [{ type: "file.unchanged", path: "main.js" }],
  );
  assert.equal(repeat.assertions?.[0].reason, "Repeat: Unexpected file state");
  assert.equal(
    JSON.parse(repeat.workspace!.evidence.postconditions)[0].verdict,
    "fail",
  );
});

test("ACP replay separates sessions, rejected permissions, interrupted runs and tool results", async () => {
  const body = "---\nname: prose\n---\nOnly inside the skill";
  const files = { ".claude/skills/prose/SKILL.md": body };
  const fixture = `
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method,params}=JSON.parse(line);
 const send=obj=>console.log(JSON.stringify({jsonrpc:'2.0',...obj}));
 const update=(update,sessionId="s")=>send({method:"session/update",params:{sessionId,update}});
 let result;
 if(method==="initialize")result={protocolVersion:params.protocolVersion,agentCapabilities:{}};
 else if(method==="session/new")result={sessionId:"s"};
 else if(method==="session/prompt"){
 const mode=params.prompt[0].text;
 const call={sessionUpdate:"tool_call",toolCallId:"a",name:"Skill",title:"Load skill",kind:"other",status:"pending"};
 update(call);
 update({sessionUpdate:"tool_call_update",toolCallId:"a",rawInput:{skill:"prose"},title:"Load skill: prose"},mode==="foreign"?"else":"s");
 if(mode==="denied") send({id:900,method:"session/request_permission",params:{sessionId:"s",toolCall:call,options:[{optionId:"allow",name:"Allow",kind:"allow_once"}]}});
 update({sessionUpdate:"tool_call_update",toolCallId:"a",status:"completed",_meta:{is_mcp_tool_call:mode==="mcp"}});
 update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"Done"}});
 result={stopReason:mode==="cancel"?"cancelled":"end_turn"};
 }else return;
 send({id,result});
 })`;
  for (const mode of ["success", "foreign", "denied", "cancel", "mcp"]) {
    const r = await run("claude", mode, files, [
      process.execPath,
      "-e",
      fixture,
    ]);
    assert.equal(
      r.observations?.[0].signal,
      mode === "success" ? "native" : "unknown",
      mode,
    );
    if (mode === "denied") assert.equal(r.denied, 1);
  }
});

test("staged Codex skills use terminal deltas and keep only an unambiguous final answer", async () => {
  const body = "---\nname: prose\n---\nPrivate instructions";
  const files = { ".agents/skills/prose/SKILL.md": body };
  const fixture = `
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,params}=JSON.parse(line);
 const send=obj=>console.log(JSON.stringify({jsonrpc:'2.0',...obj}));
 const update=update=>send({method:"session/update",params:{sessionId:"s",update}});
 const say=text=>update({sessionUpdate:"agent_message_chunk",messageId:text,content:{type:"text",text}});
 let result;
 if(method==="initialize"){
 const meta=params.clientCapabilities._meta;
 if(!meta.terminal_output_delta || meta.jetbrains)process.exit(1);
 result={protocolVersion:params.protocolVersion,agentCapabilities:{}};
 }else if(method==="session/new")result={sessionId:"s"};
 else if(method==="session/prompt"){
 const mode=params.prompt[0].text;
 say("Working");
 update({sessionUpdate:"tool_call",toolCallId:"a",name:"exec_command",title:"Read",kind:"read",status:"pending"});
 const body=${JSON.stringify(body)};
 for(const data of [body.slice(0,8),body.slice(8)])update({sessionUpdate:"tool_call_update",toolCallId:"a",_meta:{terminal_output_delta:{terminal_id:"a",data}}});
 update({sessionUpdate:"tool_call_update",toolCallId:"a",status:"completed",_meta:{terminal_exit:{terminal_id:"a",exit_code:mode==="failed"?1:0}}});
 say("Done");
 if(mode==="ambiguous")say("Another");
 result={stopReason:"end_turn"};
 }else return;
 send({id,result});
 })`;
  for (const mode of ["success", "failed", "ambiguous"]) {
    const r = await run("codex", mode, files, [
      process.execPath,
      "-e",
      fixture,
    ]);
    assert.equal(r.answer, mode === "ambiguous" ? "" : "Done");
    assert.equal(
      r.observations?.[0].signal,
      mode === "failed" ? "unknown" : "content",
    );
    assert.equal(r.events[0].output, undefined);
  }
});
