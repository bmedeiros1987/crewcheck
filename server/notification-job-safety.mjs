import { isReservedWakeupMessage } from './wakeup-spoken-program.mjs';
import { BRIEFING_JOB_PREFIX, dispatchTelegramBriefing, TELEGRAM_OPERATIONAL_BRIEFING_ENABLED } from './concierge/telegram-briefing.mjs';
// Safety boundary for the existing SQL notification queue. No new provider/queue.
import { createManualNotificationOwnerProof, copyNotificationClaim, sameNotificationClaim } from './manual-notification-owner-proof.mjs';

export const JOB_GRACE_SECONDS = 120;
// No verified account-to-phone authority exists in the current server model.
// Provider configuration, an admin test and a client-supplied number are not binding proof.
export function phoneScheduleCapability() {
  return { available: false, reason: 'phone_binding_unavailable',
    message: 'Agendamento de ligação indisponível: falta vínculo de telefone verificado no servidor para esta conta. O teste manual é separado.' };
}
const includesPhone = channel => String(channel || '').toLowerCase().trim().split('+').some(part => ['phone', 'phone-call', 'infobip', 'both', 'all'].includes(part));

const aliases = { both: 'telegram+phone-call', phone: 'phone-call', infobip: 'phone-call', all: 'telegram+telegram-call+phone-call' };
const allowed = new Set(['telegram', 'telegram-call', 'phone-call', 'telegram+telegram-call', 'telegram+phone-call', 'telegram-call+phone-call', 'telegram+telegram-call+phone-call']);

async function currentOwner(db, user) {
  const [rows] = await db.query('SELECT public_id,created_at FROM crewcheck_platform_profiles WHERE email=? LIMIT 1', [user.email]);
  return rows[0] && String(rows[0].public_id) === String(user.id) ? rows[0] : null;
}

// The signed session is captured before reading the request and checked again
// inside the proof transaction, under the same profile lock as account erasure.
const routeIdentity = (user, clock) => user && typeof user.id === 'string' && user.id &&
  typeof user.email === 'string' && Number.isFinite(user.expiresAt) && clock() < user.expiresAt
  ? Object.freeze({ email:user.email, generation:user.id, expiresAt:user.expiresAt }) : null;
function proofFailure(res, sendJson, error) {
  const code = String(error?.code || '');
  if (error?.status === 401 && ['AUTH_REQUIRED','STALE_OWNER_GENERATION'].includes(code))
    return sendJson(res,401,{ok:false,message:'Sessão da conta não é mais válida.'});
  if (code === 'JOB_INVALID') return sendJson(res,400,{ok:false,message:'Solicitação de alerta inválida.'});
  if(code==='JOB_SPOKEN_SOURCE_UNAVAILABLE')return sendJson(res,409,{ok:false,code,message:'Programação não confirmada na escala ativa. Confira a escala ou desmarque o roteiro.'});
  if (code === 'JOB_ALREADY_DISPATCHING') return sendJson(res,409,{ok:false,inFlight:true,cancelled:0,message:'Envio já iniciou; não foi possível confirmar cancelamento.'});
  if (['JOB_LINK_UNCONFIRMED','JOB_OWNER_UNPROVEN','JOB_RESCHEDULE_REQUIRES_NEW_KEY','JOB_CLAIM_STALE','JOB_SPOKEN_SOURCE_UNAVAILABLE'].includes(code))
    return sendJson(res,409,{ok:false,code,message:'Vínculo ou solicitação não confirmados para esta sessão. Confira o vínculo e use uma nova solicitação.'});
  // Unknown insert/commit outcome must not imply that scheduling or cancelling succeeded.
  return sendJson(res,503,{ok:false,message:'Não foi possível confirmar o estado do alerta. Confira antes de tentar novamente.'});
}
export async function safeScheduleJob({ req, res, identity, readJson, dbPool, ensureNotificationTable, sendJson, clock=Date.now }) {
  const user = identity(req), owner = routeIdentity(user,clock);
  if (!owner) return sendJson(res,401,{ok:false,message:'Sessão expirada.'});
  const body = await readJson(req);
  if(!body||typeof body!=='object'||Array.isArray(body)) return sendJson(res,400,{ok:false,message:'Solicitação inválida.'});
  const requestedAt=String(body.scheduledAt||body.scheduled_at||''), scheduledAt=new Date(requestedAt);
  if(!/(?:Z|[+-]\d{2}:\d{2})$/.test(requestedAt)||!Number.isFinite(scheduledAt.getTime())||scheduledAt.getTime()<=clock())
    return sendJson(res,400,{ok:false,message:'Informe um horário futuro com fuso.'});
  const requested=String(body.channel||'telegram').toLowerCase().trim(),channel=aliases[requested]||requested;
  if(!allowed.has(channel))return sendJson(res,400,{ok:false,message:'Canal inválido.'});
  const db=await dbPool();
  if(!db)return sendJson(res,503,{ok:false,message:'Banco indisponível.'});
  try {
    if(!await currentOwner(db,user))return sendJson(res,401,{ok:false,message:'Sessão da conta não é mais válida.'});
    if(includesPhone(channel))return sendJson(res,409,{ok:false,code:'phone_binding_unavailable',message:phoneScheduleCapability().message});
    if(channel!=='telegram')return sendJson(res,409,{ok:false,code:'manual_channel_unproven',message:'Ligação agendada ainda sem comprovação de vínculo nesta sessão.'});
    const jobKey=body.jobKey??body.job_key??`manual:${scheduledAt.toISOString()}:${channel}`;
    if(typeof jobKey!=='string'||!jobKey||jobKey.length>220)return sendJson(res,400,{ok:false,message:'Identificador de alerta inválido.'});
    if(/^(cycle:|free-day:|operational-briefing:)/i.test(jobKey))return sendJson(res,409,{ok:false,message:'Alertas por ciclo exigem fonte e agendamento verificados no servidor.'});
    if(body.spokenProgram!==undefined&&typeof body.spokenProgram!=='boolean')return sendJson(res,400,{ok:false,message:'Confirme explicitamente o conteúdo deste alerta.'});
    if(body.spokenProgram===true&&(!jobKey.startsWith('wakeup:')||typeof body.eventId!=='string'||!body.eventId))return sendJson(res,400,{ok:false,message:'A programação falada exige um despertador identificado.'});
    const message=body.message===undefined?'Despertador CrewCheck: confira sua preparação no aplicativo.':body.message;
    if(typeof message!=='string'||!message.trim()||message.length>1000||isReservedWakeupMessage(message))return sendJson(res,400,{ok:false,message:'Conteúdo de alerta inválido ou reservado.'});
    await ensureNotificationTable(db);
    const saved=await createManualNotificationOwnerProof({db,clock}).schedule(owner,{jobKey,scheduledEpoch:scheduledAt.getTime(),channel,message:message.trim(),spokenProgram:body.spokenProgram===true,eventId:body.eventId,expectedChatId:body.chatId,expectedUsername:body.telegramUsername});
    return sendJson(res,200,{ok:true,jobKey,scheduledAt:scheduledAt.toISOString(),channel,status:saved.status,message:'Solicitação registrada no servidor; entrega não confirmada.'});
  } catch(error){return proofFailure(res,sendJson,error);}
}
export async function safeCancelJob({ req, res, identity, readJson, dbPool, sendJson, clock=Date.now }) {
  const owner=routeIdentity(identity(req),clock);
  if(!owner)return sendJson(res,401,{ok:false,message:'Sessão expirada.'});
  const body=await readJson(req);
  if(!body||typeof body!=='object'||Array.isArray(body))return sendJson(res,400,{ok:false,message:'Solicitação inválida.'});
  const db=await dbPool();
  if(!db)return sendJson(res,503,{ok:false,message:'Banco indisponível.'});
  try{
    const result=await createManualNotificationOwnerProof({db,clock}).cancel(owner,body.jobKey,{jobId:body.id});
    return sendJson(res,200,{ok:true,cancelled:result.cancelled?1:0,inFlight:false,message:'Cancelamento verificado; mensagens já aceitas não podem ser recolhidas.'});
  }catch(error){return proofFailure(res,sendJson,error);}
}
export async function safeListJobs({req,res,identity,dbPool,sendJson,telegramConfigured=false,clock=Date.now}){
  const owner=routeIdentity(identity(req),clock);
  if(!owner)return sendJson(res,401,{ok:false,message:'Sessão expirada.'});
  const db=await dbPool();
  if(!db)return sendJson(res,503,{ok:false,message:'Banco indisponível.'});
  try{
    const result=await createManualNotificationOwnerProof({db,clock}).list(owner);
    // A request that loses its owner as the list transaction commits must
    // not release previously collected metadata to a dead session.
    if(!await currentOwner(db,{email:owner.email,id:owner.generation})||clock()>=owner.expiresAt)return sendJson(res,401,{ok:false,message:'Sessão da conta não é mais válida.'});
    return sendJson(res,200,{ok:true,jobs:result.jobs,readiness:{telegramConfigured:telegramConfigured===true,telegramLinked:result.telegramLinked,phoneCall:phoneScheduleCapability(),remoteAndroidPush:false,webPush:false}});
  }catch(error){return proofFailure(res,sendJson,error);}
}
/** Capture the actual durable lease under the same transaction as the claim.
 * Only an acknowledged commit can hand a lease to the scheduler. A lost
 * commit response leaves the processing row for the existing uncertain janitor. */
export async function claimDueNotificationJob(db,selected){
  if(!selected?.id) return null;
  const c=await db.getConnection();let begun=false,committed=false,discard=false;
  try{
    try{await c.beginTransaction();begun=true;}catch(error){discard=true;throw error;}
    const [claim]=await c.query("UPDATE crewcheck_notification_jobs SET status='processing',locked_at=NOW(3),attempts=attempts+1 WHERE id=? AND status='pending' AND scheduled_at<=NOW(3) AND scheduled_at>=DATE_SUB(NOW(3),INTERVAL 120 SECOND)",[selected.id]);
    let result=null;
    if(claim.affectedRows===1){
      const [rows]=await c.query("SELECT id,locked_at FROM crewcheck_notification_jobs WHERE id=? AND status='processing' FOR UPDATE",[selected.id]);
      const lockedAt=copyNotificationClaim(rows[0]?.locked_at);
      if(rows.length!==1||String(rows[0].id)!==String(selected.id)||lockedAt===null)throw Object.assign(new Error('Claim not confirmed'),{code:'JOB_CLAIM_UNCONFIRMED'});
      result=Object.freeze({id:rows[0].id,locked_at:lockedAt});
    }
    try{await c.commit();committed=true;}catch(error){discard=true;throw error;}
    return result;
  }finally{
    if(begun&&!committed)try{await c.rollback();}catch{discard=true;}
    if(discard)c.destroy();else c.release();
  }
}
export async function dispatchClaimedJob(db, selected, { deliver, deliverManual, deliverBriefing, findLink, now = Date.now(), operationalBriefingEnabled = TELEGRAM_OPERATIONAL_BRIEFING_ENABLED, clock = Date.now }) {
  const lease=copyNotificationClaim(selected?.locked_at);
  if(!selected?.id||lease===null)return {status:'skipped'};
  const [rows] = await db.query("SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch,ROUND(UNIX_TIMESTAMP(created_at)*1000) AS created_epoch FROM crewcheck_notification_jobs WHERE id=? AND status='processing' AND locked_at=? LIMIT 1", [selected.id,lease]);
  const job = rows[0];
  if (!job || !sameNotificationClaim(job.locked_at,lease)) return { status: 'skipped' }; // cancellation after selection/claim
  if (/^operational-briefing:/i.test(String(job.job_key || ''))) return dispatchTelegramBriefing(db, job, { enabled: operationalBriefingEnabled, deliver:deliverBriefing, clock });
  // Legacy/forged phone jobs have no durable verified recipient proof either.
  // Reject the whole combined job rather than silently dropping a selected channel.
  if (includesPhone(job.channel)) {
    await db.query("UPDATE crewcheck_notification_jobs SET status='cancelled',locked_at=NULL,last_error=? WHERE id=? AND status='processing' AND locked_at=?", ['phone_binding_unavailable', job.id, job.locked_at]);
    return { status: 'cancelled', accepted: false, delivered: false, reason: 'phone_binding_unavailable' };
  }
  // No activation exists for free-day preparation; reject even a forged processing claim.
  if (/^free-day:/i.test(String(job.job_key))) {
    await db.query("UPDATE crewcheck_notification_jobs SET status='cancelled',locked_at=NULL WHERE id=? AND status='processing' AND locked_at=?", [job.id, job.locked_at]);
    return { status: 'cancelled', accepted: false, delivered: false };
  }
  // Manual and future cycle text jobs never use the historical email/timestamp
  // sender. No proof means hold, not adoption. Only server-generated spoken
  // envelopes are interpreted under a matching proof; voice remains unproven.
  {
    try{
      const result=await createManualNotificationOwnerProof({db,clock}).dispatchClaim({id:job.id,locked_at:lease},{dispatch:deliverManual});
      return {...result,delivered:null};
    }catch(error){
      if(!['JOB_OWNER_UNPROVEN','STALE_OWNER_GENERATION','JOB_LINK_UNCONFIRMED','JOB_CLAIM_STALE','JOB_DISPATCH_INVALID','AUTH_REQUIRED','JOB_SPOKEN_SOURCE_UNAVAILABLE'].includes(error?.code))throw error;
      // A previous durable transition to dispatching is intentionally untouched.
      // Only the original still-processing lease can be held; the janitor handles ambiguous dispatching.
      const [held]=await db.query("UPDATE crewcheck_notification_jobs SET status='held',locked_at=NULL,last_error=? WHERE id=? AND status='processing' AND locked_at=?",['Vínculo ou geração do alerta não confirmados; não reagendado.',job.id,lease]);
      return {status:held?.affectedRows===1?'held':'skipped',accepted:false,delivered:null};
    }
  }
}
