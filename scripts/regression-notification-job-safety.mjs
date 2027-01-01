import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import { wakeupSelectionReadiness } from '../shared/wakeupChannelSelection.mjs';
import { claimDueNotificationJob, dispatchClaimedJob, safeScheduleJob, safeCancelJob, safeListJobs, phoneScheduleCapability } from '../server/notification-job-safety.mjs';
import {createCycleJobProof,LEAVE_CYCLE,cycleStateKey,cycleJobPrefix} from '../server/notification-cycle-proof.mjs';
import {confirmCycle} from '../server/v139/notificationCycles.mjs';
import {notificationJobProofKey} from '../server/manual-notification-owner-proof.mjs';
import { fixture,input,codeA } from './fixtures/manual-notification-proof.mjs';
globalThis.fetch=()=>assert.fail('Network forbidden');
const date=new Date(input.scheduledEpoch).toISOString();
async function request(f,{body={},cancel=false,user=f.requestIdentity()}={}){
 let reply;
 await (cancel?safeCancelJob:safeScheduleJob)({req:{},res:{},identity:()=>user,readJson:async()=>cancel?body:{scheduledAt:date,jobKey:input.jobKey,message:input.message,...body},dbPool:async()=>f.db,ensureNotificationTable:async()=>{},clock:f.clock,sendJson:(_res,status,payload)=>{reply={status,payload};}});
 return reply;
}
async function ready(f){
 assert.equal((await request(f)).status,200);
 const job=[...f.jobs().values()][0];f.advance(input.scheduledEpoch);
 const claim=await claimDueNotificationJob(f.db,job);assert.ok(claim.locked_at instanceof Date);assert.equal(claim.locked_at.getTime(),input.scheduledEpoch);
 return {job,claim};
}
function dispatch(f,claim,opts={}){
 return dispatchClaimedJob(f.db,claim,{clock:f.clock,deliver:()=>assert.fail('Legacy transport forbidden for manual lane'),findLink:()=>assert.fail('Legacy lookup forbidden'),deliverManual:async({chatId,text,signal})=>{assert.equal(chatId,'42');assert.equal(text,input.message);assert.ok(signal instanceof AbortSignal);return {accepted:true};},...opts});
}
// Actual route, durable claim and real dispatcher run against a synthetic SQL
// adapter. Lost commit/transport never retries, and every stale lease fails closed.
{
 const f=fixture();const first=await request(f);assert.equal(first.status,200);assert.equal(first.payload.status,'pending');
 const job=[...f.jobs().values()][0];assert.ok(f.proof(job.id));assert.equal((await request(f)).status,200);assert.equal(f.jobs().size,1);
 assert.equal((await request(f,{body:{message:'changed'}})).status,409);
 assert.equal((await request(f,{body:{chatId:'43'}})).status,409);
 assert.equal((await request(f,{body:{jobKey:'Operational-Briefing:forged'}})).status,409);
 assert.equal((await request(f,{cancel:true,body:{id:job.id,jobKey:'other'}})).status,409,'id and key must denote same job');
 assert.equal(f.job(job.id).status,'pending');
 assert.equal((await request(f,{cancel:true,body:{id:String(job.id)}})).payload.cancelled,1);
 const replay=await request(f);assert.equal(replay.status,200);assert.equal(replay.payload.status,'cancelled');
}
for(const operation of ['schedule','cancel']){
 const f=fixture();const user=f.requestIdentity();if(operation==='cancel')assert.equal((await request(f)).status,200);
 f.pause(()=>f.recreate());
 assert.equal((await request(f,{user,cancel:operation==='cancel',body:operation==='cancel'?{jobKey:input.jobKey}:{}})).status,401);
 if(operation==='schedule')assert.equal(f.jobs().size,0);else assert.equal([...f.jobs().values()][0].status,'pending');
}
{
 const f=fixture();const user={...f.requestIdentity(),expiresAt:f.clock()+1};f.pause(()=>f.advance(user.expiresAt));
 assert.equal((await request(f,{user})).status,401);assert.equal(f.jobs().size,0,'session expired while waiting for owner lock');
 assert.equal((await request(f,{user:{...f.requestIdentity(),expiresAt:NaN}})).status,401);
}
{
 const f=fixture();const {job,claim}=await ready(f);let sends=0;
 const options={deliverManual:async({chatId,text,signal})=>{assert.equal(chatId,'42');assert.equal(text,input.message);assert.ok(signal instanceof AbortSignal);assert.equal(f.job(job.id).status,'dispatching');sends++;return {accepted:true};}};
 assert.equal((await dispatch(f,{...claim,locked_at:new Date(claim.locked_at.getTime()-1)},options)).status,'skipped');
 assert.equal((await dispatch(f,claim,options)).status,'sent');assert.equal((await dispatch(f,claim,options)).status,'skipped');assert.equal(sends,1);
 assert.equal((await request(f)).status,400,'past request cannot be registered again');
}
for(const phase of ['rebind','recreate','erase','payload','lease','expired','rollback-clock','legacy-no-proof','spoken','combined']){
 const f=fixture();let claim,job;
 if(['legacy-no-proof','spoken','combined'].includes(phase)){
   job=f.addLegacy(phase==='spoken'?{message:'CC_WAKE_V1:forged'}:phase==='combined'?{channel:'telegram+telegram-call'}:{});
   claim=await claimDueNotificationJob(f.db,job);
 }else({claim,job}=await ready(f));
 if(phase==='rebind')f.rebind();if(phase==='recreate')f.recreate();if(phase==='erase')f.erase();if(phase==='payload')f.job(job.id).message='different';
 if(phase==='lease')f.job(job.id).locked_at=new Date(claim.locked_at.getTime()+1);if(phase==='expired')f.advance(input.scheduledEpoch+120001);if(phase==='rollback-clock')f.advance(input.scheduledEpoch-1);
 const outcome=await dispatch(f,claim,{deliverManual:()=>assert.fail('Unproven '+phase)});
 assert.ok(['held','skipped'].includes(outcome.status),phase);
 if(['lease','erase'].includes(phase))assert.equal(outcome.status,'skipped');
 else assert.equal(f.job(job.id).status,'held');
}
for(const phase of ['rebind','erase','recreate','payload','expired','exact-boundary','rollback-clock','claim-commit','finish-commit','transport','provider-rejected']){
 const f=fixture();const {job,claim}=await ready(f);let sends=0;
 if(phase==='claim-commit')f.failCommitAfter(1);else if(phase==='finish-commit')f.failCommitAfter(2);
 else f.afterCommit(()=>{if(phase==='rebind')f.rebind();if(phase==='erase')f.erase();if(phase==='recreate')f.recreate();if(phase==='payload')f.job(job.id).message='changed';if(phase==='expired')f.advance(input.scheduledEpoch+120001);if(phase==='rollback-clock')f.advance(input.scheduledEpoch-1);if(phase==='exact-boundary')f.advance(input.scheduledEpoch+120000);});
 const options={deliverManual:async()=>{sends++;if(phase==='transport')throw Error('Unknown transport');return {accepted:phase!=='provider-rejected'};}};
 if(phase==='claim-commit')await assert.rejects(dispatch(f,claim,options),/COMMIT_UNKNOWN/);
 else{
   const outcome=await dispatch(f,claim,options);
   const expected=phase==='exact-boundary'?'sent':phase==='provider-rejected'?'failed':['transport','finish-commit'].includes(phase)?'uncertain':'skipped';
   assert.equal(outcome.status,expected,phase);
   if('delivered'in outcome)assert.equal(outcome.delivered,null);
 }
 assert.equal(sends,['exact-boundary','provider-rejected','transport','finish-commit'].includes(phase)?1:0,phase);
 assert.equal((await dispatch(f,claim,options)).status,'skipped');
}
{
 const f=fixture();assert.equal((await request(f)).status,200);const j=[...f.jobs().values()][0];
 assert.equal(await claimDueNotificationJob(f.db,j),null,'not due');
 f.advance(input.scheduledEpoch);f.failCommitAfter(1);
 await assert.rejects(claimDueNotificationJob(f.db,j),/COMMIT_UNKNOWN/);
 assert.equal(f.job(j.id).status,'processing');assert.equal(await claimDueNotificationJob(f.db,j),null,'lost claim commit cannot re-acquire pending');
}
for(const channel of ['phone-call','phone','infobip','both','all','telegram+phone-call','telegram-call+phone-call','telegram+telegram-call+phone-call']){
 const f=fixture();const result=await request(f,{body:{channel,phone:'+12025550123',verified:true,ownerId:'current',phoneBinding:{verified:true}}});
 assert.equal(result.status,409,channel);assert.equal(result.payload.code,'phone_binding_unavailable');assert.equal(f.jobs().size,0);
 const other=await request(f,{user:f.requestIdentity('old'),body:{channel}});assert.equal(other.status,401);
 const legacy=f.addLegacy({channel});const claim=await claimDueNotificationJob(f.db,legacy);
 const outcome=await dispatch(f,claim,{deliverManual:()=>assert.fail('Legacy phone')});assert.equal(outcome.status,'cancelled');assert.equal(outcome.reason,'phone_binding_unavailable');
}
{
 const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 const f=fixture(),user=f.requestIdentity();assert.equal((await request(f)).status,200);
 const briefing=f.addLegacy({job_key:'operational-briefing:'+'1'.repeat(64)});
 f.states().set('briefing-event:'+hash(briefing.job_key),{version:1,email:user.email,owner:'A',jobKey:briefing.job_key,chatId:'42',scheduledAt:briefing.scheduled_epoch});
 const held=f.addLegacy({job_key:'free-day:source:'+'2'.repeat(64),status:'held',chat_id:null});
 f.states().set('notification-free-day-source-job:'+hash([user.email,'A',held.job_key]),{email:user.email,ownerId:'A',jobKey:held.job_key,scope:'free-day-source-simulation-v1'});
 f.addLegacy({job_key:'cycle:unproven'});
 const old=f.addLegacy({job_key:'operational-briefing:'+'3'.repeat(64)});
 f.states().set('briefing-event:'+hash(old.job_key),{version:1,email:user.email,owner:'old',jobKey:old.job_key,chatId:'42',scheduledAt:old.scheduled_epoch});
 const get=async(identity)=>{let reply;await safeListJobs({req:{},res:{},identity:()=>identity,dbPool:async()=>f.db,clock:f.clock,sendJson:(_r,status,payload)=>{reply={status,payload};}});return reply;};
 const result=await get(user);assert.equal(result.status,200);assert.deepEqual(new Set(result.payload.jobs.map(j=>j.jobKey)),new Set([input.jobKey,briefing.job_key,held.job_key]));assert(!JSON.stringify(result.payload).includes('ownerGeneration'));assert(!JSON.stringify(result.payload).includes('Legacy synthetic'));
 f.afterCommit(()=>f.recreate());assert.equal((await get(user)).status,401,'erase/recreate after list commit blocks response');
 assert.deepEqual((await get(f.requestIdentity('B'))).payload.jobs,[]);
}
// Cycle has no live producer. A synthetic future proof can exercise the
// same lease and generation cutoff without enabling a schedule; old rows
// without this proof are never re-adopted by a replacement account.
for(const phase of ['valid','legacy','generation','consent','binding','confirm','cancel-past-owner']){
 const f=fixture(),user=f.requestIdentity(),owner={email:user.email,generation:user.id};
 const stateKey=cycleStateKey(user.email,LEAVE_CYCLE);f.states().set(stateKey,{email:user.email,ownerId:user.id,cycle:LEAVE_CYCLE,revision:2,schedulingAllowed:true,submitted:false});
 const job=f.addLegacy({job_key:cycleJobPrefix(LEAVE_CYCLE)+'synthetic',message:'Fixture'});
 if(phase!=='legacy')f.states().set(notificationJobProofKey(job.id),createCycleJobProof(job,owner,{consentRevision:2,linkCode:codeA}));
 const claim=await claimDueNotificationJob(f.db,job);assert.ok(claim);
 if(phase==='generation')f.afterCommit(()=>f.recreate());
 if(phase==='consent')f.afterCommit(()=>f.states().get(stateKey).revision++);
 if(phase==='binding')f.afterCommit(()=>f.rebind());
 if(phase==='confirm'){const result=await confirmCycle(f.db,user.email,user.id,LEAVE_CYCLE);assert.equal(result.cancelled,1);assert.equal((await confirmCycle(f.db,user.email,user.id,LEAVE_CYCLE)).cancelled,0);}
 if(phase==='cancel-past-owner'){f.recreate();const result=await confirmCycle(f.db,user.email,'B',LEAVE_CYCLE);assert.equal(result.cancelled,0);assert.equal(f.job(job.id).status,'processing');}
 let sends=0;const opts={deliverManual:async({chatId,text,signal})=>{assert.equal(chatId,'42');assert.equal(text,'Fixture');assert.ok(signal instanceof AbortSignal);sends++;return {accepted:true};}};
 const outcome=await dispatch(f,claim,opts);
 assert.equal(sends,phase==='valid'?1:0,phase);assert.equal(outcome.status,phase==='valid'?'sent':['legacy','cancel-past-owner'].includes(phase)?'held':'skipped',phase);
 assert.equal((await dispatch(f,claim,opts)).status,'skipped');assert.equal(sends,phase==='valid'?1:0);
}
for(const body of [{channel:'telegram-call'},{channel:'telegram+telegram-call'},{spokenProgram:true},{message:'CC_WAKE_V1:synthetic'},{message:'  CC_WAKE_V1:synthetic'}]){
 const f=fixture(),result=await request(f,{body});assert.ok([400,409].includes(result.status));assert.equal(f.jobs().size,0);
}
assert.equal(phoneScheduleCapability().available,false);
const decision=wakeupSelectionReadiness(['phone-call'],{phoneCall:phoneScheduleCapability()});assert.equal(decision.ready,false);assert.match(decision.reason,/falta vínculo de telefone verificado no servidor/);
assert.equal(wakeupSelectionReadiness(['phone-call'],{phoneCall:{available:true}}).ready,false);
// Exercise the actual runtime adapter instead of only an injected fake.
const runtime=fs.readFileSync('server/telegram-fast-ack.mjs','utf8');
const source=runtime.match(/async function deliverManualJob\(\{chatId,text,signal\}\) \{[\s\S]*?\n\}/)?.[0];assert.ok(source);
let sent=0;
const signal=AbortSignal.timeout(2000),wrapper=new Function('sendTelegram',`return (${source});`)(async(chatId,text,opts)=>{assert.equal(chatId,'42');assert.equal(text,'fixture');assert.equal(opts.signal,signal);sent++;return {ok:false};});
assert.deepEqual(await wrapper({chatId:'42',text:'fixture',signal}),{accepted:null});assert.equal(sent,1);
const aborted=new AbortController();aborted.abort();assert.deepEqual(await wrapper({chatId:'42',text:'fixture',signal:aborted.signal}),{accepted:null});assert.equal(sent,1);
assert.match(runtime,/claimDueNotificationJob\(db,job\)[\s\S]*?dispatchClaimedJob\(db, claimed, \{ deliver: deliverJob, deliverManual:deliverManualJob/);
const {sendTelegram}=await import('../server/v139/delivery.mjs');
const oldToken=process.env.TELEGRAM_BOT_TOKEN;
process.env.TELEGRAM_BOT_TOKEN='synthetic-telegram-token';
try{
 globalThis.fetch=async(url,opts)=>{assert.match(url,/api\.telegram\.org\/botsynthetic-telegram-token\/sendMessage$/);assert.equal(opts.signal,signal);assert.deepEqual(JSON.parse(opts.body),{chat_id:'42',text:'fixture',disable_web_page_preview:true});return new Response(JSON.stringify({ok:true}));};
 assert.equal((await sendTelegram('42','fixture',{signal})).ok,true);
}finally{if(oldToken===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=oldToken;globalThis.fetch=()=>assert.fail('Network forbidden');}
console.log('PASS actual schedule/cancel route, durable scheduler claim, owner/binding/expiry/lease fences, explicit unsupported channels, ambiguous commits and manual bounded transport; externalCalls=0.');
