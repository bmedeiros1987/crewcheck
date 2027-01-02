type UpdatePhase='idle'|'available'|'activating'|'ready'|'error';
export type PwaUpdateState={phase:UpdatePhase;buildId:string;online:boolean;deferred:boolean;offerId:number};
const DAY=86400000,KEY='crewcheck_pwa_update_defer_v1';
let state:PwaUpdateState={phase:'idle',buildId:'',online:true,deferred:false,offerId:0},registration:ServiceWorkerRegistration|null=null;
// A script-only replacement can have the same HTML and asset fingerprint.
let offered:ServiceWorker|null=null,offerId=0;
let verification:{worker:ServiceWorker;peer:boolean}|null=null,attempt=0;
let shared:{users:number;stop:()=>void;inspect:()=>Promise<void>}|null=null;
let lifecycle=0,activationTimer:number|undefined;
const listeners=new Set<()=>void>();
const notify=()=>listeners.forEach(listener=>listener());
function deferred(id:string){if(memoryDefer.id===id&&id&&memoryDefer.until>Date.now())return true;try{const saved=JSON.parse(localStorage.getItem(KEY)||'null');return saved?.id===id&&Number.isFinite(saved.until)&&saved.until>Date.now()&&saved.until<=Date.now()+DAY;}catch{return false;}}
function publish(phase:UpdatePhase,id=state.buildId){
 if(phase==='idle'||phase==='ready')offered=null;
 // An observer holds the pair even while its obsolete offer is hidden.
 // Superseding offers, a reset and a confirmed takeover retire it.
 if(phase==='available'||phase==='ready'||!id)verification=null;
 if(phase!=='activating'&&activationTimer!==undefined){
   window.clearTimeout(activationTimer);
   activationTimer=undefined;
 }
 state={phase,buildId:id,online:typeof navigator==='undefined'||navigator.onLine!==false,deferred:deferred(id),offerId};
 notify();
}
export const pwaUpdateSnapshot=()=>state;
export const subscribePwaUpdate=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
export const pwaUpdateServerSnapshot=()=>INITIAL;
const INITIAL:PwaUpdateState={phase:'idle',buildId:'',online:true,deferred:false,offerId:0};
let memoryDefer={id:'',until:0};
export function deferPwaUpdate(){memoryDefer={id:state.buildId,until:Date.now()+DAY};try{localStorage.setItem(KEY,JSON.stringify({id:state.buildId,until:Date.now()+DAY}));}catch{}state={...state,deferred:true};notify();}
function message(worker:ServiceWorker,value:unknown):Promise<any>{return new Promise((resolve,reject)=>{const channel=new MessageChannel();const timer=setTimeout(()=>{channel.port1.close();channel.port2.close();reject(Error('worker acknowledgement timed out'));},5000);channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data);};try{worker.postMessage(value,[channel.port2]);}catch(error){clearTimeout(timer);channel.port1.close();channel.port2.close();reject(error);}});}
async function info(worker:ServiceWorker){const value=await message(worker,{type:'CREWCHECK_UPDATE_INFO'});return value?.ready===true&&value.served===true&&/^[a-f0-9]{20}$/.test(value.buildId||'')?value.buildId:null;}
// If takeover succeeded but its publication check failed, there is no
// waiting worker to activate. A retry must only verify the original controller.
async function confirmTakeover(){
 const target=verification,worker=target?.worker, buildId=state.buildId, generation=lifecycle;
 if(!worker||navigator.serviceWorker.controller!==worker||navigator.onLine===false)return false;
 const id=await info(worker).catch(()=>null);
 if(generation!==lifecycle||state.phase!=='error'||target!==verification
   ||worker!==navigator.serviceWorker.controller||buildId!==state.buildId||id!==buildId)return false;
 publish('ready',buildId);
 return true;
}
export async function requestPwaUpdate(){
 if(state.deferred||nativeUpdateShell()||navigator.onLine===false||!['available','error'].includes(state.phase))return false;
 const worker=registration?.waiting;
 if(!worker&&state.phase==='error')return confirmTakeover();
 if(!worker||worker!==offered){
   // Discover a replacement, but never continue this click after the new proof.
   void shared?.inspect();
   return false;
 }
 const id=state.buildId,generation=lifecycle,token=++attempt;
 const current=()=>generation===lifecycle&&token===attempt&&state.phase==='activating';
 verification={worker,peer:false};
 publish('activating',id);
 try{
   const result=await message(worker,{type:'CREWCHECK_ACTIVATE_UPDATE',buildId:id});
   if(generation!==lifecycle||token!==attempt)return false;
   if(result?.accepted!==true||result.buildId!==id)throw Error('activation not accepted');
   if(current())activationTimer=window.setTimeout(()=>{if(current())publish('error',id);},15000);
   return true;
 }catch{
   if(current())publish('error',id);
   return false;
 }
}
export function nativeUpdateShell(){if(typeof window==='undefined')return false;const host=window as Window&{Capacitor?:{isNativePlatform?:()=>boolean}};return Boolean(host.AndroidCrewCheckNative||host.CrewCheckNative||host.Capacitor?.isNativePlatform?.());}
/** Explicit consent only. Never reloads this tab or another tab. */
export function installPwaUpdateCoordinator(options:{checkIntervalMs?:number;idleMs?:number}={}):()=>void{
 if(typeof window==='undefined'||!('serviceWorker'in navigator)||nativeUpdateShell())return()=>{};
 // App and offline bootstrap both use this coordinator. The last owner detaches it.
 const owner=shared??(shared={users:0,...startCoordinator(options)});
 owner.users++;
 let released=false;
 return()=>{
   if(released)return;
   released=true;
   if(--owner.users===0){owner.stop();shared=null;verification=null;}
 };
}
function startCoordinator(options:{checkIntervalMs?:number;idleMs?:number}){
 const generation=++lifecycle;publish('idle','');let initialController=navigator.serviceWorker.controller;
 let stopped=false,sequence=0,controllerSequence=0,activeRegistration:ServiceWorkerRegistration|null=null,installing:ServiceWorker|null=null;
 // The waiting slot can disappear before controllerchange reaches this tab.
 // Retain the exact worker and build for INFO only; idle retires the button.
 const retirePeerOffer=()=>{
   if(offered)verification={worker:offered,peer:true};
   publish('idle');
 };
 const inspect=async()=>{
   const ticket=++sequence, waiting=activeRegistration?.waiting;
   if((state.phase==='available'||state.phase==='error')&&waiting&&waiting!==offered){
     publish('idle','');
   }
   if(!waiting){
     if(state.phase==='available')retirePeerOffer();
     else{
       offered=null;
       if(state.phase==='error'&&navigator.onLine!==false)await confirmTakeover();
     }
     return;
   }
   const id=await info(waiting).catch(()=>null);
   if(stopped||ticket!==sequence||activeRegistration?.waiting!==waiting||state.phase==='activating')return;
   if(!id){
     if(state.phase==='available'||state.phase==='error')publish('idle','');
     return;
   }
   if(state.phase==='ready'&&state.buildId===id&&waiting===navigator.serviceWorker.controller)return;
   if(offered!==waiting||state.buildId!==id)offerId++;
   offered=waiting;
   publish('available',id);
 };
 const changed=()=>{if(installing?.state==='installed')void inspect();};
 const found=()=>{installing?.removeEventListener('statechange',changed);installing=activeRegistration?.installing||null;installing?.addEventListener('statechange',changed);void inspect();};
 const attach=(next:ServiceWorkerRegistration)=>{if(stopped)return;if(activeRegistration!==next){activeRegistration?.removeEventListener('updatefound',found);activeRegistration=next;registration=next;next.addEventListener('updatefound',found);}found();};
 let checking=false;
 const check=async()=>{
   if(stopped||checking||navigator.onLine===false)return;
   checking=true;
   try{
     const next=activeRegistration||await navigator.serviceWorker.ready;
     if(stopped)return;
     if(activeRegistration!==next)attach(next);
     await next.update();
   }catch{/* An update check alone never makes an offer. */}
   finally{if(!stopped)await inspect();checking=false;}
 };
 const resume=()=>{if(document.visibilityState==='visible')void check();};
 const controller=async()=>{
   const ticket=++controllerSequence, worker=navigator.serviceWorker.controller;
   const observedOffer=offerId, observedAttempt=attempt;
   if(!worker){if(verification?.peer)publish('idle','');return;}
   if(!initialController&&state.phase==='idle'&&!verification){initialController=worker;return;}
   initialController=worker;
   const waiting=activeRegistration?.waiting;
   if(state.phase==='available'&&waiting&&waiting!==worker){
     // A late controller event cannot retire a newer offer, even for the same build.
     if(waiting!==offered)void inspect();
     return;
   }
   if(state.phase==='available'&&!waiting)retirePeerOffer();
   if(verification?.peer&&worker!==verification.worker){
     // A rollback supersedes the observed takeover, not the user's own request.
     publish('idle','');
     return;
   }
   const id=await info(worker).catch(()=>null);
   if(stopped||ticket!==controllerSequence||navigator.serviceWorker.controller!==worker
     ||observedOffer!==offerId||observedAttempt!==attempt)return;
   if(verification&&(worker!==verification.worker||id!==state.buildId)){
     publish('error');
     return;
   }
   if(id)publish('ready',id);
 };
 const online=()=>{publish(state.phase);void check();},offline=()=>publish(state.phase),storage=(event:StorageEvent)=>{if(event.key===null||event.key===KEY)publish(state.phase);};
 window.addEventListener('pageshow',resume);
 document.addEventListener('visibilitychange',resume);
 navigator.serviceWorker.addEventListener('controllerchange',controller);window.addEventListener('online',online);window.addEventListener('offline',offline);window.addEventListener('storage',storage);
 void navigator.serviceWorker.ready.then(attach).catch(()=>{});const timer=window.setInterval(check,Math.max(60000,options.checkIntervalMs||900000));
 const stop=()=>{
   window.removeEventListener('pageshow',resume);
   document.removeEventListener('visibilitychange',resume);
   stopped=true;sequence++;controllerSequence++;if(generation===lifecycle){lifecycle++;if(activationTimer!==undefined)window.clearTimeout(activationTimer);}window.clearInterval(timer);activeRegistration?.removeEventListener('updatefound',found);installing?.removeEventListener('statechange',changed);navigator.serviceWorker.removeEventListener('controllerchange',controller);window.removeEventListener('online',online);window.removeEventListener('offline',offline);window.removeEventListener('storage',storage);if(registration===activeRegistration)registration=null;};
 return{inspect,stop};
}
