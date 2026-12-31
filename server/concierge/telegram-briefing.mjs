import { createHash } from 'node:crypto';
import { requireExistingIdentity, readBody, sendJson, parseJsonColumn } from '../v139/common.mjs';
import { readOperationalBriefingPreview } from './operational-briefing-source.mjs';
import { briefingPresentation, briefingTriggerAt } from './briefing-preferences.mjs';

// Enabled by the owner on 2026-12-25. Nobody is enrolled automatically: each person opts in, in
// Menu → Concierge Telegram, and Telegram has no per-message cost. Set false to stop every send.
export const TELEGRAM_OPERATIONAL_BRIEFING_ENABLED = true;
export const BRIEFING_JOB_PREFIX = 'operational-briefing:';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const emailKey = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const consentKey = (email, owner) => 'briefing-consent:' + hash([email, owner]);
const eventKey = jobKey => 'briefing-event:' + hash(jobKey);
const iso = value => new Date(value).toISOString();
const terminal = new Set(['sent','failed','expired','uncertain','cancelled','partial','dispatching']);
const parse = row => row ? parseJsonColumn(row.payload, null) : null;
const deny = (bindingStatus = undefined) => Object.assign(new Error('Briefing context unavailable'), { code: 'BRIEFING_CONTEXT_UNAVAILABLE', bindingStatus });
async function transaction(db, run) {
  const c=await db.getConnection();let begun=false,committed=false,discard=false;
  try {
    try{await c.beginTransaction();begun=true;}catch(error){discard=true;throw error;}
    const result=await run(c);
    try{await c.commit();committed=true;}catch(error){discard=true;throw error;}
    return result;
  }finally{
    if(begun&&!committed)try{await c.rollback();}catch{discard=true;}
    if(discard){if(typeof c.destroy==='function')c.destroy();}else c.release();
  }
}
async function readState(c, key) {
  const [rows] = await c.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [key]);
  if (!Array.isArray(rows) || rows.length > 1) throw deny();
  const value = parse(rows[0]);
  if (rows.length && (!value || typeof value !== 'object' || Array.isArray(value))) throw deny();
  return value;
}
async function writeState(c, key, value) {
  await c.query('INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW(3)) ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=NOW(3)', [key, JSON.stringify(value)]);
}
const privateChatId=value=>{const id=typeof value==='number'&&Number.isSafeInteger(value)?String(value):value;return typeof id==='string'&&/^[1-9][0-9]{0,19}$/.test(id)?id:null;};
const codeOK=value=>typeof value==='string'&&/^cc_[A-Za-z0-9_-]{16,}$/.test(value);
function completeLink(link,email,owner,chatId,clock){return link?.email===email&&link.ownerGeneration===owner&&privateChatId(link.chatId)===chatId&&codeOK(link.code)&&Number.isFinite(Date.parse(link.linkedAt))&&Date.parse(link.linkedAt)<=clock();}
function sameBinding(a,b){return a?.code===b?.code&&a?.linkedAt===b?.linkedAt&&privateChatId(a?.chatId)===privateChatId(b?.chatId);}
async function currentContext(c,email,owner,clock){
  const [profiles]=await c.query('SELECT p.public_id,a.must_change_password FROM crewcheck_platform_profiles p JOIN crewcheck_platform_accounts a ON a.email=p.email WHERE p.email=? FOR UPDATE',[email]);
  if(profiles.length!==1||profiles[0].public_id!==owner||![false,0,'0'].includes(profiles[0].must_change_password))throw deny();
  const forward=await readState(c,`link-email:${email}`);
  if(!forward)throw deny('not_confirmed');
  const chatId=privateChatId(forward.chatId);
  if(!chatId||forward.chatId!==chatId||!completeLink(forward,email,owner,chatId,clock))throw deny('inconsistent');
  const reverse=await readState(c,`link-chat:${chatId}`),code=await readState(c,`link-code:${forward.code}`);
  if(!completeLink(reverse,email,owner,chatId,clock)||!completeLink(code,email,owner,chatId,clock)||!sameBinding(forward,reverse)||!sameBinding(forward,code))throw deny('inconsistent');
  return {email,owner,chatId,bindingRevision:hash([chatId,forward.linkedAt,forward.code])};
}
// Repair may restore a missing reverse alias only from a complete forward +
// code proof of this generation; a newer timestamp alone is never authority.
async function bindingRecovery(c,email,owner,clock){
  const forward=await readState(c,`link-email:${email}`),chatId=privateChatId(forward?.chatId);
  if(!chatId||!completeLink(forward,email,owner,chatId,clock))return {action:'relink'};
  const reverse=await readState(c,`link-chat:${chatId}`),code=await readState(c,`link-code:${forward.code}`);
  if(!completeLink(code,email,owner,chatId,clock)||!sameBinding(forward,code))return {action:'relink'};
  if(reverse&&(!completeLink(reverse,email,owner,chatId,clock)||!sameBinding(forward,reverse)))return {action:'relink'};
  if(!reverse){
    const [others]=await c.query("SELECT state_key FROM crewcheck_telegram_state WHERE state_key LIKE 'link-email:%' AND state_key<>? AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId'))=? LIMIT 1",[`link-email:${email}`,chatId]);
    if(others.length)return {action:'relink'};
  }
  return {action:'repair',chatId,record:{...forward,email,chatId}};
}
// Explicit request only. It never records consent, queues a job or sends a message.
export async function repairTelegramBriefingBinding(db, identity, { enabled = TELEGRAM_OPERATIONAL_BRIEFING_ENABLED, clock = Date.now } = {}) {
  if (enabled !== true) return { status: 'disabled' };
  const who = principal(identity, clock());
  if (!who) throw deny();
  return transaction(db, async c => {
    try { await currentContext(c,who.email,who.owner,clock);if(!principal(identity,clock()))throw deny();return {status:'binding_verified'}; }
    catch (error) { if (error?.bindingStatus !== 'inconsistent') throw error; }
    const plan=await bindingRecovery(c,who.email,who.owner,clock);
    if(!principal(identity,clock()))throw deny();
    if (plan.action !== 'repair') throw deny('inconsistent');
    await writeState(c, `link-email:${who.email}`, plan.record);
    await writeState(c, `link-chat:${plan.chatId}`, plan.record);
    await currentContext(c,who.email,who.owner,clock);if(!principal(identity,clock()))throw deny();
    return {status:'binding_repaired'};
  });
}
function preferences(input) {
  if (!input || !['default','lead','custom'].includes(input.timing) || typeof input.timeZone !== 'string') return null;
  try { new Intl.DateTimeFormat('pt-BR', { timeZone: input.timeZone }); } catch { return null; }
  if (!input.timeZone) return null;
  if (input.timing === 'lead' && (!Number.isInteger(input.leadMinutes) || input.leadMinutes < 1 || input.leadMinutes > 4320)) return null;
  if (input.timing === 'custom' && (typeof input.customAt !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(input.customAt) || !Number.isFinite(Date.parse(input.customAt)))) return null;
  return { enabled: true, tone: 'professional', timing: input.timing, timeZone: input.timeZone,
    ...(input.timing === 'lead' ? { leadMinutes: input.leadMinutes } : {}), ...(input.timing === 'custom' ? { customAt: input.customAt } : {}) };
}
function principal(identity, now) {
  const p = identity?.payload;
  return p?.iss === 'crewcheck' && p.aud === 'crewcheck-web' && typeof p.sub === 'string' && p.sub &&
    identity.profile?.public_id === p.sub && !p.mustChangePassword && Number.isFinite(p.exp) && p.exp * 1000 > now &&
    emailKey(p.email) === identity.email ? { email: identity.email, owner: p.sub } : null;
}
export async function changeTelegramBriefingConsent(db, identity, input, { enabled = TELEGRAM_OPERATIONAL_BRIEFING_ENABLED, clock = Date.now } = {}) {
  if (enabled !== true) return { status: 'disabled', received: null };
  const who = principal(identity, clock()), prefs = preferences(input?.preferences);
  if (!who || typeof input?.enabled !== 'boolean' || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    input.enabled && (input.confirmed !== true || !prefs)) throw deny();
  return transaction(db, async c => {
    const [profiles] = await c.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE', [who.email]);
    if (profiles.length !== 1 || profiles[0].public_id !== who.owner) throw deny();
    const key = consentKey(who.email, who.owner), old = await readState(c, key);
    if ((old?.revision || 0) !== input.expectedRevision || old && (old.email !== who.email || old.owner !== who.owner) || input.expectedRevision >= Number.MAX_SAFE_INTEGER) throw deny();
    const binding = input.enabled ? await currentContext(c, who.email, who.owner, clock) : null;
    const record = { version: 1, ...who, topic: 'operational-next-duty', channel: 'telegram', enabled: input.enabled,
      revision: input.expectedRevision + 1, grantedAt: iso(clock()), bindingRevision: binding?.bindingRevision || null,
      preferences: input.enabled ? prefs : null };
    if(!principal(identity,clock()))throw deny();
    await writeState(c,key,record);
    // Only exact current-generation event proof may authorize a preference
    // change to cancel work. Unproven legacy rows are never adopted or exposed.
    const [jobs]=await c.query("SELECT id,job_key,status FROM crewcheck_notification_jobs WHERE email=? AND LEFT(job_key,?)=? AND status IN ('pending','processing','dispatching') FOR UPDATE",[who.email,BRIEFING_JOB_PREFIX.length,BRIEFING_JOB_PREFIX]);
    let inFlight=false;
    for(const job of jobs){const proof=await readState(c,eventKey(job.job_key));if(proof?.email!==who.email||proof.owner!==who.owner||proof.jobKey!==job.job_key)continue;
      if(job.status==='dispatching')inFlight=true;
      else await c.query("UPDATE crewcheck_notification_jobs SET status='cancelled',locked_at=NULL WHERE id=? AND email=? AND job_key=? AND status IN ('pending','processing')",[job.id,who.email,job.job_key]);
    }
    if(!principal(identity,clock()))throw deny();
    return {status:input.enabled?'consent_recorded':'consent_revoked',revision:record.revision,inFlight,received:null};
  });
}
async function source(c, context, clock) {
  // Hold the active source rows/range in this transaction as well as the owner.
  await c.query('SELECT id FROM crewcheck_platform_rosters WHERE owner_email=? AND active=TRUE FOR UPDATE', [context.email]);
  const result = await readOperationalBriefingPreview({ ok: true, email: context.email, publicId: context.owner, db: c }, { now: clock, includeInternal: true, lockSource: true });
  if (result.status !== 200 || !result.internal?.preview?.dutyKey) throw deny();
  return result;
}
function validConsent(value, context, now) {
  return value?.version === 1 && value.enabled === true && value.email === context.email && value.owner === context.owner &&
    Number.isFinite(Date.parse(value.grantedAt)) && Date.parse(value.grantedAt) <= now && value.topic === 'operational-next-duty' && value.channel === 'telegram' && value.bindingRevision === context.bindingRevision &&
    Number.isSafeInteger(value.revision) && value.revision > 0 && preferences(value.preferences);
}
function scheduledPlan(result, consent, alarm, now) {
  return briefingPresentation({ preview: result.internal.preview, preferences: consent.preferences, alarm, now });
}
function reference(result) { return { ...result.body.source, checkedAt: undefined }; }
function fingerprint(result) { return hash(reference(result)); }

export async function runTelegramBriefingCycle(db, { enabled = TELEGRAM_OPERATIONAL_BRIEFING_ENABLED, clock = Date.now } = {}) {
  if (enabled !== true) return { status: 'disabled', planned: 0 };
  const [rows] = await db.query("SELECT s.state_key,s.payload FROM crewcheck_telegram_state s JOIN crewcheck_platform_profiles p ON p.email=JSON_UNQUOTE(JSON_EXTRACT(s.payload,'$.email')) AND BINARY p.public_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(s.payload,'$.owner')) WHERE s.state_key LIKE 'briefing-consent:%' AND JSON_EXTRACT(s.payload,'$.enabled')=true ORDER BY s.updated_at,s.state_key LIMIT 50");
  let planned = 0, blocked = 0;
  for (const row of rows) {
    try {
      const hint = parse(row);
      if(!hint?.email||!hint.owner||row.state_key!==consentKey(hint.email,hint.owner))throw deny();
      const didPlan=await transaction(db,async c=>{
        const [profiles]=await c.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[hint.email]);
        if(profiles.length!==1||profiles[0].public_id!==hint.owner)throw deny();
        const consent=await readState(c,row.state_key);
        if(consent?.email!==hint.email||consent.owner!==hint.owner||consent.enabled!==true)throw deny();
        // Rotate only a current, exact consent while holding its owner lock.
        await c.query('UPDATE crewcheck_telegram_state SET updated_at=NOW(3) WHERE state_key=?',[row.state_key]);
        let context;try{context=await currentContext(c,hint.email,hint.owner,clock);}catch(error){if(error?.code==='BRIEFING_CONTEXT_UNAVAILABLE')return 'blocked';throw error;}

        if(!validConsent(consent,context,clock()))return 'blocked';
        let result;try{result=await source(c,context,clock);}catch(error){if(error?.code==='BRIEFING_CONTEXT_UNAVAILABLE')return 'blocked';throw error;}
        // Existing alarm timing is used only through an authoritative duty binding.
        // This slice has no such stored binding; default remains APZ minus 90m.
        const plan = scheduledPlan(result, consent, null, clock());
        const scheduledAt = Date.parse(plan.scheduledAt), presentationAt = Date.parse(result.internal.preview.duty?.presentationAt);
        if (!Number.isFinite(scheduledAt) || !Number.isFinite(presentationAt) || Date.parse(consent.grantedAt) > scheduledAt) return false;
        const key = BRIEFING_JOB_PREFIX + hash([context.owner, result.internal.preview.dutyKey, context.bindingRevision]);
        const [jobs] = await c.query('SELECT id,status FROM crewcheck_notification_jobs WHERE email=? AND job_key=? FOR UPDATE', [context.email, key]);
        if(jobs.length){if(terminal.has(jobs[0].status)||jobs[0].status==='processing')return false;const proof=await readState(c,eventKey(key));if(proof?.email!==context.email||proof.owner!==context.owner||proof.jobKey!==key)return 'blocked';}
        const record = { version: 1, ...context, dutyKey: result.internal.preview.dutyKey, sourceFingerprint: fingerprint(result),
          consentRevision: consent.revision, preferencesHash: hash(consent.preferences), scheduledAt, presentationAt, jobKey: key };
        await writeState(c, eventKey(key), record);
        if (!jobs.length) await c.query("INSERT INTO crewcheck_notification_jobs (email,job_key,scheduled_at,channel,chat_id,message,status) VALUES (?,?,FROM_UNIXTIME(?/1000),'telegram',?,?,'pending') ON DUPLICATE KEY UPDATE id=id", [context.email, key, scheduledAt, context.chatId, plan.external.body]);
        else await c.query("UPDATE crewcheck_notification_jobs SET scheduled_at=FROM_UNIXTIME(?/1000),chat_id=?,message=? WHERE id=? AND status='pending'", [scheduledAt, context.chatId, plan.external.body, jobs[0].id]);
        return true;
      });
      if(didPlan==='blocked')blocked++;else if(didPlan===true)planned++;
    } catch { blocked++; }
  }
  return { status: 'observed', planned, blocked };
}
async function briefingDispatchContext(c,selected,clock,state){
  const [hints]=await c.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?',[eventKey(selected.job_key)]);
  const hint=hints.length===1?parse(hints[0]):null;
  if(hint?.version!==1||hint.jobKey!==selected.job_key||hint.email!==selected.email)throw deny();
  const context=await currentContext(c,hint.email,hint.owner,clock);
  const consent=await readState(c,consentKey(context.email,context.owner));
  if(!validConsent(consent,context,clock())||consent.revision!==hint.consentRevision||hash(consent.preferences)!==hint.preferencesHash||context.bindingRevision!==hint.bindingRevision)throw deny();
  const result=await source(c,context,clock),lockedEvent=await readState(c,eventKey(selected.job_key));
  if(hash(lockedEvent)!==hash(hint))throw deny();
  if(fingerprint(result)!==hint.sourceFingerprint||result.internal.preview.dutyKey!==hint.dutyKey||!Number.isSafeInteger(hint.scheduledAt)||!Number.isSafeInteger(hint.presentationAt)||hint.presentationAt!==Date.parse(result.internal.preview.duty?.presentationAt)||hint.scheduledAt!==briefingTriggerAt({preview:result.internal.preview,preferences:consent.preferences}).scheduledAt)throw deny();
  const sql=state==='processing'?"SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE id=? AND status='processing' AND locked_at=? FOR UPDATE":"SELECT *,ROUND(UNIX_TIMESTAMP(scheduled_at)*1000) AS scheduled_epoch FROM crewcheck_notification_jobs WHERE id=? AND status='dispatching' AND locked_at=? FOR UPDATE";
  const [jobs]=await c.query(sql,[selected.id,selected.locked_at]),job=jobs[0];
  const lease=v=>v instanceof Date?v.getTime():v;
  if(!job||job.email!==context.email||job.job_key!==hint.jobKey||job.chat_id!==context.chatId||job.channel!=='telegram'||Number(job.scheduled_epoch)!==hint.scheduledAt||lease(job.locked_at)!==lease(selected.locked_at)||Date.parse(consent.grantedAt)>hint.scheduledAt)throw deny();
  return {job:{...job,message:'Seu briefing operacional está disponível. No app, abra Menu → Concierge Telegram → Briefing antes da apresentação.'},event:hint,sourceExpiresAt:Date.parse(result.internal.preview.validUntil)};
}
const dueBriefing=(view,now)=>Number.isFinite(now)&&Number.isFinite(view.sourceExpiresAt)&&now>=view.event.scheduledAt&&now<=view.event.scheduledAt+120000&&now<view.event.presentationAt&&now<view.sourceExpiresAt;
export async function dispatchTelegramBriefing(db,selected,{enabled=TELEGRAM_OPERATIONAL_BRIEFING_ENABLED,deliver,clock=Date.now}={}){
  const cancel=async()=>{const [r]=await db.query("UPDATE crewcheck_notification_jobs SET status='cancelled',locked_at=NULL WHERE id=? AND status='processing' AND locked_at=?",[selected.id,selected.locked_at]);return {status:r.affectedRows===1?'cancelled':'skipped',accepted:false,delivered:null};};
  if(enabled!==true||typeof deliver!=='function')return cancel();
  let initial,reservationAttempted=false;
  try{
    initial=await transaction(db,async c=>{
      const view=await briefingDispatchContext(c,selected,clock,'processing');
      if(!dueBriefing(view,clock()))throw deny();
      reservationAttempted=true;
      const [claimed]=await c.query("UPDATE crewcheck_notification_jobs SET status='dispatching' WHERE id=? AND status='processing' AND locked_at=?",[view.job.id,view.job.locked_at]);
      return claimed.affectedRows===1?view:null;
    });
    if(!initial)return {status:'skipped',accepted:false,delivered:null};
  }catch{return reservationAttempted?{status:'uncertain',accepted:false,delivered:null}:cancel();}
  let transportStarted=false;
  try{
    return await transaction(db,async c=>{
      // Reacquire the same owner/link/consent/source locks after the durable
      // claim commits. A new generation, changed binding or revision cannot
      // inherit this attempt. The lock remains through bounded transport.
      const view=await briefingDispatchContext(c,selected,clock,'dispatching');
      if(hash(view.event)!==hash(initial.event))throw deny();
      if(!dueBriefing(initial,clock())||!dueBriefing(view,clock())){
        const [r]=await c.query("UPDATE crewcheck_notification_jobs SET status='expired',locked_at=NULL WHERE id=? AND status='dispatching' AND locked_at=?",[view.job.id,view.job.locked_at]);
        if(r.affectedRows!==1)throw deny();return {status:'expired',accepted:false,delivered:null};
      }
      const signal=AbortSignal.timeout(2200);transportStarted=true;
      let accepted=false;
      try{const result=await deliver(view.job,{signal});accepted=result?.ok===true;}catch{}
      const status=accepted?'sent':'uncertain';
      const [r]=await c.query("UPDATE crewcheck_notification_jobs SET status=?,locked_at=NULL,sent_at=IF(?=1,NOW(3),sent_at),last_error=? WHERE id=? AND status='dispatching' AND locked_at=?",[status,accepted?1:0,accepted?null:'Briefing attempt unconfirmed; no automatic retry.',view.job.id,view.job.locked_at]);
      if(r.affectedRows!==1)throw deny();
      return {status,accepted,delivered:null};
    });
  }catch{
    // Never call transport again after an ambiguous commit or outcome; if
    // authority disappeared, the original dispatching lease stays for janitor.
    return {status:transportStarted?'uncertain':'skipped',accepted:false,delivered:null};
  }
}
export async function handleTelegramBriefingConsent(req, res, url, { enabled = TELEGRAM_OPERATIONAL_BRIEFING_ENABLED, identify = requireExistingIdentity, read = readBody, reply = sendJson, clock = Date.now } = {}) {
  if (url.pathname !== '/api/notifications/operational-briefing') return false;
  if (enabled !== true) { reply(res, 503, { ok: false, code: 'BRIEFING_DISABLED' }); return true; }
  if (!['GET','POST'].includes(req.method)) { reply(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' }); return true; }
  if (req.method === 'GET') {
    const identity = await identify(req, res); if (!identity) return true;
    const who = principal(identity, clock());
    if (!who) { reply(res, 401, { ok: false, code: 'AUTH_REQUIRED' }); return true; }
    try {
      const result = await transaction(identity.db, async c => {
        const [profiles] = await c.query('SELECT p.public_id,a.must_change_password FROM crewcheck_platform_profiles p JOIN crewcheck_platform_accounts a ON a.email=p.email WHERE p.email=? FOR UPDATE', [who.email]);
        if (profiles.length !== 1 || profiles[0].public_id !== who.owner || ![false,0,'0'].includes(profiles[0].must_change_password)) throw deny();
        const saved = await readState(c, consentKey(who.email, who.owner));
        if (saved && (saved.version !== 1 || saved.email !== who.email || saved.owner !== who.owner || !Number.isSafeInteger(saved.revision))) throw deny();
        let linked = false, active = false, telegramBindingStatus = 'unavailable', telegramBindingAction = null;
        try {
          const context = await currentContext(c, who.email, who.owner, clock);
          linked = true; telegramBindingStatus = 'verified'; active = Boolean(validConsent(saved, context, clock()));
        } catch (error) {
          // Only bounded status labels for the authenticated account. No chat ID, link code,
          // reverse owner or raw storage error; never grant from legacy cache or repair on GET.
          if (error?.code === 'BRIEFING_CONTEXT_UNAVAILABLE' && ['not_confirmed','inconsistent'].includes(error.bindingStatus)) telegramBindingStatus = error.bindingStatus;
          if (telegramBindingStatus !== 'unavailable') {
            try { telegramBindingAction = (await bindingRecovery(c,who.email,who.owner,clock)).action; } catch {}
          }
        }
        const preview = await readOperationalBriefingPreview({ ok: true, email: who.email, publicId: who.owner, db: c }, { now: clock, lockSource: true });
        if(!principal(identity,clock()))throw deny();
        const trigger = preview.status === 200 && saved?.preferences
          ? briefingTriggerAt({ preview: { duty: preview.body.briefing.duty }, preferences: saved.preferences }).scheduledAt : null;
        return { status: 200, body: { ...preview.body, ok: true, previewAvailable: preview.status === 200,
          consent: { enabled: active, recorded: saved?.enabled === true, revision: saved?.revision || 0, preferences: saved?.preferences || null },
          telegramLinked: linked, telegramBindingStatus, telegramBindingAction, scheduledAt: Number.isFinite(trigger) ? iso(trigger) : null,
          deliveryConfirmed: false } };
      });
      const [current]=await identity.db.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? LIMIT 1',[who.email]);
      if(current.length!==1||current[0].public_id!==who.owner||!principal(identity,clock()))throw deny();
      reply(res,result.status,result.body);
    } catch { reply(res, 409, { ok: false, code: 'BRIEFING_CONTEXT_CHANGED' }); }
    return true;
  }
  // No cookie-authorized cross-origin preference changes.
  if (!['https://crewcheck.online','https://www.crewcheck.online','https://crewcheck.onrender.com'].includes(req.headers?.origin) || req.headers?.['sec-fetch-site'] === 'cross-site') { reply(res, 403, { ok: false, code: 'ORIGIN_REFUSED' }); return true; }
  const identity = await identify(req, res); if (!identity) return true;
  try {
    const input = await read(req, 10000);
    const result = input?.repairBinding === true
      ? await repairTelegramBriefingBinding(identity.db, identity, { enabled, clock })
      : await changeTelegramBriefingConsent(identity.db, identity, input, { enabled, clock });
    reply(res, 200, { ok: true, ...result });
  }
  catch { reply(res, 409, { ok: false, code: 'BRIEFING_CONTEXT_CHANGED' }); }
  return true;
}
