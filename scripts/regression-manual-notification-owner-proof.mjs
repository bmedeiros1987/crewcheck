import test from 'node:test';
import assert from 'node:assert/strict';
import {createManualNotificationOwnerProof,notificationJobProofKey} from '../server/manual-notification-owner-proof.mjs';
import {notificationStateDeletionStatements} from '../server/v139/notificationStateDeletion.mjs';
import {fixture,identity,input,email,codeA,codeB} from './fixtures/manual-notification-proof.mjs';
test('ordinary insert and durable proof atomic; replay is idempotent, changed payload cannot be stamped',async()=>{
 const f=fixture(), result=await f.service.schedule(identity(),input);
 assert.equal(f.proof(result.jobId).ownerGeneration,'A');assert.equal(f.proof(result.jobId).linkCode,codeA);
 assert.equal((await f.service.schedule(identity(),input)).existing,true);
 await assert.rejects(f.service.schedule(identity(),{...input,message:'different'}),/JOB_RESCHEDULE_REQUIRES_NEW_KEY/);
 assert.equal(f.jobs().size,1);
});
test('legacy jobs without proof cannot be adopted, even same email and timestamp',async()=>{
 const f=fixture(),r=await f.service.schedule(identity(),input);
 f.states().delete(notificationJobProofKey(r.jobId));
 await assert.rejects(f.service.schedule(identity(),input),/JOB_OWNER_UNPROVEN/);
 await assert.rejects(f.service.cancel(identity(),input.jobKey),/JOB_OWNER_UNPROVEN/);
 assert.equal(f.proof(r.jobId),undefined);
 f.recreate();
 await assert.rejects(f.service.schedule(identity('B'),input),/JOB_OWNER_UNPROVEN/);
});
test('sidecar failure rolls back new job and proof together',async()=>{
 const f=fixture();f.failProof();
 await assert.rejects(f.service.schedule(identity(),input),/PROOF_INSERT_FAILED/);
 assert.equal(f.jobs().size,0);assert.ok(f.events.includes('rollback'));
});
test('A request admitted before recreation cannot cancel or create on B',async()=>{
 const f=fixture(),r=await f.service.schedule(identity(),input);f.recreate();
 await assert.rejects(f.service.cancel(identity(),input.jobKey),/STALE_OWNER_GENERATION/);
 await assert.rejects(f.service.schedule(identity(),{...input,jobKey:'new'}),/STALE_OWNER_GENERATION/);
 await assert.rejects(f.service.cancel(identity('B'),input.jobKey),/JOB_OWNER_UNPROVEN/);
 assert.equal(f.job(r.jobId).status,'pending');
});
test('claim inspection rejects mutation, out-of-window, changed binding, and old generation',async()=>{
 for(const phase of ['valid','payload','window','rebind','recreate','race','claim']){
   const f=fixture(),r=await f.service.schedule(identity(),input),job=f.job(r.jobId);
   job.status='processing';job.locked_at='claim-1';f.advance(2000);
   const selected={id:job.id,locked_at:job.locked_at};
   if(phase==='payload')job.message='changed';
   if(phase==='window')f.advance(122001);
   if(phase==='rebind')f.rebind();
   if(phase==='recreate')f.recreate();
   if(phase==='race')f.pause(()=>f.recreate());
   if(phase==='claim')job.locked_at='claim-2';
   if(phase==='valid')assert.deepEqual(await f.service.inspectClaim(selected),{admitted:true,jobId:r.jobId,ownerGeneration:'A',deliveryAuthorized:false});
   else await assert.rejects(f.service.inspectClaim(selected),/JOB_OWNER_UNPROVEN|JOB_CLAIM_STALE|STALE_OWNER_GENERATION/,phase);
 }
});
test('only manual Telegram; expected chat consistency; erasure scoped sidecar',async()=>{
 const f=fixture();
 for(const channel of ['phone','telegram-call','both'])await assert.rejects(f.service.schedule(identity(),{...input,channel}),/JOB_INVALID/);
 await assert.rejects(f.service.schedule(identity(),{...input,jobKey:'cycle:forged'}),/JOB_INVALID/);
 await assert.rejects(f.service.schedule(identity(),{...input,expectedChatId:'43'}),/JOB_LINK_UNCONFIRMED/);
 assert.equal(f.jobs().size,0);
 assert.match(notificationStateDeletionStatements(email)[1][0],/state_key LIKE 'notification-job-owner:%'.*AND JSON_UNQUOTE\(JSON_EXTRACT\(payload,'\$\.email'\)\)=\$1/);
});

async function readyClaim(f){
 const r=await f.service.schedule(identity(),input);
 const job=f.job(r.jobId);job.status='processing';job.locked_at='claim-final';f.advance(input.scheduledEpoch);
 return {id:job.id,locked_at:job.locked_at};
}
test('manual claim commits before final lock; sends only bound recipient, no replay or receipt claim',async()=>{
 const f=fixture(),selected=await readyClaim(f);let dispatches=0;
 const result=await f.service.dispatchClaim(selected,{dispatch:async({chatId,text,signal})=>{
   assert.equal(f.job(selected.id).status,'dispatching');
   assert.deepEqual(f.events.slice(-4),['begin','commit','release','begin']);
   assert.equal(chatId,'42');assert.equal(text,input.message);assert.ok(signal instanceof AbortSignal);
   dispatches++;return {accepted:true};
 }});
 assert.deepEqual(result,{status:'sent',accepted:true,received:null,deliveryUnknown:false});
 assert.equal(f.job(selected.id).status,'sent');
 await assert.rejects(f.service.dispatchClaim(selected,{dispatch:async()=>{dispatches++;}}),/JOB_OWNER_UNPROVEN/);
 assert.equal(dispatches,1);
});
test('after durable claim, recreation, rebind, altered payload or expiry cannot send or adopt',async()=>{
 for(const phase of ['recreate','rebind','payload','expired']){
   const f=fixture(),selected=await readyClaim(f);let dispatches=0;
   f.afterCommit(()=>{if(phase==='recreate')f.recreate();if(phase==='rebind')f.rebind();if(phase==='payload')f.job(selected.id).message='changed';if(phase==='expired')f.advance(122001);});
   await assert.rejects(f.service.dispatchClaim(selected,{dispatch:async()=>{dispatches++;}}),/STALE_OWNER_GENERATION|JOB_CLAIM_STALE|JOB_OWNER_UNPROVEN/);
   assert.equal(dispatches,0,phase);assert.equal(f.job(selected.id).status,'dispatching');
 }
});
test('ambiguous durable claim commit never sends; ambiguous transport or finishing commit never retries',async()=>{
 for(const phase of ['claim-commit','transport','finish-commit','provider-rejected']){
   const f=fixture(),selected=await readyClaim(f);let dispatches=0;
   if(phase==='claim-commit')f.failCommitAfter(1);
   if(phase==='finish-commit')f.failCommitAfter(2);
   const options={dispatch:async()=>{dispatches++;if(phase==='transport')throw Error('timeout');return {accepted:phase!=='provider-rejected'};}};
   if(phase==='claim-commit')await assert.rejects(f.service.dispatchClaim(selected,options),/COMMIT_UNKNOWN/);
   else {
     const outcome=await f.service.dispatchClaim(selected,options);
     assert.equal(outcome.status,phase==='provider-rejected'?'failed':'uncertain');
     assert.equal(outcome.received,null);
   }
   assert.equal(dispatches,phase==='claim-commit'?0:1);
   await assert.rejects(f.service.dispatchClaim(selected,options),/JOB_OWNER_UNPROVEN/);
   assert.equal(dispatches,phase==='claim-commit'?0:1);
 }
});
test('a claim represented by Date must match milliseconds; raw spoken envelope is not plain text',async()=>{
 const f=fixture(),selected=await readyClaim(f);let sends=0;
 f.job(selected.id).locked_at=new Date(2001);
 await assert.rejects(f.service.dispatchClaim({...selected,locked_at:new Date(2000)},{dispatch:async()=>{sends++;}}),/JOB_OWNER_UNPROVEN/);
 await assert.rejects(f.service.schedule(identity(),{...input,jobKey:'wakeup:reserved',scheduledEpoch:3000,message:'CC_WAKE_V1:fixture'}),/JOB_INVALID/);
 assert.equal(sends,0);
});
