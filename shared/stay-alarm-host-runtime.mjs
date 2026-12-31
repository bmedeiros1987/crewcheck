import { stayAlarmIdentity } from './stay-alarm-adapter.mjs';
import { createAndroidStayAlarmAdapter, STAY_ANDROID_PROTOCOL } from './stay-alarm-android.mjs';

/** Prepared WebMessage transport. Caller supplies candidate auth only; native
 * host verifies the credential and returns trusted owner+epoch. No web timers
 * schedule alarms. Deadlines expire a session or a permission sample locally. */
export function createStayHostRuntime({port,readAccount,readToken,onState=()=>{},onPermission=()=>{},now=Date.now,timeout=10000,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
  if(!port?.postMessage||typeof readAccount!=='function'||typeof readToken!=='function')return null;
  let generation=0,sequence=0,adapter=null,session=null,leaseTimer=null;
  let permission='unknown',permissionRead=0,refreshAfterAuth=false,identityCurrent=null,permissionTimer=null;
  let activeScope=null,inactiveScope=null;
  const scopes=new Map();
  // A cancellation outlives the editor that asked for it. Until it settles, no
  // other caller may queue a new alarm for the same stay behind it.
  const cancelling=new Map();
  const settle=key=>{const left=cancelling.get(key)-1;if(left>0)cancelling.set(key,left);else cancelling.delete(key);};
  const jobs=scope=>{const id=JSON.stringify([scope.account,scope.epoch]);if(!scopes.has(id))scopes.set(id,{account:scope.account,epoch:scope.epoch,keys:new Set()});return scopes.get(id).keys;};
  const belongs=(key,scope)=>{try{const parts=key.split(':');return parts.length===3&&parts[0]==='stay-hotel-apz'&&decodeURIComponent(parts[1])===scope.account&&Boolean(decodeURIComponent(parts[2]));}catch{return false;}};
  const pending=new Map();
  const send=(action,extra={})=>new Promise((resolve,reject)=>{
    const id=`stay-${++sequence}`,timer=setTimer(()=>{pending.delete(id);reject(Error('host timeout'));},timeout);
    pending.set(id,{resolve,reject,timer,generation,action});
    try{port.postMessage(JSON.stringify({id,action,...extra}));}catch(error){pending.delete(id);clearTimer(timer);reject(error);}
  });
  const listener=event=>{try{
    const value=JSON.parse(event.data),request=pending.get(value.id);if(!request)return;
    pending.delete(value.id);clearTimer(request.timer);
    if(request.generation!==generation||value.state!==({authenticate:'verified',revoke:'revoked',suspend:'suspended',transact:'ok',capabilities:'ok'}[request.action]))request.reject(Error('host session unavailable'));
    else request.resolve(value.payload);
  }catch{}};
  port.addEventListener('message',listener);
  function clearPermissionTimer(){
    if(permissionTimer!==null)clearTimer(permissionTimer);
    permissionTimer=null;
  }
  function reset(retained=null){
    clearPermissionTimer();generation++;activeScope=null;inactiveScope=retained;adapter=null;session=null;
    permission='unknown';permissionRead++;refreshAfterAuth=false;identityCurrent=null;onState(false);if(leaseTimer!==null)clearTimer(leaseTimer);leaseTimer=null;
    for(const request of pending.values()){clearTimer(request.timer);request.reject(Error('session invalidated'));}pending.clear();}
  async function suspend(){const retained=activeScope||inactiveScope;reset(retained);try{await send('suspend');return {state:'native-suspended',cancelConfirmed:false};}catch{return {state:'suspension-unknown',cancelConfirmed:false};}}
  async function revoke(){const retained=activeScope||inactiveScope;reset(retained);try{await send('revoke',retained?{ownerId:retained.account,ownerEpoch:retained.epoch}:{});return {state:'native-revoked',cancelConfirmed:false};}catch{return {state:'revocation-unknown',cancelConfirmed:false};}}
  async function revokeScope(scope){
    // reset() rejects outstanding work before a new identity is verified.
    // A failed command for retained A must not reset B's in-flight login.
    if(activeScope!==scope&&(inactiveScope!==scope||scope.account!==readAccount()))
      return {state:'superseded-session',cancelConfirmed:false};
    return revoke();
  }
  // Settings is only a signal to read. Never inspect the journal here: inspect
  // can quarantine a job. This sample cannot create or extend a native session.
  async function refreshPermission(){
    // reset() clears this flag before a new login. An already queued login
    // continuation must also refresh if its response has just left pending.
    if(!activeScope){refreshAfterAuth=true;return;}
    const scope=activeScope,captured=session,read=++permissionRead,started=now();
    const current=()=>read===permissionRead && activeScope===scope && session===captured;
    clearPermissionTimer();permission='checking';onPermission();
    let next='unknown';
    try {
      if(!current() || !identityCurrent())return;
      const caps=JSON.parse(await send('capabilities'));
      const received=now();
      if(current() && identityCurrent() && caps?.protocol===STAY_ANDROID_PROTOCOL
        && caps.ownerId===scope.account && caps.ownerEpoch===scope.epoch
        && caps.featureEnabled===true && caps.atomicReplace===true && caps.acknowledgedCancel===true
        && caps.deliveryConfirmed===false && typeof caps.permissionGranted==='boolean'
        && Number.isSafeInteger(caps.leaseRemainingMillis) && caps.leaseRemainingMillis>0
        && caps.leaseRemainingMillis<=scope.leaseMillis
        && received>=started){
        // Even a delayed reply or a longer subsequent sample cannot extend access.
        scope.permissionUntil=Math.min(scope.permissionUntil,started+caps.leaseRemainingMillis);
        if(received>=scope.permissionUntil)return;
        next=caps.permissionGranted?'granted':'denied';
        if(scope.permissionUntil<scope.sessionUntil){
          permissionTimer=setTimer(()=>{
            if(!current())return;
            permissionTimer=null;permission='unknown';onPermission();
          },scope.permissionUntil-received);
        }
      }
    } catch { /* A missing response is never permission. Cancellation remains independent. */ }
    finally { if(current()){permission=next;onPermission();} }
  }
  const permissionState=()=>identityCurrent?.()?permission:'unknown';
  async function authenticate(){const retained=activeScope||inactiveScope;reset(retained);const captured=generation,account=readAccount(),token=readToken();
    if(!account||!token){await revoke();return false;}
    try{
      const raw=await send('authenticate',{token});const caps=JSON.parse(raw);
      if(captured!==generation)return false;
      if(account!==readAccount()||token!==readToken()||caps.ownerId!==account){void revoke();return false;}
      session=`${captured}:${caps.ownerEpoch}`;
      const scope={account,epoch:caps.ownerEpoch,cancelWrites:new Map()};
      const native={capabilities:()=>raw,transact:payload=>{
        if(activeScope!==scope)throw Error('superseded host');
        const command=JSON.parse(payload);
        // Access may have changed while the adapter waited for the revision.
        if(command.action==='replace' && permissionState()!=='granted')throw Error('permission unconfirmed');
        if(command.action==='cancel')scope.cancelWrites.set(command.key,command.operationId);
        return send('transact',{payload});
      }};
      adapter=createAndroidStayAlarmAdapter({enabled:true,native,activeAccount:readAccount,activeSession:()=>session});
      if(!adapter)return false;
      const remaining=caps.leaseRemainingMillis ?? 300000;
      if(!Number.isSafeInteger(remaining)||remaining<=0||remaining>18*3600000){void revoke();return false;}
      scope.leaseMillis=remaining;
      activeScope=scope;inactiveScope=null;
      const verifiedAt=now();
      scope.permissionUntil=scope.sessionUntil=verifiedAt+remaining;
      identityCurrent=()=>account===readAccount() && token===readToken()
        && now()>=verifiedAt && now()<scope.permissionUntil;
      permission=caps.permissionGranted===true?'granted':caps.permissionGranted===false?'denied':'unknown';
      if(refreshAfterAuth){refreshAfterAuth=false;void refreshPermission();}
      onState(true);leaseTimer=setTimer(()=>{void suspend();},remaining);
      return true;
    }catch{if(captured===generation){adapter=null;session=null;}return false;}
  }
  return {authenticate,revoke,suspend,refreshPermission,permissionState,
    async replace(input){const current=adapter,scope=activeScope;
      if(!current||!scope)return {state:'not-programmed',reason:'native-host-unavailable',key:input.key};
      if(!belongs(input.key,scope))return {state:'not-programmed',reason:'owner-epoch-mismatch',key:input.key};
      if(permissionState()!=='granted')return {state:'not-programmed',reason:'permission-unconfirmed',key:input.key};
      if(cancelling.has(input.key))return {state:'not-programmed',reason:'cancellation-pending',key:input.key};
      jobs(scope).add(input.key);return current.replace(input);
    },
    async cancel(input){const current=adapter,scope=activeScope;
      if(!current||!scope)return {state:'unknown',reason:'native-cancellation-unconfirmed',key:input.key};
      if(!belongs(input.key,scope))return {state:'unknown',reason:'owner-epoch-mismatch',key:input.key};
      const before=scope.cancelWrites.get(input.key);
      jobs(scope).add(input.key);
      cancelling.set(input.key,(cancelling.get(input.key)||0)+1);
      let result;
      try{result=await current.cancel(input);}finally{settle(input.key);}
      if(result.state==='cancelled'&&result.key===input.key)jobs(scope).delete(input.key);
      else {
        // A renewal or suspension can interrupt a read-only inspect. Do not
        // revoke the incoming login or the other stays for that stale read. An uncertain write still fences
        // the retained scope, even if the account identifier is unchanged.
        const supersededRead=activeScope!==scope && before===scope.cancelWrites.get(input.key)
          && [...pending.values()].some(request=>['authenticate','suspend'].includes(request.action));
        if(!supersededRead)await revokeScope(scope);
      }
      return result;
    },
    atomicReplace:true,acknowledgedCancel:true,
    async invalidate(){const current=adapter,scope=activeScope;
      if(!current||!scope){
        if(inactiveScope){
          if(inactiveScope.account!==readAccount())return {state:'superseded-session',cancelConfirmed:false};
          return revokeScope(inactiveScope);
        }
        // A cold page with failed/pending authentication knows no native epoch,
        // not that the durable journal is empty. Revoke without invented scope;
        // native accepts only without an active online owner and advances its
        // generation so late verification cannot resurrect the old authority.
        // reset() also fences pending web receipts. Rejection/timeout stays
        // unknown; never retry by suspending a possibly newer online owner.
        return revoke();
      }
      if(scope.account!==readAccount())return {state:'superseded-session',cancelConfirmed:false};
      const programmed=jobs(scope);
      // This map contains only calls observed by this page, never a complete
      // native journal inventory. Empty after reopening cannot authorize jobs.
      if(!programmed.size)return revokeScope(scope);
      session=`${session}:edit-${++sequence}`;
      for(const key of [...programmed]){
        if(activeScope!==scope)return {state:'superseded-session',cancelConfirmed:false};
        const result=await current.cancel({key});
        if(result.state==='cancelled'&&result.key===key)programmed.delete(key);
        else return revokeScope(scope);
      }
      // Cancelled known keys do not prove that an older native job is absent.
      // Tombstone this exact scope; a newer account/epoch is fenced above and
      // by revokeScope. Revalidation uses the existing explicit UI action.
      return revokeScope(scope);
    },
    cancelPending:({accountId,eventId})=>Boolean(accountId&&eventId)&&cancelling.has(stayAlarmIdentity(accountId,eventId)),
    uncertainKeys:()=>[...scopes.values()].flatMap(scope=>[...scope.keys]),
    uncertainJobs:()=>[...scopes.values()].flatMap(scope=>[...scope.keys].map(key=>({key,account:scope.account,epoch:scope.epoch}))),
    permission:()=>permissionState()==='granted',close(){void suspend();port.removeEventListener('message',listener);},ready:()=>Boolean(adapter),session:()=>session};
}
