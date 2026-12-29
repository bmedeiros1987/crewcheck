import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { AIRLABS_KEYS, createRadarQuota, createRadarQuotaGuard, createRadarQuotaLedger, radarQuotaLimits } from '../server/radar-quota.mjs';

// Synthetic flights, clock and database only; no provider, key or network.
const MIN = 60_000, HOUR = 60 * MIN;
const flight = (utc, number = 'LA9901') => ({ flight: number, origin: 'GRU', destination: 'REC', scheduledDepartureUtc: utc });
let now, calls;
const answer = async () => { calls++; return { ok: true, gate: '12', latencyMs: 5 }; };
const setup = (options = {}) => { calls = 0; return createRadarQuotaGuard({ provider: 'airlabs', now: () => now, env: {}, pool: fakePool(), ...options }); };
function fakePool({ broken = false } = {}) {
  const table = new Map(); let lock = Promise.resolve();
  return { table, async getConnection() {
    if (broken) throw new Error('offline');
    let release = () => {}, draft = null;
    return {
      async query(sql, args) {
        if (sql.startsWith('INSERT')) { if (!table.has(args[0])) table.set(args[0], args[1]); return [{}]; }
        if (sql.startsWith('SELECT')) return [[{ payload: table.get(args[0]) }]];
        draft = [args[1], args[0]]; return [{}];
      },
      async beginTransaction() { const before = lock; lock = new Promise(resolve => { release = resolve; }); await before; },
      async commit() { if (draft) table.set(...draft); draft = null; release(); }, async rollback() { draft = null; release(); }, release() {},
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
// First key exhausted, second answering: the 31-day limit holds, and an outage with restarts never reopens the spare key.
{
  const identity = flight('2026-12-27T17:40:00.000Z'), used = { airlabs: 0, airlabs_2: 0 };
  const keys = () => { let paused = false; return [
    { provider: 'airlabs', ready: () => !paused, call: async () => { used.airlabs++; paused = true; return { ok: false, tryNext: true }; } },
    { provider: 'airlabs_2', ready: () => true, call: async () => { used.airlabs_2++; return { ok: true, gate: '12' }; } },
  ]; };
  const pool = fakePool(), env = { AIRLABS_2_MONTHLY_LIMIT: '3' }; now = Date.parse('2026-12-27T16:40:00Z');
  for (let boot = 0; boot < 8; boot++) { const quota = createRadarQuota({ now: () => now, env, pool }); await quota.runKeys(identity, keys()); now += MIN; }
  assert.equal(used.airlabs_2, 3, 'restarts keep the count of the spare key');
  used.airlabs = used.airlabs_2 = 0;
  for (let boot = 0; boot < 8; boot++) {
    const quota = createRadarQuota({ now: () => now, env: {}, pool: fakePool({ broken: true }) });
    assert.equal((await quota.runKeys(identity, keys())).ok, false); now += MIN;
  }
  assert.deepEqual(used, { airlabs: 0, airlabs_2: 0 }, 'no durable count, no key is read');
  // The first key answering: an outage reuses its recent answer too, and an older one is not shown as current.
  {
    let away = false, calls = 0; now = Date.parse('2026-12-27T17:00:00Z');
    const quota = createRadarQuota({ now: () => now, env: {}, pool: async () => { if (away) throw new Error('offline'); return pool; } });
    const first = [{ provider: 'airlabs', ready: () => true, call: async () => { calls++; return { ok: true, gate: '7' }; } }];
    assert.equal((await quota.runKeys(identity, first)).gate, '7'); away = true; now += 16 * MIN;
    assert.equal((await quota.runKeys(identity, first, true)).gate, '7'); now += 15 * MIN;
    const old = await quota.runKeys(identity, first, true); assert.equal(old.ok, false); assert.equal(old.gate, undefined); assert.match(old.message, /franquia/); assert.equal(calls, 1);
  }
  // A recent answer of the spare key is still shown while the database is away: reuse costs nothing.
  let down = false; const quota = createRadarQuota({ now: () => now, env: {}, pool: async () => { if (down) throw new Error('offline'); return pool; } }), list = keys();
  now = Date.parse('2026-12-27T17:00:00Z'); used.airlabs_2 = 0;
  assert.equal((await quota.runKeys(identity, list)).gate, '12'); down = true; now += 16 * MIN;
  const kept = await quota.runKeys(identity, list); assert.equal(kept.gate, '12'); assert.equal(kept.cached, true); assert.equal(used.airlabs_2, 1);
}
// A reservation is spent only when a request may have left.
{
  const identity = flight('2026-12-27T17:40:00.000Z'), sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const count = pool => Object.values(JSON.parse(pool.table.get('radar-quota:v1:airlabs') ?? '{"days":{}}').days).reduce((a, b) => a + b, 0);
  now = Date.parse('2026-12-27T16:40:00Z');
  const once = async (call, ready = () => true) => { const pool = fakePool(), quota = createRadarQuota({ now: () => now, env: {}, pool });
    const result = await quota.runKeys(identity, [{ provider: 'airlabs', ready, call }]); await sleep(5); return { result, spent: count(pool), usage: quota.usage('airlabs') }; };
  let seen = await once(async notSent => notSent); assert.equal(seen.result, null); assert.equal(seen.spent, 0); assert.equal(seen.usage.today, 0);
  for (const call of [async () => null, async () => { throw new Error('timeout'); }, async () => ({ ok: false })]) assert.equal((await once(call)).spent, 1, 'any doubt stays counted');
  for (const until of [1, 2, 3]) { let asked = 0, left = 0; seen = await once(async () => { left++; return { ok: true }; }, () => ++asked <= until); assert.equal(left, 0); assert.equal(seen.spent, 0, `time ran out at check ${until + 1}`); }
  // Given back once, on the day it was taken from.
  const ledgerPool = fakePool(), ledger = createRadarQuotaLedger({ provider: 'airlabs', pool: ledgerPool, now: () => now, env: {} }), ticket = {};
  await ledger.reserve(false, ticket); now += 24 * HOUR;
  assert.deepEqual((await Promise.all([1, 2, 3].map(() => ledger.release(ticket)))).filter(Boolean).length, 1); assert.equal(count(ledgerPool), 0); assert.equal(await ledger.release({}), false);
}
// First key without a usable answer and the database away: a recent gate of the second key is shown, with no request and no count.
{
  const identity = flight('2026-12-27T17:40:00.000Z');
  for (const negative of [false, true]) {
    let down = false, first = 0, second = 0; const db = fakePool(); now = Date.parse('2026-12-27T16:40:00Z');
    const quota = createRadarQuota({ now: () => now, env: {}, pool: async () => { if (down) throw new Error('offline'); return db; } });
    const read = (ready, force) => quota.runKeys(identity, [
      { provider: 'airlabs', ready: () => ready, call: async () => { first++; return { ok: false, tryNext: true }; } },
      { provider: 'airlabs_2', ready: () => true, call: async () => { second++; return { ok: true, gate: '12' }; } } ], force);
    if (negative) { await read(true); now += 5 * MIN; second = 0; await read(false, true); assert.equal(second, 1); now += 26 * MIN; } // First key failed 31 min ago, second answered 26 min ago.
    else { await read(false); now += 26 * MIN; }
    const saved = JSON.stringify([...db.table]), before = [first, second], receipt = now - 26 * MIN; down = true;
    for (const force of [false, true]) { const kept = await read(true, force); assert.equal(kept.gate, '12'); assert.equal(kept.cached, true); assert.equal(kept.sourceReceivedAt, receipt, 'the receipt is the original one'); }
    now += 5 * MIN; const old = await read(true, true);
    assert.equal(old.ok, false); assert.equal(old.gate, undefined); assert.equal('ledgerDown' in old, false); assert.match(old.message, /franquia/, 'older than 30 minutes is not shown');
    assert.deepEqual([first, second], before); assert.equal(JSON.stringify([...db.table]), saved, 'nothing was counted');
  }
  // The database coming back between the two keys does not turn the reuse into a new request.
  let tries = 0, reads = 0; const back = fakePool(), flicker = createRadarQuota({ now: () => now, env: {}, pool: async () => { if (++tries === 1) throw new Error('offline'); return back; } });
  assert.equal((await flicker.runKeys(identity, ['airlabs', 'airlabs_2'].map(provider => ({ provider, ready: () => true, call: async () => { reads++; return { ok: true }; } })))).ok, false); assert.equal(reads, 0);
}
// The count shown to the Admin comes from the ledger: a late give-back never lowers a newer count or another day.
{
  const settle = () => new Promise(resolve => setTimeout(resolve, 5)), at = n => flight('2026-12-28T04:00:00.000Z', `LA99${n}`);
  const db = fakePool(); let hold = null, gate = null;
  const slowRelease = { async getConnection() { const real = await db.getConnection(); let giving = false; return { ...real,
    async query(sql, args) { if (sql.startsWith('INSERT')) giving = true; return real.query(sql, args); }, async beginTransaction() { if (!giving && gate) await gate; return real.beginTransaction(); } }; } };
  const quota = createRadarQuota({ now: () => now, env: {}, pool: slowRelease }), saved = day => JSON.parse(db.table.get('radar-quota:v1:airlabs')).days[day];
  const read = (n, call) => quota.runKeys(at(n), [{ provider: 'airlabs', ready: () => true, call }]), used = async () => ({ ok: true });
  // Unused reservation, then newer ones before it is given back.
  now = Date.parse('2026-12-28T02:30:00Z'); gate = new Promise(resolve => { hold = resolve; });
  await read(10, async notSent => notSent); await Promise.all([11, 12, 13].map(n => read(n, used)));
  assert.equal(quota.usage('airlabs').today, 4, 'errs upwards until the return is saved'); hold(); await settle();
  assert.equal(saved('2026-12-27'), 3); assert.deepEqual([quota.usage('airlabs').today, quota.usage('airlabs').last31Days], [3, 3]);
  // Taken before midnight in Brasilia (03:00 UTC), given back after a new reservation of the next day.
  now = Date.parse('2026-12-28T02:59:00Z'); gate = new Promise(resolve => { hold = resolve; });
  await read(14, async notSent => notSent); now += 2 * MIN; assert.equal(quota.usage('airlabs'), null, 'yesterday is never shown as today');
  await read(15, used); assert.equal(quota.usage('airlabs').today, 1); hold(); await settle();
  assert.deepEqual([saved('2026-12-27'), saved('2026-12-28')], [3, 1]); assert.deepEqual([quota.usage('airlabs').today, quota.usage('airlabs').last31Days], [1, 4]);
  // An older answer arriving last does not replace the newer count.
  const ledger = createRadarQuotaLedger({ provider: 'airlabs', pool: fakePool(), now: () => now, env: {} }), ticket = {};
  const older = await ledger.reserve(false, ticket), newer = await ledger.reserve(false); await ledger.release(ticket);
  assert(older.count.order < newer.count.order && newer.count.order < ticket.count.order); assert.deepEqual([older.count.today, newer.count.today, ticket.count.today], [1, 2, 1]);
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
  const early = createRadarQuotaLedger({ provider: 'airlabs', pool: fakePool(), now: () => now, env: {} }); let used = 0;
  while ((await early.reserve(true)).ok) used++;
  assert.equal(used, 20, 'early reads leave most of the day for flights near departure');
  assert.equal((await early.reserve(false)).ok, true);
  // Sources without a known plan keep their limit per process while the database is away.
  const offline = createRadarQuotaLedger({ provider: 'aviationstack', pool: fakePool({ broken: true }), now: () => now, env: { AVIATIONSTACK_DAILY_LIMIT: '2' } });
  assert.deepEqual([(await offline.reserve()).ok, (await offline.reserve()).ok, (await offline.reserve()).ok], [true, true, false], 'database outage keeps a limit');
  // Calls made during an outage are added to the saved count when the database returns.
  const flaky = fakePool(), env = { AVIATIONSTACK_DAILY_LIMIT: '3' }; let down = false;
  const recovering = createRadarQuotaLedger({ provider: 'aviationstack', pool: () => { if (down) throw new Error('offline'); return flaky; }, now: () => now, env });
  const outcomes = [];
  for (const state of [false, true, false, false]) { down = state; outcomes.push((await recovering.reserve()).ok); }
  assert.deepEqual(outcomes, [true, true, true, false], 'an outage does not forget calls');
  down = true; assert.equal((await recovering.reserve()).ok, false, 'a new outage keeps the known count');
  const restarted = createRadarQuotaLedger({ provider: 'aviationstack', pool: flaky, now: () => now, env });
  assert.equal((await restarted.reserve()).ok, false, 'the recovered count was saved');
  assert.deepEqual(radarQuotaLimits('airlabs', { AIRLABS_DAILY_LIMIT: 'x', AIRLABS_MONTHLY_LIMIT: '500' }), { monthly: 500, daily: 60 });
}
// Every AirLabs key needs the saved count, also when called directly and whatever the caller passes. Other sources keep their own rule.
{
  const identity = flight('2026-12-27T17:40:00.000Z'), away = [undefined, null, {}, fakePool({ broken: true }), async () => { throw new Error('offline'); }];
  for (const { provider } of AIRLABS_KEYS) {
    for (const pool of away) {
      now = Date.parse('2026-12-27T16:40:00Z'); calls = 0;
      const quota = createRadarQuota({ now: () => now, env: {}, pool }), guard = createRadarQuotaGuard({ provider, now: () => now, env: {}, pool }), ledger = createRadarQuotaLedger({ provider, now: () => now, env: {}, pool });
      for (const extra of [{}, { force: true }, { requireDurable: false }, { force: true, requireDurable: false }]) {
        const direct = await quota.run(provider, identity, { call: answer, ...extra });
        assert.equal(direct.ok, false); assert.equal(direct.gate, undefined); assert.match(direct.message, /franquia/); assert.equal('ledgerDown' in direct, false);
        assert.equal((await guard.run(identity, { call: answer, ...extra })).ok, false);
      }
      for (const args of [[], [false, false], [true, {}]]) assert.equal((await ledger.reserve(...args)).reason, 'ledger-unavailable');
      assert.equal(calls, 0, `${provider}: nothing leaves without the saved count`); assert.equal(quota.usage(provider), null);
    }
    // A direct call still shows its answer of up to 30 minutes, with the original receipt, and reads again when the database returns.
    now = Date.parse('2026-12-27T16:40:00Z'); calls = 0; let down = false; const db = fakePool();
    const quota = createRadarQuota({ now: () => now, env: {}, pool: async () => { if (down) throw new Error('offline'); return db; } }), receipt = now;
    await quota.run(provider, identity, { call: answer }); down = true; now += 26 * MIN;
    const kept = await quota.run(provider, identity, { call: answer }); assert.equal(kept.gate, '12'); assert.equal(kept.sourceReceivedAt, receipt); assert.equal(calls, 1);
    now += 5 * MIN; assert.equal((await quota.run(provider, identity, { call: answer })).gate, undefined); assert.equal(calls, 1);
    down = false; assert.equal((await quota.run(provider, identity, { call: answer })).gate, '12'); assert.equal(calls, 2); assert.equal(quota.usage(provider).today, 2);
  }
  for (const provider of ['aviationstack', 'aerodatabox']) {
    calls = 0; const quota = createRadarQuota({ now: () => now, env: { [`${provider.toUpperCase()}_DAILY_LIMIT`]: '1' }, pool: fakePool({ broken: true }) });
    assert.equal((await quota.run(provider, identity, { call: answer })).ok, true); assert.match((await quota.run(provider, flight('2026-12-27T17:40:00.000Z', 'LA9902'), { call: answer })).message, /Limite diário/); assert.equal(calls, 1);
  }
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
    assert(source.includes(provider === 'airlabs' ? 'return radarQuota.runKeys(ctx?.gateQueryEvidence, keys.map(' : `return radarQuota.run('${provider}', ctx?.gateQueryEvidence, {`), provider);
  }

  // Spare AirLabs keys through the real adapter, transport and cooldown.
  const ast = ts.createSourceFile('server.mjs', source, 99, true, ts.ScriptKind.JS);
  const code = ['envAny', 'firstKnown', 'jsonFetch', 'providerAvailable', 'markProvider', 'noteProviderError', 'providerAirLabs', 'requestAirLabs']
    .map(name => ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(ast)).join('\n');
  const identity = flight('2026-12-27T17:40:00.000Z'), ctx = { iata: 'LA9901', gateQueryEvidence: identity };
  const row = { response: { flight_iata: 'LA9901', dep_iata: 'GRU', arr_iata: 'REC', dep_gate: '12', dep_time_utc: '2026-12-27 17:40' } };
  const server = (env, answers) => {
    now = Date.parse('2026-12-27T16:40:00Z');
    const used = [], timeouts = [], health = new Map(), pool = fakePool({ broken: env.TEST_LEDGER_OFFLINE === 'true' });
    const spent = provider => Object.values(JSON.parse(pool.table.get(`radar-quota:v1:${provider}`) ?? '{"days":{}}').days).reduce((a, b) => a + b, 0);
    const scope = vm.createContext({ AIRLABS_KEYS, radarQuota: createRadarQuota({ now: () => now, env, pool }), radarHealth: health, process: { env:{AIRLABS_RESERVES_ENABLED:'true',AIRLABS_RESERVES_INDEPENDENT_QUOTAS:'true',...env} }, AbortController, setTimeout: (fn, ms) => { timeouts.push(ms); return setTimeout(fn, ms); }, clearTimeout,
      radarAttemptDiagnostics: { transport() {}, result() {} }, radarResultDecision: () => ({}), Date: class extends Date { static now() { return now; } },
      fetch: async (url,opts) => { const key = new URL(url).searchParams.get('api_key'); used.push(key); const answer = answers[key]; const body = typeof answer === 'function' ? answer() : answer; if (body === 'offline') throw new Error('offline'); return { ok: true, status: 200, json: async () => { if(body==='slow-but-good')return await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{now+=300;resolve(row);},300);opts.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error('aborted body'));},{once:true});}); if(body==='invalid-json')throw new SyntaxError('bad JSON'); if(body==='body-timeout')return await new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{now+=400;reject(new Error('aborted body'));},{once:true})); return body; } }; } });
    vm.runInContext(code, scope);
    return { used, timeouts, health, spent, read: (extra = {}, timeout = 800) => scope.providerAirLabs({ ...ctx, radarMaxKeys:2, ...extra }, timeout) };
  };
  const failure = code => ({ error: { code } }), two = { AIRLABS_API_KEY: 'k1', AIRLABS_API_KEY_2: 'k2' };
  let run = server(two, { k1: row, k2: row });
  assert.equal((await run.read()).gate, '12'); assert.deepEqual(run.used, ['k1'], 'a working first key never spends the second');
  for (const broken of [failure('month_limit_exceeded'), failure('unknown_api_key'), 'offline']) {
    run = server(two, { k1: broken, k2: row });
    assert.equal((await run.read()).gate, '12'); assert.deepEqual(run.used, ['k1', 'k2']);
    now += MIN; assert.equal((await run.read()).gate, '12'); assert.equal(run.used.length, 2, 'the answer of the second key is shared too');
    assert.equal(run.health.get('airlabs_2').lastFail, undefined, 'each key keeps its own state');
  }
  run = server(two, { k1: failure('month_limit_exceeded'), k2: row }); await run.read();
  now += 16 * MIN; await run.read(); assert.deepEqual(run.used, ['k1', 'k2', 'k2'], 'an exhausted key rests while the second works');
  run = server(two, { k1: failure('not_found'), k2: row });
  assert.equal((await run.read()).ok, false); assert.deepEqual(run.used, ['k1'], 'an unknown flight does not spend another key');
  run = server({ ...two, AIRLABS_DAILY_LIMIT: '0' }, { k1: row, k2: row });
  assert.equal((await run.read()).gate, '12'); assert.deepEqual(run.used, ['k2'], 'the app limit of the first key also moves on');
  const four = { ...two, AIRLABS_API_KEY_3: 'k3', AIRLABS_API_KEY_4: 'k4' }, spent = failure('month_limit_exceeded');
  run = server(four, { k1: spent, k2: spent, k3: spent, k4: row });
  assert.equal((await run.read()).ok, false); assert.deepEqual(run.used, ['k1', 'k2'], 'only the two authorized credentials are eligible');
  run = server(four, { k1: spent, k2: spent, k3: spent, k4: spent });
  assert.equal((await run.read()).ok, false); now += 11 * MIN; await run.read(); assert.equal(run.used.length, 2, 'with both keys exhausted the app stops asking');
  // P2: the primary can consume its slice, while the spare still returns before the common deadline.
  run = server(two, { k1: () => { now += 400; return 'offline'; }, k2: () => { now += 300; return row; } });
  const deadline = now + 800;
  assert.equal((await run.read({radarDeadline:deadline},800)).gate,'12');
  assert.deepEqual(run.used,['k1','k2']); assert.deepEqual(run.timeouts,[400,400]); assert(now<deadline);
  // Headers can succeed and the body fail; one spare may use the remaining clock.
  run=server(two,{k1:'invalid-json',k2:row});
  assert.equal((await run.read({},800)).gate,'12'); assert.deepEqual(run.used,['k1','k2']);
  run=server(two,{k1:'body-timeout',k2:()=>{now+=300;return row;}});
  assert.equal((await run.read({radarDeadline:now+800},800)).gate,'12'); assert.deepEqual(run.used,['k1','k2']); assert.deepEqual(run.timeouts,[400,400]);
  for(const code of ['wrong_params','unknown_method','not_found']){
    run=server(two,{k1:failure(code),k2:row});assert.equal((await run.read()).ok,false);assert.deepEqual(run.used,['k1']);
  }
  // No spare network attempt after the race has settled or the deadline has elapsed.
  let active=true;
  run=server(two,{k1:()=>{active=false;return 'offline';},k2:row});
  await run.read({radarCanContinue:()=>active},800); assert.deepEqual(run.used,['k1']);
  run=server(two,{k1:()=>{now+=801;return 'offline';},k2:row});
  await run.read({radarDeadline:now+800},800); assert.deepEqual(run.used,['k1']);
  let checks=0;
  run=server(two,{k1:row,k2:row});
  await run.read({radarCanContinue:()=>++checks===1},800); assert.deepEqual(run.used,[], 'expiry after quota reservation stops transport');
  run=server({...two,AIRLABS_API_KEY_2:'k1'},{k1:failure('unknown_api_key')});
  await run.read({},800); assert.deepEqual(run.used,['k1'],'same credential never queried twice');
  run=server(four,{k1:spent,k2:spent,k3:row,k4:row});
  await run.read({radarMaxKeys:2},800); assert.deepEqual(run.used,['k1','k2'],'OAG route permits just the two chosen AirLabs keys');
  // Under 100 ms nothing leaves, and a refused re-admission gives the unit back.
  for (const [extra, timeout] of [[{}, 90], [{ radarBeforeTransport: async () => false }, 800]]) {
    run = server(two, { k1: row, k2: row }); await run.read(extra, timeout); await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(run.used, []); assert.equal(run.spent('airlabs'), 0); assert.equal(run.spent('airlabs_2'), 0);
  }
  run = server(two, { k1: 'offline', k2: row }); await run.read({}, 800); assert.equal(run.spent('airlabs'), 1); assert.equal(run.spent('airlabs_2'), 1);
  // A healthy primary gets the full budget if every configured reserve is cooling down.
  // The actual abort timer, not just the timeout argument, decides if 300ms succeeds.
  run=server(four,{k1:'slow-but-good',k2:row,k3:row,k4:row});
  for(const name of ['airlabs_2','airlabs_3','airlabs_4'])run.health.set(name,{cooldownUntil:now+60000});
  assert.equal((await run.read({},800)).gate,'12');assert.deepEqual(run.used,['k1']);assert.deepEqual(run.timeouts,[800]);
  run=server(four,{k1:()=>{now+=400;return 'offline';},k2:row,k3:row,k4:row});
  for(const name of ['airlabs_3','airlabs_4'])run.health.set(name,{cooldownUntil:now+60000});
  assert.equal((await run.read({},800)).gate,'12');assert.deepEqual(run.used,['k1','k2']);assert.deepEqual(run.timeouts,[400,400]);
  for(const flags of [{AIRLABS_RESERVES_ENABLED:'false'},{AIRLABS_RESERVES_INDEPENDENT_QUOTAS:'false'}]){
    run=server({...two,...flags},{k1:'offline',k2:row});await run.read({},800);assert.deepEqual(run.used,['k1']);
  }
  run=server(two,{k1:'offline',k2:row});await run.read({radarMaxKeys:undefined},800);assert.deepEqual(run.used,['k1','k2'],'the current route uses the reserve once both flags are on');
  for(const flags of [{AIRLABS_RESERVES_ENABLED:'false'},{AIRLABS_RESERVES_INDEPENDENT_QUOTAS:'false'}]){
    run=server({...two,...flags},{k1:'offline',k2:row});await run.read({radarMaxKeys:undefined},800);assert.deepEqual(run.used,['k1'],'the current route keeps one key while a flag is off');
  }
  run=server(two,{k1:row,k2:row});await run.read({radarBeforeTransport:async()=>false},800);assert.deepEqual(run.used,[],'authority loss after reservation vetoes transport');
  run=server(two,{k1:row,k2:row});const live=await run.read({},800),cached=await run.read({},800);assert.equal(live.networkAttempted,true);assert.equal(live.cached,false);assert.equal(cached.networkAttempted,false);assert.equal(cached.cached,true);
  run=server(two,{k1:'offline',k2:row});await run.read({},800);now+=11*MIN;
  const mixed=await run.read({},800);assert.equal(mixed.gate,'12');assert.equal(mixed.cached,true);assert.equal(mixed.networkAttempted,true);
  assert.deepEqual(run.used,['k1','k2','k1'],'new primary failure plus cached reserve retains accurate cache');
  run=server({...two,TEST_LEDGER_OFFLINE:'true'},{k1:row,k2:row});
  assert.equal((await run.read({},800)).ok,false);assert.deepEqual(run.used,[],'ordered route fails closed if ledger offline');
  assert.equal(await server({}, {}).read(), null);
  assert.deepEqual(radarQuotaLimits('airlabs_2', {}), { monthly: 950, daily: 60 });
}
console.log('PASS radar source quota: cadence, receipt, coalescing, failures, cooldown, daily/31-day limits, restart, outage and spare keys; synthetic only');
