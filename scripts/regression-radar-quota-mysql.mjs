// AirLabs request count against a real, disposable InnoDB (socket only, no network):
// late lock and commit, single give-back under concurrency, day change, lost answers,
// restart and outage. Synthetic keys and answers; never a production database or provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { createRadarQuota, createRadarQuotaLedger, radarQuotaKey } from '../server/radar-quota.mjs';

const socketPath = process.env.RADAR_LEDGER_QA_SOCKET;
assert.equal(process.env.RADAR_LEDGER_QA, 'isolated-mysql', 'refuses to run outside the disposable QA database');
assert(/^\/tmp\/crewcheck-radar-sql-qa-[a-zA-Z0-9-]+\/mysqld\.sock$/.test(socketPath || ''), 'disposable socket only');
assert(fs.statSync(socketPath).isSocket());
const KEYS = ['airlabs', 'airlabs_2'].map(radarQuotaKey), pools = [];
const open = () => { const pool = mysql.createPool({ socketPath, user: 'root', password: '', database: 'crewcheck_radar_qa', connectionLimit: 10, waitForConnections: true }); pools.push(pool); return pool; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const admin = open();
await admin.query(`CREATE TABLE IF NOT EXISTS crewcheck_telegram_state (
  state_key VARCHAR(255) PRIMARY KEY,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
const reset = () => admin.query('DELETE FROM crewcheck_telegram_state WHERE state_key IN (?)', [KEYS]);
const days = async (key = KEYS[0]) => { const [rows] = await admin.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?', [key]);
  return rows.length ? (typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload).days : {}; };
const total = async key => Object.values(await days(key)).reduce((a, b) => a + b, 0);
const hooked = (pool, commit) => ({ async getConnection() {
  const real = await pool.getConnection();
  return { query: (...args) => real.query(...args), beginTransaction: () => real.beginTransaction(), rollback: () => real.rollback(), release: () => real.release(), commit: () => commit(real) };
} });
const base = Date.parse('2032-10-14T20:00:00Z'), identity = { flight: 'LA9901', origin: 'GRU', destination: 'REC', scheduledDepartureUtc: '2032-10-14T20:35:00.000Z' };
const ledgerOn = (pool, now = () => base) => createRadarQuotaLedger({ provider: 'airlabs', pool, now, env: {} });
// Both keys, with the deadline and the request marker used by the server.
function route(pool, ms) {
  const sent = [], begun = Date.now(), left = () => ms - (Date.now() - begun), quota = createRadarQuota({ now: () => base, env: {}, pool });
  return { sent, read: () => quota.runKeys(identity, ['airlabs', 'airlabs_2'].map(provider => ({ provider, ready: () => left() > 0,
    call: async notSent => { if (left() < 100) return notSent; sent.push(provider); return { ok: false, tryNext: true }; } }))) };
}

try {
  await reset();
  const main = open(), warm = ledgerOn(main);
  assert.equal((await warm.reserve(false, true)).ok, true); assert.equal(await total(), 1);
  // Row locked past the deadline: no request and nothing saved, on either key.
  const holder = await admin.getConnection();
  await holder.beginTransaction(); await holder.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [KEYS[0]]);
  const locked = route(main, 500), reading = locked.read(); await sleep(800); await holder.commit(); holder.release();
  assert.equal(await reading, null); assert.deepEqual(locked.sent, []); assert.equal(await total(), 1); assert.equal(await total(KEYS[1]), 0);
  // The commit lands after the deadline: saved, then given back.
  await reset(); let slow = true;
  const late = route(hooked(main, async real => { if (slow) { slow = false; await sleep(800); } return real.commit(); }), 500);
  assert.equal(await late.read(), null); await sleep(300); assert.deepEqual(late.sent, []); assert.equal(await total(), 0); assert.equal(await total(KEYS[1]), 0);
  // Requests that left stay counted, one per key.
  await reset(); const sent = route(main, 5000); await sent.read(); await sleep(100);
  assert.deepEqual(sent.sent, ['airlabs', 'airlabs_2']); assert.equal(await total(), 1); assert.equal(await total(KEYS[1]), 1);

  // Three workers: 90 reservations for a cap of 60, then 12 tickets given back 4 times at once with new reservations in between.
  await reset(); const workers = [open(), open(), open()].map(pool => ledgerOn(pool)), tickets = Array.from({ length: 90 }, () => ({}));
  const got = await Promise.all(tickets.map((ticket, i) => workers[i % 3].reserve(false, true, ticket)));
  assert.equal(got.filter(item => item.ok).length, 60); assert.equal(await total(), 60);
  const held = tickets.filter((_, i) => got[i].ok).slice(0, 12);
  const [back, extra] = await Promise.all([
    Promise.all(held.flatMap(ticket => [0, 1, 2, 0].map(i => workers[i].release(ticket)))),
    Promise.all(Array.from({ length: 6 }, (_, i) => workers[i % 3].reserve(false, true, {}))) ]);
  assert.equal(back.filter(Boolean).length, 12); assert.equal(await total(), 60 - 12 + extra.filter(item => item.ok).length);

  // Admin count under parallel reads, a third of them giving back: it ends equal to the saved one and is never below it.
  await reset(); const shown = createRadarQuota({ now: () => base, env: {}, pool: main });
  await Promise.all(Array.from({ length: 30 }, (_, i) => shown.runKeys({ ...identity, flight: `LA${8000 + i}` },
    [{ provider: 'airlabs', ready: () => true, call: async notSent => i % 3 ? { ok: true } : notSent }])));
  await sleep(500); assert.equal(await total(), 20); assert.equal(shown.usage('airlabs').today, 20); assert.equal(shown.usage('airlabs').last31Days, 20);

  // Day change in Brasilia (03:00 UTC): the unit returns to the day it was taken from.
  await reset(); let clock = Date.parse('2032-10-15T02:59:59.900Z'); const turning = ledgerOn(main, () => clock), before = {};
  await turning.reserve(false, true, before); clock += 3_600_000; await turning.reserve(false, true, {});
  assert.equal(await turning.release(before), true); assert.deepEqual(await days(), { '2032-10-14': 0, '2032-10-15': 1 });

  // Give-back that fails, or is saved without an answer: never repeated.
  for (const [name, commit, left] of [
    ['connection lost before commit', real => { real.destroy(); throw Error('synthetic'); }, 2],
    ['answer lost after commit', async real => { await real.commit(); throw Error('synthetic'); }, 1] ]) {
    await reset(); const ticket = {}; await warm.reserve(false, true, ticket); await warm.reserve(false, true, {});
    assert.equal(await ledgerOn(hooked(open(), commit)).release(ticket), false, name);
    await sleep(100); assert.equal(await warm.release(ticket), false, name); assert.equal(await total(), left, name);
  }
  // Saved without an answer: no request leaves, and the unit stays counted.
  await reset(); const unsure = route(hooked(main, async real => { await real.commit(); throw Error('synthetic'); }), 5000);
  assert.equal((await unsure.read()).ok, false); assert.deepEqual(unsure.sent, []); assert.equal(await total(), 1);
  // Restart keeps the count; an outage reads no key.
  await reset(); const dying = open(); await ledgerOn(dying).reserve(false, true, {}); await dying.end();
  assert.equal((await ledgerOn(open()).reserve(false, true)).today, 2);
  const outage = route({ getConnection: async () => { throw Error('offline'); } }, 5000);
  assert.equal((await outage.read()).ok, false); assert.deepEqual(outage.sent, []);
  console.log('PASS AirLabs count on InnoDB: late lock and commit, single give-back, day change, lost answers, restart and outage');
} finally {
  await reset().catch(() => {});
  await Promise.all(pools.map(pool => pool.end().catch(() => {})));
}
