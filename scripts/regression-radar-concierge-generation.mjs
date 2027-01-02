import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRadarConciergeFence} from '../server/radar-concierge-fence.mjs';
import * as policy from '../shared/gate-query-day.mjs';
import {prepareConciergeCanonicalBridge} from './p1-concierge-journey/bridge.mjs';
prepareConciergeCanonicalBridge();
const {buildCanonicalRosterEvents}=await import('../server/concierge/generated/canonicalRoster.mjs');
const email='synthetic-owner@example.invalid';
const old='synthetic-generation-A', replacement='synthetic-generation-B';
const claims={email,sub:old,iss:'crewcheck',aud:'crewcheck-web',role:'user',exp:4102444800};
const roster={crewId:'SYNTHETIC',year:2032,month:10,base:'BSB',days:[{date:'14/10/2032',type:'VOO',dutyReport:'08:00',dutyDebrief:'11:30',legs:[{flightNumber:'LA3981',origin:'BSB',destination:'GRU',departureTime:'09:00',arrivalTime:'11:00',workType:'OP'}]}]};
const identity={flight:'LA3981',origin:'BSB',destination:'GRU',departureDate:'2032-10-14',scheduledDepartureUtc:'2032-10-14T12:00:00Z'};
const now=Date.parse(identity.scheduledDepartureUtc), newSnapshot=gen=>({key:email,email,ownerGeneration:gen,roster:structuredClone(roster),updatedAt:'2032-10-14T10:00:00Z'});
const source=fs.readFileSync('server.mjs','utf8'),ast=ts.createSourceFile('server.mjs',source,99,true,ts.ScriptKind.JS);
const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='handleRadar');assert(fn);
let generation, snapshot, network, writes, locks, rollbacks, reads, localReads, mode, changed, askBody, authenticated=true;
function replace(){generation=replacement;snapshot=newSnapshot(replacement);changed=true;}
const connection={
 async beginTransaction(){locks++;},
 async query(sql,args){
  if(sql.includes('profiles')&&sql.includes('FOR UPDATE')){assert.deepEqual(args,[email]);if(mode==='before-write-lock')replace();return [[{email,public_id:generation}]];}
  if(sql.startsWith('SELECT payload')&&sql.includes('FOR UPDATE')){assert.deepEqual(args,['snapshot:'+email]);return [snapshot ? [{payload:structuredClone(snapshot)}] : []];}
  if(sql.startsWith('UPDATE crewcheck_telegram_state')){assert.equal(generation,old,'write belongs to locked generation');assert.equal(args[1],'snapshot:'+email);snapshot=JSON.parse(args[0]);writes++;return [{affectedRows:1}];}
  if(sql.startsWith('INSERT INTO crewcheck_telegram_state')){assert.equal(generation,old);assert.equal(args[0],'snapshot:'+email);assert.equal(snapshot,null);snapshot=JSON.parse(args[1]);writes++;return [{affectedRows:1}];}
  if(sql.startsWith('DELETE FROM crewcheck_telegram_state')){assert.equal(generation,old);assert.equal(args[0],'snapshot:'+email);snapshot=null;writes++;return [{affectedRows:1}];}
  throw Error('Unexpected transaction SQL: '+sql);
 }, async commit(){},async rollback(){rollbacks++;},release(){}
};
const db={async query(sql,args){
 if(sql.includes('LEFT JOIN')){
  if(args[0]==='link-email:'+email){assert.deepEqual(args,[args[0],email,old]);return [generation===old?[{email,public_id:generation,payload:{email,chatId:'synthetic-chat',ownerGeneration:generation}}]:[]];}
  reads++;assert.deepEqual(args,['snapshot:'+email,email,old]);
  // The joined query yields an old consistent SQL snapshot; replacement before
  // its promise reaches the caller must still be rejected by re-admission.
  const rows=generation===old?[{email,public_id:generation,payload:structuredClone(snapshot)}]:[];
  if(mode==='during-joined-read'&&!changed)replace();
  return [rows];
 }
 assert(sql.includes('BINARY public_id=BINARY ?'),sql);assert.deepEqual(args,[email,old]);return [generation===old?[{email,public_id:generation}]:[]];
},async getConnection(){return connection;}};
const scope=vm.createContext({...policy,Date:class extends Date{static now(){return now;}},gateQueryDay:i=>policy.gateQueryDay(i,now),buildCanonicalRosterEvents,
 buildFlightContext:raw=>({raw}),telegramRequestUser:()=>({email,authenticated,accessKeyHash:'synthetic-only'}),telegramAppRequestAllowed:()=>true,conciergeSafeKey:x=>String(x||'').toLowerCase(),conciergeAccessMatches:()=>true,
 createRadarConciergeFence:(req,expected)=>createRadarConciergeFence(req,expected,{db:async()=>db,verify:()=>claims,token:()=> 'synthetic'}),
 conciergeLoadSnapshot:async()=>{localReads++;throw Error('authenticated Radar must never read disk cache');},conciergeSaveSnapshotAsync:async()=>{throw Error('authenticated Radar must never use unlocked snapshot writer');},loadOwnedPlatformRoster:async()=>null,
 conciergeApplyRadar:(s,info,r)=>{info.leg.radarGate=r.gate;},defaultCiriumRadarOptions:()=>undefined,ciriumRadarInjectionEnabled:()=>false,
 runRadarRace:async ctx=>{if(mode==='before-transport')replace();if(!await ctx.radarBeforeTransport())return {querySuppressed:true,ok:false,queryReason:'source-authority-changed'};network++;if(mode==='during-provider')replace();return {ok:true,gate:'46',...identity};},
 sendJson:(_res,status,body)=>({status,...body})});
vm.runInContext(fn.getText(ast),scope);
const url=new URL('https://synthetic.invalid/api/radar-flight?'+new URLSearchParams(identity));
const cases=[];
for(const phase of ['valid','before-admission','during-joined-read','before-transport','during-provider','before-write-lock','cache-survived-erasure','stale-generation-record','untagged-record','access-key-only']){
 generation=old;snapshot=newSnapshot(old);network=0;writes=0;locks=0;rollbacks=0;reads=0;localReads=0;mode=phase;changed=false;
 authenticated=phase!=='access-key-only';
 if(phase==='untagged-record')delete snapshot.ownerGeneration;
 if(phase==='before-admission')replace();
 if(phase==='cache-survived-erasure')snapshot=null;
 if(phase==='stale-generation-record')snapshot=newSnapshot(replacement);
 const reply=await scope.handleRadar({}, {},url);
 const valid=phase==='valid';
 assert.equal(reply.ok,valid,phase);assert.equal(reply.exportedToConcierge,valid,phase);
 assert.equal(writes,valid?1:0,phase+' zero snapshot changes');assert.equal(network,['valid','during-provider','before-write-lock'].includes(phase)?1:0,phase+' zero transport before invalid admission');
 assert.equal(localReads,0,phase);if(!valid)assert.equal(Boolean(reply.gate),false,phase+' never returns gate from replaced account');
 if(phase==='before-write-lock'){assert.equal(locks,1);assert.equal(rollbacks,1);assert.equal(snapshot.ownerGeneration,replacement);}
 cases.push({phase,ok:reply.ok,network,writes,locks,rollbacks,reads,localReads});
}
authenticated=true;
console.log('PASS actual handler and durable generation fence:',JSON.stringify(cases));

// Actual authenticated /ask handler, durable snapshot wrapper and Radar reply
// (materialized personality/router is deliberately replaced by an offline
// dispatcher in this security fixture; separate app-route suites cover it).
const names=['handleTelegramConciergeAsk','conciergeRadarReply','conciergeLoadSnapshot','conciergeSnapshotForProfile','conciergeSaveSnapshotAsync','conciergeSafeKey','conciergeMinimizeRoster'];
for(const name of names){const f=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert(f,name);vm.runInContext(f.getText(ast),scope);}
Object.assign(scope,{
 readJsonBody:async()=>askBody,telegramLinkedRecordForEmail:async()=>{localReads++;throw Error('linked disk cache forbidden');},
 telegramRostersRead:()=>{localReads++;throw Error('snapshot disk cache forbidden');},conciergeSaveSnapshot:()=>{throw Error('unlocked writer forbidden');},conciergeDbGet:()=>{throw Error('unjoined read forbidden');},conciergeDbPut:()=>{throw Error('unlocked write forbidden');},restrictConciergeSnapshotWrite:()=>null,
 conciergeExtractFlight:()=>identity.flight,conciergeNextProgram:r=>({day:r.days[0],legs:r.days[0].legs}),conciergeFindFlight:r=>({record:{day:r.days[0],legs:r.days[0].legs},leg:r.days[0].legs[0]}),
 parseManualFlightQuery:()=>null,matchManualFlightQuery:()=>true,verifiedRadarFields:r=>({gate:r.gate,status:'No horário',gaps:{}}),radarEvidenceGapLabel:x=>x,
 buildTelegramConciergeReply:async(text,profile,s)=>{const out=text==='/radar'?await scope.conciergeRadarReply(text,profile,s):'preferência sintética';if(mode==='after-reply'&&!changed)replace();return out;},
 normalizeConciergeLocationV14335:x=>x,WEATHER_AIRPORT_POINTS:{},conciergePreferencesV14336:s=>s?.preferences||{},conciergeVoiceOptionsV14336:()=>[],normalizeConciergePreferencesV14336:x=>x,conciergePreferenceSummaryV14336:()=> 'preferências',process:{env:{}},
});
const askCases=[];
for(const phase of ['valid','before-admission','during-joined-read','before-transport','during-provider','before-write-lock','after-reply','location-new','location-during-lock','stale-generation-record','untagged-record','untagged-location','access-key-only']){
 generation=old;snapshot=newSnapshot(old);network=0;writes=0;locks=0;rollbacks=0;reads=0;localReads=0;mode=phase;changed=false;askBody={text:'/radar'};
 if(phase==='before-admission')replace();
 if(phase==='stale-generation-record')snapshot=newSnapshot(replacement);
 authenticated=phase!=='access-key-only';
 if(phase==='untagged-record'||phase==='untagged-location')delete snapshot.ownerGeneration;
 if(phase==='untagged-location')askBody={text:'/preferencias',location:{latitude:-15,longitude:-47}};
 if(phase.startsWith('location-')){snapshot=null;askBody={text:'/preferencias',location:{latitude:-15,longitude:-47}};if(phase==='location-during-lock')mode='before-write-lock';}
 const reply=await scope.handleTelegramConciergeAsk({method:'POST'},{});
 const success=['valid','location-new','stale-generation-record','untagged-record'].includes(phase);
 assert.equal(reply.ok,success,phase);
 assert.equal(network,['valid','during-provider','before-write-lock','after-reply'].includes(phase)?1:0,phase+' provider admissions');
 assert.equal(writes,['valid','after-reply','location-new'].includes(phase)?1:0,phase+' authorized writes');
 assert.equal(localReads,0,phase+' never touches cached old account');
 if(phase==='valid')assert.match(reply.reply,/Portão: 46/);
 else assert.doesNotMatch(JSON.stringify(reply),/Portão: 46|synthetic-chat/);
 if(phase==='location-new'){assert.equal(snapshot.ownerGeneration,old);assert.equal(snapshot.roster,null);assert.equal(snapshot.preferences.location.latitude,-15);}
 if(phase==='before-write-lock'||phase==='location-during-lock')assert.equal(rollbacks,1);
 if(['stale-generation-record','untagged-record'].includes(phase))assert.equal(reply.hasRoster,false);
 if(phase==='untagged-location')assert.equal(snapshot.ownerGeneration,undefined);
 askCases.push({phase,ok:reply.ok,network,writes,locks,rollbacks,reads,localReads});
}
console.log('PASS actual authenticated Concierge ask, Radar reply and durable preferences:',JSON.stringify(askCases));

// Real authenticated roster-sync handler: never sync via email/access-key or
// disk; write/delete must reacquire the generation lock as a unit.
for(const name of ['handleTelegramRosterSync','conciergeRosterDiagnostics']){
 const f=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert(f,name);vm.runInContext(f.getText(ast),scope);
}
scope.DEFAULT_CONCIERGE_NAME='Synthetic';
const syncCases=[];
for(const [phase,method,success,expectedWrites] of [
 ['sync-valid','POST',true,1],['sync-create','POST',true,1],['sync-untagged','POST',false,0],
 ['sync-before-lock','POST',false,0],['sync-access-key','POST',false,0],['sync-delete','DELETE',true,1],
 ['sync-delete-stale','DELETE',false,0],['sync-read-stale','GET',false,0],['sync-read-untagged','GET',false,0],
 ['sync-delete-untagged','DELETE',false,0]]) {
 generation=old;snapshot=newSnapshot(old);network=0;writes=0;locks=0;rollbacks=0;reads=0;localReads=0;mode=phase;changed=false;authenticated=phase!=='sync-access-key';
 askBody={roster:structuredClone(roster),source:'synthetic'};
 if(phase==='sync-create')snapshot=null;
 if(phase.includes('untagged'))delete snapshot.ownerGeneration;
 if(phase==='sync-before-lock'||phase==='sync-delete-stale')mode='before-write-lock';
 if(phase==='sync-read-stale')mode='during-joined-read';
 const response=await scope.handleTelegramRosterSync({method},{},new URL('https://fixture.invalid/api/telegram/roster-sync'));
 assert.equal(response.ok,success,phase);assert.equal(writes,expectedWrites,phase);assert.equal(localReads,0,phase);
 if(method==='POST'&&success){assert.equal(response.persistence,'confirmed');assert.equal(snapshot.ownerGeneration,old);assert.equal(snapshot.chatId,'');}
 if(phase.includes('untagged'))assert.equal(snapshot.ownerGeneration,undefined,phase+' no adoption');
 if(['sync-before-lock','sync-delete-stale','sync-read-stale'].includes(phase))assert.equal(snapshot.ownerGeneration,replacement);
 syncCases.push({phase,status:response.status,writes,localReads});
}
console.log('PASS real roster-sync generation barriers:',JSON.stringify(syncCases));
