import { createHash } from 'node:crypto';
import { cycleJobProofMatches,currentCycleConsent,cycleStateKey,LEAVE_CYCLE } from './notification-cycle-proof.mjs';
import { createWakeupSpokenEnvelope, prepareScheduledWakeup, WAKEUP_NEUTRAL_MESSAGE, isReservedWakeupMessage } from './wakeup-spoken-program.mjs';

const fail=(code,status=409)=>Object.assign(new Error(code),{code,status});
const parse=raw=>{try {const v=typeof raw==='string'?JSON.parse(raw):raw;return v&&typeof v==='object'&&!Array.isArray(v)?v:null;}catch{return null;}};
const emailOK=email=>typeof email==='string'&&email===email.toLowerCase()&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const id=value=>((typeof value==='number'&&Number.isSafeInteger(value))||typeof value==='string')&&/^[1-9][0-9]{0,19}$/.test(String(value))?String(value):'';
const validGeneration=value=>typeof value==='string'&&value.length>0&&value.length<=190;
const linkCode=value=>typeof value==='string'&&/^cc_[A-Za-z0-9_-]{16,}$/.test(value);
const epoch=value=>Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):null;
export const notificationJobProofKey=jobId=>{if(!id(jobId))throw fail('JOB_ID_INVALID',400);return 'notification-job-owner:'+id(jobId);};
export const copyNotificationClaim=value=>value instanceof Date&&Number.isFinite(value.getTime())?new Date(value.getTime()):typeof value==='string'&&value.length>0?value:null;
export const sameNotificationClaim=(a,b)=>a instanceof Date&&b instanceof Date?Number.isFinite(a.getTime())&&a.getTime()===b.getTime():typeof a==='string'&&a.length>0&&a===b;
const plainMessage=value=>typeof value==='string'&&value.trim()&&value.length<=1000&&!isReservedWakeupMessage(value.trim());
const keyOK=key=>typeof key==='string'&&key.length>0&&key.length<=220&&!/^(?:cycle:|free-day:|operational-briefing:)/i.test(key);
function validSpokenEnvelope(job,generation){
  if(typeof job.message!=='string'||job.message.length>1000||!job.job_key.startsWith('wakeup:')||!isReservedWakeupMessage(job.message))return false;
  const envelope=parse(job.message.slice('CC_WAKE_V1:'.length));
  return envelope?.v===1&&envelope.owner===generation&&envelope.consent===true&&envelope.at===epoch(job.scheduled_epoch)&&/^[a-f0-9]{64}$/.test(envelope.event||'')&&/^[a-f0-9]{64}$/.test(envelope.source||'');
}
function digest(job,{spoken=false,generation}={}){
  const when=epoch(job.scheduled_epoch);
  if(!id(job.id)||!emailOK(job.email)||!keyOK(job.job_key)||job.channel!=='telegram'||!id(job.chat_id)||when===null||(spoken?!validSpokenEnvelope(job,generation):!plainMessage(job.message)))throw fail('JOB_INVALID');
  return createHash('sha256').update(JSON.stringify([id(job.id),job.email,job.job_key,when,job.channel,String(job.chat_id),job.message])).digest('hex');
}
function validLink(link,email,generation){
  return link?.email===email&&link.ownerGeneration===generation&&id(link.chatId)&&linkCode(link.code);
}
function proofMatches(proof,job,identity){
  if(proof?.version===3)return cycleJobProofMatches(proof,job,identity);
  try{return (proof?.version===1&&proof.contentKind===undefined||proof?.version===2&&proof.contentKind==='spoken')&&job.email===identity.email&&proof.email===identity.email&&proof.ownerGeneration===identity.generation&&proof.jobId===id(job.id)&&proof.jobKey===job.job_key&&proof.digest===digest(job,{spoken:proof.version===2,generation:identity.generation})&&proof.chatId===String(job.chat_id)&&linkCode(proof.linkCode);}
  catch{return false;}
}

/** Prepared scheduler adapter. Caller identity must derive from a verified
 * current main-account JWT, never request body. Only manual Telegram message
 * jobs are in scope; cycle/briefing/free-day and calls must remain held.
 * No new SQL schema: immutable proof lives in the existing state table.
 * No read/repair/adoption of jobs without generation proof. */
export function createManualNotificationOwnerProof({db,clock=Date.now}){
  if(!db)throw fail('DATABASE_OFFLINE',503);
  async function transaction(identity,action){
    const sessionCurrent=()=>identity?.expiresAt===undefined||Number.isFinite(identity.expiresAt)&&clock()<identity.expiresAt;
    if(!emailOK(identity?.email)||!validGeneration(identity?.generation)||!sessionCurrent())throw fail('AUTH_REQUIRED',401);
    const c=await db.getConnection();let begun=false,committed=false,discard=false;
    try{
      try{await c.beginTransaction();begun=true;}catch(e){discard=true;throw e;}
      const [profiles]=await c.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[identity.email]);
      if(profiles.length!==1||profiles[0].public_id!==identity.generation)throw fail('STALE_OWNER_GENERATION',401);
      if(!sessionCurrent())throw fail('AUTH_REQUIRED',401);
      const readState=async key=>{const [rows]=await c.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[key]);return parse(rows[0]?.payload);};
      const readLink=async()=>{
        const link=await readState('link-email:'+identity.email);
        if(!validLink(link,identity.email,identity.generation))throw fail('JOB_LINK_UNCONFIRMED');
        for(const key of ['link-chat:'+String(link.chatId),'link-code:'+link.code]){
          const alias=await readState(key);
          if(!validLink(alias,identity.email,identity.generation)||alias.code!==link.code||String(alias.chatId)!==String(link.chatId))throw fail('JOB_LINK_UNCONFIRMED');
        }
        return link;
      };
      const result=await action({c,readState,readLink});
      if(!sessionCurrent())throw fail('AUTH_REQUIRED',401);
      try{await c.commit();committed=true;}catch(e){discard=true;throw e;}
      return result;
    }finally{
      if(begun&&!committed)try{await c.rollback();}catch{discard=true;}
      if(discard)c.destroy();else c.release();
    }
  }
  const byKey='SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE email=? AND job_key=? FOR UPDATE';
  async function schedule(identity,input){
    const scheduled=epoch(input?.scheduledEpoch),key=input?.jobKey,spoken=input?.spokenProgram===true;
    let message=input?.message;
    if(!keyOK(key)||scheduled===null||scheduled<=clock()||!plainMessage(message)||input.channel!=='telegram'||(spoken&&(!key.startsWith('wakeup:')||typeof input.eventId!=='string'||!input.eventId||input.eventId.length>160)))throw fail('JOB_INVALID',400);
    return transaction(identity,async({c,readState,readLink})=>{
      const link=await readLink();
      if(input.expectedChatId&&String(input.expectedChatId)!==String(link.chatId)||input.expectedUsername&&String(input.expectedUsername).replace(/^@/,'')!==String(link.username||'').replace(/^@/,''))throw fail('JOB_LINK_UNCONFIRMED');
      if(scheduled<=clock())throw fail('JOB_INVALID',400);
      // A reserved program envelope is produced only here from the signed
      // account and locked current roster. Client-supplied envelopes never pass
      // the plain-message admission above, even with explicit spokenProgram.
      if(spoken){try{message=await createWakeupSpokenEnvelope({db:c,account:{email:identity.email,id:identity.generation},eventId:input.eventId,scheduledAt:scheduled,now:clock(),lockSource:true});}catch{throw fail('JOB_SPOKEN_SOURCE_UNAVAILABLE');}}
      const [oldRows]=await c.query(byKey,[identity.email,key]);
      const old=oldRows[0];
      if(old){
        const proof=await readState(notificationJobProofKey(old.id));
        if(old.job_key!==key||!proofMatches(proof,old,identity)||proof.linkCode!==link.code||String(proof.chatId)!==String(link.chatId))throw fail('JOB_OWNER_UNPROVEN');
        if(epoch(old.scheduled_epoch)!==scheduled||old.message!==message)throw fail('JOB_RESCHEDULE_REQUIRES_NEW_KEY');
        return {jobId:id(old.id),jobKey:key,status:old.status,existing:true};
      }
      // Plain INSERT, never an upsert that could stamp a pre-existing job.
      const [insert]=await c.query("INSERT INTO crewcheck_notification_jobs (email,job_key,scheduled_at,channel,chat_id,telegram_username,phone,message,status) VALUES(?,?,FROM_UNIXTIME(?/1000),'telegram',?,NULL,NULL,?,'pending')",[identity.email,key,scheduled,String(link.chatId),message]);
      if(insert?.affectedRows!==1||!id(insert.insertId))throw fail('JOB_INSERT_UNCONFIRMED');
      const [saved]=await c.query(byKey,[identity.email,key]),job=saved[0];
      if(id(job?.id)!==id(insert.insertId)||job.job_key!==key||job.email!==identity.email||epoch(job.scheduled_epoch)!==scheduled||job.message!==message||String(job.chat_id)!==String(link.chatId)||job.status!=='pending')throw fail('JOB_INSERT_UNCONFIRMED');
      const proof={version:spoken?2:1,...(spoken?{contentKind:'spoken'}:{}),email:identity.email,ownerGeneration:identity.generation,jobId:id(job.id),jobKey:key,linkCode:link.code,chatId:String(link.chatId),digest:digest(job,{spoken,generation:identity.generation})};
      await c.query('INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW(3))',[notificationJobProofKey(job.id),JSON.stringify(proof)]);
      return {jobId:id(job.id),jobKey:key,status:'pending',existing:false};
    });
  }
  async function cancel(identity,key,{jobId}={}){
    const exactId=jobId===undefined?'':id(jobId);
    if((key!==undefined&&!keyOK(key))||(jobId!==undefined&&!exactId)||(!key&&!exactId))throw fail('JOB_INVALID',400);
    return transaction(identity,async({c,readState})=>{
      const [rows]=exactId?await c.query('SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE email=? AND id=? FOR UPDATE',[identity.email,exactId]):await c.query(byKey,[identity.email,key]),job=rows[0];
      if(!job)return {cancelled:false,absent:true};
      const proof=await readState(notificationJobProofKey(job.id));
      if(proof?.version===3||(key!==undefined&&job.job_key!==key)||(exactId&&id(job.id)!==exactId)||!proofMatches(proof,job,identity))throw fail('JOB_OWNER_UNPROVEN');
      if(job.status==='dispatching')throw fail('JOB_ALREADY_DISPATCHING');
      const [r]=await c.query("UPDATE crewcheck_notification_jobs SET status='cancelled',locked_at=NULL WHERE id=? AND email=? AND status IN ('held','pending','processing')",[job.id,identity.email]);
      return {cancelled:r.affectedRows===1};
    });
  }
  // Observational alarm history. Hold the profile generation while selecting
  // rows, verify the exact per-job authority, and never expose legacy records
  // merely because email/creation timestamp happen to match a new account.
  async function list(identity){
    const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const statuses=new Set(['held','pending','processing','dispatching','sent','failed','expired','uncertain','cancelled','partial']);
    return transaction(identity,async({c,readState,readLink})=>{
      const [rows]=await c.query(`SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch,ROUND(UNIX_TIMESTAMP(sent_at)*1000) AS sent_epoch FROM crewcheck_notification_jobs WHERE email=? ORDER BY scheduled_at DESC LIMIT 100 FOR UPDATE`,[identity.email]);
      const jobs=[];
      for(const row of rows){
        if(row.email!==identity.email||!id(row.id)||typeof row.job_key!=='string'||!statuses.has(row.status))continue;
        let owned=false;
        if(/^operational-briefing:[a-f0-9]{64}$/.test(row.job_key)){
          const event=await readState('briefing-event:'+hash(row.job_key));
          owned=event?.version===1&&event.email===identity.email&&event.owner===identity.generation&&event.jobKey===row.job_key&&event.chatId===String(row.chat_id)&&row.channel==='telegram'&&epoch(row.scheduled_epoch)===event.scheduledAt;
        }else if(/^free-day:source:[a-f0-9]{64}$/.test(row.job_key)){
          const proof=await readState('notification-free-day-source-job:'+hash([identity.email,identity.generation,row.job_key]));
          owned=proof?.email===identity.email&&proof.ownerId===identity.generation&&proof.jobKey===row.job_key&&proof.scope==='free-day-source-simulation-v1'&&row.channel==='telegram'&&row.chat_id==null;
        }else if(/^free-day:[a-f0-9]{64}$/.test(row.job_key)){
          const proof=await readState('notification-free-day-job:'+hash([identity.email,row.job_key]));
          owned=proof?.email===identity.email&&proof.ownerId===identity.generation&&proof.jobKey===row.job_key&&proof.scope==='free-day-telegram-held-v1'&&proof.dispatchAllowed===false&&row.channel==='telegram'&&row.chat_id==null;
        }else owned=proofMatches(await readState(notificationJobProofKey(row.id)),row,identity);
        if(!owned)continue;
        const date=value=>{const instant=epoch(value);return instant===null||instant>8640000000000000?null:new Date(instant).toISOString();};
        jobs.push({id:row.id,jobKey:row.job_key,channel:row.channel,status:row.status,attempts:Number.isSafeInteger(Number(row.attempts))?Number(row.attempts):0,
          scheduledAt:date(row.scheduled_epoch),sentAt:date(row.sent_epoch),lastError:row.last_error?'Tentativa não confirmada; confira o estado do alerta.':null});
      }
      let telegramLinked=false;
      try{await readLink();telegramLinked=true;}catch(error){if(error?.code!=='JOB_LINK_UNCONFIRMED')throw error;}
      return {jobs,telegramLinked};
    });
  }
  // Read-only admission for a future scheduler. Not authorization to deliver
  // later after this lock is released; dispatch must revalidate in the same
  // locked operation at its final cutoff. Caller cannot use proof to send.
  async function inspectClaim(selected){
    if(!id(selected?.id))throw fail('JOB_INVALID',400);
    const [rows]=await db.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? LIMIT 1',[notificationJobProofKey(selected.id)]);
    const initial=parse(rows[0]?.payload);
    if(!initial||initial.jobId!==id(selected.id))throw fail('JOB_OWNER_UNPROVEN');
    return transaction({email:initial.email,generation:initial.ownerGeneration},async({c,readState,readLink})=>{
      const [jobs]=await c.query("SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE id=? AND status='processing' FOR UPDATE",[selected.id]);
      const job=jobs[0], proof=await readState(notificationJobProofKey(selected.id));
      if(!job||!proofMatches(proof,job,{email:initial.email,generation:initial.ownerGeneration})||proof.digest!==initial.digest||proof.linkCode!==initial.linkCode||!sameNotificationClaim(job.locked_at,selected.locked_at))throw fail('JOB_OWNER_UNPROVEN');
      if(proof.version===3){const state=await readState(cycleStateKey(initial.email,LEAVE_CYCLE));if(job.channel!=='telegram'||!currentCycleConsent(state,proof,{email:initial.email,generation:initial.ownerGeneration}))throw fail('JOB_OWNER_UNPROVEN');}
      const link=await readLink(), now=clock(), when=epoch(job.scheduled_epoch);
      if(link.code!==proof.linkCode||String(link.chatId)!==proof.chatId||when===null||now<when||now>when+120000)throw fail('JOB_CLAIM_STALE');
      return {admitted:true,jobId:id(job.id),ownerGeneration:proof.ownerGeneration,deliveryAuthorized:false};
    });
  }
  /** Prepared manual text delivery. No production caller. Commit the unique
   * processing->dispatching transition BEFORE transport, then reacquire the
   * same owner and binding locks at the final cutoff. Never recover an
   * existing dispatching job as a new attempt. An interrupted or ambiguous
   * transport/commit remains unknown; the existing scheduler janitor may
   * eventually mark dispatching uncertain, never pending. The injected
   * transport must honor AbortSignal; provider acceptance is not receipt. */
  async function dispatchClaim(selected,{dispatch,timeoutMs=2200}={}){
    const selectedId=id(selected?.id),selectedClaim=copyNotificationClaim(selected?.locked_at);
    if(typeof dispatch!=='function'||!Number.isFinite(timeoutMs)||timeoutMs<100||timeoutMs>3000||!selectedId||selectedClaim===null)throw fail('JOB_DISPATCH_INVALID',400);
    const [rows]=await db.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? LIMIT 1',[notificationJobProofKey(selectedId)]);
    const initial=parse(rows[0]?.payload);
    if(!initial||initial.jobId!==selectedId)throw fail('JOB_OWNER_UNPROVEN');
    const identity={email:initial.email,generation:initial.ownerGeneration};
    const readClaim=async({c,readState,readLink},status)=>{
      // Status is selected internally, never by the caller.
      const [jobs]=await c.query(status==='processing'
        ?"SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE id=? AND status='processing' FOR UPDATE"
        :"SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE id=? AND status='dispatching' FOR UPDATE",[selectedId]);
      const job=jobs[0],proof=await readState(notificationJobProofKey(selectedId));
      if(!job||!proofMatches(proof,job,identity)||proof.digest!==initial.digest||proof.linkCode!==initial.linkCode||!sameNotificationClaim(job.locked_at,selectedClaim))throw fail('JOB_OWNER_UNPROVEN');
      if(proof.version===3){
        const state=await readState(cycleStateKey(identity.email,LEAVE_CYCLE));
        if(job.channel!=='telegram'||!currentCycleConsent(state,proof,identity))throw fail('JOB_OWNER_UNPROVEN');
      }
      const link=await readLink(),when=epoch(job.scheduled_epoch);
      if(link.code!==proof.linkCode||String(link.chatId)!==proof.chatId||when===null)throw fail('JOB_CLAIM_STALE');
      return {job,link,when,proof};
    };
    const due=when=>{const now=clock();return Number.isFinite(now)&&now>=when&&now<=when+120000;};
    // A lost OK from this commit is deliberately NOT permission to send.
    await transaction(identity,async tx=>{
      const {job,when}=await readClaim(tx,'processing');
      if(!due(when))throw fail('JOB_CLAIM_STALE');
      const [r]=await tx.c.query("UPDATE crewcheck_notification_jobs SET status='dispatching' WHERE id=? AND status='processing' AND locked_at=?",[job.id,job.locked_at]);
      if(r.affectedRows!==1)throw fail('JOB_CLAIM_STALE');
    });
    let transportStarted=false;
    try{
      return await transaction(identity,async tx=>{
        const {job,link,when,proof}=await readClaim(tx,'dispatching');
        if(!due(when))throw fail('JOB_CLAIM_STALE');
        let text=job.message;
        if(proof.version===2||job.job_key.startsWith('wakeup:')&&job.message===WAKEUP_NEUTRAL_MESSAGE){
          // Preserve the established spoken-text and neutral locale contract,
          // using only the current generation and locked canonical source.
          const program=await prepareScheduledWakeup(job,{getPool:async()=>tx.c,now:clock(),lockSource:true});
          if(!program.ok||!plainMessage(program.text))throw fail('JOB_SPOKEN_SOURCE_UNAVAILABLE');
          text=program.text;
        }
        if(!due(when))throw fail('JOB_CLAIM_STALE');
        const signal=AbortSignal.timeout(timeoutMs);
        // No network call is made before the committed claim and final lock.
        // Only the bound recipient and proven plain text leave this function.
        transportStarted=true;
        let ack;
        try{ack=await dispatch({chatId:String(link.chatId),text,signal});}
        catch{ack=null;}
        const accepted=typeof ack?.accepted==='boolean'?ack.accepted:null;
        const status=accepted===true?'sent':accepted===false?'failed':'uncertain';
        const [r]=await tx.c.query("UPDATE crewcheck_notification_jobs SET status=?,locked_at=NULL,sent_at=IF(?=1,NOW(3),sent_at),last_error=? WHERE id=? AND status='dispatching' AND locked_at=?",[status,accepted===true?1:0,accepted===true?null:'Tentativa não confirmada; não reagendada automaticamente.',job.id,job.locked_at]);
        if(r.affectedRows!==1)throw fail('JOB_CLAIM_STALE');
        return {status,accepted,received:null,deliveryUnknown:accepted===null};
      });
    }catch(error){
      if(transportStarted)return {status:'uncertain',accepted:null,received:null,deliveryUnknown:true};
      // Do not rollback the already committed claim or adopt a new generation.
      throw error;
    }
  }
  return Object.freeze({schedule,cancel,list,inspectClaim,dispatchClaim});
}
