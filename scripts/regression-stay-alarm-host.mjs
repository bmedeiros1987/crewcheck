import test from 'node:test';
import assert from 'node:assert/strict';
import { createStayAlarmController } from '../shared/stay-alarm-adapter.mjs';
import { createStayHostRuntime } from '../shared/stay-alarm-host-runtime.mjs';
function fixture(){let now=10000;let account='account-a',token='candidate-a';const listeners=new Set(),messages=[],timers=new Map();let timer=0;
 const port={addEventListener:(type,fn)=>listeners.add(fn),removeEventListener:(type,fn)=>listeners.delete(fn),postMessage:raw=>messages.push(JSON.parse(raw))};
 const runtime=createStayHostRuntime({port,readAccount:()=>account,readToken:()=>token,now:()=>now,setTimer:fn=>{timers.set(++timer,fn);return timer;},clearTimer:id=>timers.delete(id)});
 const reply=(request,state,payload)=>listeners.forEach(fn=>fn({data:JSON.stringify({id:request.id,state,payload})}));
 const caps=(owner=account,epoch='epoch-1')=>JSON.stringify({protocol:'crewcheck-stay-alarm-v1',featureEnabled:true,atomicReplace:true,acknowledgedCancel:true,deliveryConfirmed:false,ownerId:owner,ownerEpoch:epoch,permissionGranted:true});
 return {runtime,messages,reply,caps,timers,advance(ms){now+=ms;},changeToken(){token='renewed-candidate';},switchAccount(){account='account-b';token='candidate-b';},logout(){account=null;token=null;}};
}
test('OFF: absent scoped port constructs no adapter',()=>assert.equal(createStayHostRuntime({}),null));
test('verified native identity establishes adapter; candidate token only goes to authenticate',async()=>{const f=fixture(),p=f.runtime.authenticate();assert.equal(f.runtime.ready(),false);assert.equal(f.messages[0].token,'candidate-a');f.reply(f.messages[0],'verified',f.caps());assert.equal(await p,true);assert.equal(f.runtime.permission(),true);});
test('server rejection leaves controller unavailable',async()=>{const f=fixture(),p=f.runtime.authenticate();f.reply(f.messages[0],'rejected',null);assert.equal(await p,false);assert.equal((await f.runtime.replace({key:'k'})).state,'not-programmed');});
test('verified owner mismatch cannot trust local account',async()=>{const f=fixture(),p=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps('foreign'));assert.equal(await p,false);assert.equal(f.runtime.ready(),false);});
test('logout invalidates delayed authentication before native reply',async()=>{const f=fixture(),p=f.runtime.authenticate();f.logout();const revoke=f.runtime.revoke();f.reply(f.messages[0],'verified',f.caps('account-a'));f.reply(f.messages[1],'revoked',null);await revoke;assert.equal(await p,false);assert.equal(f.runtime.ready(),false);});
test('account switch accepts only latest verified owner/epoch',async()=>{const f=fixture(),old=f.runtime.authenticate();f.switchAccount();const current=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps('account-a'));f.reply(f.messages[1],'verified',f.caps('account-b','epoch-2'));assert.equal(await old,false);assert.equal(await current,true);assert.match(f.runtime.session(),/epoch-2/);});
test('same-account reauthentication invalidates pending epoch',async()=>{const f=fixture(),old=f.runtime.authenticate(),current=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());f.reply(f.messages[1],'verified',f.caps('account-a','new-epoch'));assert.equal(await old,false);assert.equal(await current,true);});
test('lease expiry suspends the online session without revoking confirmed local alarms',async()=>{const f=fixture(),p=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await p;const expire=[...f.timers.values()][0];expire();assert.equal(f.runtime.ready(),false);assert.equal(f.messages.at(-1).action,'suspend');f.reply(f.messages.at(-1),'suspended',null);});
test('logout after suspension retains the exact confirmed owner epoch in revoke',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 const suspended=f.runtime.suspend();f.reply(f.messages.at(-1),'suspended',null);await suspended;f.logout();
 const revoked=f.runtime.revoke(),message=f.messages.at(-1);
 assert.equal(message.ownerId,'account-a');assert.equal(message.ownerEpoch,'epoch-1');assert.equal(message.token,undefined);
 f.reply(message,'revoked',null);assert.equal((await revoked).state,'native-revoked');
});
test('native rejection cannot become a confirmed revocation receipt',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 const revoke=f.runtime.revoke();f.reply(f.messages.at(-1),'rejected',null);
 assert.equal((await revoke).state,'revocation-unknown');assert.equal(f.runtime.ready(),false);
});
test('logout auth-changed reauthentication revokes the retained live owner scope',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 f.logout();const reauthenticate=f.runtime.authenticate(),request=f.messages.at(-1);
 assert.equal(request.action,'revoke');assert.equal(request.ownerId,'account-a');assert.equal(request.ownerEpoch,'epoch-1');
 f.reply(request,'revoked',null);assert.equal(await reauthenticate,false);assert.equal(f.runtime.ready(),false);
});
test('known cancellation also revokes scope for unseen older durable jobs',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 let unseenOlderJobAuthorized=true;
 const key='stay-hotel-apz:account-a:event-1',input={key,alarmAt:'2030-10-11T00:01:00Z',hotelReportAt:'2030-10-11T00:03:00Z',confirmed:true,apzConfirmed:true,mode:'relative'};
 const pending=f.runtime.replace(input);
 await new Promise(resolve=>setImmediate(resolve));
 const inspect=f.messages.at(-1),body=JSON.parse(inspect.payload);
 assert.equal(body.action,'inspect');assert.equal(body.ownerEpoch,'epoch-1');assert.equal(body.token,undefined);
 f.reply(inspect,'ok',JSON.stringify({...body,state:'not-programmed',revision:0,deliveryConfirmed:false}));
 await new Promise(resolve=>setImmediate(resolve));
 const replace=f.messages.at(-1),request=JSON.parse(replace.payload);assert.equal(request.action,'replace');
 f.reply(replace,'ok',JSON.stringify({...request,state:'scheduled',revision:1,deliveryConfirmed:false,acknowledgement:'native-api-and-journal-completed'}));
 assert.equal((await pending).state,'scheduled');
 const invalidation=f.runtime.invalidate();await new Promise(resolve=>setImmediate(resolve));
 const cancelInspect=f.messages.at(-1),sample=JSON.parse(cancelInspect.payload);
 f.reply(cancelInspect,'ok',JSON.stringify({...sample,state:'scheduled',revision:1,deliveryConfirmed:false}));
 await new Promise(resolve=>setImmediate(resolve));
 const cancel=f.messages.at(-1),cancelBody=JSON.parse(cancel.payload);assert.equal(cancelBody.action,'cancel');assert.equal(cancelBody.key,key);
 f.reply(cancel,'ok',JSON.stringify({...cancelBody,state:'cancelled',revision:2,deliveryConfirmed:false,acknowledgement:'native-api-and-journal-completed'}));
 await new Promise(resolve=>setImmediate(resolve));const revocation=f.messages.at(-1);assert.equal(revocation.action,'revoke');assert.equal(revocation.ownerId,'account-a');assert.equal(revocation.ownerEpoch,'epoch-1');
 unseenOlderJobAuthorized=false;f.reply(revocation,'revoked',null);assert.equal((await invalidation).state,'native-revoked');assert.equal(unseenOlderJobAuthorized,false);
});
test('edit during pending replace rejects its receipt then cancels the same native key',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 const key='stay-hotel-apz:account-a:event-race',p=f.runtime.replace({key,alarmAt:'2030-10-11T00:01:00Z',hotelReportAt:'2030-10-11T00:03:00Z',confirmed:true,apzConfirmed:true,mode:'relative'});
 await new Promise(resolve=>setImmediate(resolve));let envelope=f.messages.at(-1),body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'not-programmed',revision:0,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));
 envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);assert.equal(body.action,'replace');
 const invalidation=f.runtime.invalidate();
 f.reply(envelope,'ok',JSON.stringify({...body,state:'scheduled',revision:1,deliveryConfirmed:false,acknowledgement:'native-api-and-journal-completed'}));assert.equal((await p).state,'unknown');
 await new Promise(resolve=>setImmediate(resolve));envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);assert.equal(body.action,'inspect');
 f.reply(envelope,'ok',JSON.stringify({...body,state:'scheduled',revision:1,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));
 envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);assert.equal(body.action,'cancel');assert.equal(body.key,key);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'cancelled',revision:2,deliveryConfirmed:false,acknowledgement:'native-api-and-journal-completed'}));
 await new Promise(resolve=>setImmediate(resolve));assert.equal(f.messages.at(-1).action,'revoke');f.reply(f.messages.at(-1),'revoked',null);assert.equal((await invalidation).state,'native-revoked');
});
test('unknown cancellation preserves identity, revokes native authority and retries revocation',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 const key='stay-hotel-apz:account-a:cancel-failure',p=f.runtime.replace({key,alarmAt:'2030-10-11T00:01:00Z',hotelReportAt:'2030-10-11T00:03:00Z',confirmed:true,apzConfirmed:true,mode:'relative'});
 const nativeJobs=new Set();
 await new Promise(resolve=>setImmediate(resolve));let envelope=f.messages.at(-1),body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'not-programmed',revision:0,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));
 envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);nativeJobs.add(key);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'scheduled',revision:1,deliveryConfirmed:false,acknowledgement:'native-api-and-journal-completed'}));assert.equal((await p).state,'scheduled');
 const invalidation=f.runtime.invalidate();await new Promise(resolve=>setImmediate(resolve));envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'scheduled',revision:1,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));
 envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);assert.equal(body.action,'cancel');
 // Cancel fails BEFORE removing native job. No false cancellation receipt.
 f.reply(envelope,'ok',JSON.stringify({...body,state:'unknown',revision:1,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.runtime.ready(),false);assert.equal(f.messages.at(-1).action,'revoke');
 f.reply(f.messages.at(-1),'revoked',null);assert.equal((await invalidation).state,'native-revoked');
 assert.equal(nativeJobs.size,1);assert.deepEqual(f.runtime.uncertainKeys(),[key]);
 const count=f.messages.length,again=f.runtime.invalidate();assert.equal(f.messages.length,count+1);assert.equal(f.messages.at(-1).action,'revoke');
 f.reply(f.messages.at(-1),'revoked',null);await again;assert.equal(f.runtime.ready(),false);assert.deepEqual(f.runtime.uncertainKeys(),[key]);
});
test('transport failure while revoking remains explicit unknown and retains key',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await auth;
 // Direct cancellation of known identity receives rejection, then revoke also fails.
 const key='stay-hotel-apz:account-a:unknown-revoke',p=f.runtime.cancel({key});await new Promise(resolve=>setImmediate(resolve));
 f.reply(f.messages.at(-1),'rejected',null);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.messages.at(-1).action,'revoke');f.reply(f.messages.at(-1),'rejected',null);
 assert.equal((await p).state,'unknown');assert.equal(f.runtime.ready(),false);assert.deepEqual(f.runtime.uncertainKeys(),[key]);
 const retry=f.runtime.invalidate();f.reply(f.messages.at(-1),'rejected',null);assert.equal((await retry).state,'revocation-unknown');
 assert.deepEqual(f.runtime.uncertainKeys(),[key]);
});
test('uncertain A job remains scoped and cannot revoke authenticated B on invalidate',async()=>{
 const f=fixture();let auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps());await auth;
 const key='stay-hotel-apz:account-a:old-job',input={key,alarmAt:'2030-10-11T00:01:00Z',hotelReportAt:'2030-10-11T00:03:00Z',confirmed:true,apzConfirmed:true,mode:'relative'};
 const schedule=f.runtime.replace(input);await new Promise(resolve=>setImmediate(resolve));let envelope=f.messages.at(-1),body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'not-programmed',revision:0,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'scheduled',revision:1,deliveryConfirmed:false,acknowledgement:'native-api-and-journal-completed'}));assert.equal((await schedule).state,'scheduled');
 const invalidateA=f.runtime.invalidate();await new Promise(resolve=>setImmediate(resolve));envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'scheduled',revision:1,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));envelope=f.messages.at(-1);body=JSON.parse(envelope.payload);
 f.reply(envelope,'ok',JSON.stringify({...body,state:'unknown',revision:1,deliveryConfirmed:false}));await new Promise(resolve=>setImmediate(resolve));f.reply(f.messages.at(-1),'revoked',null);await invalidateA;
 f.switchAccount();auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps('account-b','epoch-b'));assert.equal(await auth,true);
 const count=f.messages.length;assert.equal(f.runtime.ready(),true);
 assert.deepEqual(f.runtime.uncertainJobs(),[{key,account:'account-a',epoch:'epoch-1'}]);
 assert.equal((await f.runtime.cancel({key})).reason,'owner-epoch-mismatch');assert.equal(f.messages.length,count);assert.equal(f.runtime.ready(),true);
 const editB=f.runtime.invalidate(),current=f.messages.at(-1);assert.equal(current.action,'revoke');assert.equal(current.ownerId,'account-b');assert.equal(current.ownerEpoch,'epoch-b');f.reply(current,'revoked',null);assert.equal((await editB).state,'native-revoked');
});
test('old epoch cancellation failure arriving after B authenticates cannot revoke B',async()=>{
 const f=fixture();let auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps());await auth;
 const key='stay-hotel-apz:account-a:pending-cancel',cancel=f.runtime.cancel({key});await new Promise(resolve=>setImmediate(resolve));const old=f.messages.at(-1);
 f.switchAccount();auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps('account-b','epoch-b'));assert.equal(await auth,true);
 const count=f.messages.length;f.reply(old,'rejected',null);assert.equal((await cancel).state,'unknown');assert.equal(f.messages.length,count);assert.equal(f.runtime.ready(),true);
 const editB=f.runtime.invalidate(),current=f.messages.at(-1);assert.equal(current.action,'revoke');assert.equal(current.ownerId,'account-b');assert.equal(current.ownerEpoch,'epoch-b');f.reply(current,'revoked',null);await editB;assert.equal(f.messages.length,count+1);assert.deepEqual(f.runtime.uncertainJobs(),[{key,account:'account-a',epoch:'epoch-1'}]);
});
test('same-account new native epoch never adopts old epoch pending keys',async()=>{
 const f=fixture();let auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps());await auth;
 const key='stay-hotel-apz:account-a:old-epoch',old=f.runtime.cancel({key});await new Promise(resolve=>setImmediate(resolve));
 auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps('account-a','epoch-new'));assert.equal(await auth,true);await old;
 const count=f.messages.length;assert.equal(f.runtime.ready(),true);const edit=f.runtime.invalidate(),current=f.messages.at(-1);assert.equal(current.action,'revoke');assert.equal(current.ownerId,'account-a');assert.equal(current.ownerEpoch,'epoch-new');f.reply(current,'revoked',null);await edit;assert.equal(f.messages.length,count+1);assert.equal(f.runtime.ready(),false);
 assert.deepEqual(f.runtime.uncertainJobs(),[{key,account:'account-a',epoch:'epoch-1'}]);
});
test('fresh runtime invalidation revokes durable scope even with empty JS job inventory',async()=>{
 const f=fixture(),persisted={owner:'account-a',epoch:'epoch-1',authorized:true,delivered:0};
 const auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps(persisted.owner,persisted.epoch));await auth;
 assert.deepEqual(f.runtime.uncertainKeys(),[]);
 const invalidation=f.runtime.invalidate(),message=f.messages.at(-1);
 assert.equal(message.action,'revoke','empty JS inventory must not mean no persisted native job');
 assert.equal(message.ownerId,persisted.owner);assert.equal(message.ownerEpoch,persisted.epoch);
 persisted.authorized=false;f.reply(message,'revoked',null);
 assert.equal((await invalidation).state,'native-revoked');assert.equal(f.runtime.ready(),false);
 if(persisted.authorized)persisted.delivered++;
 assert.equal(persisted.delivered,0);
});
test('fresh runtime after suspension still revokes unknown durable inventory in its own scope',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps());await auth;
 const suspension=f.runtime.suspend();f.reply(f.messages.at(-1),'suspended',null);await suspension;
 const invalidation=f.runtime.invalidate(),message=f.messages.at(-1);
 assert.equal(message.action,'revoke');assert.equal(message.ownerId,'account-a');assert.equal(message.ownerEpoch,'epoch-1');
 f.reply(message,'rejected',null);assert.equal((await invalidation).state,'revocation-unknown');assert.equal(f.runtime.ready(),false);
});

function assertUnscopedRevoke(message){
 assert.equal(message.action,'revoke','unknown inventory must reach the native revocation fence');
 for(const field of ['ownerId','ownerEpoch','token','payload'])assert.equal(Object.hasOwn(message,field),false,field);
}
for(const outcome of ['rejected','timeout'])test(`cold-start ${outcome} authentication still requests native-fenced revocation on edit`,async()=>{
 const f=fixture(),auth=f.runtime.authenticate(),request=f.messages[0];
 if(outcome==='timeout')for(const expire of [...f.timers.values()])expire();
 else f.reply(request,'rejected',null);
 assert.equal(await auth,false);assert.equal(f.runtime.ready(),false);
 assert.deepEqual(f.runtime.uncertainJobs(),[]);
 assert.deepEqual(f.messages.map(message=>message.action),['authenticate'],'startup/hydration alone does not revoke');
 const invalidation=f.runtime.invalidate(),revocation=f.messages.at(-1);assertUnscopedRevoke(revocation);
 f.reply(revocation,'revoked',null);
 assert.deepEqual(await invalidation,{state:'native-revoked',cancelConfirmed:false});
 f.reply(request,'verified',f.caps());
 assert.equal(f.runtime.ready(),false);assert.equal(f.runtime.session(),null);
 assert.equal((await f.runtime.replace({key:'stay-hotel-apz:account-a:old-job'})).state,'not-programmed');
 assert.deepEqual(f.messages.map(message=>message.action),['authenticate','revoke']);
});
for(const lateReply of ['before-revocation-receipt','after-revocation-receipt'])test(`edit fences pending cold authentication reply ${lateReply}`,async()=>{
 const f=fixture(),auth=f.runtime.authenticate(),request=f.messages[0];
 const invalidation=f.runtime.invalidate(),revocation=f.messages.at(-1);assertUnscopedRevoke(revocation);
 if(lateReply==='before-revocation-receipt')f.reply(request,'verified',f.caps());
 f.reply(revocation,'revoked',null);assert.equal((await invalidation).state,'native-revoked');
 if(lateReply==='after-revocation-receipt')f.reply(request,'verified',f.caps());
 assert.equal(await auth,false);assert.equal(f.runtime.ready(),false);assert.equal(f.runtime.permission(),false);
 assert.equal(f.runtime.session(),null);assert.deepEqual(f.messages.map(message=>message.action),['authenticate','revoke']);
});
for(const outcome of ['rejected','timeout'])test(`unknown-scope revocation ${outcome} stays unknown until an explicit confirmed retry`,async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'rejected',null);await auth;
 const invalidation=f.runtime.invalidate(),revocation=f.messages.at(-1);assertUnscopedRevoke(revocation);
 if(outcome==='timeout')for(const expire of [...f.timers.values()])expire();
 else f.reply(revocation,'rejected',null); // Includes native tombstone persistence failure.
 assert.deepEqual(await invalidation,{state:'revocation-unknown',cancelConfirmed:false});
 assert.equal(f.runtime.ready(),false);assert.equal(f.runtime.permission(),false);
 const retry=f.runtime.invalidate(),current=f.messages.at(-1);assertUnscopedRevoke(current);
 f.reply(current,'revoked',null);assert.deepEqual(await retry,{state:'native-revoked',cancelConfirmed:false});
 assert.deepEqual(f.messages.map(message=>message.action),['authenticate','revoke','revoke']);
});
test('retained A with current B never falls back to unscoped revocation when B authentication fails',async()=>{
 const f=fixture(),authA=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await authA;
 const suspended=f.runtime.suspend();f.reply(f.messages.at(-1),'suspended',null);await suspended;
 f.switchAccount();const authB=f.runtime.authenticate();f.reply(f.messages.at(-1),'rejected',null);assert.equal(await authB,false);
 const count=f.messages.length;
 assert.deepEqual(await f.runtime.invalidate(),{state:'superseded-session',cancelConfirmed:false});
 assert.equal(f.messages.length,count);assert.equal(f.runtime.ready(),false);
});
test('retained A with current B does not invalidate pending authentication for B',async()=>{
 const f=fixture(),authA=f.runtime.authenticate();f.reply(f.messages[0],'verified',f.caps());await authA;
 f.switchAccount();const authB=f.runtime.authenticate(),request=f.messages.at(-1),count=f.messages.length;
 assert.deepEqual(await f.runtime.invalidate(),{state:'superseded-session',cancelConfirmed:false});
 assert.equal(f.messages.length,count);f.reply(request,'verified',f.caps('account-b','epoch-b'));
 assert.equal(await authB,true);assert.match(f.runtime.session(),/epoch-b/);
});
test('late unknown-scope revocation receipt cannot invalidate a newer authenticated B',async()=>{
 const f=fixture(),authA=f.runtime.authenticate();f.reply(f.messages[0],'rejected',null);await authA;
 const invalidation=f.runtime.invalidate(),revocation=f.messages.at(-1);assertUnscopedRevoke(revocation);
 f.switchAccount();const authB=f.runtime.authenticate();f.reply(f.messages.at(-1),'verified',f.caps('account-b','epoch-b'));
 assert.equal(await authB,true);const count=f.messages.length;
 f.reply(revocation,'revoked',null);
 assert.deepEqual(await invalidation,{state:'revocation-unknown',cancelConfirmed:false});
 assert.equal(f.runtime.ready(),true);assert.match(f.runtime.session(),/epoch-b/);assert.equal(f.messages.length,count);
});
test('native rejection of an unknown-scope edit never escalates to suspend or fabricated scope',async()=>{
 const f=fixture(),auth=f.runtime.authenticate();f.reply(f.messages[0],'rejected',null);await auth;
 const invalidation=f.runtime.invalidate(),request=f.messages.at(-1);assertUnscopedRevoke(request);
 // A newer online owner may be present natively: rejection is not permission
 // to suspend it, invent owner/epoch, authenticate offline or claim cancellation.
 f.reply(request,'rejected',null);assert.deepEqual(await invalidation,{state:'revocation-unknown',cancelConfirmed:false});
 assert.deepEqual(f.messages.map(message=>message.action),['authenticate','revoke']);
 assert.equal(f.runtime.ready(),false);
});
test('missing native capabilities cannot schedule before or after unknown-scope invalidation',async()=>{
 for(const field of ['ownerEpoch','atomicReplace','acknowledgedCancel','featureEnabled']){
  const f=fixture(),auth=f.runtime.authenticate(),caps=JSON.parse(f.caps());delete caps[field];
  f.reply(f.messages[0],'verified',JSON.stringify(caps));assert.equal(await auth,false,field);
  const input={key:'stay-hotel-apz:account-a:capability-missing'};
  assert.equal((await f.runtime.replace(input)).state,'not-programmed');assert.equal(f.messages.length,1);
  const invalidation=f.runtime.invalidate(),request=f.messages.at(-1);assertUnscopedRevoke(request);
  f.reply(request,'rejected',null);assert.deepEqual(await invalidation,{state:'revocation-unknown',cancelConfirmed:false});
  assert.equal((await f.runtime.replace(input)).state,'not-programmed');assert.equal(f.messages.length,2);
 }
});
test('retained A cancellation cannot interrupt B while the new authentication is still pending', async () => {
  const f = fixture();
  const a = f.runtime.authenticate();
  f.reply(f.messages[0], 'verified', f.caps());
  assert.equal(await a, true);
  const cancellation = f.runtime.cancel({ key: 'stay-hotel-apz:account-a:pending' });
  await new Promise(resolve => setImmediate(resolve));
  const oldRequest = f.messages.at(-1);
  f.switchAccount();
  const b = f.runtime.authenticate(), challenge = f.messages.at(-1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.messages.at(-1), challenge, 'no stale revoke before B verifies');
  f.reply(challenge, 'verified', f.caps('account-b', 'epoch-b'));
  assert.equal(await b, true);
  f.reply(oldRequest, 'rejected', null);
  assert.equal((await cancellation).state, 'unknown');
  assert.equal(f.runtime.ready(), true);
  assert.match(f.runtime.session(), /epoch-b/);
});

async function startMenuCancellation() {
  const f = fixture();
  const ready = f.runtime.authenticate();
  f.reply(f.messages.at(-1), 'verified', f.caps());
  assert.equal(await ready, true);
  const controller = createStayAlarmController(f.runtime);
  const input = {accountId:'account-a', eventId:'same-stay'};
  const result = controller.cancel(input);
  await new Promise(resolve=>setImmediate(resolve));
  const inspect = f.messages.at(-1);
  assert.equal(JSON.parse(inspect.payload).action, 'inspect');
  return {f,controller,input,result,inspect};
}

function receipt(f, request, state, revision) {
  f.reply(request, 'ok', JSON.stringify({...JSON.parse(request.payload), state, revision,
    deliveryConfirmed:false, acknowledgement:'native-api-and-journal-completed'}));
}

test('same-account login during inspect survives and a new explicit menu cancellation works', async()=>{
  const {f,controller,input,result,inspect} = await startMenuCancellation();
  const login = f.runtime.authenticate(), challenge = f.messages.at(-1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.messages.at(-1), challenge, 'an obsolete inspection issued a revoke');
  f.reply(challenge,'verified',f.caps('account-a','epoch-2'));
  assert.equal(await login,true);
  receipt(f,inspect,'scheduled',1);
  assert.equal((await result).state,'unknown');
  assert.deepEqual(f.messages.map(x=>x.action),['authenticate','transact','authenticate']);
  const next = controller.cancel(input);
  await new Promise(resolve=>setImmediate(resolve));
  const fresh = f.messages.at(-1), query = JSON.parse(fresh.payload);
  assert.equal(query.ownerEpoch,'epoch-2');
  assert.equal(query.action,'inspect');
  receipt(f,fresh,'scheduled',2);
  await new Promise(resolve=>setImmediate(resolve));
  const write = f.messages.at(-1), command = JSON.parse(write.payload);
  assert.equal(command.action,'cancel');
  assert.equal(command.ownerEpoch,'epoch-2');
  assert.equal(command.expectedRevision,2);
  receipt(f,write,'cancelled',3);
  assert.equal((await next).state,'cancelled');
  assert.equal(f.runtime.ready(),true);
});

test('another caller cannot queue a new alarm behind a cancellation that has not settled', async()=>{
  const {f,input,result,inspect} = await startMenuCancellation();
  const key = 'stay-hotel-apz:account-a:same-stay';
  const other = {key, alarmAt:'2030-10-11T07:00:00Z', hotelReportAt:'2030-10-11T08:30:00Z', confirmed:true, apzConfirmed:true, mode:'relative'};
  assert.equal(f.runtime.cancelPending(input), true);
  const sent = f.messages.length;
  assert.deepEqual(await f.runtime.replace(other), {state:'not-programmed', reason:'cancellation-pending', key});
  assert.equal(f.messages.length, sent);
  receipt(f,inspect,'scheduled',1);
  await new Promise(resolve=>setImmediate(resolve));
  receipt(f,f.messages.at(-1),'cancelled',2);
  assert.equal((await result).state,'cancelled');
  assert.equal(f.runtime.cancelPending(input), false);
  const next = f.runtime.replace(other);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(JSON.parse(f.messages.at(-1).payload).action,'inspect');
  receipt(f,f.messages.at(-1),'cancelled',2);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(JSON.parse(f.messages.at(-1).payload).action,'replace');
  f.logout(); void f.runtime.revoke();
  assert.equal((await next).state,'unknown');
});

test('same-account login after transmitting an unconfirmed cancellation still fences that scope',async()=>{
  const {f,result,inspect} = await startMenuCancellation();
  receipt(f,inspect,'scheduled',1);
  await new Promise(resolve=>setImmediate(resolve));
  const write=f.messages.at(-1);
  assert.equal(JSON.parse(write.payload).action,'cancel');
  const login=f.runtime.authenticate(),challenge=f.messages.at(-1);
  await new Promise(resolve=>setImmediate(resolve));
  const fence=f.messages.at(-1);
  assert.equal(fence.action,'revoke');
  assert.equal(fence.ownerId,'account-a');
  assert.equal(fence.ownerEpoch,'epoch-1');
  f.reply(fence,'revoked',null);
  f.reply(challenge,'verified',f.caps('account-a','epoch-2'));
  receipt(f,write,'cancelled',2);
  assert.equal((await result).state,'unknown');
  assert.equal(await login,false);
  assert.equal(f.runtime.ready(),false);
});

function sample(f, patch={}) {
  return JSON.stringify({...JSON.parse(f.caps()), leaseRemainingMillis: 120000, ...patch});
}
async function verifiedFixture() {
  const f=fixture(), auth=f.runtime.authenticate();
  f.reply(f.messages[0],'verified',sample(f));
  assert.equal(await auth,true);
  return f;
}
test('a permission read is tokenless, correlated, non-renewing and fails closed for malformed replies',async()=>{
  const f=await verifiedFixture(), [expiry]=f.timers.values();
  for(const patch of [
    {protocol:'wrong'}, {featureEnabled:false}, {ownerId:'foreign'}, {ownerEpoch:'new'},
    {atomicReplace:false}, {acknowledgedCancel:false}, {deliveryConfirmed:true},
    {leaseRemainingMillis:0}, {leaseRemainingMillis:0.5}, {leaseRemainingMillis:120001}, {leaseRemainingMillis:18*3600000+1},
    {leaseRemainingMillis:undefined}, {permissionGranted:'true'}
  ]){
    const read=f.runtime.refreshPermission(), msg=f.messages.at(-1);
    assert.deepEqual(msg,{id:msg.id,action:'capabilities'});
    assert.equal(f.runtime.permission(),false);
    f.reply(msg,'ok',sample(f,patch)); await read;
    assert.equal(f.runtime.permissionState(),'unknown');
    assert.equal(f.runtime.ready(),true);
    assert.deepEqual([...f.timers.values()],[expiry]);
  }
  const read=f.runtime.refreshPermission(), last=f.messages.at(-1);
  [...f.timers.values()].at(-1)();await read;
  f.reply(last,'ok',sample(f));
  assert.equal(f.runtime.permission(),false);
  const blocked=await f.runtime.replace({key:'stay-hotel-apz:account-a:x'});
  assert.equal(blocked.state,'not-programmed');
  assert.equal(f.messages.at(-1),last);
});
test('latest permission read wins even on timeout, refusal and same-session races',async()=>{
  for(const mode of ['denied','timeout','rejected']){
    const f=await verifiedFixture();
    const old=f.runtime.refreshPermission(), late=f.messages.at(-1);
    const fresh=f.runtime.refreshPermission(), last=f.messages.at(-1);
    if(mode==='timeout') [...f.timers.values()].at(-1)();
    else f.reply(last,mode==='denied'?'ok':'rejected',sample(f,{permissionGranted:false}));
    await fresh;
    f.reply(late,'ok',sample(f));await old;
    assert.equal(f.runtime.permissionState(),mode==='denied'?'denied':'unknown');
    assert.equal(f.runtime.permission(),false);
  }
});
for(const queued of [false,true])test('Settings during authentication invalidates initial permission, queued='+queued,async()=>{
  const f=fixture(), auth=f.runtime.authenticate();
  if(!queued)await f.runtime.refreshPermission();
  f.reply(f.messages[0],'verified',sample(f));
  if(queued)void f.runtime.refreshPermission();
  assert.equal(await auth,true);
  assert.equal(f.runtime.permission(),false);
  assert.deepEqual(f.messages.map(m=>m.action),['authenticate','capabilities']);
  f.reply(f.messages.at(-1),'ok',sample(f));
  await Promise.resolve();
  assert.equal(f.runtime.permission(),true);
});
test('logout, same-account relogin, account switch, expiry and token changes discard a pending grant',async()=>{
  for(const mode of ['logout','reauth','switch','expiry','token']){
    const f=await verifiedFixture();
    const read=f.runtime.refreshPermission(), stale=f.messages.at(-1), old=sample(f);
    if(mode==='logout'){
      f.logout();const end=f.runtime.revoke();f.reply(f.messages.at(-1),'revoked',null);await end;
    } else if(mode==='expiry'){
      [...f.timers.values()][0]();f.reply(f.messages.at(-1),'suspended',null);
    } else if(mode==='token') f.changeToken();
    else {
      if(mode==='switch')f.switchAccount();
      const login=f.runtime.authenticate();
      f.reply(f.messages.at(-1),'verified',sample(f,{ownerEpoch:'new',permissionGranted:false}));
      assert.equal(await login,true);
    }
    f.reply(stale,'ok',old);await read;
    assert.equal(f.runtime.permission(),false,mode);
    assert.equal(f.runtime.ready(),['switch','reauth','token'].includes(mode));
  }
});
test('a settings change during the revision read cannot dispatch a now-blocked replacement',async()=>{
  const f=await verifiedFixture();
  const schedule=f.runtime.replace({key:'stay-hotel-apz:account-a:x',mode:'relative',
    alarmAt:'2031-01-17T06:00:00Z',hotelReportAt:'2031-01-17T07:30:00Z',confirmed:true,apzConfirmed:true});
  await new Promise(resolve=>setImmediate(resolve));
  const inspect=f.messages.at(-1);
  assert.equal(JSON.parse(inspect.payload).action,'inspect');
  const refresh=f.runtime.refreshPermission();
  f.reply(f.messages.at(-1),'ok',sample(f,{permissionGranted:false}));await refresh;
  receipt(f,inspect,'not-programmed',0);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.messages.at(-1).action,'capabilities');
  assert.notEqual((await schedule).state,'scheduled');
});

test('a shorter native remaining lease closes permission without revoking or extending the original session',async()=>{
  const f=await verifiedFixture(), initial=f.runtime.session();
  const first=f.runtime.refreshPermission();
  f.reply(f.messages.at(-1),'ok',sample(f,{leaseRemainingMillis:500}));await first;
  f.advance(400);
  const later=f.runtime.refreshPermission();
  f.reply(f.messages.at(-1),'ok',sample(f,{leaseRemainingMillis:100000}));await later;
  assert.equal(f.runtime.permission(),true);
  f.advance(101);
  assert.equal(f.runtime.permission(),false);
  assert.equal(f.runtime.permissionState(),'unknown');
  [...f.timers.values()].at(-1)();
  assert.equal(f.runtime.session(),initial);
  assert.deepEqual(f.messages.map(m=>m.action),['authenticate','capabilities','capabilities']);
});
test('permission sampled before a clock rollback or after a lease expires in transit cannot enable scheduling',async()=>{
  for(const delta of [-5,501]){
    const f=await verifiedFixture();
    f.advance(50);
    const refresh=f.runtime.refreshPermission();f.advance(delta);
    f.reply(f.messages.at(-1),'ok',sample(f,{leaseRemainingMillis:500}));await refresh;
    assert.equal(f.runtime.permissionState(),'unknown');
  }
});
