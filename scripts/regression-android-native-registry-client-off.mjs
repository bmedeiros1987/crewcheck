import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const context={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('client/src/lib/androidPushLifecycle.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
const {createAndroidRegistryProtocol,createAndroidPushLifecycle}=context.exports;
const identity={ownerId:'synthetic-owner-a',session:'SYNTHETIC_BEARER_A_NOT_REAL'};
const native={enabled:true,ownerId:identity.ownerId,installationId:'synthetic-installation',generation:'1',tokenRevision:'1',token:'SYNTHETIC_FCM_TOKEN_NOT_REAL',tokenDirty:false,rotationRevision:'1',retiredOwnerId:''};
let checks=0;const check=(value,message)=>{assert(value,message);checks++;};
function harness(){
 let current=identity,state={installationId:native.installationId,revision:0,consentRevision:0,registered:false,registryConfirmed:true,received:null};
 const journal=new Map(),posts=[],receipts=new Map();let sequence=0,failWrite=false,loseAck=false,alterAck=null,afterPost=null,tail=Promise.resolve();
 const protocol=createAndroidRegistryProtocol({current:account=>account===current,currentNative:()=>true,
  journal:{read:key=>journal.get(key)??null,write:(key,value)=>{if(failWrite)throw Error('synthetic disk');journal.set(key,structuredClone(value));},remove:key=>journal.delete(key)},
  mutationId:()=>`synthetic-operation-${++sequence}`,
  lock:(_,run)=>{const result=tail.then(run);tail=result.catch(()=>{});return result;},
  request:async(account,method,installationId,body)=>{
   if(method==='GET')return structuredClone(state);
   posts.push({account,body:structuredClone(body)});
   let ack=receipts.get(body.mutationId);
   if(ack)ack={...ack,duplicate:true};
   else {
    if(body.expectedRevision!==state.revision||body.expectedConsentRevision!==state.consentRevision)throw Object.assign(Error('CAS'),{status:409,code:'NATIVE_REVISION_CHANGED'});
    state={...state,registered:body.action!=='revoke',generation:Number(body.generation),tokenRevision:Number(body.tokenRevision),revision:state.revision+1,consentRevision:state.consentRevision+(body.action==='rotate'?0:1)};
    ack={...state,revoked:!state.registered,mutationId:body.mutationId,duplicate:false};receipts.set(body.mutationId,ack);
   }
   if(afterPost)afterPost();
   if(loseAck){loseAck=false;throw Error('synthetic lost response');}
   return alterAck?alterAck(ack):ack;
  }});
 return {protocol,journal,posts,get state(){return state;},set current(v){current=v;},set failWrite(v){failWrite=v;},set loseAck(v){loseAck=v;},set alterAck(v){alterAck=v;},set afterPost(v){afterPost=v;}};
}
let h=harness();check(!(await h.protocol.register(native,identity,false)).registered);check(h.posts.length===0,'no implicit initial consent');
h.loseAck=true;await assert.rejects(()=>h.protocol.register(native,identity,true));checks++;
check(h.journal.size===1);const retained=h.posts[0].body.mutationId;
check(!JSON.stringify([...h.journal.values()]).includes(native.token));check(!JSON.stringify([...h.journal.values()]).includes(identity.session));
check((await h.protocol.register(native,identity,false)).registered);check(h.posts[1].body.mutationId===retained);check(h.state.revision===1&&h.state.consentRevision===1&&h.journal.size===0,'lost ACK reuses durable ID without second consent');
check((await h.protocol.register(native,identity,false)).registered);check(h.posts.length===2,'confirmed cache plus GET does not renew consent');
const rotated={...native,tokenRevision:'2',token:'SYNTHETIC_ROTATED_FCM_NOT_REAL'};
check((await h.protocol.register(rotated,identity,false)).registered);check(h.posts.at(-1).body.action==='rotate'&&h.state.consentRevision===1);
h.current={ownerId:'synthetic-owner-b',session:'SYNTHETIC_BEARER_B'};
check((await h.protocol.revoke(rotated,identity)).revoked);check(h.posts.at(-1).account===identity&&h.posts.at(-1).body.token===undefined,'old captured identity revokes without raw token');
check(!h.state.registered&&h.state.consentRevision===2);
h=harness();h.failWrite=true;await assert.rejects(()=>h.protocol.register(native,identity,true));checks++;check(h.posts.length===0,'no POST without durable mutation ID');
for(const patch of [{mutationId:'foreign-operation'},{registryConfirmed:false},{received:true},{revision:9},{consentRevision:0},{generation:2},{registered:false}]){
 h=harness();h.alterAck=ack=>({...ack,...patch});await assert.rejects(()=>h.protocol.register(native,identity,true));checks++;check(h.journal.size===1,'unmatched ACK retains reconciliation ID');
}
h=harness();h.afterPost=()=>{h.current=null;};await assert.rejects(()=>h.protocol.register(native,identity,true));checks++;check(h.journal.size===1,'session changed during ACK cannot confirm');
for(const generation of ['01','1e2','9007199254740992','0']){h=harness();await assert.rejects(async()=>h.protocol.register({...native,generation},identity,true));checks++;check(h.posts.length===0);}
h=harness();await Promise.all([h.protocol.register(native,identity,true),h.protocol.register(native,identity,false)]);check(h.posts.length===1,'cross-context lock serializes concurrent reconcile');
// Exercise real lifecycle: retain old bearer on expired/logout after auth storage
// has already been cleared; an unconfirmed revoke blocks new-account activation.
let active=identity,status={...native},failRevoke=true,revokeAccounts=[],scopeWrites=0;
const target=new EventTarget();
const lifecycle=createAndroidPushLifecycle({target,identity:()=>active,host:()=>({nativePushStatus:()=>JSON.stringify(status),setNativePushSession:owner=>{scopeWrites++;if (!owner && status.ownerId) status={...status,retiredOwnerId:status.ownerId,retiredGeneration:status.generation,retiredTokenRevision:status.tokenRevision,ownerId:'',token:''};else status={...status,ownerId:owner,token:native.token};return true;},requestNativePushToken:()=>true,acknowledgeNativePushRetirement:()=>{status={...status,retiredOwnerId:''};return true;}}),
 beginRetirement:()=>{},finishRetirement:()=>{},recoverRetirement:()=>null,canActivate:async()=>true,resume:async()=>false,
 register:async()=>({registered:true}),revoke:async(_,account)=>{revokeAccounts.push(account);if(failRevoke)throw Error('synthetic uncertain revoke');}});
check(await lifecycle.activate(true)==='registered');active=null;target.dispatchEvent(new Event('crewcheck:auth-expired'));await Promise.resolve();await Promise.resolve();
check(status.ownerId==='','local tombstone is synchronous');check(revokeAccounts[0]===identity,'logout with cleared storage retains old account bearer');
active={ownerId:'synthetic-owner-b',session:'SYNTHETIC_BEARER_B'};const before=scopeWrites;
check(await lifecycle.activate(true)==='unconfirmed');check(scopeWrites===before,'new account cannot bypass uncertain remote revocation');
failRevoke=false;check(await lifecycle.activate(true)==='registered');check(revokeAccounts.every(account=>account===identity));lifecycle.dispose();
console.log(`PASS ${checks} synthetic Android client CAS/durable-ID/lost-ACK/rotation/logout/session/consent checks; no network or real tokens`);
// Execute the actual authClient, lifecycle and default host in one browser-like
// context. AuthClient's own listener bookkeeping is legitimate; the hard-OFF
// push host must add no listeners and must never read even the login bearer or
// the stored user, including during auth events, focus and explicit calls.
const hardOffEvents=['focus','online','crewcheck:auth-will-change','crewcheck:auth-expired','crewcheck:auth-changed','crewcheck:native-ready','crewcheck:native-push-token-ready'];
async function exerciseHardOff(browser) {
 const io=[], added=[], removed=[];
 class TrackedTarget extends EventTarget {
  addEventListener(name,fn,options){added.push(name);return super.addEventListener(name,fn,options);}
  removeEventListener(name,fn,options){removed.push(name);return super.removeEventListener(name,fn,options);}
 }
 const hostWindow=new TrackedTarget(), modules={};
 const fail=name=>{io.push(name);throw Error('unexpected external I/O while OFF: '+name);};
 Object.defineProperty(hostWindow,'AndroidCrewCheckNative',{get:()=>fail('native bridge')});
 const storage={
  getItem(key){io.push('read:'+key);return key==='crewcheck_auth_token'?'SYNTHETIC_BEARER_OFF_NOT_REAL':key==='crewcheck_auth_user'?JSON.stringify({id:'synthetic-off-owner'}):null;},
  setItem(){return fail('storage write');},removeItem(){return fail('storage remove');},
 };
 const hostContext=vm.createContext({EventTarget,Event,CustomEvent:class extends Event{},setTimeout,clearTimeout,URL,Map,Date,console,localStorage:storage,
  sessionStorage:{getItem:()=>fail('sessionStorage read'),setItem:()=>fail('sessionStorage write'),removeItem:()=>fail('sessionStorage remove')},
  fetch:()=>fail('fetch'),navigator:{get locks(){return fail('Web Locks');}},crypto:{get randomUUID(){return fail('crypto');}}});
 if(browser)hostContext.window=hostWindow;
 const load=name=>{
  hostContext.exports={};hostContext.require=key=>{assert(modules[key],key);return modules[key];};
  vm.runInContext(ts.transpileModule(fs.readFileSync('client/src/lib/'+name+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,hostContext);
  return modules['./'+name]=hostContext.exports;
 };
 const dispatch=async()=>{
  for(const name of hardOffEvents)hostWindow.dispatchEvent(new Event(name));
  for(const key of ['crewcheck_auth_token','crewcheck_auth_user',null]){const event=new Event('storage');Object.defineProperty(event,'key',{value:key});hostWindow.dispatchEvent(event);}
  await new Promise(resolve=>setTimeout(resolve,0));
 };
 load('authClient');if(browser)await dispatch();
 check(io.length===0,'authClient event bookkeeping alone reads no storage');
 const authAdded=added.length;
 load('androidPushLifecycle');const pushHost=load('androidPushHost');
 check(pushHost.ANDROID_PUSH_REGISTRY_ENABLED===false,'hard gate remains false');
 if(browser)await dispatch();
 check(io.length===0,'OFF auto-install reads no token, user, or other storage: '+io.join(', '));
 check(added.length===authAdded,'OFF auto-install adds no push listener');
 // Hard-poison even property access after loading the real modules. Exceptions
 // caught internally still count as failed I/O via the captured probe.
 for(const name of ['fetch','localStorage','sessionStorage','navigator','crypto'])Object.defineProperty(hostContext,name,{configurable:true,get:()=>fail(name)});
 for(let i=0;i<2;i++){
  const off=pushHost.installAndroidPushHost();
  check(await off.activate(true)==='disabled');check(await off.activate(false)==='disabled');
  check(await off.reconcile()==='inactive');check(await off.revoke()===false,'OFF must not claim a remote retirement');
  if(browser)await dispatch();
  off.dispose();
 }
 check(io.length===0,'OFF explicit calls and lifecycle events perform no I/O: '+io.join(', '));
 check(added.length===authAdded&&removed.length===0,'OFF explicit install/dispose touches no listeners');
}
await exerciseHardOff(true);await exerciseHardOff(false);
console.log('PASS default host hard-OFF real-auth token/storage/listener poison counterproof');

// Counterproofs for process restart and token-pending retirement. This mock
// uses per-owner GET state and durable journals shared by recreated protocols.
function processHarness(){
 const target = new EventTarget(), journal = new Map(), rows = new Map(), requests = [], receipts = new Map();
 let account=identity, state={enabled:true,installationId:'native-process-install',ownerId:'',generation:'0',tokenRevision:'0',rotationRevision:'0',token:'',tokenDirty:true,retiredOwnerId:''},
 sequence=0, tokenRequests=0, rejectRevoke=false, failTombstone=false, failRetirementAck=false, holdRegister=null, tail=Promise.resolve();
 const empty=()=>({installationId:state.installationId,revision:0,consentRevision:0,registered:false,registryConfirmed:true,received:null});
 const host={
  nativePushStatus:()=>JSON.stringify(state),
  setNativePushSession:owner=>{
   if (owner===state.ownerId) return true;
   if (state.retiredOwnerId || (owner && state.ownerId))return false;
   if (!owner && failTombstone) return false;
   const retiring=state.ownerId;
   state={...state,ownerId:owner,generation:String(Number(state.generation)+1),tokenRevision:'0',token:'',tokenDirty:true,
    retiredOwnerId:retiring,retiredGeneration:retiring?state.generation:'0',retiredTokenRevision:retiring?state.tokenRevision:'0'};
   return true;
  },
  requestNativePushToken:()=>{if(!state.ownerId||state.retiredOwnerId)return false;tokenRequests++;state={...state,tokenDirty:true,rotationRevision:String(Number(state.rotationRevision)+1)};return true;},
  acknowledgeNativePushRetirement:(id,owner,gen,rev)=>{
   if(failRetirementAck||id!==state.installationId||owner!==state.retiredOwnerId||gen!==state.retiredGeneration||rev!==state.retiredTokenRevision)return false;
   state={...state,retiredOwnerId:'',retiredGeneration:'0',retiredTokenRevision:'0'};return true;
  }
 };
 const protocol=()=>createAndroidRegistryProtocol({current:i=>i.ownerId===account?.ownerId&&i.session===account?.session,
  currentNative:(captured,i)=>i.ownerId===state.ownerId&&!state.retiredOwnerId&&['installationId','generation','tokenRevision','rotationRevision','tokenDirty','token'].every(k=>state[k]===captured[k]),
  lock:(_,run)=>{const result=tail.then(run);tail=result.catch(()=>{});return result;},
  journal:{read:key=>journal.get(key)??null,write:(key,value)=>journal.set(key,structuredClone(value)),remove:key=>journal.delete(key)},
  mutationId:()=>`process-mutation-${++sequence}`,
  request:async(i,method,installationId,body)=>{
   const owner=i.ownerId;requests.push({owner,method,action:body?.action,revision:body?.tokenRevision,mutationId:body?.mutationId});
   if(method==='GET')return structuredClone(rows.get(owner)||empty());
   if(body.action==='revoke'&&rejectRevoke)throw Error('synthetic revoke unknown');
   const previous=rows.get(owner)||empty();
   let result=receipts.get(body.mutationId);
   if(result)return {...result,duplicate:true};
   if(body.expectedRevision!==previous.revision||body.expectedConsentRevision!==previous.consentRevision)throw Object.assign(Error('CAS'),{status:409,code:'NATIVE_REVISION_CHANGED'});
   const next={...previous,registered:body.action!=='revoke',generation:Number(body.generation),tokenRevision:Number(body.tokenRevision),revision:previous.revision+1,consentRevision:previous.consentRevision+(body.action==='rotate'?0:1)};
   rows.set(owner,next);result={...next,revoked:!next.registered,mutationId:body.mutationId,duplicate:false};receipts.set(body.mutationId,result);
   if(body.action!=='revoke'&&holdRegister)await holdRegister;
   return result;
  }});
 const life=()=>{const p=protocol();return createAndroidPushLifecycle({target,identity:()=>account,host:()=>host,register:p.register,revoke:async(s,i)=>{await p.revoke(s,i);},
  beginRetirement:p.beginRetirement,finishRetirement:p.finishRetirement,recoverRetirement:p.recoverRetirement,canActivate:p.canActivate,resume:p.resume});};
 const tick=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
 const deliver=async(value,changed=true)=>{
  state={...state,token:value,tokenRevision:String(Number(state.tokenRevision)+(changed?1:0)),tokenDirty:false};
  target.dispatchEvent(new Event('crewcheck:native-push-token-ready'));await tick();
 };
 return {target,host,journal,rows,requests,protocol,life,tick,deliver,
  hint(){state={...state,tokenDirty:true,rotationRevision:String(Number(state.rotationRevision)+1)};},
  get state(){return state;},get tokenRequests(){return tokenRequests;},
  set account(v){account=v;},set rejectRevoke(v){rejectRevoke=v;},set failTombstone(v){failTombstone=v;},set failRetirementAck(v){failRetirementAck=v;},set holdRegister(v){holdRegister=v;}
 };
}
const personB={ownerId:'synthetic-owner-b',session:'SYNTHETIC_BEARER_B_NOT_REAL'};
const valueA='SYNTHETIC_PROCESS_FCM_A_NOT_REAL',valueB='SYNTHETIC_PROCESS_FCM_B_NOT_REAL';
let f=processHarness(), lifecycleA=f.life();
check(await lifecycleA.activate(true)==='token_pending');
check(f.tokenRequests===1 && f.state.tokenRevision==='0');
check(await lifecycleA.revoke()===true,'pending-token logout cleanly retires with no phantom remote row');
check(f.requests.every(r=>r.method==='GET')&&f.journal.size===0&&!f.state.retiredOwnerId);
f.account=personB;check(await lifecycleA.activate(true)==='token_pending');
await f.deliver(valueB);check(f.rows.get(personB.ownerId).registered&&f.tokenRequests===2);
lifecycleA.dispose();

// An unproven owner hint/dirty token never causes SDK access.
f=processHarness();check(f.host.setNativePushSession(identity.ownerId));
lifecycleA=f.life();f.target.dispatchEvent(new Event('crewcheck:native-ready'));await f.tick();
check(f.tokenRequests===0&&f.requests.every(r=>r.method==='GET'),'no positive same-owner consent proof, no SDK read');lifecycleA.dispose();

// Restored active consent permits one fresh foreground SDK read. No token is
// registered from the hint. A new token then rotates without new consent.
f=processHarness();lifecycleA=f.life();check(await lifecycleA.activate(true)==='token_pending');
await f.deliver(valueA);check(f.rows.get(identity.ownerId).consentRevision===1);lifecycleA.dispose();f.hint();
lifecycleA=f.life();f.target.dispatchEvent(new Event('crewcheck:native-ready'));await f.tick();
check(f.tokenRequests===2&&f.requests.filter(r=>r.method==='POST').length===1,'dirty resume requires fresh SDK, not old token');
await f.deliver(valueB);check(f.rows.get(identity.ownerId).tokenRevision===2&&f.rows.get(identity.ownerId).consentRevision===1&&f.requests.at(-1).action==='rotate');
lifecycleA.dispose();

// Unknown old revocation survives JS restart without a stored bearer. No new
// account SDK access, and only the retired owner can resolve the barrier.
f=processHarness();lifecycleA=f.life();check(await lifecycleA.activate(true)==='token_pending');await f.deliver(valueA);
f.rejectRevoke=true;check(await lifecycleA.revoke()===false);check(f.state.retiredOwnerId===identity.ownerId&&f.journal.size===2);
const persisted=JSON.stringify([...f.journal.values()]);
check(!persisted.includes(identity.session)&&!persisted.includes(valueA),'retirement journals are metadata-only');
lifecycleA.dispose();f.account=personB;lifecycleA=f.life();
check(await lifecycleA.activate(true)==='unconfirmed'&&f.tokenRequests===1,'account B blocked after process restart');lifecycleA.dispose();
f.account=identity;f.rejectRevoke=false;lifecycleA=f.life();f.target.dispatchEvent(new Event('crewcheck:native-ready'));await f.tick();
check(!f.state.retiredOwnerId&&f.journal.size===0&&!f.rows.get(identity.ownerId).registered,'old owner reconciles same durable mutation before any new enrollment');
const revokeIds=f.requests.filter(r=>r.action==='revoke').map(r=>r.mutationId);check(revokeIds.length===2&&revokeIds[0]===revokeIds[1]);
f.account=personB;check(await lifecycleA.activate(true)==='token_pending');lifecycleA.dispose();

// Native tombstone write failure does not permit a new owner; the pre-write
// retirement intent persists and old-owner reauthentication resolves it.
f=processHarness();lifecycleA=f.life();check(await lifecycleA.activate(true)==='token_pending');
f.failTombstone=true;check(await lifecycleA.revoke()===false);check(f.state.ownerId===identity.ownerId&&f.journal.size===1);
lifecycleA.dispose();f.account=personB;lifecycleA=f.life();check(await lifecycleA.activate(true)==='unconfirmed'&&f.tokenRequests===1);lifecycleA.dispose();
f.account=identity;f.failTombstone=false;lifecycleA=f.life();f.target.dispatchEvent(new Event('crewcheck:native-ready'));await f.tick();
check(f.state.ownerId===''&&!f.state.retiredOwnerId&&f.journal.size===0,'journal-only intent recovered with exact old identity');lifecycleA.dispose();

// Server confirms revoke but local acknowledgement fails: keep native and
// journal retirement barriers. On restart, GET proves prior tombstone.
f=processHarness();lifecycleA=f.life();check(await lifecycleA.activate(true)==='token_pending');await f.deliver(valueA);
f.failRetirementAck=true;check(await lifecycleA.revoke()===false);check(f.state.retiredOwnerId===identity.ownerId&&!f.rows.get(identity.ownerId).registered&&f.journal.size===1);
lifecycleA.dispose();f.failRetirementAck=false;lifecycleA=f.life();f.target.dispatchEvent(new Event('crewcheck:native-ready'));await f.tick();
check(!f.state.retiredOwnerId&&f.journal.size===0&&f.requests.filter(r=>r.action==='revoke').length===1,'known server tombstone does not create an extra revision');lifecycleA.dispose();

// Captured token revisions must be checked inside the registry lock and
// again after ACK. A callback hint while the old POST is in flight leaves
// the mutation journal unknown; it cannot silently confirm the stale token.
f=processHarness();lifecycleA=f.life();check(await lifecycleA.activate(true)==='token_pending');
let releaseRegistration;f.holdRegister=new Promise(resolve=>{releaseRegistration=resolve;});
await f.deliver(valueA);check(f.rows.get(identity.ownerId).registered&&f.journal.size===1);
f.hint();releaseRegistration();await f.tick();
check(f.journal.size===1,'dirty revision before ACK retains uncertain mutation metadata');
lifecycleA.dispose();lifecycleA=f.life();f.target.dispatchEvent(new Event('crewcheck:native-ready'));await f.tick();
check(f.tokenRequests===1,'uncertain active mutation never silently authorizes resume');
check(await lifecycleA.revoke()===true&&f.journal.size===0&&!f.rows.get(identity.ownerId).registered,'old unknown enrollment retired safely after process restart');lifecycleA.dispose();

f=processHarness();check(f.host.setNativePushSession(identity.ownerId));await f.deliver(valueA);
const staleSnapshot={...f.state};f.hint();
await assert.rejects(f.protocol().register(staleSnapshot,identity,true));checks++;
check(f.requests.every(r=>r.method==='GET'),'dirty/currentNative proof prevents stale mutation admission');

const javaSession=fs.readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/NativePushSession.java','utf8');
const javaRuntime=fs.readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/NativePushRuntime.java','utf8');
const javaService=fs.readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/CrewCheckFirebaseMessagingService.java','utf8');
check(/NativePushRuntime\.rotated\(this\)/.test(javaService)&&!/rotated\(this,\s*token\)/.test(javaService),'installation callback raw token never reaches state');
check(/\.getToken\(\)\.addOnSuccessListener/.test(javaRuntime)&&/session\(context\)\.requested\(captured,value\)|session\(context\)\.requested\(captured, value\)/.test(javaRuntime),'only captured SDK result can adopt token');
check(javaSession.includes('now.rotationRevision == captured.rotationRevision')&&javaSession.includes('now.tokenRevision == captured.tokenRevision'),'both hint and token revisions fence SDK result');
console.log(`PASS total ${checks} synthetic client protocol checks including process/reopen, dirty hint, token revision zero, retirement failure and exact old-owner recovery`);
