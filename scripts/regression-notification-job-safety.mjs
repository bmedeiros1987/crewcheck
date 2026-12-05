import assert from 'node:assert/strict';
import { wakeupSelectionReadiness } from '../shared/wakeupChannelSelection.mjs';
import { dispatchClaimedJob, safeScheduleJob, safeCancelJob, phoneScheduleCapability } from '../server/notification-job-safety.mjs';
globalThis.fetch = () => { throw new Error('Network forbidden'); };
const now = Date.now();
const makeJob = () => ({ id: 1, email: 'fixture@example.invalid', job_key: 'fixture', status: 'processing', attempts: 1, scheduled_at: new Date(now - 1000), created_at: new Date(now - 20_000), locked_at: new Date(now), channel: 'telegram', chat_id: 'fictional-chat', telegram_username: '', phone: '', message: 'Fixture' });
async function dispatch(options = {}) {
  const job = { ...makeJob(), ...options.job };
  let state = options.state || 'processing';
  let sends = 0;
  let currentNow = now;
  const db = { query: async (sql, args) => {
    if (sql.startsWith('SELECT *')) return [state === 'processing' ? [{ ...job, status: state }] : []];
    if (sql.startsWith('SELECT created_at')) return [[{ created_at: new Date(now - (options.recreated ? 100 : 30_000)) }]];
    if (sql.includes("SET status='dispatching'")) {
      if (options.delayStage === 'claim') currentNow = options.dispatchAt;
      if (options.cancelAtClaim) state = 'cancelled';
      if (state !== 'processing') return [{ affectedRows: 0 }];
      state = 'dispatching'; return [{ affectedRows: 1 }];
    }
    if (sql.includes('SET status=?')) state = args[0];
    if (sql.includes("SET status='cancelled'")) state = 'cancelled';
    if (sql.includes("SET status='expired'")) state = 'expired';
    return [{ affectedRows: 1 }];
  } };
  const invoke = () => dispatchClaimedJob(db, job, { now, clock: () => currentNow, findLink: async () => {
    if (options.delayStage === 'link') currentNow = options.dispatchAt;
    return { chatId: options.changedLink ? 'another-chat' : job.chat_id };
  }, deliver: async () => { sends++; if (options.throw) throw new Error('Unknown result'); return options.result || { ok: true }; } });
  const outcome = await invoke();
  if (options.repeat) await invoke();
  return { outcome, state, sends };
}
assert.equal((await dispatch({ repeat: true })).sends, 1);
assert.equal((await dispatch({ changedLink: true })).sends, 0);
assert.equal((await dispatch({ recreated: true })).state, 'cancelled');
assert.equal((await dispatch({ state: 'cancelled' })).sends, 0);
assert.equal((await dispatch({ cancelAtClaim: true })).sends, 0);
assert.equal((await dispatch({ job: { scheduled_at: new Date(now - 121_000) } })).state, 'expired');
assert.equal((await dispatch({ job: { scheduled_at: new Date(now + 1000) } })).state, 'pending');
assert.equal((await dispatch({ throw: true })).state, 'uncertain');
assert.equal((await dispatch({ result: { ok: false, uncertain: false } })).state, 'pending');
assert.equal((await dispatch({ result: { results: [{ ok: true }, { ok: false }] } })).state, 'partial');
assert.equal((await dispatch()).outcome.delivered, null);
for (const delayStage of ['link', 'claim']) {
  const expiredDuringAwait = await dispatch({ delayStage, dispatchAt: now + 120_000, repeat: true });
  assert.equal(expiredDuringAwait.sends, 0, `expiry during ${delayStage} must block transport`);
  assert.equal(expiredDuringAwait.state, 'expired');
  assert.equal(expiredDuringAwait.outcome.delivered, null);
  assert.equal((await dispatch({ delayStage, dispatchAt: now + 119_000 })).sends, 1, 'exact grace boundary retained');
  assert.equal((await dispatch({ delayStage, dispatchAt: now + 20_000 })).sends, 1, 'short delay retained');
  assert.equal((await dispatch({ delayStage, dispatchAt: NaN })).sends, 0, 'invalid fresh clock cannot authorize transport');
  assert.equal((await dispatch({ delayStage, dispatchAt: now - 2000 })).sends, 0, 'clock rollback before schedule cannot authorize transport');
}

async function request({ existing = null, body = {}, cancel = false, ownerId = 'current' } = {}) {
  let saved = existing;
  let writes = 0;
  const db = { query: async (sql, args) => {
    if (sql.startsWith('SELECT public_id')) return [[{ public_id: ownerId }]];
    if (sql.startsWith('SELECT *')) return [saved ? [saved] : []];
    if (sql.startsWith('SELECT status')) return [saved ? [{ status: saved.status }] : []];
    if (sql.startsWith('INSERT')) { writes++; saved = { email: args[0], job_key: args[1], scheduled_at: new Date(args[2]), channel: args[3], chat_id: args[4], telegram_username: args[5], phone: args[6], message: args[7], status: 'pending' }; }
    if (sql.includes("SET status='cancelled'")) { if (saved?.status === 'dispatching') return [{ affectedRows: 0 }]; saved = { ...saved, status: 'cancelled' }; }
    return [{ affectedRows: 1 }];
  } };
  const res = {};
  const injected = { req: {}, res, identity: () => ({ email: 'fixture@example.invalid', id: 'current' }), readJson: async () => ({ scheduledAt: new Date(now + 60_000).toISOString(), jobKey: 'fixture', message: 'Fixture', ...body }), dbPool: async () => db, ensureNotificationTable: async () => {}, linkedTelegramRecord: async () => ({ chatId: 'fictional-chat' }), sendJson: (_res, status, payload) => Object.assign(res, { status, payload }) };
  await (cancel ? safeCancelJob : safeScheduleJob)(injected);
  return { res, writes, saved };
}
assert.equal((await request({ body: { chatId: 'foreign-chat' } })).res.status, 409);
assert.equal((await request({ ownerId: 'recreated' })).res.status, 401);
const initial = await request();
assert.equal(initial.writes, 1);
assert.equal((await request({ existing: initial.saved })).writes, 0);
for (const status of ['sent', 'cancelled', 'uncertain', 'expired', 'dispatching']) {
  const repeated = await request({ existing: { ...initial.saved, status } });
  assert.equal(repeated.writes, 0);
  assert.equal(repeated.res.payload.status, status);
  assert.equal((await request({ existing: { ...initial.saved, status }, body: { message: 'Changed' } })).res.status, 409);
}
assert.equal((await request({ cancel: true, existing: { ...initial.saved, status: 'dispatching' } })).res.status, 409);
assert.equal((await request({ cancel: true, existing: { ...initial.saved, status: 'pending' } })).res.payload.cancelled, 1);
console.log('Queue safety: fake delivery/DB cancellation races, scope changes, expiry, unknown outcome and repeat requests passed.');

assert.deepEqual(phoneScheduleCapability().available, false);
assert.equal(phoneScheduleCapability().reason, 'phone_binding_unavailable');
for (const channel of ['phone-call','phone','infobip','both','all','telegram+phone-call','telegram-call+phone-call','telegram+telegram-call+phone-call']) {
  const admission = await request({body:{channel,phone:'+12025550123',verified:true,ownerId:'current',phoneBinding:{verified:true}}});
  assert.equal(admission.res.status,409,channel);
  assert.equal(admission.res.payload.code,'phone_binding_unavailable');assert.equal(admission.writes,0);
  const other = await request({ownerId:'another-owner',body:{channel,phone:'+12025550123'}});assert.equal(other.res.status,401);
  const legacy = await dispatch({job:{channel,phone:'+12025550123',phone_verified:true},repeat:true});
  assert.equal(legacy.sends,0,channel);assert.equal(legacy.state,'cancelled');assert.equal(legacy.outcome.reason,'phone_binding_unavailable');
}
console.log('Phone binding fail-closed: aliases/combinations, forged client proof, cross-owner, legacy/forged job and replay blocked; Telegram baseline preserved; zero provider calls.');

const phoneDecision = wakeupSelectionReadiness(['phone-call'], {phoneCall:phoneScheduleCapability()});
assert.equal(phoneDecision.ready,false);assert.match(phoneDecision.reason,/falta vínculo de telefone verificado no servidor/);
assert.equal(wakeupSelectionReadiness(['phone-call'],{phoneCall:{available:true}}).ready,false,'client capability cannot activate voice');
