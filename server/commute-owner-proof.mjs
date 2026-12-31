// Generation-scoped commute authority. The existing state table holds metadata,
// not route coordinates; the monitor row supplies the immutable route digest.
import {createHash,randomUUID} from 'node:crypto';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const parse=value=>{try{return typeof value==='string'?JSON.parse(value):value;}catch{return null;}};
const fail=(code,status=409)=>Object.assign(new Error(code),{code,status});
const id=value=>String(value??'');
const epoch=value=>new Date(value).getTime();
const valid=owner=>typeof owner?.email==='string'&&typeof owner?.generation==='string'&&owner.generation.length>0;
export const commuteOwnerKey=monitorId=>'commute-monitor-owner:'+id(monitorId);
export const generationCommuteRouteKey=(generation,origin,destination,mode)=>hash([generation,...[origin,destination,mode].map(x=>String(x).trim().toLowerCase())]);
const digest=row=>hash([id(row.id),row.email,row.route_key,row.origin,row.destination,row.travel_mode,epoch(row.presentation_at),Number(row.margin_minutes)]);
const matches=(proof,row,owner)=>Boolean(proof?.version===1&&row&&proof.email===owner.email&&proof.ownerGeneration===owner.generation&&row.email===owner.email&&proof.id===id(row.id)&&proof.digest===digest(row)&&row.route_key===generationCommuteRouteKey(owner.generation,row.origin,row.destination,row.travel_mode)&&typeof proof.revision==='string');
const same=(a,b)=>a?.revision===b?.revision&&a?.digest===b?.digest&&a?.ownerGeneration===b?.ownerGeneration;
export function createCommuteOwnerProof({db,clock=Date.now}){
  async function tx(owner,callback){
    const current=()=>owner.expiresAt===undefined||clock()<owner.expiresAt;
    if(!valid(owner)||!current())throw fail('AUTH_REQUIRED',401);
    const c=await db.getConnection();let committed=false,begun=false,discard=false;
    try{
      try{await c.beginTransaction();begun=true;}catch(e){discard=true;throw e;}
      const [profiles]=await c.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[owner.email]);
      if(profiles.length!==1||profiles[0].public_id!==owner.generation||!current())throw fail('STALE_OWNER_GENERATION',401);
      const get=async key=>{const [rows]=await c.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[key]);return parse(rows[0]?.payload);};
      const set=async(key,proof,create=false)=>{
        const [result]=await c.query(create?'INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES(?,?,NOW(3))':'UPDATE crewcheck_telegram_state SET payload=?,updated_at=NOW(3) WHERE state_key=?',create?[key,JSON.stringify(proof)]:[JSON.stringify(proof),key]);
        if(result.affectedRows!==1)throw fail('COMMUTE_WRITE_UNCONFIRMED');
      };
      const link=async()=>{
        const record=await get('link-email:'+owner.email);
        const validLink=r=>r?.email===owner.email&&r.ownerGeneration===owner.generation&&/^[1-9][0-9]{0,19}$/.test(id(r.chatId))&&/^cc_[A-Za-z0-9_-]{16,}$/.test(r.code||'');
        if(!validLink(record))return null;
        for(const key of ['link-chat:'+id(record.chatId),'link-code:'+record.code]){
          const alias=await get(key);if(!validLink(alias)||id(alias.chatId)!==id(record.chatId)||alias.code!==record.code)return null;
        }
        return {chatId:id(record.chatId),code:record.code};
      };
      const byId=async id=>{const [rows]=await c.query('SELECT * FROM crewcheck_commute_monitors WHERE id=? FOR UPDATE',[id]);return rows[0];};
      const byRoute=async key=>{const [rows]=await c.query('SELECT * FROM crewcheck_commute_monitors WHERE email=? AND route_key=? FOR UPDATE',[owner.email,key]);return rows[0];};
      const verified=async row=>{const proof=row&&await get(commuteOwnerKey(row.id));return matches(proof,row,owner)?proof:null;};
      const result=await callback({c,get,set,link,byId,byRoute,verified,current});
      if(!current())throw fail('AUTH_REQUIRED',401);
      try{await c.commit();committed=true;}catch(e){discard=true;throw e;}
      return result;
    }finally{if(begun&&!committed)try{await c.rollback();}catch{discard=true;}if(discard)c.destroy();else c.release();}
  }
  async function register(owner,input,learning){
    const key=generationCommuteRouteKey(owner.generation,input.origin,input.destination,input.travelMode);
    return tx(owner,async({c,byRoute,verified,set,link,current})=>{
      const old=await byRoute(key);let previous;
      if(old&&!(previous=await verified(old)))throw fail('COMMUTE_OWNER_UNPROVEN');
      if(!current()||epoch(input.presentationAt)<=clock())throw fail('AUTH_REQUIRED',401);
      if(old)await c.query('UPDATE crewcheck_commute_monitors SET origin=?,destination=?,travel_mode=?,presentation_at=?,margin_minutes=?,active=1,next_check_at=LEAST(next_check_at,NOW(3)),last_error=NULL WHERE id=?',[input.origin,input.destination,input.travelMode,input.presentationAt,input.marginMinutes,old.id]);
      else await c.query('INSERT INTO crewcheck_commute_monitors (email,route_key,origin,destination,travel_mode,presentation_at,margin_minutes,active,next_check_at) VALUES(?,?,?,?,?,?,?,1,NOW(3))',[owner.email,key,input.origin,input.destination,input.travelMode,input.presentationAt,input.marginMinutes]);
      const row=await byRoute(key);
      if(!row||row.email!==owner.email||row.route_key!==key||row.origin!==input.origin||row.destination!==input.destination||row.travel_mode!==input.travelMode||epoch(row.presentation_at)!==epoch(input.presentationAt)||Number(row.margin_minutes)!==input.marginMinutes)throw fail('COMMUTE_WRITE_UNCONFIRMED');
      // An identical repeat (app resume) does not invalidate an in-flight claim.
      const unchanged=previous&&previous.digest===digest(row)&&Boolean(old.active);
      if(!unchanged)await set(commuteOwnerKey(row.id),{version:1,email:owner.email,ownerGeneration:owner.generation,id:id(row.id),digest:digest(row),revision:randomUUID()},!old);
      const baseline=await learning(c,row,input.presentationAt);return {routeKey:key,learning:baseline,telegramLinked:Boolean(await link())};
    });
  }
  async function list(owner){
    return tx(owner,async({c,verified})=>{
      const [rows]=await c.query('SELECT * FROM crewcheck_commute_monitors WHERE email=? ORDER BY presentation_at DESC',[owner.email]);const found=[];
      for(const row of rows){if(await verified(row)){found.push(row);if(found.length===30)break;}}
      return found;
    });
  }
  async function cancel(owner,key){
    return tx(owner,async({c,byRoute,verified,set,current})=>{
      const row=await byRoute(key),proof=await verified(row);
      if(!proof||!row.active)return 0;
      if(!current())throw fail('AUTH_REQUIRED',401);
      const [result]=await c.query('UPDATE crewcheck_commute_monitors SET active=0 WHERE id=? AND active=1',[row.id]);
      if(result.affectedRows!==1)throw fail('COMMUTE_WRITE_UNCONFIRMED');
      await set(commuteOwnerKey(row.id),{...proof,revision:randomUUID(),claim:null,alert:null});
      return 1;
    });
  }
  async function expire(owner,selected){
    return tx(owner,async({c,byId,verified,set})=>{
      const row=await byId(selected.id),proof=await verified(row);
      if(!proof||!row.active||epoch(row.presentation_at)>=clock()-30*60000)return false;
      const [result]=await c.query('UPDATE crewcheck_commute_monitors SET active=0 WHERE id=? AND active=1',[row.id]);
      if(result.affectedRows!==1)throw fail('COMMUTE_WRITE_UNCONFIRMED');
      await set(commuteOwnerKey(row.id),{...proof,revision:randomUUID(),claim:null,alert:null});
      return true;
    });
  }
  async function claim(owner,selected){
    return tx(owner,async({c,byId,verified,set})=>{
      const row=await byId(selected.id),proof=await verified(row);
      if(!proof||!row.active||epoch(row.next_check_at)>clock()||epoch(row.presentation_at)<=clock()||epoch(row.presentation_at)>clock()+7*86400000)return null;
      if(proof.claim?.expiresAt>clock())return null;
      const claim={nonce:randomUUID(),expiresAt:clock()+30000};await set(commuteOwnerKey(row.id),{...proof,claim,alert:null});
      return {id:row.id,proof,claim};
    });
  }
  // Work is performed while holding the same profile/row locks as edit,
  // deletion and rebind. The map query is bounded by its existing timeout.
  async function sample(owner,lease,process){
    return tx(owner,async({c,byId,verified,set,link})=>{
      const row=await byId(lease.id),proof=await verified(row);
      const check=()=>lease.claim.expiresAt>clock()&&epoch(row.presentation_at)>clock();
      if(!proof||!same(proof,lease.proof)||proof.claim?.nonce!==lease.claim.nonce||!row.active||!check())return null;
      const result=await process(c,row,check);
      if(!check())throw fail('COMMUTE_LEASE_EXPIRED');
      const binding=result?.message?await link():null;
      // A committed attempt consumes the incident/cooldown before transport;
      // unknown commit or transport is never replayed as the same alert.
      const alert=binding&&{nonce:randomUUID(),binding,expiresAt:Math.min(lease.claim.expiresAt,clock()+5000),message:result.message};
      if(alert)await c.query('UPDATE crewcheck_commute_monitors SET last_alert_at=NOW(3) WHERE id=?',[row.id]);
      await set(commuteOwnerKey(row.id),{...proof,claim:null,alert:alert?{nonce:alert.nonce,binding,expiresAt:alert.expiresAt,messageDigest:hash(alert.message)}:null});
      return {sampled:Boolean(result?.sampled),alert};
    });
  }
  async function dispatch(owner,lease,alert,send){
    if(!alert)return false;
    const attempt=randomUUID();
    const consumed=await tx(owner,async({byId,verified,link,set})=>{
      const row=await byId(lease.id),proof=await verified(row),before=proof?.alert;
      if(!proof||!same(proof,lease.proof)||!row.active||epoch(row.presentation_at)<=clock()||before?.nonce!==alert.nonce||before.attempt||before.expiresAt!==alert.expiresAt||before.expiresAt<=clock()||before.messageDigest!==hash(alert.message))return false;
      const binding=await link();
      if(!binding||binding.chatId!==before.binding.chatId||binding.code!==before.binding.code||binding.chatId!==alert.binding.chatId||binding.code!==alert.binding.code||before.expiresAt<=clock())return false;
      await set(commuteOwnerKey(row.id),{...proof,alert:{...before,attempt}});
      return true;
    });
    if(!consumed)return false;
    return tx(owner,async({byId,verified,link,set})=>{
      const row=await byId(lease.id),proof=await verified(row),before=proof?.alert;
      if(!proof||!same(proof,lease.proof)||!row.active||epoch(row.presentation_at)<=clock()||before?.nonce!==alert.nonce||before.attempt!==attempt||before.expiresAt<=clock()||before.messageDigest!==hash(alert.message))return false;
      const binding=await link();
      if(!binding||binding.chatId!==before.binding.chatId||binding.code!==before.binding.code||before.expiresAt<=clock())return false;
      const result=await send(binding.chatId,alert.message,{signal:AbortSignal.timeout(Math.max(1,Math.min(2200,before.expiresAt-clock())))});
      await set(commuteOwnerKey(row.id),{...proof,alert:null});
      return result?.ok===true;
    });
  }
  return {register,list,cancel,expire,claim,sample,dispatch};
}
