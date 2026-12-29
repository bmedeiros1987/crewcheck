import { radarOccurrenceKey } from './radar-paid-sources.mjs';

// Plans with a monthly request quota (AirLabs free: 1,000 for the whole app). Every call to
// these sources goes through this guard: one shared answer per published flight, a refresh
// interval that follows the departure time, and a durable count that survives restarts.
// Spare AirLabs keys, in order of use: AIRLABS_API_KEY, then AIRLABS_API_KEY_2 to _4.
export const AIRLABS_KEYS = Object.freeze([['airlabs', 'AIRLABS_API_KEY'], ['airlabs_2', 'AIRLABS_API_KEY_2'], ['airlabs_3', 'AIRLABS_API_KEY_3'], ['airlabs_4', 'AIRLABS_API_KEY_4']]
  .map(([provider, env]) => Object.freeze({ provider, env })));
// What `call` returns when it stopped before any request started.
const NOT_SENT = Symbol('radar-not-sent');
export const RADAR_QUOTA_PROVIDERS = Object.freeze([...AIRLABS_KEYS.map(item => item.provider), 'aviationstack', 'aerodatabox']);
export const RADAR_QUOTA_WINDOW_DAYS = 31; // Any billing month fits, whatever its start day.
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const RECEIPT_MAX_AGE = 30 * MINUTE; // Same limit as radarResultDecision: older is not shown as current.
const FAILURE_TTL = 10 * MINUTE;
const FORCE_MIN_AGE = 3 * MINUTE;
const STATE_KIND = 'radar-quota';
export const radarQuotaKey = provider => `radar-quota:v1:${provider}`;

// A plan with a known quota. Its count must be saved before any request: a count kept only in memory restarts with the process.
const durableOnly = provider => provider.startsWith('airlabs');
const limit = (value, fallback) => /^\d{1,7}$/.test(String(value ?? '').trim()) ? Number(value) : fallback;
/** <PROVIDER>_MONTHLY_LIMIT / <PROVIDER>_DAILY_LIMIT. Only AirLabs has a known plan, so only it has a default. */
export function radarQuotaLimits(provider, env = process.env) {
  const name = provider.toUpperCase(), known = durableOnly(provider);
  return { monthly: limit(env[`${name}_MONTHLY_LIMIT`], known ? 950 : Infinity), daily: limit(env[`${name}_DAILY_LIMIT`], known ? 60 : Infinity) };
}

/** Interval between reads of one flight in one source. `early` reads may not spend the whole day's limit. */
export function radarRefreshPlan(scheduledDepartureUtc, now) {
  const left = Date.parse(scheduledDepartureUtc) - now;
  if (left > 2 * HOUR) return { ttlMs: 2 * HOUR, early: true };
  if (left > HOUR) return { ttlMs: 25 * MINUTE, early: false };
  if (left > -30 * MINUTE) return { ttlMs: 15 * MINUTE, early: false };
  if (left > -3 * HOUR) return { ttlMs: HOUR, early: false };
  return { ttlMs: 2 * HOUR, early: true };
}

const brtDay = at => new Date(at - 3 * HOUR).toISOString().slice(0, 10);
const validDays = days => days && typeof days === 'object' && !Array.isArray(days)
  && Object.entries(days).every(([day, count]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isSafeInteger(count) && count >= 0);

function spend(days, at, limits, early) {
  const today = brtDay(at), oldest = brtDay(at - (RADAR_QUOTA_WINDOW_DAYS - 1) * DAY);
  const kept = Object.fromEntries(Object.entries(days).filter(([day]) => day >= oldest));
  const month = Object.values(kept).reduce((sum, count) => sum + count, 0), used = kept[today] || 0;
  const reason = month >= limits.monthly ? 'monthly-limit'
    : used >= (early ? Math.floor(limits.daily / 3) : limits.daily) ? 'daily-limit' : '';
  if (!reason) kept[today] = used + 1;
  return { ok: !reason, reason, days: kept, today: used + (reason ? 0 : 1), month: month + (reason ? 0 : 1) };
}

/** Counts each call before it leaves. Without a database AirLabs keys are refused, whoever calls; for the other sources the same limits apply per process. */
export function createRadarQuotaLedger({ provider, pool, now = Date.now, env = process.env }) {
  const STATE_KEY = radarQuotaKey(provider);
  let known = {}, unsaved = {}; // Last saved count; calls made while the database was away.
  const add = (days, extra) => {
    const sum = { ...days };
    for (const [day, count] of Object.entries(extra)) sum[day] = (sum[day] || 0) + count;
    return sum;
  };
  // Taken while the row is locked, so within this process a higher number is always the later count.
  let order = 0;
  const snapshot = (days, at, position) => {
    const today = brtDay(at), oldest = brtDay(at - (RADAR_QUOTA_WINDOW_DAYS - 1) * DAY);
    return { order: position, day: today, today: days[today] || 0, month: Object.entries(days).reduce((sum, [day, count]) => day >= oldest ? sum + count : sum, 0) };
  };
  const reserveLocal = early => {
    const at = now(), result = spend(add(known, unsaved), at, radarQuotaLimits(provider, env), early);
    if (result.ok) unsaved = add(unsaved, { [brtDay(at)]: 1 });
    return { ...result, count: snapshot(result.days, at, ++order) };
  };
  /** `ticket.canCommit` is asked again after each wait: a slow database must not count a request that can no longer leave. */
  return Object.freeze({ async reserve(early = false, ticket = {}) {
    const usable = () => typeof ticket.canCommit !== 'function' || ticket.canCommit() === true;
    const expired = { ok: false, reason: 'not-sent', today: null, month: null };
    const closed=()=>({ok:false,reason:'ledger-unavailable',today:null,month:null});
    let connection, recovered = {};
    try {
      const resolved = typeof pool === 'function' ? await pool() : pool;
      if (!resolved?.getConnection) return durableOnly(provider) ? closed() : reserveLocal(early);
      connection = await resolved.getConnection();
      if (!usable()) return expired;
      // Own statement, as in the paid ledger: avoids a lock upgrade deadlock between workers.
      await connection.query('INSERT IGNORE INTO crewcheck_telegram_state (state_key, payload) VALUES (?, ?)',
        [STATE_KEY, JSON.stringify({ kind: STATE_KIND, days: {} })]);
      await connection.beginTransaction();
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [STATE_KEY]);
      const raw = rows?.[0]?.payload, state = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (state?.kind !== STATE_KIND || !validDays(state.days)) throw new Error('radar quota unreadable');
      if (!usable()) { await connection.rollback(); return expired; }
      const position = ++order;
      recovered = unsaved; unsaved = {}; // Claimed here, so parallel reads never add it twice.
      const late = Object.keys(recovered).length > 0;
      const at = now(), result = spend(add(state.days, recovered), at, radarQuotaLimits(provider, env), early);
      if (result.ok || late) await connection.query('UPDATE crewcheck_telegram_state SET payload=? WHERE state_key=?',
        [JSON.stringify({ kind: STATE_KIND, days: result.days }), STATE_KEY]);
      if (!usable()) { unsaved = add(unsaved, recovered); recovered = {}; await connection.rollback(); return expired; }
      await connection.commit();
      known = result.days;
      if (result.ok) ticket.day = brtDay(at);
      return { ...result, count: snapshot(result.days, at, position) };
    } catch {
      unsaved = add(unsaved, recovered);
      try { await connection?.rollback(); } catch {}
      return durableOnly(provider) ? closed() : reserveLocal(early);
    } finally {
      connection?.release?.();
    }
  },
  /** Gives back one saved reservation, once, and leaves the saved count in `ticket.count`. Only for a caller that knows no request left; on any error the count stays. */
  async release(ticket) {
    const day = ticket?.day;
    if (!day) return false;
    ticket.day = '';
    let connection;
    try {
      const resolved = typeof pool === 'function' ? await pool() : pool;
      if (!resolved?.getConnection) return false;
      connection = await resolved.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [STATE_KEY]);
      const raw = rows?.[0]?.payload, state = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (state?.kind !== STATE_KIND || !validDays(state.days) || !state.days[day]) { await connection.rollback(); return false; }
      const position = ++order, days = { ...state.days, [day]: state.days[day] - 1 };
      await connection.query('UPDATE crewcheck_telegram_state SET payload=? WHERE state_key=?', [JSON.stringify({ kind: STATE_KIND, days }), STATE_KEY]);
      await connection.commit();
      known = days;
      ticket.count = snapshot(days, now(), position);
      return true;
    } catch {
      try { await connection?.rollback(); } catch {}
      return false;
    } finally {
      connection?.release?.();
    }
  } });
}

// `tryNext`: this key could not answer, so another key of the same source may.
const notice = (message, tryNext = false) => ({ ok: false, configured: true, latencyMs: 0, message, ...(tryNext ? { tryNext } : {}) });

export function createRadarQuotaGuard({ provider, pool, now = Date.now, env = process.env, maxEntries = 256 }) {
  const ledger = createRadarQuotaLedger({ provider, pool, now, env });
  const entries = new Map(), pending = new Map();
  let count = null;
  // Only counts read from the ledger, newest first: never adjusted here, so parallel reads and day changes cannot lower it.
  const observe = next => { if (next && !(count && count.order > next.order)) count = next; };
  // The original receipt travels with the copy, so a reused answer never looks newer.
  const replay = entry => entry.value.ok === true && now() - entry.at > RECEIPT_MAX_AGE
    ? notice('Consulta do radar em modo econômico. A busca do portão fica mais frequente a partir de 2 horas antes da partida.')
    : {...structuredClone(entry.value),cached:true};
  return Object.freeze({
    /** `ready` refuses without spending (cooldown); `call` is the single upstream request. */
    async run(identity, { call, ready = () => true, force = false, cacheOnly = false }) {
      if (!identity || !Number.isFinite(Date.parse(identity.scheduledDepartureUtc))) return null;
      const key = radarOccurrenceKey(provider, identity), entry = entries.get(key);
      if (cacheOnly) return entry?.value.ok === true && now() - entry.at <= RECEIPT_MAX_AGE ? replay(entry) : null;
      const plan = radarRefreshPlan(identity.scheduledDepartureUtc, now());
      if (entry) {
        const ttl = entry.value.ok === true ? plan.ttlMs : Math.min(FAILURE_TTL, plan.ttlMs);
        if (now() - entry.at < (force ? FORCE_MIN_AGE : ttl)) return replay(entry);
      }
      if (pending.has(key)) { const shared=structuredClone(await pending.get(key)); return shared ? {...shared,cached:true} : shared; }
      const work = (async () => {
        const reusable = entry && now() - entry.at <= RECEIPT_MAX_AGE;
        if (!ready()) return reusable ? replay(entry) : null;
        const ticket = { canCommit: ready };
        const spent = await ledger.reserve(plan.early && !force, ticket);
        if (spent.reason === 'not-sent') return reusable ? replay(entry) : null;
        observe(spent.count);
        if (!spent.ok) {
          if(spent.reason==='ledger-unavailable')return reusable ? replay(entry) : { ...notice('Controle de franquia indisponível. Nenhuma nova consulta enviada.'), ledgerDown: true };
          return reusable ? replay(entry)
            : notice(`Limite ${spent.reason === 'monthly-limit' ? 'mensal' : 'diário'} de consultas do radar atingido. Use o portão manual ou o painel do aeroporto.`, spent.reason === 'monthly-limit' || force || !plan.early);
        }
        let value;
        try { value = await call(NOT_SENT); } catch { value = notice('Fonte operacional sem resposta agora.', true); }
        if (value === NOT_SENT) {
          // Not awaited: it must not delay the answer. Until it is saved, the count only errs upwards.
          ledger.release(ticket).then(() => observe(ticket.count));
          return reusable ? replay(entry) : null;
        }
        if (!value) return null;
        const at = now();
        value = { ...value, sourceReceivedAt: at, cached:false };
        entries.delete(key);
        entries.set(key, { value, at });
        if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
        return value;
      })();
      pending.set(key, work);
      try { return structuredClone(await work); } finally { pending.delete(key); }
    },
    /** Null when unknown, including after midnight in Brasilia until the next count is read. */
    usage: () => {
      if (!count || count.day !== brtDay(now())) return null;
      const { daily, monthly } = radarQuotaLimits(provider, env), shown = value => Number.isFinite(value) ? value : null;
      return { today: count.today, last31Days: count.month, dailyLimit: shown(daily), monthlyLimit: shown(monthly) };
    },
  });
}

export function createRadarQuota(options = {}) {
  const guards = new Map(RADAR_QUOTA_PROVIDERS.map(provider => [provider, createRadarQuotaGuard({ ...options, provider })]));
  const read = (provider, identity, request) => guards.get(provider).run(identity, request);
  return Object.freeze({
    async run(provider, identity, request) {
      const result = await read(provider, identity, request);
      if (!result?.ledgerDown) return result;
      const { ledgerDown, ...shown } = result; return shown;
    },
    /** Keys of one source, in order: the next one is read only when the previous could not answer. */
    async runKeys(identity, keys, force = false) {
      let last = null, cacheOnly = false;
      for (const { provider, ready, call } of keys) {
        const result = await read(provider, identity, { ready, call, force, cacheOnly });
        if (result?.ledgerDown) {
          // The next key may still hold a recent answer: show it, without a request or a count.
          const { ledgerDown, ...shown } = result;
          last = shown; cacheOnly = true; continue;
        }
        if (result && result.tryNext !== true) return result;
        last = result || last;
      }
      return last;
    },
    usage: provider => guards.get(provider)?.usage() ?? null,
  });
}
