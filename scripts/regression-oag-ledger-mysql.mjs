// OAG reservation ledger against a real, disposable InnoDB (socket only, no network):
// late lock, late commit, rollback, single give-back under concurrency, UTC day change,
// lost commit answers and process restart. Synthetic keys and answers; never a production
// database and never a provider request.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { createOagQuotaLedger, createOagRadarSource } from '../server/oag-radar.mjs';
import { createRadarAttemptDiagnostics } from '../server/radar-attempt-diagnostics.mjs';

const socketPath = process.env.RADAR_LEDGER_QA_SOCKET;
assert.equal(process.env.RADAR_LEDGER_QA, 'isolated-mysql', 'refuses to run outside the disposable QA database');
assert(/^\/tmp\/crewcheck-radar-sql-qa-[a-zA-Z0-9-]+\/mysqld\.sock$/.test(socketPath || ''), 'disposable socket only');
assert(fs.statSync(socketPath).isSocket());
const KEY = 'radar-oag-status:v1', HOUR = 3_600_000, pools = [];
const open = () => { const pool = mysql.createPool({ socketPath, user: 'root', password: '', database: 'crewcheck_radar_qa', connectionLimit: 10, waitForConnections: true }); pools.push(pool); return pool; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const admin = open();
await admin.query(`CREATE TABLE IF NOT EXISTS crewcheck_telegram_state (
  state_key VARCHAR(255) PRIMARY KEY,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
const reset = () => admin.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [KEY]);
const days = async () => { const [rows] = await admin.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?', [KEY]);
  return rows.length ? (typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload).days : {}; };
const total = async () => Object.values(await days()).reduce((a, b) => a + b, 0);
// Same real connection, with a hook around the commit only.
const hooked = (pool, commit) => ({ async getConnection() {
  const real = await pool.getConnection();
  return { query: (...args) => real.query(...args), beginTransaction: () => real.beginTransaction(), rollback: () => real.rollback(), release: () => real.release(), commit: () => commit(real) };
} });
const base = Date.parse('2032-10-14T20:00:00Z'), policy = { daily: 30, monthly: 950 };
const identity = { flight: 'LA100', origin: 'JPA', destination: 'CGH', departureDate: '2032-10-14', scheduledDepartureUtc: '2032-10-14T20:35:00.000Z' };
const env = { OAG_RADAR_STATUS_ENABLED: 'true', OAG_RADAR_DAILY_LIMIT: '5', OAG_RADAR_MONTHLY_LIMIT: '20', OAG_FLIGHT_INFO_PRIMARY_KEY: 'SYNTHETIC_PRIMARY' };
function route(pool, onSend = () => {}) {
  const begun = Date.now(), now = () => base + Date.now() - begun, sent = [];
  const source = createOagRadarSource({ env, now, pool, diagnostics: createRadarAttemptDiagnostics({ now }),
    fetchImpl: async () => { sent.push(now()); onSend(); return { status: 429, ok: false }; } });
  return { sent, read: (ms, admit = async () => true) => source.run(identity, { admit, deadline: now() + ms }) };
}

try {
  // Another transaction holds the row past the deadline: nothing leaves and nothing is saved.
  await reset();
  const main = open(), warm = createOagQuotaLedger({ pool: main, now: () => base });
  assert.equal(await warm.reserve(policy), true); assert.equal(await total(), 1);
  const holder = await admin.getConnection();
  await holder.beginTransaction(); await holder.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [KEY]);
  const locked = route(main), begun = Date.now();
  assert.equal(await locked.read(600), null); assert(Date.now() - begun < 1500, 'the lock never extends the response');
  await holder.commit(); holder.release(); await sleep(400);
  assert.equal(locked.sent.length, 0); assert.equal(await total(), 1, 'late lock: rolled back');
  assert.equal(await warm.reserve(policy), true, 'the rollback freed the row'); assert.equal(await total(), 2);

  // The commit itself lands after the deadline: saved, then given back.
  await reset();
  let saved; const lateCommit = route(hooked(main, async real => { if (!saved) { saved = true; await sleep(1000); } return real.commit(); }));
  assert.equal(await lateCommit.read(600), null); await sleep(1000);
  assert.equal(saved, true); assert.equal(lateCommit.sent.length, 0); assert.deepEqual(await days(), { '2032-10-14': 0 });

  // Time runs out between the update and the commit: InnoDB undoes the update.
  await reset();
  let asks = 0; assert.equal(await warm.reserve(policy, { canCommit: () => ++asks < 3 }), false); assert.equal(asks, 3); assert.equal(await total(), 0);

  // Authority lost after the reservation gives it back; a request that left keeps it.
  await reset();
  const lost = route(main); let checks = 0;
  assert.equal(await lost.read(3000, async () => ++checks <= 2), null); await sleep(300); assert.equal(lost.sent.length, 0); assert.equal(await total(), 0);
  const refused = route(main); assert.equal((await refused.read(3000)).ok, false); await sleep(300); assert.equal(refused.sent.length, 1); assert.equal(await total(), 1);

  // Three workers: 60 reservations for a cap of 30, then every ticket given back 4 times at once, with new reservations in between.
  await reset();
  const workers = [open(), open(), open()].map(pool => createOagQuotaLedger({ pool, now: () => base }));
  const tickets = Array.from({ length: 60 }, () => ({}));
  const got = await Promise.all(tickets.map((ticket, i) => workers[i % 3].reserve(policy, ticket)));
  assert.equal(got.filter(Boolean).length, 30); assert.equal(await total(), 30);
  const held = tickets.filter((_, i) => got[i]).slice(0, 12);
  const [back, extra] = await Promise.all([
    Promise.all(held.flatMap(ticket => [0, 1, 2, 0].map(i => workers[i].release(ticket)))),
    Promise.all(Array.from({ length: 6 }, (_, i) => workers[i % 3].reserve(policy, {}))),
  ]);
  assert.equal(back.filter(Boolean).length, 12, 'each unit returns once'); assert.equal(await total(), 30 - 12 + extra.filter(Boolean).length);

  // Reserved before midnight UTC and given back after it: only the old day changes.
  await reset();
  let clock = Date.parse('2032-10-14T23:59:59.900Z'); const turning = createOagQuotaLedger({ pool: main, now: () => clock }), before = {}, after = {};
  await turning.reserve(policy, before); clock += HOUR; await turning.reserve(policy, after);
  assert.equal(await turning.release(before), true); assert.deepEqual(await days(), { '2032-10-14': 0, '2032-10-15': 1 });

  // Give-back whose commit fails, or succeeds without an answer: never retried, never counted twice.
  for (const [name, commit, left] of [
    ['connection lost before commit', real => { real.destroy(); throw Error('synthetic'); }, 2],
    ['answer lost after commit', async real => { await real.commit(); throw Error('synthetic'); }, 1] ]) {
    await reset(); const ticket = {}; await warm.reserve(policy, ticket); await warm.reserve(policy, {});
    assert.equal(await createOagQuotaLedger({ pool: hooked(open(), commit), now: () => base }).release(ticket), false, name);
    await sleep(100); assert.equal(await warm.release(ticket), false, name); assert.equal(await total(), left, name);
  }
  // Reservation saved without an answer: no request leaves and the unit stays counted.
  await reset();
  const unsure = route(hooked(main, async real => { await real.commit(); throw Error('synthetic'); }));
  assert.equal((await unsure.read(3000)).ok, false); await sleep(300); assert.equal(unsure.sent.length, 0); assert.equal(await total(), 1);

  // Process restarted between saving and giving back: the unit stays, and a new process has nothing to give back.
  await reset();
  const dying = open(); await createOagQuotaLedger({ pool: dying, now: () => base }).reserve({ daily: 1, monthly: 1 }, {}); await dying.end();
  const reborn = createOagQuotaLedger({ pool: open(), now: () => base });
  assert.equal(await reborn.release({}), false); assert.equal(await reborn.reserve({ daily: 1, monthly: 1 }), false); assert.equal(await total(), 1);
  console.log('PASS OAG ledger on InnoDB: late lock and commit, rollback, single give-back, UTC day, lost answers and restart');
} finally {
  await reset().catch(() => {});
  await Promise.all(pools.map(pool => pool.end().catch(() => {})));
}
