import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRadarQuota, createRadarQuotaGuard, createRadarQuotaLedger, radarQuotaLimits } from '../server/radar-quota.mjs';

// Synthetic flights, clock and database only; no provider, key or network.
const MIN = 60_000, HOUR = 60 * MIN;
const flight = (utc, number = 'LA9901') => ({ flight: number, origin: 'GRU', destination: 'REC', scheduledDepartureUtc: utc });
let now, calls;
const answer = async () => { calls++; return { ok: true, gate: '12', latencyMs: 5 }; };
const setup = (options = {}) => { calls = 0; return createRadarQuotaGuard({ provider: 'airlabs', now: () => now, env: {}, ...options }); };
function fakePool({ broken = false } = {}) {
  const table = new Map(); let lock = Promise.resolve();
  return { table, async getConnection() {
    if (broken) throw new Error('offline');
    let release = () => {};
    return {
      async query(sql, args) {
        if (sql.startsWith('INSERT')) { if (!table.has(args[0])) table.set(args[0], args[1]); return [{}]; }
        if (sql.startsWith('SELECT')) return [[{ payload: table.get(args[0]) }]];
        table.set(args[1], args[0]); return [{}];
      },
      async beginTransaction() { const before = lock; lock = new Promise(resolve => { release = resolve; }); await before; },
      async commit() { release(); }, async rollback() { release(); }, release() {},
    };
  } };
}

// One flight, app open all day and asking every minute: 24 h used to cost 1,440 calls.
{
  const guard = setup(), start = Date.parse('2026-12-27T03:00:00Z'), departure = '2026-12-27T17:40:00.000Z';
  for (now = start; now < start + 24 * HOUR; now += MIN) await guard.run(flight(departure), { call: answer });
  assert(calls <= 30, `one flight day is bounded, got ${calls}`);
  console.log(`one flight queried every minute for 24 h: 1440 reads, ${calls} AirLabs calls`);
}
// Near departure the copy keeps its receipt and is always younger than 30 minutes.
{
  const guard = setup(), departure = Date.parse('2026-12-27T17:40:00Z'), identity = flight(new Date(departure).toISOString());
  for (now = departure - 2 * HOUR; now <= departure; now += MIN) {
    const result = await guard.run(identity, { call: answer });
    assert.equal(result.gate, '12'); assert(now - result.sourceReceivedAt < 30 * MIN, 'gate never expires between reads');
  }
}
// Early copy older than 30 minutes is never presented as current, and costs nothing.
{
  const guard = setup(), identity = flight('2026-12-27T17:40:00.000Z'); now = Date.parse('2026-12-27T09:00:00Z');
  await guard.run(identity, { call: answer }); now += 45 * MIN;
  const saved = await guard.run(identity, { call: answer });
  assert.equal(saved.ok, false); assert.equal(saved.gate, undefined); assert.match(saved.message, /econômico/); assert.equal(calls, 1);
  assert.equal((await guard.run(identity, { call: answer, force: true })).ok, true); assert.equal(calls, 2, 'the Atualizar Radar button reads now');
  await guard.run(identity, { call: answer, force: true }); assert.equal(calls, 2, 'repeated taps share the answer');
}
// Simultaneous cards share one call; another flight is independent; no occurrence, no call.
{
  const guard = setup(), identity = flight('2026-12-27T17:40:00.000Z'); now = Date.parse('2026-12-27T16:40:00Z');
  await Promise.all(Array.from({ length: 20 }, () => guard.run(identity, { call: answer }))); assert.equal(calls, 1);
  await guard.run(flight('2026-12-27T17:40:00.000Z', 'LA9902'), { call: answer }); assert.equal(calls, 2);
  assert.equal(await guard.run(null, { call: answer }), null); assert.equal(calls, 2);
}
// Failures and "not found" are remembered too: they were the unbounded path.
{
  const guard = setup(), identity = flight('2026-12-27T17:40:00.000Z'); now = Date.parse('2026-12-27T16:40:00Z');
  const fail = async () => { calls++; throw new Error('timeout'); };
  for (let minute = 0; minute < 10; minute++, now += MIN) assert.equal((await guard.run(identity, { call: fail })).ok, false);
  assert.equal(calls, 1); await guard.run(identity, { call: answer }); assert.equal(calls, 2);
}
// Cooldown spends nothing.
{
  const guard = setup(); now = Date.parse('2026-12-27T16:40:00Z');
  assert.equal(await guard.run(flight('2026-12-27T17:40:00.000Z'), { call: answer, ready: () => false }), null);
  assert.equal(calls, 0); assert.equal(guard.usage(), null);
}
// Durable limits: daily, early share, 31-day window, restart, concurrency and database outage.
{
  now = Date.parse('2026-12-27T16:40:00Z');
  const pool = fakePool(), ledger = () => createRadarQuotaLedger({ provider: 'airlabs', pool, now: () => now, env: {} });
  const results = await Promise.all(Array.from({ length: 80 }, () => ledger().reserve()));
  assert.equal(results.filter(item => item.ok).length, 60, 'concurrent processes cannot pass the daily limit');
  assert.equal((await ledger().reserve()).reason, 'daily-limit', 'a restart does not reset the count');
  let total = 60;
  for (let day = 1; day < 31; day++) { now += 24 * HOUR; for (let n = 0; n < 70; n++) if ((await ledger().reserve()).ok) total++; }
  assert.equal(total, 950, 'any 31 days stay under the 1,000 plan');
  assert.equal((await ledger().reserve()).reason, 'monthly-limit');
  now += 24 * HOUR; assert.equal((await ledger().reserve()).ok, true, 'the oldest day leaves the window');
  const early = createRadarQuotaLedger({ provider: 'airlabs', now: () => now, env: {} }); let used = 0;
  while ((await early.reserve(true)).ok) used++;
  assert.equal(used, 20, 'early reads leave most of the day for flights near departure');
  assert.equal((await early.reserve(false)).ok, true);
  const offline = createRadarQuotaLedger({ provider: 'airlabs', pool: fakePool({ broken: true }), now: () => now, env: { AIRLABS_DAILY_LIMIT: '2' } });
  assert.deepEqual([(await offline.reserve()).ok, (await offline.reserve()).ok, (await offline.reserve()).ok], [true, true, false], 'database outage keeps a limit');
  // Calls made during an outage are added to the saved count when the database returns.
  const flaky = fakePool(), env = { AIRLABS_DAILY_LIMIT: '3' }; let down = false;
  const recovering = createRadarQuotaLedger({ provider: 'airlabs', pool: () => { if (down) throw new Error('offline'); return flaky; }, now: () => now, env });
  const outcomes = [];
  for (const state of [false, true, false, false]) { down = state; outcomes.push((await recovering.reserve()).ok); }
  assert.deepEqual(outcomes, [true, true, true, false], 'an outage does not forget calls');
  down = true; assert.equal((await recovering.reserve()).ok, false, 'a new outage keeps the known count');
  const restarted = createRadarQuotaLedger({ provider: 'airlabs', pool: flaky, now: () => now, env });
  assert.equal((await restarted.reserve()).ok, false, 'the recovered count was saved');
  assert.deepEqual(radarQuotaLimits('airlabs', { AIRLABS_DAILY_LIMIT: 'x', AIRLABS_MONTHLY_LIMIT: '500' }), { monthly: 500, daily: 60 });
}
// The limit message replaces the call, never a gate.
{
  const guard = setup({ env: { AIRLABS_DAILY_LIMIT: '0' } }); now = Date.parse('2026-12-27T16:40:00Z');
  const result = await guard.run(flight('2026-12-27T17:40:00.000Z'), { call: answer });
  assert.equal(calls, 0); assert.equal(result.gate, undefined); assert.match(result.message, /Limite diário/); assert.equal(guard.usage().dailyLimit, 0);
}
// Each source has its own answers and count. A plan we do not know is only limited by its variable.
{
  now = Date.parse('2026-12-27T16:40:00Z'); calls = 0;
  const pool = fakePool(), quota = createRadarQuota({ pool, now: () => now, env: { AVIATIONSTACK_MONTHLY_LIMIT: '95' } });
  for (const provider of ['airlabs', 'aviationstack', 'aerodatabox']) for (let n = 0; n < 5; n++) await quota.run(provider, flight('2026-12-27T17:40:00.000Z'), { call: answer });
  assert.equal(calls, 3); assert.equal(pool.table.size, 3);
  assert.deepEqual(quota.usage('aviationstack'), { today: 1, last31Days: 1, dailyLimit: null, monthlyLimit: 95 });
  assert.deepEqual(radarQuotaLimits('aerodatabox', {}), { monthly: Infinity, daily: Infinity }); assert.equal(quota.usage('custom'), null);
}
// The real server has one transport per source, always behind the guard.
{
  const source = fs.readFileSync('server.mjs', 'utf8');
  for (const [provider, request, host] of [['airlabs', 'requestAirLabs', 'https://airlabs.co/'], ['aviationstack', 'requestAviationstack', 'https://api.aviationstack.com/'], ['aerodatabox', 'requestAeroDataBox', '/flights/number/{flight}']]) {
    assert.equal(source.split(host).length - 1, 1, host); assert.equal(source.split(`${request}(`).length - 1, 2, request);
    assert(source.includes(`return radarQuota.run('${provider}', ctx?.gateQueryEvidence, {`), provider);
  }
}
console.log('PASS radar source quota: cadence, receipt, coalescing, failures, cooldown, daily/31-day limits, restart and outage; synthetic only');
