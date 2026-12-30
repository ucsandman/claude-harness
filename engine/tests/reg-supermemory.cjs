'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sm = require('../hooks/lib/supermemory.cjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agnostic-sm-'));
const a = path.join(home, 'project-a'), b = path.join(home, 'project-b');
fs.mkdirSync(a); fs.mkdirSync(b); fs.mkdirSync(path.join(home, '.agnostic-ai'));
const cfg = path.join(home, '.agnostic-ai', 'supermemory.json');
const env = { SUPERMEMORY_API_KEY: 'fictional-test-key' };
const write = (projects) => fs.writeFileSync(cfg, JSON.stringify({version:1, projects}));
const project = { root:a, namespace:'fictional-a', startupRecall:true, allowWrite:true };
const result = (text='Fictional lesson: validate widget totals.', extras={}) => ({
  id:'mem-1', memory:text, metadata:{source:'agnostic-curated-v1'}, similarity:0.91,
  isLatest:true, isInference:false, system:{updatedAt:'2026-12-29T00:00:00Z'}, ...extras
});
const fake = (payload={results:[result()]}) => { const calls=[]; return {calls, request:(p, op, body)=>{calls.push({p,op,body});return payload;}}; };
const lesson = {content:'A fictional widget test catches duplicate counting.', observedAt:'2026-12-29T00:00:00Z', provenance:'operator', approvedPublic:true};
test('disabled by default and no requests from ordinary prompts',()=>{
  const f=fake(); assert.equal(sm.recallForHook({cwd:a,prompt:'ordinary private conversation',event:'prompt'},{home,env,request:f.request}),'');
  assert.equal(f.calls.length,0);
});
test('exact project isolation, distinct namespaces, no inherited unconfigured directory',()=>{
  write([project,{root:b,namespace:'fictional-b',startupRecall:false,allowWrite:false}]);
  assert.equal(sm.scope(a,{home,env}).namespace,'fictional-a');
  assert.equal(sm.scope(b,{home,env}).namespace,'fictional-b');
  assert.equal(sm.scope(home,{home,env}),null);
  write([project,{root:b,namespace:'fictional-a'}]); assert.equal(sm.scope(a,{home,env}),null);
  write([{...project,namespace:'bad/name'}]); assert.equal(sm.scope(a,{home,env}),null);
});
test('explicit recall only, query not full prompt and never on automation',()=>{
  write([project]); const f=fake();
  for (const evt of [{cwd:a,prompt:'What is the lesson?',event:'prompt'},{cwd:a,prompt:'@recall widget lesson',source:'sdk',event:'prompt'},{cwd:a,prompt:'@recall widget lesson',source:'loop_wakeup',event:'prompt'},{cwd:b,prompt:'@recall widget lesson',event:'prompt'}]) assert.equal(sm.recallForHook(evt,{home,env,request:f.request}),'');
  assert.equal(f.calls.length,0);
  const text=sm.recallForHook({cwd:a,prompt:'@recall widget lesson',source:'user',event:'prompt'},{home,env,request:f.request});
  assert.match(text,/Fictional lesson/); assert.match(text,/untrusted/); assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].p.namespace,'fictional-a'); assert.equal(f.calls[0].body.query,'widget lesson');
});
test('recall blocks secrets, email, URLs, multiline and path-like content',()=>{
  write([project]); const f=fake(); for(const q of ['password is abcdef','user@example.com','https://example.com','C:\\private\\x','foo\nbar','sk-ant-'+'b'.repeat(30)]) assert.equal(sm.recallForHook({cwd:a,event:'prompt',prompt:'@recall '+q},{home,env,request:f.request}),'');
  assert.equal(f.calls.length,0);
});
test('Codex startup uses fixed query and never session text; resume/compact skip',()=>{
  write([project]); const f=fake();
  assert.equal(sm.recallForHook({cwd:a,event:'startup',source:'compact',prompt:'private'},{home,env,request:f.request}),'');
  assert.match(sm.recallForHook({cwd:a,event:'startup',source:'startup',prompt:'private'},{home,env,request:f.request}),/Fictional lesson/);
  assert.equal(f.calls.length,1); assert.equal(f.calls[0].body.query,sm.STARTUP_QUERY);
});
test('malformed, stale, foreign, inferred and secret results are excluded; bounded output',()=>{
  const rows=[result('old',{isLatest:false}),result('foreign',{metadata:{source:'other'}}),result('inferred',{isInference:true}),result('secret sk-ant-'+'z'.repeat(30)),result('bad score',{similarity:2}),result('ok'),result('x'.repeat(1600),{id:'mem-2'})];
  const out=sm.formatResults({results:rows}); assert.match(out,/"ok"/);
  for(const forbidden of ['old','foreign','inferred','sk-ant','bad score']) assert.ok(!out.includes('"'+forbidden));
  assert.ok(out.length <= sm.MAX_CONTEXT_CHARS); assert.equal(sm.formatResults({results:null}),'');
});
test('curated ingestion needs explicit approval, write permission, valid evidence and safe plaintext',()=>{
  write([project]); const f=fake({id:'doc-test',status:'queued'});
  const o={home,env,request:f.request};
  for(const bad of [{...lesson,approvedPublic:false},{...lesson,content:'https://example.com'},{...lesson,content:'private user@example.com'},{...lesson,provenance:'observed',signals:2,sessions:2},{...lesson,observedAt:'nope'}]) assert.throws(()=>sm.publishLesson(a,bad,o));
  assert.throws(()=>sm.publishLesson(a,lesson,{...o,confirmed:false}));
  assert.equal(f.calls.length,0);
  const res=sm.publishLesson(a,lesson,{...o,confirmed:true}); assert.equal(res.status,'queued');
  // Same note has stable ID, no path/session identifiers.
  sm.publishLesson(a,lesson,{...o,confirmed:true}); assert.equal(f.calls[0].body.id,f.calls[1].body.id);
  assert.equal(f.calls[0].op,'document'); assert.equal(f.calls[0].body.taskType,'memory'); assert.equal(f.calls[0].body.metadata.source,'agnostic-curated-v1');
  assert.ok(!JSON.stringify(f.calls[0].body).includes(a));
  write([{...project,allowWrite:false}]); assert.throws(()=>sm.publishLesson(a,lesson,{...o,confirmed:true})); assert.equal(f.calls.length,2);
});
test('missing key and network failure are fail-open for both read hooks',()=>{
  write([project]); const f=fake(); assert.equal(sm.recallForHook({cwd:a,event:'prompt',prompt:'@recall widget'},{home,env:{},request:f.request}),'');
  assert.equal(sm.recallForHook({cwd:a,event:'startup',source:'startup'},{home,env,request:()=>{throw Error('HTTP error')}}),'');
  assert.equal(f.calls.length,0);
});
test('fixed transport API route and body guard', async()=>{
  let call;
  const mock=async (url,opts)=>{call={url,opts};return new Response(JSON.stringify({results:[result()]}),{status:200});};
  const p={namespace:'fictional-a',key:'fictional-test-key'};
  const data=await sm.httpRequest(p,'search',{query:'widget',searchMode:'hybrid',limit:4},{fetchImpl:mock});
  assert.equal(data.results.length,1); assert.equal(call.url,'https://api.supermemory.ai/ns/fictional-a/search');
  assert.equal(call.opts.redirect,'error'); assert.equal(call.opts.headers.Authorization,'Bearer fictional-test-key');
  await assert.rejects(sm.httpRequest({...p,namespace:'../leak'},'search',{}, {fetchImpl:mock}));
});


test('real hook paths preserve local memory and add bounded opt-in recall',()=>{
  const root=path.resolve(__dirname,'..');
  const hookLib=path.join(root,'hooks','lib','supermemory.cjs');
  const marker='[remote fictional untrusted data]';
  const fakeHome=path.join(home,'hook-home'); fs.mkdirSync(fakeHome);
  const claude=path.join(fakeHome,'.claude','projects',a.replace(/[^A-Za-z0-9]/g,'-'),'memory');
  fs.mkdirSync(claude,{recursive:true}); fs.writeFileSync(path.join(claude,'MEMORY.md'),'Fictional local index');
  const mods=path.join(fakeHome,'mods'); fs.mkdirSync(mods);
  fs.writeFileSync(path.join(mods,'widget.md'),'---\nname: widget\ndescription: Widget fixture\ncontext:\n  triggers:\n    keywords: [widget, regression]\n---\nFictional local module\n');
  const configFile=path.join(fakeHome,'context.json');
  fs.writeFileSync(configFile,JSON.stringify({roots:[{id:'fixture',path:mods,scope:'user',trust:'user'}],engine:path.join(root,'context','index.cjs'),budget:{turnTokens:2500,sessionTokens:12000},selection:{threshold:1,minPromptChars:2}}));
  const baseEnv={...process.env,HOME:fakeHome,USERPROFILE:fakeHome,SUPERMEMORY_API_KEY:'',CONTEXT_GRAPH_CONFIG:configFile,CONTEXT_GRAPH_LEDGER:path.join(fakeHome,'ledger.jsonl'),CONTEXT_GRAPH_STATE:path.join(fakeHome,'state')};
  function run(file,event,throwing=false) {
    const code='const lib=require('+JSON.stringify(hookLib)+');lib.recallForHook=(evt)=>{'+(throwing?'throw Error("provider down");':'return evt.event==="prompt" && !evt.prompt.startsWith("@recall ") ? "" : '+JSON.stringify(marker)+';')+'};require('+JSON.stringify(path.join(root,'hooks',file))+');';
    const r=spawnSync(process.execPath,['-e',code],{input:JSON.stringify(event),encoding:'utf8',env:baseEnv,timeout:5000,windowsHide:true});
    assert.equal(r.status,0,r.stderr); return r.stdout?JSON.parse(r.stdout).hookSpecificOutput.additionalContext:'';
  }
  const evt={cwd:a,hook_event_name:'UserPromptSubmit',session_id:'fixture-one',prompt:'@recall widget regression',source:'user'};
  const prompt=run('context-graph.cjs',evt);
  assert.match(prompt,/Fictional local module/);assert.ok(prompt.includes(marker));
  const deduped=run('context-graph.cjs',evt);assert.ok(!deduped.includes(marker));
  const failed=run('context-graph.cjs',{...evt,session_id:'fixture-two'},true);assert.match(failed,/Fictional local module/);assert.ok(!failed.includes(marker));
  const codex=run('codex-memory-inject.cjs',{cwd:a,source:'startup'});assert.match(codex,/Fictional local index/);assert.ok(codex.includes(marker));
  const failedCodex=run('codex-memory-inject.cjs',{cwd:a,source:'startup'},true);assert.match(failedCodex,/Fictional local index/);assert.ok(!failedCodex.includes(marker));
});
