import assert from'node:assert/strict';
import fs from'node:fs';
import vm from'node:vm';
import{webcrypto,randomUUID}from'node:crypto';
import{build}from'esbuild';
const compiled=await build({stdin:{contents:"export{authFetch,expireSession}from'./client/src/lib/authClient';export{installCrewCheckPushLifecycle,reconcileCrewCheckPushDevice,cancelCrewCheckPushDevice}from'./client/src/lib/crewcheckPushRuntime';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false});
const local=new Map([['crewcheck_auth_token','fictional_token_A'],['crewcheck_auth_user',JSON.stringify({id:'owner_fixture_A'})]]),storage={getItem:key=>local.get(key)||null,setItem:(key,value)=>local.set(key,value),removeItem:key=>local.delete(key)};
const window=new EventTarget();window.location={origin:'https://fixture.invalid'};const controller={postMessage(){}};let lockCalls=0;const navigator={locks:{request:async(name,run)=>{assert.equal(name,'crewcheck:push-subscription:v1');lockCalls++;return run();}},serviceWorker:{controller,ready:new Promise(()=>{})}};let resolveProtected,revokes=0,expired=0;
window.addEventListener('crewcheck:auth-expired',()=>expired++);
const fetch=async(url,options)=>{if(url==='/api/protected')return new Promise(resolve=>resolveProtected=resolve);assert.equal(url,'/api/platform/notifications/crewcheck-installation');assert.equal(JSON.parse(options.body).action,'revoke');revokes++;return{ok:false,status:401,json:async()=>({})};};
const module={exports:{}};vm.runInNewContext(compiled.outputFiles[0].text,{module,exports:module.exports,window,navigator,localStorage:storage,sessionStorage:storage,Event,CustomEvent:Event,URL,MessageChannel,console,fetch,setTimeout,clearTimeout,crypto:{...webcrypto,randomUUID}});
const{authFetch,expireSession,installCrewCheckPushLifecycle,reconcileCrewCheckPushDevice,cancelCrewCheckPushDevice}=module.exports,stop=installCrewCheckPushLifecycle();
const pending=authFetch('/api/protected').catch(error=>error);local.set('crewcheck_auth_token','fictional_token_B');local.set('crewcheck_auth_user',JSON.stringify({id:'owner_fixture_B'}));window.dispatchEvent(new Event('crewcheck:auth-changed'));
resolveProtected({ok:false,status:401,json:async()=>({})});await pending;assert.equal(local.get('crewcheck_auth_token'),'fictional_token_B','old A rejection cannot expire B');assert.equal(expired,0);
expireSession();await Promise.resolve();await Promise.resolve();assert.equal(local.has('crewcheck_auth_token'),false);assert.equal(expired,1);assert.equal(revokes,1,'pre-change revoke 401 is not fed back into session expiration');
assert.equal(await Promise.race([reconcileCrewCheckPushDevice().then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),100))]),true,'cached prior user without token cannot reconcile worker data');
expireSession();await Promise.resolve();assert.equal(revokes,1,'no token cannot initiate repeated revoke requests');stop();
local.set('crewcheck_auth_token','fictional_token_C');local.set('crewcheck_auth_user',JSON.stringify({id:'owner_fixture_C'}));
const stopClear=installCrewCheckPushLifecycle(),beforeClear=lockCalls;local.clear();window.dispatchEvent(Object.assign(new Event('storage'),{key:null}));await Promise.resolve();assert(lockCalls>beforeClear,'cross-tab clear must enter existing worker cancellation lock');stopClear();
assert(lockCalls>0,'actual lifecycle uses the origin-wide subscription lock');delete navigator.locks;assert.equal((await cancelCrewCheckPushDevice()).status,'local_cancellation_unconfirmed');assert.equal(revokes,1,'missing cross-tab lock cannot mutate registration or remote state');
console.log('PASS actual auth/push lifecycle: delayed A 401 preserves B, explicit expiry clears current token, pre-change revoke rejection does not recurse, absent token prevents further revokes; mocked network/worker only.');

// Exercise the real receipt uploader, including the session fences around each
// await. Worker reports are synthetic; every HTTP request terminates in this VM.
function receiptFixture(hold) {
  const values=new Map([['crewcheck_auth_token','fixture-token-A'],['crewcheck_auth_user',JSON.stringify({id:'A'})],['crewcheck:notification-installation:v1','fixture-device']]);
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const window=new EventTarget();window.location={origin:'https://fixture.invalid'};
  const calls={reports:0,posts:[],acks:[]};let release;
  const deferred=new Promise(resolve=>release=resolve);
  const report={key:'fixture-receipt',envelope:{ownerId:'A',installationId:'fixture-device',jobId:'fixture-job'},status:'displayed'};
  const registration={active:{postMessage(message,ports){
    if(message.action==='reports'){
      calls.reports++;
      void (hold==='reports'?deferred:Promise.resolve()).then(()=>ports[0].postMessage({reports:[report]}));
    }else if(message.action==='acknowledge-reports'){
      calls.acks.push(message.reports);ports[0].postMessage({ok:true});
    }else throw Error('Unexpected worker mutation');
  }}};
  class Channel { constructor(){this.port1={onmessage:null};this.port2={postMessage:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};} }
  const navigator={onLine:true,serviceWorker:{ready:hold==='ready'?deferred.then(()=>registration):Promise.resolve(registration)}};
  const fetch=async(url,options)=>{
    assert.equal(url,'/api/platform/notifications/crewcheck-installation');
    const body=JSON.parse(options.body);assert.equal(body.action,'receipts');
    calls.posts.push({token:options.headers.authorization,body});
    if(hold==='post')await deferred;
    if(hold==='post-failure')throw Error('Synthetic upload failure');
    return{ok:true,status:200,json:async()=>({ok:true})};
  };
  const module={exports:{}};
  vm.runInNewContext(compiled.outputFiles[0].text,{module,exports:module.exports,window,navigator,localStorage:storage,sessionStorage:storage,Event,CustomEvent:Event,URL,MessageChannel:Channel,console,fetch,setTimeout,clearTimeout,queueMicrotask,crypto:{...webcrypto,randomUUID}});
  return {api:module.exports,calls,release,values,change(id,token=`fixture-token-${id}`){values.set('crewcheck_auth_token',token);values.set('crewcheck_auth_user',JSON.stringify({id}));window.dispatchEvent(new Event('crewcheck:auth-changed'));}};
}
const receiptTick=()=>new Promise(resolve=>setImmediate(resolve));
let receipt=receiptFixture();await receipt.api.reconcileCrewCheckPushDevice();
assert.equal(receipt.calls.posts.length,1);assert.equal(receipt.calls.acks.length,1,'current receipt acknowledged only after upload');
for(const phase of ['ready','reports','post'])for(const change of ['account','renewed-token','aba']){
  receipt=receiptFixture(phase);const pending=receipt.api.reconcileCrewCheckPushDevice();await receiptTick();
  if(change==='renewed-token')receipt.change('A','fixture-token-A-renewed');
  else {receipt.change('B');if(change==='aba')receipt.change('A');}
  receipt.release();await pending;
  assert.equal(receipt.calls.posts.length,phase==='post'?1:0,`${phase}/${change}: old receipt must not upload through a changed session`);
  assert.equal(receipt.calls.acks.length,0,`${phase}/${change}: stale completion must preserve worker reports for reconciliation`);
}
receipt=receiptFixture('reports');const changedInstallation=receipt.api.reconcileCrewCheckPushDevice();await receiptTick();
receipt.values.set('crewcheck:notification-installation:v1','different-fixture-device');receipt.release();await changedInstallation;
assert.equal(receipt.calls.posts.length,0);assert.equal(receipt.calls.acks.length,0);
receipt=receiptFixture('post-failure');await assert.rejects(()=>receipt.api.reconcileCrewCheckPushDevice());
assert.equal(receipt.calls.posts.length,1);assert.equal(receipt.calls.acks.length,0,'failed uploads retain worker receipts');
console.log('PASS receipt session fences: current success, account/token/ABA changes during ready/reports/upload, installation change; synthetic worker/HTTP only, zero real sends.');

// Real worker message handler + IndexedDB adapter + receipt uploader. Only
// browser primitives and HTTP are doubles; all receipt mutations run production code.
function receiptDatabase(state) {
 return {open(){const open={};queueMicrotask(()=>{open.result={transaction(){
  const tx={};let pending=0;const finish=()=>queueMicrotask(()=>{if(!pending)tx.oncomplete?.();});
  const request=run=>{const req={};pending++;queueMicrotask(()=>{req.result=run();req.onsuccess?.();pending--;finish();});return req;};
  const store={get:key=>request(()=>structuredClone(state.get(key))),put:(value,key)=>request(()=>state.set(key,structuredClone(value))),
   openCursor(){const entries=[...state];let index=0;const req={};const next=()=>{pending++;queueMicrotask(()=>{const item=entries[index++];req.result=item?{key:item[0],value:structuredClone(item[1]),continue:next}:null;req.onsuccess?.();pending--;finish();});};next();return req;}};
  tx.objectStore=()=>store;finish();return tx;
 }};open.onsuccess?.();});return open;}};
}
function receiptCasFixture({legacyWorker=false,duringUpload,failUpload=false}={}){
 const ownerId='receipt_owner',installationId='receipt_device';
 const envelope={schema:'crewcheck-notice-v1',ownerId,installationId,consentRevision:1,eventKey:'receipt_event',expiresAt:'2099-01-01T00:00:00Z',route:'/app'};
 const key=JSON.stringify([ownerId,envelope.eventKey,installationId,1]);
 const state=new Map([['event:'+key,{status:'display_api_resolved',expiresAt:envelope.expiresAt,report:{envelope,status:'display_api_resolved'}}]]);
 const window=new EventTarget();window.location={origin:'https://fixture.invalid'};
 class Scope{}const self=new Scope();self.location=window.location;self.indexedDB=receiptDatabase(state);
 const handlers={};self.addEventListener=(name,handler)=>handlers[name]=handler;
 vm.runInNewContext(fs.readFileSync('client/public/crewcheck-push-offline.js','utf8'),{self,ServiceWorkerGlobalScope:Scope,URL,Date});
 const store=self.CrewCheckPushOffline.indexedStore(self.indexedDB),messages=[],uploads=[];
 const send=(message,ports)=>{
  messages.push(message);
  // Already-installed older workers know only the unsafe key-only action.
  if(legacyWorker){
   if(message.action==='acknowledge-reports'){ports[0].postMessage({ok:false});return;}
   if(message.action==='acknowledge'){for(const key of message.keys)state.set(key,{...state.get(key),report:null});ports[0].postMessage({ok:true});return;}
  }
  handlers.message({data:message,ports,source:{url:'https://fixture.invalid/app',type:'window'},waitUntil(promise){promise.catch(error=>{throw error;});}});
 };
 const request=message=>new Promise(resolve=>send(message,[{postMessage:resolve}]));
 class Channel{constructor(){this.port1={onmessage:null};this.port2={postMessage:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};}}
 const navigator={onLine:true,serviceWorker:{ready:Promise.resolve({active:{postMessage:send}})}};
 const values=new Map([['crewcheck_auth_token','receipt_token'],['crewcheck_auth_user',JSON.stringify({id:ownerId})],['crewcheck:notification-installation:v1',installationId]]);
 const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const fetch=async(_url,options)=>{uploads.push(JSON.parse(options.body));if(duringUpload)await duringUpload({store,key,envelope});if(failUpload)throw Error('synthetic failure');return{ok:true,status:200,json:async()=>({ok:true})};};
 const module={exports:{}};vm.runInNewContext(compiled.outputFiles[0].text,{module,exports:module.exports,window,navigator,localStorage:storage,sessionStorage:storage,Event,CustomEvent:Event,URL,MessageChannel:Channel,console,fetch,setTimeout,clearTimeout});
 return{store,key,envelope,state,messages,uploads,request,upload:()=>module.exports.reconcileCrewCheckPushDevice()};
}
let cas=receiptCasFixture({duringUpload:({store,key,envelope})=>store.report(key,envelope,'clicked')});
await cas.upload();assert.equal(cas.uploads[0].reports[0].status,'display_api_resolved');
assert.equal((await cas.store.reports())[0]?.status,'clicked','ACK of uploaded display snapshot must preserve a concurrent click');
await cas.upload();assert.equal(cas.uploads[1].reports[0].status,'clicked');assert.equal((await cas.store.reports()).length,0,'later upload acknowledges the exact clicked snapshot');
cas=receiptCasFixture();await cas.upload();assert.equal((await cas.store.reports()).length,0,'unchanged successful snapshot acknowledged');
assert.equal(cas.messages.some(message=>message.action==='acknowledge'),false,'new client never emits unsafe key-only action');
cas=receiptCasFixture({failUpload:true});await assert.rejects(()=>cas.upload());assert.equal((await cas.store.reports()).length,1,'HTTP failure retains report');
cas=receiptCasFixture({legacyWorker:true});await cas.upload();assert.equal((await cas.store.reports()).length,1,'new client + old worker retains reports for an upgraded worker');
assert.equal(cas.messages.some(message=>message.action==='acknowledge'),false,'no legacy fallback');
cas=receiptCasFixture();const before=await cas.store.reports();
assert.equal((await cas.request({crewcheckPush:true,action:'acknowledge',keys:before.map(report=>report.key)})).ok,false,'old client + new worker refuses key-only ACK');
assert.equal((await cas.store.reports()).length,1);
await cas.request({crewcheckPush:true,action:'acknowledge-reports',reports:before.map(report=>({...report,envelope:{...report.envelope,consentRevision:2}}))});
assert.equal((await cas.store.reports()).length,1,'different envelope cannot clear same key');
await cas.request({crewcheckPush:true,action:'acknowledge-reports',reports:[null,'invalid',{key:'binding'}]});
assert.equal((await cas.store.reports()).length,1,'malformed snapshots ignored');
await cas.request({crewcheckPush:true,action:'acknowledge-reports',reports:before});
assert.equal((await cas.store.reports()).length,0);
await cas.request({crewcheckPush:true,action:'acknowledge-reports',reports:before});
assert.equal((await cas.store.reports()).length,0,'duplicate ACK is inert');
console.log('PASS real worker receipt CAS: concurrent click retained, exact snapshot cleared, failures/replay/malformed snapshots and mixed old/new bundles fail closed; synthetic HTTP and IndexedDB only.');
