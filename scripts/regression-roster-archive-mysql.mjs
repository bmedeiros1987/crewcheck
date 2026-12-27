// Account copy of the old-roster archive against a disposable MySQL 8 and real HTTP.
// ROSTER_ARCHIVE_TEST_MYSQLD=/usr/sbin/mysqld node scripts/regression-roster-archive-mysql.mjs
// Synthetic data only: no URL, credential or environment database is accepted.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { mysqlAdapter } from '../server/mysql-platform-adapter.mjs';
import { createOwnerRecordHandlers, rosterArchiveErasureStatements, ROSTER_ARCHIVE_LIMITS, ROSTER_ARCHIVE_PATH } from '../server/roster-archive.mjs';

const binary = process.env.ROSTER_ARCHIVE_TEST_MYSQLD;
if (!binary || !path.isAbsolute(binary)) throw new Error('Set ROSTER_ARCHIVE_TEST_MYSQLD to an installed MySQL 8 mysqld.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-archive-')), data = path.join(root, 'data'), socketPath = path.join(root, 'db.sock');
const asRoot = process.getuid?.() === 0 ? ['--user=root'] : [];
const pdf = (name) => Buffer.from(`%PDF-1.4\nsynthetic ${name}\n%%EOF`);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const A = 'synthetic-a@example.invalid', B = 'synthetic-b@example.invalid';
let child, pool, server;
try {
  assert.equal(spawnSync(binary, ['--no-defaults', ...asRoot, '--initialize-insecure', `--datadir=${data}`]).status, 0, 'disposable initialization');
  child = spawn(binary, ['--no-defaults', ...asRoot, `--datadir=${data}`, `--socket=${socketPath}`, `--pid-file=${root}/pid`, '--skip-networking', '--secure-file-priv=NULL', '--mysqlx=OFF', '--skip-log-bin'], { stdio: 'ignore' });
  for (let attempt = 0; ; attempt += 1) {
    try { const probe = await mysql.createConnection({ socketPath, user: 'root' }); await probe.query('CREATE DATABASE fixture'); await probe.end(); break; }
    catch (error) { if (attempt > 150) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  pool = mysql.createPool({ socketPath, user: 'root', database: 'fixture', connectionLimit: 8 });
  const db = mysqlAdapter(pool);
  await pool.query('CREATE TABLE crewcheck_platform_profiles(email VARCHAR(254) PRIMARY KEY) ENGINE=InnoDB');
  await pool.query('INSERT INTO crewcheck_platform_profiles VALUES (?),(?)', [A, B]);

  const handler = createOwnerRecordHandlers({
    identityProvider: async (req) => ({ authenticated: true, role: req.headers['x-role'] || 'owner', ownerId: req.headers['x-owner'] }),
    poolProvider: async () => db,
  });
  server = http.createServer(async (req, res) => { if (!await handler(req, res, new URL(req.url, 'http://localhost'))) res.writeHead(404).end('{}'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const call = async (owner, method, route = '', body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${ROSTER_ARCHIVE_PATH}${route}`, { method, headers: { 'x-owner': owner, authorization: 'Bearer synthetic', ...headers }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const upload = (name, extra = {}) => ({ fileName: `${name}.pdf`, archivedAt: '2032-01-02T03:04:05.678Z', roster: { year: 2032, month: 9, days: [{ date: '10/09/2032', legs: [] }] }, pdf: pdf(name).toString('base64'), ...extra });

  assert.deepEqual(await call(A, 'GET'), { status: 503, body: { ok: false, code: 'ARCHIVE_MIGRATION_REQUIRED' } }, 'before the migration the app is told so');
  const migration = fs.readFileSync(new URL('../migrations/20261227_022_roster_archive_mysql.sql', import.meta.url), 'utf8');
  for (let replay = 0; replay < 2; replay += 1) await pool.query(migration);

  const one = hash(pdf('um'));
  assert.deepEqual(await call(A, 'POST', '', upload('um')), { status: 201, body: { ok: true, added: true, sha256: one } });
  assert.deepEqual(await call(A, 'POST', '', upload('um', { fileName: 'outro-nome.pdf' })), { status: 200, body: { ok: true, added: false, sha256: one } }, 'same bytes are not stored twice');
  const race = await Promise.all(Array.from({ length: 6 }, () => call(A, 'POST', '', upload('dois', { roster: null }))));
  assert.equal(race.filter((entry) => entry.status === 201).length, 1, 'simultaneous devices store one copy');
  assert.ok(race.every((entry) => entry.status < 300));
  const list = (await call(A, 'GET')).body;
  assert.equal(list.items.length, 2);
  assert.deepEqual(list.items.find((entry) => entry.sha256 === one), { sha256: one, fileName: 'um.pdf', size: pdf('um').length, year: 2032, month: 9, archivedAt: '2032-01-02T03:04:05.678Z' });
  const read = (await call(A, 'GET', `/${one}`)).body.item;
  assert.deepEqual(Buffer.from(read.pdf, 'base64'), pdf('um'), 'byte for byte');
  assert.deepEqual(read.roster, upload('um').roster);

  assert.deepEqual((await call(B, 'GET')).body, { ok: true, items: [], removed: [] }, 'accounts are isolated');
  assert.equal((await call(B, 'GET', `/${one}`)).status, 404);
  await call(B, 'DELETE', `/${one}`);
  assert.equal((await call(A, 'GET', `/${one}`)).status, 200, 'another account cannot remove it');
  assert.equal((await call(A, 'GET', '', undefined, { 'x-role': 'visitor' })).status, 403);
  assert.equal((await call(A, 'POST', '', upload('x'), { authorization: '' })).status, 403, 'a cookie alone cannot write');
  assert.equal((await call(A, 'POST', '', upload('x', { pdf: Buffer.from('nao').toString('base64') }))).body.code, 'ARCHIVE_NOT_A_PDF');
  assert.equal((await call(A, 'POST', '', upload('x', { roster: { days: 'x' } }))).status, 400);
  assert.equal((await call(A, 'POST', '', upload('x', { archivedAt: null }))).status, 400);
  assert.equal((await call(A, 'PUT')).status, 405);
  assert.equal((await call(A, 'GET', '/..%2f')).status, 404);
  assert.equal((await call(A, 'POST', '', upload('x', { pdf: Buffer.concat([pdf('x'), Buffer.alloc(ROSTER_ARCHIVE_LIMITS.pdfBytes)]).toString('base64') }))).status, 413);

  assert.equal((await call(A, 'DELETE', `/${one}`)).status, 200);
  const after = (await call(A, 'GET')).body;
  assert.deepEqual([after.items.length, after.removed], [1, [one]], 'other devices learn about the removal');
  const [[blank]] = await pool.query('SELECT pdf,roster FROM crewcheck_roster_archive WHERE sha256=?', [one]);
  assert.deepEqual([blank.pdf, blank.roster], [null, null], 'removed contents do not stay in the database');
  assert.equal((await call(A, 'POST', '', upload('um'))).status, 201, 'the user can add it again');
  assert.deepEqual((await call(A, 'GET')).body.removed, []);

  await call(B, 'POST', '', upload('b'));
  await pool.query('UPDATE crewcheck_roster_archive SET size=? WHERE owner_id=?', [ROSTER_ARCHIVE_LIMITS.accountBytes, B]);
  assert.equal((await call(B, 'POST', '', upload('c'))).body.code, 'ARCHIVE_FULL');

  // An upload that arrives during account erasure waits for it and then finds no account.
  const eraser = await db.connect();
  await eraser.query('BEGIN');
  await eraser.query('SELECT email FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE', [A]);
  const late = call(A, 'POST', '', upload('tarde'));
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (const [sql, params] of rosterArchiveErasureStatements(A)) await eraser.query(sql, params);
  await eraser.query('DELETE FROM crewcheck_platform_profiles WHERE email=$1', [A]);
  await eraser.query('COMMIT'); eraser.release();
  assert.equal((await late).status, 404);
  const [owners] = await pool.query('SELECT DISTINCT owner_id FROM crewcheck_roster_archive');
  assert.deepEqual(owners.map((row) => row.owner_id), [B], 'erasure removes only that account');
  console.log('PASS roster archive account copy: migration replay, dedupe, concurrency, byte fidelity, isolation, limits, removal, erasure race');
} finally {
  server?.close();
  await pool?.end();
  if (child && child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  fs.rmSync(root, { recursive: true, force: true });
}
