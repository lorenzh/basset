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
