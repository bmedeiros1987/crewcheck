import assert from'node:assert/strict';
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
    }else if(message.action==='acknowledge'){
      calls.acks.push(message.keys);ports[0].postMessage({ok:true});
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
