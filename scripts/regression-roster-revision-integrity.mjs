import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import ts from 'typescript';
import test from 'node:test';

const sha = s => createHash('sha256').update(s).digest('hex');
const digest = ({year, month, crewId, days}) => sha(JSON.stringify({year, month, crewId, days}));
const first = {year:2033, month:4, crewId:'QA-UNIT', days:[{date:'04/04/2033', type:'DO', legs:[]}]};
const revised = {...first, days:[{...first.days[0], type:'VC'}]};
const summary = {id:'qa-id', crewId:first.crewId, year:2033, month:4, isActive:true,
  createdAt:'2033-04-01T00:00:00Z', activeAt:'2033-04-03T00:00:00Z', checksum:digest(first), storageProvider:'database'};
const {outputFiles} = await build({stdin:{
  contents:['databaseClient','financialAllowanceCycleSources','rosterStartup'].map(m=>'export * from "./client/src/lib/'+m+'";').join('\n'),
  resolveDir:process.cwd()}, write:false,bundle:true,platform:'node',format:'esm',
  alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')},define:{'import.meta.env':'{}'}});
const memory = new Map();
globalThis.localStorage = {getItem:k=>memory.get(k)??null, setItem:(k,v)=>memory.set(k,String(v)), removeItem:k=>memory.delete(k)};
globalThis.sessionStorage=localStorage;
globalThis.window=Object.assign(new EventTarget(), {location:{origin:'https://example.invalid'}});
const scratch=mkdtempSync(path.join(tmpdir(),'cc-test-'));
const bundle=path.join(scratch,'sources.mjs');
let readers;
try {
  writeFileSync(bundle,outputFiles[0].contents);
  readers=await import(pathToFileURL(bundle).href);
} finally {
  rmSync(scratch,{recursive:true,force:true});
}
const {openActiveRoster, openSavedRoster, openRosterDisplayWindow, readAllowanceCycleRosters, restoreLatestImport, localHistoryKey}=readers;
function fixture({list=summary, detail=list, body=first, fallback=false, change=false, status=200}={}) {
  memory.clear();
  localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'unit-user'}));
  localStorage.setItem('crewcheck_auth_token','synthetic');
  const calls=[];
  globalThis.fetch=async u=>{
    const p=new URL(u,window.location.origin).pathname;
    calls.push(p);
    if(p==='/api/rosters')return Response.json({ok:true,rosters:[list]});
    if(p==='/api/rosters/qa-id'&&fallback)return Response.json({ok:false},{status:404});
    assert.ok(['/api/rosters/active','/api/rosters/qa-id','/api/rosters/open'].includes(p));
    if(change)localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'unit-next'}));
    if(status!==200)return Response.json({ok:false,code:'ACTIVE_ROSTER_BODY_MISMATCH'},{status});
    return Response.json({ok:true,roster:detail,data:{roster:body,compliance:{},gym:[]}});
  };
  return calls;
}
const cycle=()=>readAllowanceCycleRosters(first,['2033-04'],()=>true);
const history=(item=summary)=>openSavedRoster(item.id,item);
const mismatch={code:'ACTIVE_ROSTER_BODY_MISMATCH'};
test('valid current, history, startup and fallback use the same signed body',async()=>{
  fixture();
  assert.deepEqual((await openActiveRoster({requireRemote:true})).roster,first);
  assert.deepEqual((await restoreLatestImport()).roster,first);
  assert.deepEqual(await cycle(),[first]);
  const calls=fixture({fallback:true});
  assert.deepEqual((await history()).roster,first);
  assert.deepEqual(calls,['/api/rosters/qa-id','/api/rosters/open']);
});
test('no fallback to a different body, even if id, month and crew match',async()=>{
  for(const fallback of [false,true]){
    const calls=fixture({body:revised,fallback});
    await assert.rejects(history(),mismatch);
    assert.equal(calls.length,fallback?2:1);
    assert.deepEqual(await cycle(),[]);
  }
  fixture({body:revised});
  await assert.rejects(restoreLatestImport(),mismatch);
  await assert.rejects(openActiveRoster({requireRemote:true}),mismatch);
  const calls=fixture({status:409});
  await assert.rejects(history(),mismatch);
  assert.equal(calls.length,1);
});
test('new revision during read, wrong id, unproved legacy or missing digest stay unresolved',async()=>{
  const next={...summary,checksum:digest(revised)};
  for(const row of [{body:revised, detail:next},{detail:{...summary,id:'other'}},
    {list:{...summary,checksum:'unverified-legacy'}},{list:{...summary,checksum:null}}]){
    fixture(row);
    await assert.rejects(history(row.list),mismatch);
    await assert.rejects(restoreLatestImport(),mismatch);
    assert.deepEqual(await cycle(),[]);
  }
  fixture({list:next,body:revised});
  assert.deepEqual(await cycle(),[revised]);
  fixture({change:true});
  await assert.rejects(history(),{code:'STALE_SESSION'});
});
test('a current server revision beats a stale device copy created after the original import',async()=>{
  const next={...summary,checksum:digest(revised)};
  fixture({list:next,body:revised});
  const local={id:'local-copy',roster:first,checksum:digest(first),createdAt:'2033-04-02T00:00:00Z'};
  localStorage.setItem(localHistoryKey(),JSON.stringify([local]));
  assert.deepEqual(await cycle(),[revised]);
  localStorage.setItem(localHistoryKey(),JSON.stringify([{...local,roster:revised}]));
  await assert.rejects(history({...summary,id:local.id}),mismatch);
  localStorage.removeItem('crewcheck_auth_token');
  assert.deepEqual(await cycle(),[]);
});
test('access denial never becomes a successful cache read and transport failure stays distinct',async()=>{
  const may={...first,month:5,days:[{type:'DO',date:'01/05/2033',legs:[]}]};
  const local={id:'local-cached',roster:first,checksum:digest(first),createdAt:summary.createdAt};
  fixture();
  localStorage.setItem(localHistoryKey(),JSON.stringify([local]));
  globalThis.fetch=async()=>Response.json({ok:false},{status:403});
  await assert.rejects(openActiveRoster(),{status:403});
  await assert.rejects(cycle(),{status:403});
  assert.deepEqual((await openRosterDisplayWindow(may)).days,may.days);
  globalThis.fetch=async()=>Response.json({ok:false},{status:503});
  assert.deepEqual((await openActiveRoster()).roster,first);
  assert.deepEqual(await cycle(),[first]);
  fixture({detail:{...summary,crewId:'QA-OTHER'}});
  localStorage.setItem(localHistoryKey(),JSON.stringify([local]));
  await assert.rejects(openActiveRoster({requireRemote:true}),/ACTIVE_ROSTER_CREW_MISMATCH|ACTIVE_ROSTER_CONFLICT/);
  await assert.rejects(history(),{code:'ROSTER_IDENTITY_MISMATCH'});
});
test('cached copies retaining the server id do not displace the published digest',async()=>{
  const current={...summary,checksum:digest(revised)};
  const may={...first,month:5,days:[{type:'DO',date:'01/05/2033',legs:[]}]};
  for(const localId of ['local-old',summary.id]){
    const local={id:localId,roster:first,checksum:digest(first),createdAt:'2033-04-02T00:00:00Z'};
    fixture({list:current,body:revised});
    localStorage.setItem(localHistoryKey(),JSON.stringify([local]));
    assert.deepEqual(await cycle(),[revised]);
    assert.deepEqual((await openRosterDisplayWindow(may)).days,[...revised.days,...may.days]);
    for(const status of [200,409]){
      fixture({list:current,body:first,status});
      localStorage.setItem(localHistoryKey(),JSON.stringify([local]));
      assert.deepEqual(await cycle(),[]);
      assert.deepEqual((await openRosterDisplayWindow(may)).days,may.days);
    }
  }
});
test('unverified history is not promoted when removing the active selection',async()=>{
  const source=readFileSync('server/platform.mjs','utf8');
  const ast=ts.createSourceFile('server.mjs',source,99,true,ts.ScriptKind.JS);
  const names=['normalizeText','rosterFingerprint','validStoredRoster','handleLegacyDatabase'];
  const code=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(ast)).join('\n');
  for(const valid of [false,true]){
    let promotions=0;
    const owner='fixture@example.invalid';
    const db={async query(sql,params){
      assert.ok(sql.includes('owner_email='));
      assert.ok(params.includes(owner));
      if(sql.startsWith('UPDATE')){
        assert.ok(params.includes(digest(first)));
        promotions++;
      }
      if(sql.startsWith('SELECT active'))return {rows:[{active:true}]};
      if(sql.startsWith('SELECT'))return {rows:[{id:'other',roster:valid?first:revised,fingerprint:digest(first)}]};
      return {rowCount:1};
    }};
    const env={requireMain:async()=>({identity:{email:owner},db}),sendJson:(_,status)=>status,sha256:sha};
    vm.runInNewContext(code,env);
    assert.equal(await env.handleLegacyDatabase({method:'DELETE'},{},new URL('https://example.invalid/api/rosters/qa-id')),200);
    assert.equal(promotions,Number(valid));
  }
});
test('prepared GET handlers validate stored revisions and the legacy alias selects the actual id',async()=>{
  const source=readFileSync('server/platform.mjs','utf8');
  const ast=ts.createSourceFile('server.mjs',source,99,true,ts.ScriptKind.JS);
  const names=['normalizeText','rosterSummary','rosterFingerprint','validStoredRoster','handleLegacyDatabase','handleRosterActive'];
  const code=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(ast)).join('\n');
  const row={id:summary.id,roster:first,active:1,fingerprint:digest(first)};
  const calls=[];
  const db={async query(sql,params){
    assert(sql.includes('owner_email='));
    const id=sql.includes('WHERE id=$1') ? params[0] : 'qa-id';
    assert.equal(params.at(-1),'fixture@example.invalid');
    calls.push(id);
    return {rows:id===row.id?[row]:[]};
  }};
  const env={requireMain:async()=>({identity:{email:'fixture@example.invalid'},db}),sendJson:(_,status,data)=>({status,data}),
    meaningfulComplianceAlerts:()=>[],sha256:sha};
  vm.runInNewContext(code,env);
  for(const route of ['/api/rosters/open?id=qa-id','/api/rosters/qa-id','/api/rosters/active','/api/platform/rosters/active']){
    const get=()=> (route.includes('/platform/')?env.handleRosterActive:env.handleLegacyDatabase)({method:'GET'},{},new URL(route,'https://example.invalid'));
    row.roster=first;
    assert.equal((await get()).status,200);
    assert.equal(calls.at(-1),'qa-id');
    row.roster=revised;
    const invalid=await get();
    assert.equal(invalid.status,409);
    assert.equal(invalid.data.data,undefined);
  }
});
