// OAG Flight Info v2 adapter. OFF unless separately authorized for Status and bounded.
// No key, roster, account identifier, upstream URL or raw payload is ever returned.
import { gateQueryDay, radarFlightId, radarSourceEpoch, radarResultDecision } from '../shared/gate-query-day.mjs';
import { normalizeRadarGate, normalizeRadarRegistration } from '../shared/radar-field-evidence.mjs';
import { radarAttemptDiagnostics } from './radar-attempt-diagnostics.mjs';
import { createRadarSourceCache, radarOccurrenceKey } from './radar-paid-sources.mjs';

const MIN = 60_000, DAY = 24 * 60 * MIN, FRESH = 15 * MIN;
const STATE_KEY = 'radar-oag-status:v1';
const MIN_TRANSPORT_MS = 100; // Below this no request leaves, so no reservation is taken either.
const KEY_NAMES = ['OAG_FLIGHT_INFO_PRIMARY_KEY', 'OAG_FLIGHT_INFO_SECONDARY_KEY'];
const limit = value => /^\d{1,6}$/.test(String(value ?? '').trim()) ? Number(value) : 0;
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
const safe = (value, max = 16) => typeof value === 'string' && value.length <= max && /^[A-Za-z0-9 .-]+$/.test(value) ? value.trim() : '';
// Deadline also covers admission, ledger locks and coalesced cache waits.
export const RADAR_DEADLINE = Symbol('radar-deadline');
export async function beforeRadarDeadline(work, deadline, now = Date.now) {
  const remaining = deadline - now();
  if (!Number.isFinite(remaining) || remaining <= 0) return RADAR_DEADLINE;
  let timer;
  try {
    const result = await Promise.race([
      new Promise(resolve => { timer = setTimeout(() => resolve(RADAR_DEADLINE), remaining); }),
      Promise.resolve().then(() => now() < deadline ? work() : RADAR_DEADLINE),
    ]);
    return now() >= deadline ? RADAR_DEADLINE : result;
  } finally { clearTimeout(timer); }
}
const clock = value => typeof value === 'string' &&
  /^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/.test(value) ? value.slice(0,5) : '';
const statusNames = { Scheduled: 'Programado', OutGate: 'Saiu do portão', InAir: 'Em voo', Landed: 'Pousou', InGate: 'No portão de chegada', Canceled: 'Cancelado', Diverted: 'Desviado' };
const failed = (reason, options = {}) => ({ ok: false, configured: true, provider: 'oag', reason, ...options });

export function oagStatusPolicy(env = process.env) {
  const daily = limit(env.OAG_RADAR_DAILY_LIMIT), monthly = limit(env.OAG_RADAR_MONTHLY_LIMIT);
  if (env.OAG_RADAR_STATUS_ENABLED !== 'true' || !daily || !monthly || daily > monthly || daily > 30 || monthly > 950) return null;
  const keys = [...new Set(KEY_NAMES.map(name => String(env[name] || '').trim()).filter(Boolean))];
  return keys.length ? { daily, monthly, keys } : null;
}

function scheduledUtc(row) {
  const date = row?.departure?.date?.utc, time = row?.departure?.time?.utc;
  if (typeof date !== 'string' || typeof time !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}(?::\d{2})?$/.test(time)) return NaN;
  return radarSourceEpoch(`${date}T${time}Z`);
}
export function oagFlightQuery(identity, now = Date.now()) {
  if (!gateQueryDay(identity, now).allowed) return null;
  const match = /^(\w{2})(\d{1,5})([A-Z]?)$/.exec(radarFlightId(identity.flight));
  const planned = radarSourceEpoch(identity.scheduledDepartureUtc);
  // Restrict to the period in which gate information is useful.
  if (!match || !Number.isFinite(planned) || planned - now > 2 * 60 * MIN || now - planned > 30 * MIN) return null;
  const [, carrier, digits, suffix] = match;
  if (!/^[A-Z0-9]{2}$/.test(carrier) || !Number(digits)) return null;
  const url = new URL('https://api.oag.com/flight-instances/');
  url.search = new URLSearchParams({ version: 'v2', CarrierCode: carrier, FlightNumber: String(Number(digits)),
    DepartureAirport: identity.origin, ArrivalAirport: identity.destination, DepartureDateTime: identity.departureDate,
    CodeType: 'IATA', Content: 'Status', Codeshare: 'Operating', Limit: '10' }).toString();
  return { url, carrier, number: Number(digits), suffix, planned };
}

export function normalizeOagStatus(payload, identity, now = Date.now()) {
  const query = oagFlightQuery(identity, now);
  if (!query || !Array.isArray(payload?.data) || payload.data.length > 10 || payload.paging?.next || Number(payload.paging?.totalPages || 1) > 1)
    return failed('unverified-occurrence');
  const rows = payload.data.filter(row => row?.carrier?.iata === query.carrier && row?.flightNumber === query.number &&
    (row.serviceSuffix || '') === query.suffix && row?.departure?.airport?.iata === identity.origin &&
    row?.arrival?.airport?.iata === identity.destination && row.departure?.date?.local === identity.departureDate &&
    scheduledUtc(row) === query.planned);
  if (rows.length !== 1) return failed(rows.length ? 'ambiguous-occurrence' : 'not-found');
  const row = rows[0];
  const statuses = Array.isArray(row.statusDetails) ? row.statusDetails.filter(x => x && typeof x === 'object') : [];
  const ranked = statuses.map(value => ({ value, stamp: radarSourceEpoch(value.updatedAt) }))
    .filter(item => Number.isFinite(item.stamp) && item.stamp <= now).sort((a, b) => b.stamp - a.stamp);
  if (!ranked.length || now - ranked[0].stamp > 30 * MIN ||
      (ranked[1] && ranked[1].stamp === ranked[0].stamp)) return failed('status-time-unverified');
  const { value: status, stamp } = ranked[0];
  const irregular = Boolean(status.irregularOperationType || status.diversionAirport || status.state === 'Diverted');
  if (!irregular && ((status.departure?.airport?.iata && status.departure.airport.iata !== identity.origin) ||
      (status.arrival?.airport?.iata && status.arrival.airport.iata !== identity.destination))) return failed('irregular-operation');
  const value = {
    ok: true, configured: true, provider: 'oag', flight: identity.flight, origin: row.departure.airport.iata,
    destination: row.arrival.airport.iata, scheduledDepartureUtc: new Date(query.planned).toISOString(),
    sourceReceivedAt: now, sourceStatusUpdatedAt: new Date(stamp).toISOString(),
    // updatedAt applies to the status snapshot, not specifically the gate. Do NOT mint gateUpdate proof.
    gate: irregular || status.state === 'Canceled' ? '' : normalizeRadarGate(status.departure?.gate),
    terminal: safe(status.departure?.actualTerminal), registration: normalizeRadarRegistration(status.equipment?.aircraftRegistrationNumber),
    status: irregular ? 'Operação irregular informada' : Object.hasOwn(statusNames, status.state) ? statusNames[status.state] : '', cancelled: status.state === 'Canceled', irregular,
    departure: clock(row.departure?.time?.local), arrival: clock(row.arrival?.time?.local),
    aircraft: safe(row.aircraftType?.iata),
  };
  if (!radarResultDecision(value, identity, now).allowed) return failed('unverified-occurrence');
  return value;
}

// One shared, fail-closed counter for BOTH keys: no assumption that quotas are independent.
// Use the existing state table. Do not fall back to a process counter on database errors.
const validState = (state, day) => state?.v === 1 && state.kind === 'radar-oag-status' && state.days && typeof state.days === 'object' && !Array.isArray(state.days) &&
  !Object.entries(state.days).some(([key, count]) => !/^\d{4}-\d{2}-\d{2}$/.test(key) || key > day || !Number.isSafeInteger(count) || count < 0);
export function createOagQuotaLedger({ pool, now = Date.now } = {}) {
  return { async usage() {
    let connection;
    try {
      const db = typeof pool === 'function' ? await pool() : pool;
      if (!db?.getConnection) return null;
      connection = await db.getConnection();
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?', [STATE_KEY]);
      if (!Array.isArray(rows)) return null;
      const day=utcDay(now()),oldest=utcDay(now()-32*DAY);
      // A successful lookup with no row means no local reservations, not provider usage.
      if (rows.length===0) return {today:0,last33Days:0};
      const state=typeof rows[0]?.payload==='string'?JSON.parse(rows[0].payload):rows[0]?.payload;
      if (state?.v!==1||state.kind!=='radar-oag-status'||!state.days||typeof state.days!=='object'||Array.isArray(state.days)||
        Object.entries(state.days).some(([k,v])=>!/^\d{4}-\d{2}-\d{2}$/.test(k)||k>day||!Number.isSafeInteger(v)||v<0))return null;
      return {today:state.days[day]||0,last33Days:Object.entries(state.days).filter(([k])=>k>=oldest).reduce((sum,[,v])=>sum+v,0)};
    } catch {return null;} finally {connection?.release?.();}
  }, /** `ticket.canCommit` is asked again after each wait: a slow database must not count a request that can no longer leave. */
  async reserve(policy, ticket = {}) {
    if (!policy || !policy.daily || !policy.monthly) return false;
    const usable = () => typeof ticket.canCommit !== 'function' || ticket.canCommit() === true;
    let connection;
    try {
      const db = typeof pool === 'function' ? await pool() : pool;
      if (!db?.getConnection) return false;
      connection = await db.getConnection();
      if (!usable()) return false;
      await connection.query('INSERT IGNORE INTO crewcheck_telegram_state (state_key, payload) VALUES (?, ?)',
        [STATE_KEY, JSON.stringify({ v: 1, kind: 'radar-oag-status', days: {} })]);
      await connection.beginTransaction();
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [STATE_KEY]);
      const state = typeof rows?.[0]?.payload === 'string' ? JSON.parse(rows[0].payload) : rows?.[0]?.payload;
      const at = now(), day = utcDay(at), oldest = utcDay(at - 32 * DAY);
      if (!validState(state, day) || !usable()) {
        await connection.rollback(); return false;
      }
      const days = Object.fromEntries(Object.entries(state.days).filter(([key]) => key >= oldest));
      if ((days[day] || 0) >= policy.daily || Object.values(days).reduce((a, b) => a + b, 0) >= policy.monthly) {
        await connection.rollback(); return false;
      }
      days[day] = (days[day] || 0) + 1;
      await connection.query('UPDATE crewcheck_telegram_state SET payload=? WHERE state_key=?', [JSON.stringify({ ...state, days }), STATE_KEY]);
      if (!usable()) { await connection.rollback(); return false; }
      await connection.commit(); ticket.day = day; return true;
    } catch {
      try { await connection?.rollback(); } catch {}
      return false;
    } finally { connection?.release?.(); }
  }, /** Gives back one confirmed reservation, once. Only for a caller that knows no request left; on any error the count stays. */
  async release(ticket) {
    const day = ticket?.day;
    if (!day) return false;
    ticket.day = '';
    let connection;
    try {
      const db = typeof pool === 'function' ? await pool() : pool;
      if (!db?.getConnection) return false;
      connection = await db.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [STATE_KEY]);
      const state = typeof rows?.[0]?.payload === 'string' ? JSON.parse(rows[0].payload) : rows?.[0]?.payload;
      if (!validState(state, utcDay(now())) || !state.days[day]) { await connection.rollback(); return false; }
      const days = { ...state.days, [day]: state.days[day] - 1 };
      await connection.query('UPDATE crewcheck_telegram_state SET payload=? WHERE state_key=?', [JSON.stringify({ ...state, days }), STATE_KEY]);
      await connection.commit(); return true;
    } catch {
      try { await connection?.rollback(); } catch {}
      return false;
    } finally { connection?.release?.(); }
  }};
}

export function createOagRadarSource({ env = process.env, now = Date.now, ledger, pool, fetchImpl = globalThis.fetch,
  diagnostics = radarAttemptDiagnostics, cache = createRadarSourceCache({ now, okTtlMs: FRESH, missTtlMs: 10 * MIN }), maxTimeoutMs = 2200 } = {}) {
  const quota = ledger ?? createOagQuotaLedger({ pool, now });
  // Never awaited: it must not extend the response. Until it is saved, the count only errs upwards.
  const giveBack = ticket => { if (typeof quota.release === 'function') Promise.resolve().then(() => quota.release(ticket)).catch(() => {}); };
  return { async adminUsage() {
    const policy=oagStatusPolicy(env);
    const configured=KEY_NAMES.some(name=>String(env[name]||'').trim());
    if(!configured)return null;
    let raw;try{raw=typeof quota.usage==='function'?await beforeRadarDeadline(()=>quota.usage(),now()+400,now):null;}catch{raw=null;}
    const production=env.RENDER_GIT_BRANCH==='main'&&env.IS_PULL_REQUEST!=='true';
    const scope=production&&policy&&(env.OAG_RADAR_ACCESS_MODE==='owner'&&String(env.OAG_RADAR_OWNER_EMAIL||'').trim()?'owner':env.OAG_RADAR_ACCESS_MODE==='all'&&env.OAG_RADAR_DISTRIBUTION_APPROVED==='true'&&env.OAG_RADAR_TEMP_CACHE_APPROVED==='true'?'all':'off')||'off';
    return {key:'oag',configured:true,enabled:scope!=='off',accessMode:scope,oagUsage:{
      state:raw&&raw!==RADAR_DEADLINE?'known':'unknown',
      today:raw&&raw!==RADAR_DEADLINE?raw.today:null,last33Days:raw&&raw!==RADAR_DEADLINE?raw.last33Days:null,
      dailyLimit:policy?.daily??null,monthlyLimit:policy?.monthly??null,providerUsage:'unknown'}};
  }, async run(identity, { admit, deadline = now() + maxTimeoutMs } = {}) {
    const policy = oagStatusPolicy(env), query = oagFlightQuery(identity, now());
    const admitted = async () => { try { return typeof admit === 'function' && await beforeRadarDeadline(admit, deadline, now) === true; } catch { return false; } };
    if (!policy || !query || !Number.isFinite(deadline) || deadline <= now() || !await admitted()) return null;
    // One cache across primary and secondary; do not re-query merely because a valid response has no gate.
    let startedTransport = false, performedWork = false, expired = false;
    const result = await beforeRadarDeadline(() => cache.run(radarOccurrenceKey('oag', identity), async () => {
      performedWork = true;
      for (let i = 0; i < policy.keys.length; i++) {
        // Give the primary at most half the remaining clock when a reserve exists.
        const remaining = Math.min(deadline - now(), maxTimeoutMs);
        const timeout = i === 0 && policy.keys.length > 1 ? Math.floor(remaining / 2) : remaining;
        if (timeout < MIN_TRANSPORT_MS || !await admitted()) return failed('deadline-or-authority', { cacheable: false });
        const ticket = { canCommit: () => deadline - now() >= MIN_TRANSPORT_MS };
        let reserving;
        const reserved = await beforeRadarDeadline(() => (reserving = Promise.resolve(quota.reserve(policy, ticket))), deadline, now);
        if (reserved !== true) {
          // This read is over, so a reservation that still lands late has no request behind it.
          if (reserved === RADAR_DEADLINE) {
            // A timer may fire just before the clock reaches the deadline. Only this read expired: others sharing it try again.
            expired = true;
            reserving?.then(late => { if (late === true) giveBack(ticket); }, () => {});
          }
          return failed('quota-or-ledger-unavailable', { cacheable: false });
        }
        // No new transport after expiry or authority loss during reservation.
        // The clock is read after the last admission: that wait also counts against the minimum.
        const authorized = await admitted(), left = Math.min(timeout, deadline - now());
        if (!authorized || left < MIN_TRANSPORT_MS) {
          giveBack(ticket); // Nothing left yet. From fetchImpl on, the reservation is never given back.
          return failed('deadline-or-authority', { cacheable: false });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), left);
        try {
          startedTransport = true; diagnostics.transport('oag','attempt');
          const response = await fetchImpl(query.url, { headers: { Accept: 'application/json', 'Subscription-Key': policy.keys[i] },
            signal: controller.signal, redirect: 'error' });
          diagnostics.transport('oag','http',response.status);
          if (deadline <= now() || !await admitted()) return failed('deadline-or-authority', { cacheable: false });
          // A 401 may mean the primary credential expired. Do not bypass entitlement, shared throttle or invalid request.
          if (response.status === 401 || [502,503,504].includes(response.status)) {
            if (i + 1 < policy.keys.length) continue;
            return failed('provider-unavailable');
          }
          if (!response.ok) return failed(response.status === 429 ? 'provider-quota' : 'provider-rejected');
          let body; try { body = await response.json(); } catch(error) { diagnostics.transport('oag',controller.signal.aborted?'timeout':error?.name==='SyntaxError'?'invalid-json':'transport'); return failed('invalid-response'); }
          if (deadline <= now() || !await admitted()) return failed('deadline-or-authority', { cacheable: false });
          const normalized=normalizeOagStatus(body, identity, now());
          diagnostics.result('oag',normalized,radarResultDecision(normalized,identity,now()));
          return normalized;
        } catch {
          diagnostics.transport('oag',controller.signal.aborted?'timeout':'transport');
          if (i + 1 >= policy.keys.length || deadline <= now()) return failed('provider-unavailable');
        } finally { clearTimeout(timer); }
      }
      return failed('provider-unavailable');
    }), deadline, now);
    if (result === RADAR_DEADLINE || expired || !await admitted() || now() >= deadline || !gateQueryDay(identity, now()).allowed) return null;
    if (result?.ok && (!radarResultDecision(result, identity, now()).allowed ||
        now() - radarSourceEpoch(result.sourceStatusUpdatedAt) > 30 * MIN)) return failed('status-stale');
    // Tag this particular read, not the original cached or coalesced transport.
    if(result&&!performedWork)diagnostics.transport('oag',result.cached===true?'cache-hit':'coalesced');
    return result ? { ...result, cached: !performedWork || result.cached === true, networkAttempted: startedTransport } : result;
  }};
}
