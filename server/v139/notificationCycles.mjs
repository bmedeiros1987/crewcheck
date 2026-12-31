import {LEAVE_CYCLE,cycleJobPrefix,cycleStateKey,cycleJobProofMatches} from '../notification-cycle-proof.mjs';
export {LEAVE_CYCLE,cycleJobPrefix,cycleStateKey};
import { parseJsonColumn, readBody, requireIdentity, sendJson,hasMainSessionClaims } from './common.mjs';

// Reuses the existing persistent JSON state store. No provider or event is created.
export async function lockCycle(connection, email, ownerId, cycle) {
  const key = cycleStateKey(email, cycle);
  await connection.query('INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES(?,?,NOW(3)) ON DUPLICATE KEY UPDATE state_key=state_key', [key, JSON.stringify({ email, ownerId, cycle, submitted: false })]);
  const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [key]);
  const state = parseJsonColumn(rows[0]?.payload, {});
  // A recreated account must never inherit a prior account's decision.
  return {key,state:state.email===email&&state.cycle===cycle&&state.ownerId===ownerId?state:{email,ownerId,cycle,submitted:false}};
}

export async function confirmCycle(db,email,ownerId,cycle,{sessionCurrent=()=>true,clock=Date.now}={}){
  if (cycle !== LEAVE_CYCLE) throw Object.assign(new Error('Edição não reconhecida.'), { status: 400 });
  const connection=await db.getConnection();let begun=false,committed=false,discard=false;
  try {
    try{await connection.beginTransaction();begun=true;}catch(error){discard=true;throw error;}
    const [owners] = await connection.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE', [email]);
    if (String(owners[0]?.public_id || '') !== String(ownerId || '') || !ownerId || !sessionCurrent()) throw Object.assign(new Error('Sessão da conta não é mais válida.'), { status: 401 });
    const { key, state } = await lockCycle(connection, email, ownerId, cycle);
    const revision=Number.isSafeInteger(state.revision)&&state.revision>=0?state.revision:0;
    const next={...state,revision:state.submitted===true?revision:revision+1,submitted:true,schedulingAllowed:false,submittedAt:state.submittedAt||new Date(clock()).toISOString()};
    await connection.query('UPDATE crewcheck_telegram_state SET payload=?,updated_at=NOW(3) WHERE state_key=?', [JSON.stringify(next), key]);
    const prefix = cycleJobPrefix(cycle);
    // Scope every cancellation to exact current-generation immutable job proof.
    // Old unproven rows are left inert for scheduler maintenance, not adopted
    // by a new account that happens to have the same email address.
    const [jobs]=await connection.query("SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE email=? AND LEFT(job_key,?)=? AND status IN ('pending','processing','dispatching','sent','partial','uncertain') FOR UPDATE",[email,prefix.length,prefix]);
    let cancelled=0,inFlight=false;
    for(const job of jobs){
      const [proofs]=await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',['notification-job-owner:'+String(job.id)]);
      if(!cycleJobProofMatches(parseJsonColumn(proofs[0]?.payload,null),job,{email,generation:ownerId}))continue;
      if(['dispatching','sent','partial','uncertain'].includes(job.status))inFlight=true;
      else {const [r]=await connection.query("UPDATE crewcheck_notification_jobs SET status='cancelled',locked_at=NULL WHERE id=? AND email=? AND job_key=? AND status IN ('pending','processing')",[job.id,email,job.job_key]);cancelled+=Number(r.affectedRows)||0;}
    }
    if(!sessionCurrent())throw Object.assign(Error('OWNER_CHANGED'),{status:401});
    try{await connection.commit();committed=true;}catch(error){discard=true;throw error;}
    return {submitted:true,submittedAt:next.submittedAt,cancelled,inFlight,delivered:null,
      message: 'Solicitação declarada como enviada. Isto não confirma concessão da folga. Pendentes do servidor cancelados; mensagens já iniciadas ou aceitas não podem ser recolhidas.' };
  }finally{
    if(begun&&!committed)try{await connection.rollback();}catch{discard=true;}
    if(discard){if(typeof connection.destroy==='function')connection.destroy();}else connection.release();
  }
}

export async function handleNotificationCycle(req, res, url, { identify = requireIdentity, read = readBody } = {}) {
  const match = url.pathname.match(/^\/api\/platform\/notification-cycles\/([^/]+)$/);
  if (!match) return false;
  const context = await identify(req, res);
  if (!context) return true;
  if (match[1] !== LEAVE_CYCLE) { sendJson(res, 404, { ok: false, message: 'Edição não reconhecida.' }); return true; }
  const ownerId = context.payload?.sub;
  const sessionCurrent=()=>hasMainSessionClaims(context.payload)&&!context.payload.mustChangePassword&&String(context.profile?.public_id)===String(ownerId);
  if (!ownerId || !sessionCurrent()) { sendJson(res, 401, { ok: false, message: 'Sessão da conta não é mais válida.' }); return true; }
  if (req.method === 'POST') {
    const body = await read(req);
    if (body.action !== 'submitted') { sendJson(res, 409, { ok: false, message: 'Lembrar depois exige fuso e instante explícitos confirmados. Nada foi agendado.' }); return true; }
    try{const result=await confirmCycle(context.db,context.email,ownerId,LEAVE_CYCLE,{sessionCurrent});sendJson(res,200,{ok:true,cycle:LEAVE_CYCLE,...result});}
    catch(error){sendJson(res,error?.status===401?401:503,{ok:false,message:'Não foi possível confirmar o estado desta solicitação.'});}
  } else if (req.method === 'GET') {
    let c,state,begun=false,committed=false,discard=false;
    try{c=await context.db.getConnection();try{await c.beginTransaction();begun=true;}catch(error){discard=true;throw error;}const [owners]=await c.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[context.email]);
      if(String(owners[0]?.public_id||'')!==String(ownerId)||!sessionCurrent())throw Object.assign(Error('OWNER_CHANGED'),{status:401});
      const [rows]=await c.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[cycleStateKey(context.email,LEAVE_CYCLE)]);
      state=parseJsonColumn(rows[0]?.payload,{});if(!sessionCurrent())throw Object.assign(Error('OWNER_CHANGED'),{status:401});
      try{await c.commit();committed=true;}catch(error){discard=true;throw error;}
    }catch(error){sendJson(res,error?.status===401?401:503,{ok:false,message:'Não foi possível confirmar o estado desta solicitação.'});return true;}finally{if(c){if(begun&&!committed)try{await c.rollback();}catch{discard=true;}if(discard){if(typeof c.destroy==='function')c.destroy();}else c.release();}}
    const [current]=await context.db.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? LIMIT 1',[context.email]);
    if(String(current[0]?.public_id||'')!==String(ownerId)||!sessionCurrent()){sendJson(res,401,{ok:false,message:'Sessão da conta não é mais válida.'});return true;}
    sendJson(res,200,{ok:true,cycle:LEAVE_CYCLE,submitted:state.email===context.email&&String(state.ownerId)===String(ownerId)&&state.submitted===true,schedulingAllowed:false});
  } else sendJson(res, 405, { ok: false, message: 'Método não permitido.' });
  return true;
}
