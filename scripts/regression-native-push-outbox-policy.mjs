import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import {createNativeDeliveryQueue} from '../server/native-push/outbox.mjs';
import {createNativePushSender} from '../server/native-push/sender.mjs';
import {mutateNativeInstallation,readNativeInstallation,NATIVE_PACKAGE,NATIVE_PROJECT,nativeBindingKey} from '../server/native-push/registry.mjs';

const NOW=1_700_000_000_000, token='synthetic-registration-value-not-real';
const scope={identity:{ownerId:'fixture-owner-123',email:'fixture@example.invalid'},installationId:'fixture-install-123',eventKey:'fixture-event-123'};
const timing={scheduledAt:NOW,expiresAt:NOW+120_000};
const key=Buffer.alloc(32,1);
const protection={seal(text,aad){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));const ciphertext=Buffer.concat([c.update(text),c.final()]);return{format:'native-token-aes256gcm-v1',iv:iv.toString('base64url'),tag:c.getAuthTag().toString('base64url'),ciphertext:ciphertext.toString('base64url')};},
 open(sealed,aad){const c=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(sealed.iv,'base64url'));c.setAAD(Buffer.from(aad));c.setAuthTag(Buffer.from(sealed.tag,'base64url'));return Buffer.concat([c.update(Buffer.from(sealed.ciphertext,'base64url')),c.final()]).toString();}};
function fixture(){
 let now=NOW,rows=new Map(),afterCommit=null;
 const db={async getConnection(){let snapshot;
  return {async beginTransaction(){snapshot=new Map([...rows].map(([k,v])=>[k,structuredClone(v)]));},
   async query(sql,args){
    if(sql.startsWith('SELECT public_id'))return [[{public_id:scope.identity.ownerId}]];
    const k=args[0];
    if(sql.startsWith('SELECT payload'))return [rows.has(k)?[{payload:rows.get(k)}]:[]];
    if(sql.startsWith('INSERT INTO')) {if(!rows.has(k))rows.set(k,JSON.parse(args[1]));return [[]];}
    if(sql.startsWith('UPDATE crewcheck_telegram_state')){assert(rows.has(args[1]));rows.set(args[1],JSON.parse(k));return [[]];}
    if(sql.startsWith('DELETE FROM')){rows.delete(k);return [[]];}
    throw Error(sql);
   },async commit(){snapshot=null;if(afterCommit){const f=afterCommit;afterCommit=null;await f();}},async rollback(){if(snapshot)rows=snapshot;},release(){}};
 }};
 const queue=createNativeDeliveryQueue({enabled:true,db,protection,clock:()=>now});
 const mutate=(overrides={})=>mutateNativeInstallation(db,{...scope,mutationId:'fixture-register-1',project:NATIVE_PROJECT,package:NATIVE_PACKAGE,action:'register',generation:1,tokenRevision:1,expectedRevision:0,expectedConsentRevision:0,consent:true,token,...overrides},{protection,now});
 const read=()=>readNativeInstallation(db,scope.identity,scope.installationId);
 const sender=(request,getAccessToken=async()=> 'synthetic.oauth-token')=>createNativePushSender({enabled:true,withAuthorizedDelivery:queue.authorityFor(scope),getAccessToken,clock:()=>now,request});
 return {queue,mutate,read,sender,advance:n=>now=NOW+n,afterCommit:f=>afterCommit=f,rows:()=>rows};
}
const explicitDead=()=>({status:404,json:async()=>({error:{code:404,details:[{'@type':'type.googleapis.com/google.firebase.fcm.v1.FcmError',errorCode:'UNREGISTERED'}]}})});
test('typed UNREGISTERED retires exact binding/claim; generic 404 leaves it active; never re-enqueue dead device',async()=>{
 for(const dead of [true,false]){
  const f=fixture();await f.mutate();
  const first=await f.queue.enqueue(scope,timing);
  let calls=0;const result=await f.sender(async()=>{calls++;return dead?explicitDead():{status:404,json:async()=>({error:{code:404}})};})(first.id);
  assert.equal(calls,1);assert.equal(result.state,'rejected');assert.equal(result.received,null);
  const state=await f.read();assert.equal(state.active,!dead);assert.equal(state.revision,dead?2:1);assert.equal(state.consentRevision,1);
  if(dead){
    const binding=f.rows().get(nativeBindingKey(scope.identity,scope.installationId));
    assert.equal(binding.tokenHash,null);assert.equal(binding.sealedToken,null);
    assert(![...f.rows().keys()].some(k=>k.includes(':token:')));
    assert.equal((await f.queue.enqueue({...scope,eventKey:'fixture-event-new'},timing)).state,'blocked');
    await assert.rejects(f.mutate({mutationId:'fixture-stale-registration',expectedRevision:2,expectedConsentRevision:1,tokenRevision:2}),{code:'NATIVE_GENERATION_REVOKED'});
  }
 }
});
test('binding rotated after claim prevents attempt, old token cannot retire fresh registration',async()=>{
 const f=fixture();await f.mutate();
 const first=await f.queue.enqueue(scope,timing);
 f.afterCommit(()=>f.mutate({action:'rotate',mutationId:'fixture-rotation-2',expectedRevision:1,expectedConsentRevision:1,tokenRevision:2,token:token+'-new'}));
 let sends=0;await f.sender(async()=>{sends++;return explicitDead();})(first.id);
 assert.equal(sends,0);const current=await f.read();assert.equal(current.active,true);assert.equal(current.tokenRevision,2);
 assert.equal((await f.queue.enqueue(scope,timing)).state,'cancelled');
});
test('verified pre-send OAuth failure gets bounded 30-second retry; ambiguous request never gets retry',async()=>{
 const f=fixture();await f.mutate();
 const entry=await f.queue.enqueue(scope,timing);let oauth=0,sends=0;
 const send=f.sender(async()=>{sends++;throw Error('mock ambiguous');},async()=>{oauth++;throw Error('mock no auth');});
 assert.equal((await send(entry.id)).state,'credentials_unavailable');
 assert.equal((await f.queue.enqueue(scope,timing)).state,'queued');
 assert.equal((await send(entry.id)).state,'blocked');assert.equal(oauth,1);
 f.advance(30_000);assert.equal((await send(entry.id)).state,'credentials_unavailable');
 f.advance(60_000);assert.equal((await send(entry.id)).state,'credentials_unavailable');
 assert.equal(oauth,3);assert.equal(sends,0);
 assert.equal((await f.queue.enqueue(scope,timing)).state,'rejected');
 f.advance(90_000);assert.equal((await send(entry.id)).state,'blocked');assert.equal(oauth,3);
 const g=fixture();await g.mutate();const x=await g.queue.enqueue(scope,timing);let attempted=0;
 const unknown=g.sender(async()=>{attempted++;throw Error('ambiguous');});
 assert.equal((await unknown(x.id)).state,'uncertain');
 g.advance(30_000);assert.equal((await unknown(x.id)).state,'blocked');assert.equal(attempted,1);
});
