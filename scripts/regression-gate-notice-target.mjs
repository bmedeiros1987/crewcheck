import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {build} from 'esbuild';
import {handleCrewCheckPush} from '../server/web-push/api.mjs';
import {gateConsentKey} from '../server/web-push/gateHost.mjs';
import {installationBindingKey} from '../server/web-push/installationRegistry.mjs';
import {outboxKey} from '../server/web-push/outbox.mjs';
const origin='https://fixture.invalid', url=new URL(origin+'/api/platform/notifications/crewcheck-installation');
const now=Date.parse('2032-10-14T12:00:00Z'), ownerId='synthetic_owner_a', installationId='synthetic_installation', email='synthetic@example.invalid';
const sessionId='watch1_'+'a'.repeat(64),authorityEpoch='b'.repeat(64),eventKey='gate-change-v1:'+'a'.repeat(64);
const endpointKey='crewcheck-push-installation:'+'c'.repeat(64);
const occurrence={flight:'LA100',origin:'GRU',destination:'REC',departureDate:'2032-10-14',scheduledDepartureUtc:'2032-10-14T15:00:00.000Z'};
const base={email,ownerId,active:true,installationId};
const binding={ownerId,installationId,consentRevision:2,topicRevision:3,authorityEpoch,active:true};
const envelope={schema:'crewcheck-notice-v1',ownerId,installationId,consentRevision:2,topicRevision:3,authorityEpoch,eventKey,expiresAt:new Date(now+60_000).toISOString(),route:'/app'};
const job={email,ownerId,installationKey:endpointKey,status:'accepted_unconfirmed',envelope,sourceContext:{rosterRevision:'synthetic_roster_1',identity:occurrence,gate:'42'}};
const makeDb=(changes={})=>{
 let transactions=0;
 const consent={...base,topic:'departure-gate-change',sessionId,revision:3,installationRevision:2,authorityEpoch,...changes.consent};
 const states=new Map([[installationBindingKey(ownerId,installationId),{...base,revision:2,endpointKey}], [endpointKey,{...base,revision:2,sealed:'unused'}],[gateConsentKey(ownerId,installationId),consent],[outboxKey(envelope),{...job,...changes.job}]]);
 const conn={beginTransaction:async()=>{transactions++;},commit:async()=>{},rollback:async()=>{},release(){},query:async(sql,params)=>{
  if(sql.includes('crewcheck_platform_profiles'))return [[{public_id:changes.profile||ownerId}]];
  if(sql.includes('crewcheck_platform_accounts'))return [[{must_change_password:0}]];
  if(sql.includes('crewcheck_telegram_state'))return [[...(states.has(params[0])?[{payload:states.get(params[0])}]:[])]];
  assert.match(sql,/^SET TRANSACTION/);return [[]];
 },execute:async(_sql,params)=>params[0]===ownerId&&params[1]===sessionId?[[{owner_id:ownerId,session_id:sessionId,epoch:authorityEpoch,revoked:changes.revoked?1:0,expires_at:now+300_000,version:1}]]:[[]]};
 return {getConnection:async()=>conn,transactions:()=>transactions};
};
const call=async(db=makeDb(),changes={},request={})=>{
 let status,payload;
 const sub=changes.ownerId||ownerId,who={profile:{public_id:sub},email,payload:{sub,email,jti:sessionId,iss:'crewcheck',aud:'crewcheck-web',exp:Math.floor(now/1000)+600,iat:Math.floor(now/1000)-60},db};
 await handleCrewCheckPush({method:'POST',headers:{origin:request.origin||origin}}, {setHeader(){},writeHead(code){status=code;},end(raw){payload=JSON.parse(raw);}},url,{
  identify:async()=>who,configuration:()=>({origin}),gateHostEnabled:()=>changes.enabled??true,
  read:async()=>({action:'gate-target',installationId,eventKey,...request.body}),clock:()=>now,
 });
 return {status,payload};
};
const context={URL,Date};vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL('../client/public/crewcheck-push-offline.js',import.meta.url),'utf8'),context);
let link='';
const notification={close(){},data:{route:'/app',envelope,binding}};
const click=async (when=now,topic=binding)=>context.CrewCheckPushOffline.processClick({notification,store:{binding:async()=>binding,gateBinding:async()=>topic},clients:{matchAll:async()=>[],openWindow:async value=>{link=value;}},origin,now:when});
assert.equal((await click()).opened,true);
assert.equal(link,origin+'/app#cc-gate='+'a'.repeat(64));
assert.equal(link.includes(ownerId)||link.includes(occurrence.flight)||link.includes(installationId),false);
const compiled=await build({stdin:{contents:"export {gateNoticeEventKey,gateNoticeRosterEvent} from './client/src/lib/gateNoticeTarget.ts'; export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster.ts';",resolveDir:new URL('../',import.meta.url).pathname},write:false,bundle:true,platform:'node',format:'esm'});
const lib=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const read=await call(makeDb(),{}, {body:{eventKey:lib.gateNoticeEventKey(new URL(link).hash)}});
assert.equal(read.status,200);assert.deepEqual(read.payload,{ok:true,target:{...occurrence,expiresAt:envelope.expiresAt}});
const roster={month:10,year:2032,base:'GRU',days:[{date:'14/10/2032',type:'VOO',legs:[{flightNumber:'LA100',origin:'GRU',destination:'REC',departureTime:'12:00',arrivalTime:'14:30'}]}]};
const events=lib.buildCanonicalRosterEvents(roster).filter(e=>e.kind==='flight').map(e=>({id:e.id,canonical:e}));
assert.equal(lib.gateNoticeRosterEvent(roster,events,read.payload.target,now)?.id,events[0].id);
assert.equal(lib.gateNoticeRosterEvent(roster,[...events,...events],read.payload.target,now),null);
assert.equal(lib.gateNoticeRosterEvent(roster,events,{...read.payload.target,scheduledDepartureUtc:'2032-10-14T16:00:00.000Z'},now),null);
assert.equal(lib.gateNoticeRosterEvent(roster,events,{...read.payload.target,destination:'BSB'},now),null);
assert.equal(lib.gateNoticeRosterEvent(roster,events,read.payload.target,now+60_000),null);
for(const changes of [{revoked:true},{consent:{active:false}},{consent:{revision:4}},{profile:'new-owner'},{job:{status:'queued'}},{job:{envelope:{...envelope,expiresAt:new Date(now).toISOString()}}},{job:{envelope:{...envelope,authorityEpoch:'d'.repeat(64)}}},{job:{installationKey:'unrelated'}}]) {
 const response=await call(makeDb(changes));assert.equal(response.status,404);assert.equal(response.payload.target,undefined);
}
assert.equal((await call(makeDb(),{ownerId:'different_owner_b'})).status,404);
assert.equal((await call(makeDb(),{}, {origin:'https://other.invalid'})).status,403);
assert.equal((await call(makeDb(),{}, {body:{eventKey:'gate-change-v1:'+'f'.repeat(64)}})).status,404);
const disabled=makeDb();assert.equal((await call(disabled,{enabled:false})).status,503);assert.equal(disabled.transactions(),0);
assert.equal((await click(now,{...binding,active:false})).opened,false);
assert.equal((await click(now+60_000)).opened,true);assert.equal(link,origin+'/app','expired click stays generic');
console.log('PASS PWA worker click → existing authenticated outbox target → exact roster flight; account, consent, expiry and duplicate refusal; simulated transport/storage only.');
