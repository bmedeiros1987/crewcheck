import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runTelegramBriefingCycle, changeTelegramBriefingConsent, handleTelegramBriefingConsent, repairTelegramBriefingBinding } from '../../server/concierge/telegram-briefing.mjs';
import { dispatchClaimedJob, safeScheduleJob } from '../../server/notification-job-safety.mjs';
const NOW = Date.parse('2099-10-06T06:00:00Z');
const EMAIL = 'synthetic@example.invalid', OWNER = 'CC-SYNTHETIC-A', CHAT = '123456789';
const copy = x => structuredClone(x);
function fixture() {
 let clock = NOW, nextId = 1;
 const records = new Map(), jobs = [], sent = [];
 const link = {email:EMAIL,ownerGeneration:OWNER,chatId:CHAT,code:'cc_synthetic_only_12345',linkedAt: '2099-10-01T00:00:00Z' };
 records.set('link-email:'+EMAIL,copy(link));records.set('link-chat:'+CHAT,copy(link));records.set('link-code:'+link.code,copy(link));
 const roster = { year:2099, month:10, base:'GRU',rank:'CCM',rawText:'',days:[{date:'06/10/2099',dayNumber:6,month:10,year:2099,dayOfWeek:'',type:'VOO',pairingCode:'TEST123',dutyReport:'05:30',dutyDebrief:'10:00',isNextDay:false,continuityInferred:false,base:'GRU',rawText:'',legs:[{id:'synthetic-leg',flightNumber:'LA1234',origin:'GRU',destination:'BSB',departureTime:'06:30',arrivalTime:'08:30',workType:'OP'}]}] };
 const source = {account_email:EMAIL,account_public_id:OWNER,id:'synthetic-roster',owner_email:EMAIL,roster_key:'2099-10',roster,fingerprint:'a'.repeat(64),active:1,revision_seconds:(NOW-60000)/1000};
 let owner=OWNER,commitHook=null,finalWriteFails=false,commitFault=false;
 async function query(sql,args=[]) {
  if(sql.startsWith('SELECT p.public_id,a.must_change_password'))return [[{public_id:owner,must_change_password:0}]];
  if(sql.startsWith('SELECT public_id'))return [[{public_id:owner}]];
  if(sql.startsWith('SELECT id FROM crewcheck_platform_rosters'))return [[{id:source.id}]];
  if(sql.startsWith('SELECT p.email AS account_email'))return [[copy(source)]];
  if(sql.startsWith('SELECT s.state_key,s.payload FROM crewcheck_telegram_state s JOIN'))return [[...records].filter(([key,value])=>key.startsWith('briefing-consent:')&&value.enabled&&value.owner===owner).map(([state_key,payload])=>({state_key,payload:copy(payload)}))];
  if(sql.startsWith('SELECT payload FROM crewcheck_telegram_state WHERE state_key='))return [records.has(args[0])?[{payload:copy(records.get(args[0]))}]:[]];
  if(sql.startsWith("SELECT state_key FROM crewcheck_telegram_state WHERE state_key LIKE 'link-email:%'"))return [[...records].filter(([key,value])=>key.startsWith('link-email:')&&key!==args[0]&&String(value.chatId)===args[1]).slice(0,1).map(([state_key])=>({state_key}))];
  if(sql.startsWith('UPDATE crewcheck_telegram_state SET updated_at='))return [{affectedRows:1}];
  if(sql.startsWith('INSERT INTO crewcheck_telegram_state')){records.set(args[0],JSON.parse(args[1]));return [{affectedRows:1}];}
  if(sql.startsWith('SELECT id,job_key,status FROM crewcheck_notification_jobs'))return [jobs.filter(j=>j.email===args[0]&&j.job_key.startsWith(args[2])&&['pending','processing','dispatching'].includes(j.status)).map(copy)];
  if(sql.startsWith('SELECT id,status FROM crewcheck_notification_jobs'))return [jobs.filter(j=>j.email===args[0]&&j.job_key===args[1]).map(copy)];
  if(sql.startsWith('INSERT INTO crewcheck_notification_jobs')){if(!jobs.some(j=>j.email===args[0]&&j.job_key===args[1]))jobs.push({id:nextId++,email:args[0],job_key:args[1],scheduled_epoch:args[2],channel:'telegram',chat_id:args[3],message:args[4],status:'pending',locked_at:null});return [{affectedRows:1}];}
  if(sql.startsWith('SELECT *,'))return [jobs.filter(j=>j.id===args[0]&&j.status===(sql.includes("status='dispatching'")?'dispatching':'processing')&&(args.length===1||j.locked_at===args[1])).map(copy)];
  if(sql.startsWith("SELECT id FROM crewcheck_notification_jobs"))return [jobs.filter(j=>j.email===args[0]&&j.status==='dispatching').map(copy)];
  if(sql.startsWith('UPDATE crewcheck_notification_jobs SET scheduled_at=')){const j=jobs.find(j=>j.id===args[3]&&j.status==='pending');if(j)Object.assign(j,{scheduled_epoch:args[0],chat_id:args[1],message:args[2]});return [{affectedRows:j?1:0}];}
  if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status='cancelled'")){
   let affected=0;for(const j of jobs){const matches=sql.includes('id=? AND email=? AND job_key=?')?j.id===args[0]&&j.email===args[1]&&j.job_key===args[2]&&['pending','processing'].includes(j.status):sql.includes('LEFT(job_key')?j.email===args[0]&&['pending','processing'].includes(j.status):j.id===args[0]&&j.status==='processing'&&j.locked_at===args[1];if(matches){j.status='cancelled';affected++;}}return [{affectedRows:affected}];
  }
  if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status='dispatching'")){const j=jobs.find(j=>j.id===args[0]&&j.status==='processing'&&j.locked_at===args[1]);if(j)j.status='dispatching';return [{affectedRows:j?1:0}];}
  if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status='expired'")){const j=jobs.find(j=>j.id===args[0]&&j.status==='dispatching');if(j)j.status='expired';return [{affectedRows:j?1:0}];}
  if(sql.startsWith('UPDATE crewcheck_notification_jobs SET status=?')){if(finalWriteFails)throw Error('Synthetic final-write outage');const j=jobs.find(j=>j.id===args[3]&&j.status==='dispatching'&&j.locked_at===args[4]);if(j)j.status=args[0];return [{affectedRows:j?1:0}];}
  throw Error('Unexpected SQL: '+sql);
 }
 const db = {query,async getConnection(){return {query,async beginTransaction(){},async commit(){if(commitHook){const hook=commitHook;commitHook=null;await hook();}if(commitFault){commitFault=false;throw Error('COMMIT_UNKNOWN');}},async rollback(){},release(){}};}};
 const identity = {db,email:EMAIL,profile:{public_id:OWNER},payload:{iss:'crewcheck',aud:'crewcheck-web',email:EMAIL,sub:OWNER,exp:(NOW+86400000)/1000}};
 const options = {enabled:true,clock:()=>clock};
 return {db,identity,records,jobs,sent,source,options,get clock(){return clock;},set clock(v){clock=v;},set owner(v){owner=v;},set commitHook(v){commitHook=v;},set finalWriteFails(v){finalWriteFails=v;},set commitFault(v){commitFault=v;},
 async grant(overrides={}){return changeTelegramBriefingConsent(db,identity,{enabled:true,confirmed:true,expectedRevision:0,preferences:{timing:'default',timeZone:'America/Sao_Paulo'},...overrides},options);},
 async plan(){return runTelegramBriefingCycle(db,options);},
 claim(){const job=jobs.find(j=>j.status==='pending');assert.ok(job);job.status='processing';job.locked_at='synthetic-lease';return {id:job.id,job_key:job.job_key,locked_at:job.locked_at};},
 async dispatch(selected, deliver=async job=>{sent.push(copy(job));return {ok:true};}){return dispatchClaimedJob(db,selected,{deliverBriefing:deliver,deliver:()=>{throw Error('Legacy dispatch must not run');},findLink:()=>{throw Error('Generic dispatch must not run');},operationalBriefingEnabled:true,clock:()=>clock});}};
}
test('switched OFF, every runtime path stops before DB/auth/body/transport',async()=>{
 const off={enabled:false};
 const db=new Proxy({},{get(){throw Error('OFF accessed DB');}});
 assert.equal((await runTelegramBriefingCycle(db,off)).status,'disabled');
 assert.equal((await changeTelegramBriefingConsent(db,null,null,off)).status,'disabled');
 let reply;await handleTelegramBriefingConsent({method:'POST'},{},{pathname:'/api/notifications/operational-briefing'},{...off,identify:()=>{throw Error('OFF auth');},read:()=>{throw Error('OFF body');},reply:(_r,_s,b)=>{reply=b;}});
 assert.equal(reply.code,'BRIEFING_DISABLED');
});
test('switched ON by default, nobody is enrolled or messaged without their own opt-in',async()=>{
 const f=fixture();
 assert.deepEqual(await runTelegramBriefingCycle(f.db,{clock:()=>f.clock}),{status:'observed',planned:0,blocked:0});
 assert.equal(f.jobs.length,0);assert.equal(f.sent.length,0);assert.equal(f.records.size,3,'only the synthetic Telegram binding proof exists');
 await assert.rejects(changeTelegramBriefingConsent(f.db,f.identity,{enabled:true,confirmed:false,expectedRevision:0,preferences:{timing:'default',timeZone:'America/Sao_Paulo'}},{clock:()=>f.clock}));
});
test('actual canonical source -> consent -> existing queue -> actual dispatcher -> fake Telegram, without app',async()=>{
 const f=fixture();await f.grant();assert.equal((await f.plan()).planned,1);
 assert.equal(f.jobs[0].scheduled_epoch,Date.parse('2099-10-06T07:00:00Z'));
 const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;
 assert.equal((await f.dispatch(selected)).status,'sent');assert.equal(f.sent.length,1);
 assert.equal(f.sent[0].chat_id,CHAT);assert.equal(f.sent[0].message,'Seu briefing operacional está disponível. No app, abra Menu → Concierge Telegram → Briefing antes da apresentação.');
 assert.equal((await f.dispatch(selected)).status,'skipped');assert.equal(f.sent.length,1);
});
test('durable same-duty dedupe survives producer recreation and reimport with same content',async()=>{
 const f=fixture();await f.grant();await f.plan();await f.plan();assert.equal(f.jobs.length,1);
 const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;await f.dispatch(selected);await f.plan();assert.equal(f.jobs.length,1);assert.equal(f.sent.length,1);
});
for(const mutate of [f=>{f.source.revision_seconds++;},f=>{f.source.roster.days[0].legs[0].destination='GIG';},f=>{f.owner='OTHER-OWNER';},f=>{f.records.get('link-email:'+EMAIL).code='relinked';}])test('dispatch revalidates source/revision/owner/binding',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;mutate(f);assert.equal((await f.dispatch(selected)).status,'cancelled');assert.equal(f.sent.length,0);
});
test('revocation cancels a claimed job and prevents future planning',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();
 await changeTelegramBriefingConsent(f.db,f.identity,{enabled:false,expectedRevision:1},f.options);
 assert.equal((await f.dispatch(selected)).status,'skipped');assert.equal((await f.plan()).planned,0);assert.equal(f.sent.length,0);
});
test('consent CAS and explicit confirmation reject stale/implicit enable',async()=>{
 const f=fixture();await assert.rejects(()=>f.grant({confirmed:false}));await f.grant();await assert.rejects(()=>f.grant());
});
test('expired plan is not backfilled after late enrollment',async()=>{
 const f=fixture();f.clock=Date.parse('2099-10-06T07:01:00Z');await f.grant();assert.equal((await f.plan()).planned,0);assert.equal(f.jobs.length,0);
});
test('explicit lead is preserved; no invented twelve-hour preference',async()=>{
 const f=fixture();f.clock=NOW;await f.grant({preferences:{timing:'lead',leadMinutes:120,timeZone:'America/Sao_Paulo'}});await f.plan();assert.equal(f.jobs[0].scheduled_epoch,Date.parse('2099-10-06T06:30:00Z'));
});
test('uncertain transport and final persistence failure never replay',async()=>{
 for(const finalWrite of [false,true]){const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;f.finalWriteFails=finalWrite;
 const deliver=async()=>{f.sent.push('attempt');return {ok:finalWrite};};
 assert.equal((await f.dispatch(selected,deliver)).status,'uncertain');
 f.finalWriteFails=false;await f.dispatch(selected,deliver);assert.equal(f.sent.length,1);}
});
test('deadline expiring during commit blocks transport after durable claim',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;f.commitHook=()=>{f.clock+=61000;};
 assert.equal((await f.dispatch(selected)).status,'expired');assert.equal(f.sent.length,0);
});
test('post-commit authority change blocks delivery before final owner-scoped transport',async()=>{
 for(const fault of ['generation','erase','binding','consent','source','lost-commit']){
  const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;
  if(fault==='lost-commit')f.commitFault=true;
  else f.commitHook=()=>{
   if(fault==='generation')f.owner='CC-RECREATED';
   if(fault==='erase'){f.owner='CC-RECREATED';f.records.clear();f.jobs.length=0;}
   if(fault==='binding')f.records.get('link-code:cc_synthetic_only_12345').ownerGeneration='CC-OTHER';
   if(fault==='consent')[...f.records.values()].find(x=>x.topic==='operational-next-duty').revision++;
   if(fault==='source')f.source.revision_seconds++;
  };
  const sent=await f.dispatch(selected,()=>assert.fail('Stale briefing transport: '+fault));
  assert.ok(['skipped','uncertain'].includes(sent.status),fault);assert.equal(f.sent.length,0);
  assert.equal((await f.dispatch(selected,()=>assert.fail('Old dispatching replay'))).status,'skipped');
 }
});
test('actual final transport receives bounded abort signal and uncertain outcome is terminal',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;
 const result=await f.dispatch(selected,async(job,{signal})=>{assert.ok(signal instanceof AbortSignal);assert.equal(f.jobs[0].status,'dispatching');assert.equal(job.chat_id,CHAT);f.sent.push('synthetic');throw Error('unknown');});
 assert.equal(result.status,'uncertain');assert.equal(result.delivered,null);assert.equal((await f.dispatch(selected)).status,'skipped');assert.equal(f.sent.length,1);
});
test('legacy link without generation or code proof is not adopted by briefing repair',async()=>{
 for(const fault of ['legacy','missing-code','foreign-code']){
  const f=fixture();if(fault==='legacy')delete f.records.get('link-email:'+EMAIL).ownerGeneration;
  if(fault==='missing-code')f.records.delete('link-code:cc_synthetic_only_12345');
  if(fault==='foreign-code')f.records.get('link-code:cc_synthetic_only_12345').ownerGeneration='CC-OTHER';
  const before=copy([...f.records]);await assert.rejects(()=>f.grant());await assert.rejects(()=>repairTelegramBriefingBinding(f.db,f.identity,f.options));assert.deepEqual([...f.records],before);assert.equal(f.jobs.length,0);assert.equal(f.sent.length,0);
 }
});
test('read result is blocked if erasure/recreation wins immediately after commit',async()=>{
 const f=fixture();f.commitHook=()=>{f.owner='CC-NEW';f.records.clear();};let response;
 await handleTelegramBriefingConsent({method:'GET'},{},{pathname:'/api/notifications/operational-briefing'},{...f.options,identify:async()=>f.identity,reply:(_r,status,body)=>{response={status,body};}});
 assert.equal(response.status,409);assert(!JSON.stringify(response).includes('LA1234'));
});
test('public scheduling cannot forge the reserved operational namespace',async()=>{
 const f=fixture();let response;
 await safeScheduleJob({req:{},res:{},identity:()=>({email:EMAIL,id:OWNER,expiresAt:Date.now()+3600000}),readJson:async()=>({scheduledAt:'2099-10-07T00:00:00Z',jobKey:'OpErAtIoNaL-BrIeFiNg:forged'}),dbPool:async()=>f.db,ensureNotificationTable:async()=>{},linkedTelegramRecord:async()=>({chatId:CHAT}),sendJson:(_r,status,body)=>{response={status,body};}});
 assert.equal(response.status,409);assert.equal(f.jobs.length,0);
});
test('existing scheduler calls the OFF producer and actual consent host; no second timer',()=>{
 const s=readFileSync(new URL('../../server/telegram-fast-ack.mjs',import.meta.url),'utf8');
 assert.match(s,/summary\.operationalBriefing = await runTelegramBriefingCycle\(db\)/);
 assert.match(s,/await handleTelegramBriefingConsent/);
 assert.doesNotMatch(readFileSync(new URL('../../server/concierge/telegram-briefing.mjs',import.meta.url),'utf8'),/setInterval\(|setTimeout\(|fetch\(/);
});

test('actual OFF host can be exercised with synthetic authenticated source and explicit consent only',async()=>{
 const f=fixture();let output;
 const options={enabled:true,clock:()=>f.clock,identify:async()=>f.identity,read:async()=>({enabled:true,confirmed:true,expectedRevision:0,preferences:{timing:'default',timeZone:'America/Sao_Paulo'}}),reply:(_r,status,body)=>{output={status,body};}};
 await handleTelegramBriefingConsent({method:'GET',headers:{}},{},{pathname:'/api/notifications/operational-briefing'},options);
 assert.equal(output.status,200);assert.equal(output.body.submissionAllowed,false);assert.equal(output.body.briefing.duty.legs.length,1);assert.equal(output.body.internal,undefined);assert.equal(output.body.roster,undefined);
 await handleTelegramBriefingConsent({method:'POST',headers:{origin:'https://evil.example','sec-fetch-site':'cross-site'}},{},{pathname:'/api/notifications/operational-briefing'},options);assert.equal(output.status,403);assert.equal(f.records.size,3);
 await handleTelegramBriefingConsent({method:'POST',headers:{origin:'https://crewcheck.online','sec-fetch-site':'same-origin'}},{},{pathname:'/api/notifications/operational-briefing'},options);assert.equal(output.status,200);assert.equal(output.body.revision,1);await f.plan();assert.equal(f.jobs.length,1);
});
test('altered consent revision after claim is refused without generic fallback',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;
 for(const [key,value] of f.records)if(key.startsWith('briefing-consent:'))value.revision++;
 assert.equal((await f.dispatch(selected)).status,'cancelled');assert.equal(f.sent.length,0);
});
test('unreadable durable event is blocked, never treated as an empty dedupe record',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;
 for(const key of f.records.keys())if(key.startsWith('briefing-event:'))f.records.set(key,'not-json');
 assert.equal((await f.dispatch(selected)).status,'cancelled');assert.equal(f.sent.length,0);
});
test('cancelled same-duty plans are not silently resurrected by new consent',async()=>{
 const f=fixture();await f.grant();await f.plan();
 await changeTelegramBriefingConsent(f.db,f.identity,{enabled:false,expectedRevision:1},f.options);
 await f.grant({expectedRevision:2});await f.plan();assert.equal(f.jobs.length,1);assert.equal(f.jobs[0].status,'cancelled');
});
test('account deletion includes both new states through existing erasure statements',async()=>{
 const {notificationStateDeletionStatements}=await import('../../server/v139/notificationStateDeletion.mjs');
 const sql=notificationStateDeletionStatements(EMAIL).map(([sql])=>sql).join('\n');assert.match(sql,/briefing-consent:%/);assert.match(sql,/briefing-event:%/);
});
test('dispatch derives timing again instead of trusting matching forged job/event times',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();
 for(const [key,value] of f.records)if(key.startsWith('briefing-event:')){value.scheduledAt-=60000;f.jobs[0].scheduled_epoch=value.scheduledAt;}
 f.clock=f.jobs[0].scheduled_epoch;assert.equal((await f.dispatch(selected)).status,'cancelled');assert.equal(f.sent.length,0);
});
test('preference drift without revision cannot authorize the old job',async()=>{
 const f=fixture();await f.grant();await f.plan();const selected=f.claim();f.clock=f.jobs[0].scheduled_epoch;
 for(const [key,value] of f.records)if(key.startsWith('briefing-consent:'))value.preferences.timing='custom';
 assert.equal((await f.dispatch(selected)).status,'cancelled');assert.equal(f.sent.length,0);
});
test('reader returns saved consent revision/preferences after reload without leaking binding authority',async()=>{
 const f=fixture();await f.grant({preferences:{timing:'lead',leadMinutes:120,timeZone:'America/Sao_Paulo'}});let output;
 await handleTelegramBriefingConsent({method:'GET',headers:{}},{},{pathname:'/api/notifications/operational-briefing'},{...f.options,identify:async()=>f.identity,reply:(_r,status,body)=>{output={status,body};}});
 assert.equal(output.status,200);assert.equal(output.body.consent.revision,1);assert.equal(output.body.consent.enabled,true);assert.equal(output.body.consent.preferences.leadMinutes,120);assert.equal(output.body.scheduledAt,'2099-10-06T06:30:00.000Z');assert.equal(output.body.consent.email,undefined);assert.equal(output.body.consent.bindingRevision,undefined);assert.equal(output.body.internal,undefined);
});
test('reader and revoke remain available without Telegram link or active roster',async()=>{
 const f=fixture();await f.grant();f.records.delete('link-email:'+EMAIL);f.source.id=null;let output;
 const options={...f.options,identify:async()=>f.identity,reply:(_r,status,body)=>{output={status,body};}};
 await handleTelegramBriefingConsent({method:'GET',headers:{}},{},{pathname:'/api/notifications/operational-briefing'},options);
 assert.equal(output.status,200);assert.equal(output.body.previewAvailable,false);assert.equal(output.body.telegramLinked,false);assert.equal(output.body.consent.revision,1);assert.equal(output.body.consent.enabled,false);assert.equal(output.body.consent.recorded,true);
 await handleTelegramBriefingConsent({method:'POST',headers:{origin:'https://crewcheck.online'}},{},{pathname:'/api/notifications/operational-briefing'},{...options,read:async()=>({enabled:false,expectedRevision:output.body.consent.revision})});
 assert.equal(output.status,200);assert.equal(output.body.status,'consent_revoked');assert.equal(output.body.revision,2);
});
test('briefing link diagnosis is read-only, account scoped and fail closed',async()=>{
 const cases=[
  ['verified',()=>{},true],
  ['not_confirmed',f=>f.records.delete('link-email:'+EMAIL),false],
  ['inconsistent',f=>f.records.delete('link-chat:'+CHAT),false],
  ['inconsistent',f=>{f.records.get('link-chat:'+CHAT).email='other@example.invalid';},false],
  ['inconsistent',f=>{f.records.get('link-chat:'+CHAT).code='other-code';},false],
  ['inconsistent',f=>{f.records.get('link-email:'+EMAIL).linkedAt='2100-01-01T00:00:00Z';},false],
  ['inconsistent',f=>{f.records.get('link-email:'+EMAIL).chatId='invalid';},false],
 ];
 for(const [expected,mutate,linked] of cases){
  const f=fixture();mutate(f);const before=copy([...f.records]);let output;
  await handleTelegramBriefingConsent({method:'GET',headers:{}},{},{pathname:'/api/notifications/operational-briefing'},{...f.options,identify:async()=>f.identity,reply:(_r,status,body)=>{output={status,body};}});
  assert.equal(output.status,200);assert.equal(output.body.telegramBindingStatus,expected);
  assert.equal(output.body.telegramLinked,linked);assert.equal(output.body.previewAvailable,true);
  assert.equal(output.body.consent.enabled,false);assert.equal(output.body.scheduledAt,null);
  assert.deepEqual([...f.records],before);assert.equal(f.jobs.length,0);assert.equal(f.sent.length,0);
  assert(!JSON.stringify(output.body).includes('cc_synthetic_only_12345'));assert(!JSON.stringify(output.body).includes('other@example.invalid'));
  if(!linked)await assert.rejects(()=>f.grant());
 }
});
test('link recovery repairs only same-account private records, on explicit POST, without consent or sends',async()=>{
 const F='link-email:'+EMAIL,R='link-chat:'+CHAT,OTHER='other@example.invalid';
 const cases=[
  ['repair',f=>f.records.delete(R)],
  ['relink',f=>{Object.assign(f.records.get(R),{code:'older',linkedAt:'2099-09-01T00:00:00Z'});}],
  ['relink',f=>{Object.assign(f.records.get(R),{code:'newer',linkedAt:'2099-10-02T00:00:00Z'});},'newer'],
  ['relink',f=>{f.records.get(F).linkedAt='2100-01-01T00:00:00Z';}],
  ['repair',f=>{f.records.get(F).chatId=Number(CHAT);}],
  ['relink',f=>f.records.delete(F)],
  ['relink',f=>{f.records.get(R).email=OTHER;}],
  ['relink',f=>{f.records.get(F).email=OTHER;}],
  ['relink',f=>{f.records.get(F).chatId='-100123';}],
  ['relink',f=>{f.records.delete(R);f.records.get(F).code='';}],
  ['relink',f=>{f.records.delete(R);f.records.set('link-email:'+OTHER,{email:OTHER,chatId:CHAT,code:'x',linkedAt:'2099-10-01T00:00:00Z'});}],
 ];
 for(const [action,mutate,code='cc_synthetic_only_12345'] of cases){
  const f=fixture();mutate(f);let output;const before=copy([...f.records]);
  const call=(method,body,origin='https://crewcheck.online')=>handleTelegramBriefingConsent({method,headers:{origin}},{},{pathname:'/api/notifications/operational-briefing'},{...f.options,identify:async()=>f.identity,read:async()=>body,reply:(_r,status,b)=>{output={status,body:b};}});
  await call('GET');assert.equal(output.body.telegramBindingAction,action);assert.deepEqual([...f.records],before);
  assert(!JSON.stringify(output.body).includes(OTHER)&&!JSON.stringify(output.body).includes(CHAT));
  await call('POST',{repairBinding:true},'https://evil.example');assert.equal(output.status,403);assert.deepEqual([...f.records],before);
  await call('POST',{repairBinding:true});
  if(action==='relink'){assert.equal(output.status,409);assert.deepEqual([...f.records],before);}
  else{
   assert.deepEqual(output.body,{ok:true,status:'binding_repaired'});assert.deepEqual(f.records.get(F),f.records.get(R));assert.equal(f.records.get(F).code,code);
   assert.equal([...f.records.keys()].some(key=>key.startsWith('briefing-consent:')),false);
   await call('GET');assert.equal(output.body.telegramBindingStatus,'verified');assert.equal(output.body.telegramBindingAction,null);assert.equal(output.body.consent.enabled,false);
   await call('POST',{repairBinding:true});assert.equal(output.body.status,'binding_verified');
   assert.equal((await f.grant()).status,'consent_recorded');
  }
  assert.equal(f.jobs.length,0);assert.equal(f.sent.length,0);
 }
 const f=fixture();f.records.delete(R);f.owner='CC-DIFFERENT';await assert.rejects(()=>repairTelegramBriefingBinding(f.db,f.identity,f.options));assert.equal(f.records.has(R),false);
});
test('briefing link DB read failure is unavailable, never treated as missing or eligible',async()=>{
 const f=fixture(),base=f.db.getConnection;f.db.getConnection=async()=>{
  const c=await base();return {...c,query:(sql,args)=>{if(args?.[0]==='link-email:'+EMAIL)throw Error('synthetic storage error');return c.query(sql,args);}};
 };let output;
 await handleTelegramBriefingConsent({method:'GET',headers:{}},{},{pathname:'/api/notifications/operational-briefing'},{...f.options,identify:async()=>f.identity,reply:(_r,status,body)=>{output={status,body};}});
 assert.equal(output.status,200);assert.equal(output.body.telegramBindingStatus,'unavailable');assert.equal(output.body.telegramLinked,false);
 assert.equal(output.body.consent.enabled,false);assert(!JSON.stringify(output.body).includes('synthetic storage error'));assert.equal(f.jobs.length,0);assert.equal(f.records.size,3);
});
test('reader rejects changed account owner even when client identity still matches old owner',async()=>{
 const f=fixture();f.owner='CC-DIFFERENT';let status;
 await handleTelegramBriefingConsent({method:'GET'},{},{pathname:'/api/notifications/operational-briefing'},{...f.options,identify:async()=>f.identity,reply:(_r,value)=>{status=value;}});assert.equal(status,409);
});
test('supported CrewCheck origins grant revise and revoke; spoofed origins remain refused',async()=>{
 for(const origin of ['https://crewcheck.online','https://crewcheck.onrender.com','https://www.crewcheck.online']){
  const f=fixture();let output,input;
  const options={...f.options,identify:async()=>f.identity,read:async()=>input,reply:(_r,status,body)=>{output={status,body};}};
  const request=()=>handleTelegramBriefingConsent({method:'POST',headers:{origin,'sec-fetch-site':'same-site'}},{},{pathname:'/api/notifications/operational-briefing'},options);
  input={enabled:true,confirmed:true,expectedRevision:0,preferences:{timing:'lead',leadMinutes:120,timeZone:'America/Sao_Paulo'}};
  await request();assert.equal(output.status,200,'SUPPORTED_ORIGIN: grant '+origin);assert.equal(output.body.revision,1);
  input={...input,expectedRevision:1,preferences:{...input.preferences,leadMinutes:180}};
  await request();assert.equal(output.status,200);assert.equal(output.body.revision,2);
  input={enabled:false,expectedRevision:2};await request();assert.equal(output.status,200);assert.equal(output.body.status,'consent_revoked');assert.equal(output.body.revision,3);
 }
 for(const headers of [
  {origin:'https://www.crewcheck.online.evil.example'}, {origin:'http://www.crewcheck.online'},
  {origin:'https://www.crewcheck.online:8443'}, {origin:'https://www.crewcheck.online','sec-fetch-site':'cross-site'},
 ]){
  let status;
  await handleTelegramBriefingConsent({method:'POST',headers},{},{pathname:'/api/notifications/operational-briefing'},{enabled:true,identify:()=>{throw Error('refused origin reached auth');},read:()=>{throw Error('refused origin reached mutation');},reply:(_r,value)=>{status=value;}});
  assert.equal(status,403);
 }
});
