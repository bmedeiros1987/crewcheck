import assert from'node:assert/strict';
import vm from'node:vm';
import{build}from'esbuild';
const compiled=await build({entryPoints:['client/src/lib/pwaUpdateCoordinator.ts'],bundle:true,platform:'node',format:'cjs',write:false});
const id='a'.repeat(20);const turn=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
function fixture({waiting=true,mode='accept',native=false,served=true}={}){
 const timers=new Map(),storage=new Map();let tick=0,sends=0,checks=0,closed=0,now=Date.now(),holdInfo=false,currentId=id;const pendingInfo=[];
 class Clock extends Date{static now(){return now;}}
 class Target extends EventTarget{listeners=new Map();addEventListener(name,fn,...args){if(!this.listeners.has(name))this.listeners.set(name,new Set());this.listeners.get(name).add(fn);super.addEventListener(name,fn,...args);}removeEventListener(name,fn,...args){this.listeners.get(name)?.delete(fn);super.removeEventListener(name,fn,...args);}}
 const worker={postMessage(value,ports){if(value.type==='CREWCHECK_UPDATE_INFO'){const reply=()=>ports[0].postMessage({ready:true,served,buildId:currentId});if(holdInfo)pendingInfo.push(reply);else queueMicrotask(reply);}else{assert.equal(value.type,'CREWCHECK_ACTIVATE_UPDATE');sends++;if(mode!=='drop')queueMicrotask(()=>ports[0].postMessage({accepted:mode==='accept',buildId:currentId}));}}};
 const registration=new Target();Object.assign(registration,{waiting:waiting?worker:null,installing:null,update:async()=>{checks++;throw Error('synthetic offline update failure');}});
 const sw=new Target();Object.assign(sw,{ready:Promise.resolve(registration),controller:worker});
 const document=new Target();document.visibilityState="visible";const navigator={serviceWorker:sw,onLine:true};const window=new Target();Object.assign(window,{AndroidCrewCheckNative:native?{}:undefined,setInterval:()=>999,clearInterval(){},setTimeout:(run,ms)=>{timers.set(++tick,{run,ms});return tick;},clearTimeout:key=>timers.delete(key),location:{reload(){throw Error('Reload forbidden');}}});
 class Channel{constructor(){this.port1={close(){closed++;},onmessage:null};this.port2={close(){closed++;},postMessage:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};}}
 const localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
 const module={exports:{}};vm.runInNewContext(compiled.outputFiles[0].text,{module,exports:module.exports,window,document,navigator,localStorage,MessageChannel:Channel,setTimeout:window.setTimeout,clearTimeout:window.clearTimeout,Date:Clock,JSON,Set});
 const stop=module.exports.installPwaUpdateCoordinator();return{setServed(value){served=value;},setBuild(value){currentId=value;},holdInfo(){holdInfo=true;},pendingInfo,advance(ms){now+=ms;},api:module.exports,stop,window,document,navigator,sw,registration,timers,sends:()=>sends,checks:()=>checks,closed:()=>closed,fire(ms){for(const[k,v]of [...timers])if(v.ms===ms){timers.delete(k);v.run();}}};
}
let count=0;const eq=(a,b,label)=>{count++;assert.deepEqual(a,b,label);};
for(const mode of ['reject','drop']){
 const f=fixture({mode});await turn();eq(f.api.pwaUpdateSnapshot().phase,'available');eq(f.sends(),0,'discovery never activates');const request=f.api.requestPwaUpdate();if(mode==='drop')f.fire(5000);eq(await request,false);eq(f.api.pwaUpdateSnapshot().phase,'error');eq(f.sends(),1,'failure never retries automatically');f.stop();
}
{
 const f=fixture();await turn();eq(await f.api.requestPwaUpdate(),true);eq(f.api.pwaUpdateSnapshot().phase,'activating','ACK is not controller confirmation');f.window.dispatchEvent(new Event('online'));await turn();eq(f.api.pwaUpdateSnapshot().phase,'activating','online inspection cannot erase activation');f.fire(15000);eq(f.api.pwaUpdateSnapshot().phase,'error','missing controller change times out without reload');eq(f.sends(),1);f.stop();
}
{
 const f=fixture({mode:'drop'});await turn();const request=f.api.requestPwaUpdate();f.stop();const prior=f.api.pwaUpdateSnapshot();f.fire(5000);eq(await request,false);eq(f.api.pwaUpdateSnapshot(),prior,'late failed request cannot change stopped coordinator');eq([...f.window.listeners.values()].reduce((n,s)=>n+s.size,0),0,'window listeners released');eq([...f.sw.listeners.values()].reduce((n,s)=>n+s.size,0),0,'controller listener released');
}
{
 const f=fixture({waiting:false});await turn();eq(f.api.pwaUpdateSnapshot().phase,'idle');f.window.dispatchEvent(new Event('online'));await turn();eq(f.checks(),1);eq(f.api.pwaUpdateSnapshot().phase,'idle','failed check/release announcement cannot invent downloaded offer');eq(await f.api.requestPwaUpdate(),false);eq(f.sends(),0);f.stop();
}
{
 const f=fixture();await turn();f.navigator.onLine=false;f.window.dispatchEvent(new Event('offline'));eq(await f.api.requestPwaUpdate(),false);eq(f.sends(),0);f.navigator.onLine=true;f.window.dispatchEvent(new Event('online'));await turn();f.api.deferPwaUpdate();eq(f.api.pwaUpdateSnapshot().deferred,true);f.window.dispatchEvent(new Event('offline'));eq(f.api.pwaUpdateSnapshot().deferred,true,'offline/online does not undo defer');f.stop();
}
{
 const f=fixture({native:true});await turn();eq(f.api.pwaUpdateSnapshot().phase,'idle');eq(await f.api.requestPwaUpdate(),false);eq(f.sends(),0,'native shell does not activate PWA updates');f.stop();
}
{const f=fixture();await turn();await f.api.requestPwaUpdate();f.holdInfo();f.sw.dispatchEvent(new Event('controllerchange'));f.window.dispatchEvent(new Event('online'));await turn();eq(f.api.pwaUpdateSnapshot().phase,'activating');for(const reply of f.pendingInfo)reply();await turn();eq(f.api.pwaUpdateSnapshot().phase,'ready','online inspection cannot invalidate completed controller confirmation');f.fire(15000);eq(f.api.pwaUpdateSnapshot().phase,'ready','old activation timeout cannot overwrite ready');f.stop();}
{const f=fixture();await turn();await f.api.requestPwaUpdate();f.sw.dispatchEvent(new Event('controllerchange'));await turn();eq(f.api.pwaUpdateSnapshot().phase,'ready','A confirmed');f.setBuild('b'.repeat(20));f.window.dispatchEvent(new Event('online'));await turn();eq(f.api.pwaUpdateSnapshot().phase,'available','B can be offered after A ready');eq(f.api.pwaUpdateSnapshot().buildId,'b'.repeat(20));f.api.deferPwaUpdate();eq(f.api.pwaUpdateSnapshot().deferred,true,'B deferred');f.setBuild('c'.repeat(20));f.window.dispatchEvent(new Event('online'));await turn();eq(f.api.pwaUpdateSnapshot().phase,'available','C available in same tab');eq(f.api.pwaUpdateSnapshot().deferred,false,'B deferral does not hide C');eq(await f.api.requestPwaUpdate(),true,'C can activate');f.sw.dispatchEvent(new Event('controllerchange'));await turn();eq(f.api.pwaUpdateSnapshot().phase,'ready');eq(f.api.pwaUpdateSnapshot().buildId,'c'.repeat(20));f.fire(15000);eq(f.api.pwaUpdateSnapshot().phase,'ready');f.stop();}
{const f=fixture();await turn();f.api.deferPwaUpdate();f.advance(48*3600000);f.window.dispatchEvent(new Event('online'));await turn();eq(f.api.pwaUpdateSnapshot().deferred,false,'memory defer expires in open tab');f.stop();}
{
 const f=fixture();await turn();await f.api.requestPwaUpdate();f.setBuild('b'.repeat(20));
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error','controller for another build cannot confirm A');
 eq(f.sends(),1,'no implicit retry');f.stop();
}
{
 const f=fixture();await turn();await f.api.requestPwaUpdate();
 f.sw.controller={...f.sw.controller};f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error','different controller with same build id cannot confirm an activation');f.stop();
}
{
 const f=fixture({served:false});await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'idle','cache-only worker cannot make an offer');
 eq(await f.api.requestPwaUpdate(),false);f.stop();
}
{
 const f=fixture();await turn();f.document.visibilityState='hidden';f.document.dispatchEvent(new Event('visibilitychange'));
 await turn();eq(f.checks(),0,'background does not trigger a check');f.setBuild('b'.repeat(20));
 f.document.visibilityState='visible';f.document.dispatchEvent(new Event('visibilitychange'));
 f.window.dispatchEvent(new Event('pageshow'));await turn();eq(f.checks(),1,'coalesce visible + restored page checks');
 eq(f.api.pwaUpdateSnapshot().buildId,'b'.repeat(20),'a resumed tab learns the new build without reloading');
 eq(f.sends(),0,'foreground is not consent');f.api.deferPwaUpdate();eq(await f.api.requestPwaUpdate(),false,'deferred consent cannot be replayed');
 f.stop();eq([...f.document.listeners.values()].reduce((n,s)=>n+s.size,0),0,'document listeners released');
}
{
 const f=fixture();await turn();
 const release=f.api.installPwaUpdateCoordinator();
 eq(f.sw.listeners.get('controllerchange').size,1,'App and offline bootstrap share one listener');
 release();release();
 eq(f.sw.listeners.get('controllerchange').size,1,'releasing one client cannot stop its peer');
 f.stop();
 eq(f.sw.listeners.get('controllerchange').size,0,'last owner unregisters');
}
// Keep the build id constant. The replacement need not implement the live-proof protocol.
for(const phase of ['available','error']){
 const f=fixture({mode:phase==='error'?'reject':'accept'});await turn();
 if(phase==='error')eq(await f.api.requestPwaUpdate(),false);
 eq(f.api.pwaUpdateSnapshot().phase,phase);
 const pending=[];let activations=0;
 const replacement={postMessage(value,[port]){
   if(value.type==='CREWCHECK_UPDATE_INFO'){
     pending.push(proof=>port.postMessage({ready:true,buildId:id,...proof}));
     return;
   }
   eq(value.type,'CREWCHECK_ACTIVATE_UPDATE');
   activations++;port.postMessage({accepted:true,buildId:id});
 }};
 f.registration.waiting=replacement;
 // A tap can arrive even before the statechange listener starts inspecting the replacement.
 const stale=f.api.requestPwaUpdate();
 eq(activations,0,'old consent must never reach another waiting worker with the same buildId');
 eq(await stale,false);eq(f.api.pwaUpdateSnapshot().phase,'idle');
 eq(pending.length,1,'a mismatched click must request fresh proof only');
 eq(await f.api.requestPwaUpdate(),false,'cannot accept pending proof');
 pending.shift()({});await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'idle','a legacy reply cannot restore the offer');
 f.registration.dispatchEvent(new Event('updatefound'));
 pending.shift()({served:true});await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'available','replacement has its own verified offer');
 eq(activations,0,'new proof cannot replay the original tap');
 eq(await f.api.requestPwaUpdate(),true,'a new explicit tap can activate the replacement');
 eq(activations,1);f.registration.waiting=null;f.sw.controller=replacement;
 f.sw.dispatchEvent(new Event('controllerchange'));pending.shift()({served:true});await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'ready');f.stop();
}
{
 const f=fixture();await turn();f.holdInfo();
 const original=f.registration.waiting;
 f.registration.dispatchEvent(new Event('updatefound'));
 f.registration.waiting={...original};
 f.registration.dispatchEvent(new Event('updatefound'));
 f.pendingInfo.shift()();await turn();
 eq(await f.api.requestPwaUpdate(),false,'late INFO from the replaced worker grants no consent');
 eq(f.sends(),0);f.pendingInfo.shift()();await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'available');eq(f.sends(),0);f.stop();
}
{
 const f=fixture();await turn();await f.api.requestPwaUpdate();
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'ready');
 f.registration.waiting={...f.sw.controller};
 f.registration.dispatchEvent(new Event('updatefound'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'available','a distinct worker can be offered after a same-id takeover');
 eq(f.sends(),1,'previous consent stays with the original worker');f.stop();
}
for(const tap of [false,true]){
 const f=fixture();await turn();f.holdInfo();
 f.sw.dispatchEvent(new Event('controllerchange'));
 f.registration.waiting={...f.sw.controller};
 f.registration.dispatchEvent(new Event('updatefound'));
 const [oldController,newOffer]=f.pendingInfo;
 newOffer();await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'available');
 if(tap)eq(await f.api.requestPwaUpdate(),true);
 oldController();await turn();
 eq(f.api.pwaUpdateSnapshot().phase,tap?'activating':'available','late controller info cannot overwrite another offer or activation');
 eq(f.sends(),tap?1:0);f.stop();
}
// Tab B only saw the offer. Tab A consumed it before B could prove publication.
for(const retry of ['online','tap']){
 const f=fixture();await turn();const worker=f.registration.waiting;
 f.registration.waiting=null;f.setServed(false);
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error','an unproven takeover is no longer a waiting offer');
 eq(f.api.pwaUpdateSnapshot().buildId,id,'keep the originally offered build for verification');
 f.setServed(true);f.setBuild('b'.repeat(20));
 eq(await f.api.requestPwaUpdate(),false,'another build cannot confirm the observed offer');
 f.setBuild(id);f.sw.controller={...worker};
 eq(await f.api.requestPwaUpdate(),false,'same build on another controller is not proof');
 f.sw.controller=worker;
 if(retry==='online')f.window.dispatchEvent(new Event('online'));
 else eq(await f.api.requestPwaUpdate(),true,'manual retry verifies the observed controller');
 await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'ready','a peer can verify the active controller after publication recovers');
 eq(f.sends(),0,'the observing tab never issues activation');f.stop();
}
for(const action of ['tap','pageshow','online']){
 const f=fixture();await turn();const peer=f.registration.waiting;
 f.registration.waiting=null;f.sw.controller={...peer};
 if(action==='tap')eq(await f.api.requestPwaUpdate(),false,'a stale click never activates');
 else f.window.dispatchEvent(new Event(action));
 await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'idle','hide the stale offer before controllerchange');
 f.setServed(false);f.sw.controller=peer;
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error',action+' preserves the original peer verification');
 f.setServed(true);f.window.dispatchEvent(new Event('online'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'ready','the exact controller can still be verified after '+action);
 eq(f.sends(),0,'no peer activation after '+action);f.stop();
}
{
 const f=fixture();await turn();f.registration.waiting=null;f.setServed(false);
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error','the original peer proof failed');
 f.sw.controller={...f.sw.controller};f.setServed(true);
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'idle','rollback retires the obsolete peer warning without confirming a different controller');
 eq(await f.api.requestPwaUpdate(),false,'a stale retry cannot target the new controller');
 eq(f.sends(),0,'rollback never grants consent');f.stop();
}
for(const change of ['controller','build']){
 const f=fixture();await turn();f.registration.waiting=null;f.holdInfo();
 f.sw.dispatchEvent(new Event('controllerchange'));
 if(change==='controller')f.sw.controller={...f.sw.controller};
 else f.setBuild('b'.repeat(20));
 f.sw.dispatchEvent(new Event('controllerchange'));
 for(const reply of f.pendingInfo.reverse())reply();await turn();
 eq(f.api.pwaUpdateSnapshot().phase,change==='controller'?'idle':'error','repeated controllerchange cannot substitute the observed '+change);
 eq(f.sends(),0,'an interrupted peer check still cannot activate');f.stop();
}
{
 const f=fixture();await turn();const original=f.registration.waiting;
 f.registration.waiting=null;f.holdInfo();
 f.sw.dispatchEvent(new Event('controllerchange'));
 const oldProof=f.pendingInfo.shift();
 f.registration.waiting={...original};f.registration.dispatchEvent(new Event('updatefound'));
 f.pendingInfo.shift()();await turn();
 const newer=f.api.pwaUpdateSnapshot();
 eq(newer.phase,'available','a same-build replacement can be offered while peer verification is pending');
 oldProof();await turn();
 eq(f.api.pwaUpdateSnapshot(),newer,'delayed peer proof cannot replace a newer offer');
 f.sw.dispatchEvent(new Event('controllerchange'));
 for(const reply of f.pendingInfo)reply();await turn();
 eq(f.api.pwaUpdateSnapshot(),newer,'a late event from the active controller cannot erase a waiting replacement');
 eq(f.sends(),0,'no consent is transferred to a replacement');f.stop();
}
for(const retry of ['online','tap']){
 const f=fixture();await turn();await f.api.requestPwaUpdate();
 f.registration.waiting=null; f.setServed(false);
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error','controller without live proof is not ready');
 f.setServed(true);
 if(retry==='online')f.window.dispatchEvent(new Event('online'));
 else eq(await f.api.requestPwaUpdate(),true,'retry confirms the active worker');
 await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'ready','reconnected after activation with no waiting worker');
 eq(f.sends(),1,'retry never resubmits activation');f.stop();
}
{
 const f=fixture();await turn();await f.api.requestPwaUpdate();
 f.registration.waiting=null;f.fire(15000);f.setBuild('c'.repeat(20));
 f.sw.dispatchEvent(new Event('controllerchange'));await turn();
 eq(f.api.pwaUpdateSnapshot().phase,'error','a different build after timeout cannot complete the old request');
 eq(await f.api.requestPwaUpdate(),false,'wrong active worker is not accepted');
 eq(f.sends(),1);f.stop();
}
const module={exports:{}};vm.runInNewContext(compiled.outputFiles[0].text,{module,exports:module.exports});eq(typeof module.exports.installPwaUpdateCoordinator(),'function','SSR safe');eq(module.exports.pwaUpdateServerSnapshot().phase,'idle');
console.log(`PASS ${count} update failure/lifecycle assertions: rejected/dropped ACK, missing controllerchange, no replay/reload, stopped responses/listener cleanup, offline/defer, failed check versus download, native and SSR; isolated APIs only.`);
