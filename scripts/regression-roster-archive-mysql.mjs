// Account copy of the old-roster archive against a disposable MySQL 8 and real HTTP.
// ROSTER_ARCHIVE_TEST_MYSQLD=/usr/sbin/mysqld node scripts/regression-roster-archive-mysql.mjs
// Synthetic data only: no URL, credential or environment database is accepted.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomUUID, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { mysqlAdapter } from '../server/mysql-platform-adapter.mjs';
import { createOwnerRecordHandlers, rosterArchiveErasureStatements, ROSTER_ARCHIVE_LIMITS, ROSTER_ARCHIVE_PATH } from '../server/roster-archive.mjs';

// The app must not send files that the server always refuses.
const clientSource = fs.readFileSync(new URL('../client/src/lib/rosterArchive.ts', import.meta.url), 'utf8');
for (const [name, bytes] of [['accountPdfBytes', ROSTER_ARCHIVE_LIMITS.pdfBytes], ['accountRosterBytes', ROSTER_ARCHIVE_LIMITS.rosterBytes]]) {
  const [, product] = new RegExp(`${name}: ([\\d *]+)`).exec(clientSource);
  assert.equal(product.split('*').reduce((total, part) => total * Number(part), 1), bytes, `app and server agree on ${name}`);
}

const binary = process.env.ROSTER_ARCHIVE_TEST_MYSQLD;
if (!binary || !path.isAbsolute(binary)) throw new Error('Set ROSTER_ARCHIVE_TEST_MYSQLD to an installed MySQL 8 mysqld.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-archive-')), data = path.join(root, 'data'), socketPath = path.join(root, 'db.sock');
const asRoot = process.getuid?.() === 0 ? ['--user=root'] : [];
const pdf = (name) => Buffer.from(`%PDF-1.4\nsynthetic ${name}\n%%EOF`);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const A = 'synthetic-a@example.invalid', B = 'synthetic-b@example.invalid';
let child, pool, server; const routePools = [];
try {
  assert.equal(spawnSync(binary, ['--no-defaults', ...asRoot, '--initialize-insecure', `--datadir=${data}`]).status, 0, 'disposable initialization');
  child = spawn(binary, ['--no-defaults', ...asRoot, `--datadir=${data}`, `--socket=${socketPath}`, `--pid-file=${root}/pid`, '--skip-networking', '--secure-file-priv=NULL', '--mysqlx=OFF', '--skip-log-bin'], { stdio: 'ignore' });
  for (let attempt = 0; ; attempt += 1) {
    try { const probe = await mysql.createConnection({ socketPath, user: 'root' }); await probe.query('CREATE DATABASE fixture'); await probe.end(); break; }
    catch (error) { if (attempt > 150) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  pool = mysql.createPool({ socketPath, user: 'root', database: 'fixture', connectionLimit: 8 });
  const db = mysqlAdapter(pool);
  await pool.query('CREATE TABLE crewcheck_platform_profiles(email VARCHAR(254) PRIMARY KEY,public_id VARCHAR(64) NOT NULL) ENGINE=InnoDB');
  await pool.query('INSERT INTO crewcheck_platform_profiles VALUES (?,?),(?,?)', [A, 'GEN-A', B, 'GEN-B']);

  let holdGeneration = null;
  const handler = createOwnerRecordHandlers({
    identityProvider: async (req) => {
      const ownerId = req.headers['x-owner'];
      const identity = { authenticated: true, role: req.headers['x-role'] || 'owner', ownerId, publicId: req.headers['x-synthetic-generation'] || (ownerId === A ? 'GEN-A' : 'GEN-B') };
      if(req.headers['x-hold-generation'] === 'yes') { holdGeneration.admit(); await holdGeneration.release; }
      return identity;
    },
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

  assert.deepEqual((await call(B, 'GET')).body, { ok: true, items: [], removed: [], revisions: {} }, 'accounts are isolated');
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
  const refusedSize = async (extra) => { const { status, body } = await call(A, 'POST', '', upload('x', extra)); return [status, body.code]; };
  const padded = (bytes) => Buffer.concat([pdf('x'), Buffer.alloc(bytes)]).toString('base64');
  assert.deepEqual(await refusedSize({ pdf: padded(ROSTER_ARCHIVE_LIMITS.pdfBytes) }), [413, 'ARCHIVE_PDF_TOO_LARGE']);
  assert.deepEqual(await refusedSize({ roster: { days: [{ note: 'x'.repeat(ROSTER_ARCHIVE_LIMITS.rosterBytes) }] } }), [413, 'ARCHIVE_ROSTER_TOO_LARGE']);
  assert.deepEqual(await refusedSize({ pdf: padded(ROSTER_ARCHIVE_LIMITS.pdfBytes * 2) }), [413, 'ARCHIVE_REQUEST_TOO_LARGE']);

  assert.equal((await call(A, 'DELETE', `/${one}`)).status, 200);
  const after = (await call(A, 'GET')).body;
  assert.deepEqual([after.items.length, after.removed], [1, [one]], 'other devices learn about the removal');
  const [[blank]] = await pool.query('SELECT pdf,roster FROM crewcheck_roster_archive WHERE sha256=?', [one]);
  assert.deepEqual([blank.pdf, blank.roster], [null, { removal: after.revisions[one] }], 'removed contents do not stay in the database, only the name of the removal');
  assert.equal((await call(A, 'POST', '', upload('um', { restore: after.revisions[one] }))).status, 201, 'the user can restore it');
  assert.deepEqual((await call(A, 'GET')).body.removed, []);

  // Only an explicit restore naming the current removal brings a file back. No client clock takes part:
  // whatever archivedAt says and however long the upload took, a plain upload is refused.
  const old = hash(pdf('antigo')), removedOne = async () => { assert.equal((await call(A, 'DELETE', `/${old}`)).status, 200); const { removed, revisions } = (await call(A, 'GET')).body; assert.deepEqual(removed, [old]); return revisions[old]; };
  const at = (ms) => ({ archivedAt: new Date(Date.now() + ms).toISOString() });
  assert.equal((await call(A, 'POST', '', upload('antigo', at(-50)))).status, 201);
  const first = await removedOne();
  assert.match(first, /^[0-9a-f-]{36}$/);
  for (const [name, extra] of Object.entries({ 'sent before the removal, arrived long after': at(-60), 'clock moved back since': at(3_600_000), 'clock moved forward since': at(-3_600_000), 'a client-made sentAt': { ...at(-10), sentAt: at(9_000_000).archivedAt } })) {
    assert.deepEqual(await call(A, 'POST', '', upload('antigo', extra)), { status: 409, body: { ok: false, code: 'ARCHIVE_REMOVED', revision: first } }, name);
  }
  const [[still]] = await pool.query('SELECT pdf FROM crewcheck_roster_archive WHERE sha256=?', [old]);
  assert.equal(still.pdf, null, 'a refused upload stores nothing');
  for (const restore of ['', '0', first.slice(1)]) assert.equal((await call(A, 'POST', '', upload('antigo', { restore }))).status, 409, 'a guess is not a restore');
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: true }))).status, 400);
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: first }), { authorization: '' })).status, 403, 'restoring needs the session token');
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: first }))).status, 201);
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: first }))).status, 200, 'retrying after a lost answer changes nothing');
  const again = await removedOne();
  assert.notEqual(again, first);
  assert.deepEqual((await call(A, 'POST', '', upload('antigo', { restore: first }))).body, { ok: false, code: 'ARCHIVE_REMOVED', revision: again }, 'an old restore does not undo a newer removal');
  // The database clock may repeat an instant; the name of the removal does not.
  const instant = '2032-01-01 00:00:00.123', freeze = () => pool.query('UPDATE crewcheck_roster_archive SET deleted_at=? WHERE owner_id=? AND sha256=?', [instant, A, old]);
  const seen = new Set([first, again]);
  let current = again;
  for (let round = 0; round < 3; round += 1) {
    await freeze();
    assert.equal((await call(A, 'GET')).body.revisions[old], current, 'the instant is not part of the name');
    assert.equal((await call(A, 'POST', '', upload('antigo', { restore: current }))).status, 201);
    const previous = current; current = await removedOne(); await freeze();
    assert.equal(seen.has(current), false); seen.add(current);
    assert.deepEqual((await call(A, 'POST', '', upload('antigo', { restore: previous }))).body, { ok: false, code: 'ARCHIVE_REMOVED', revision: current }, 'same instant, replayed restore refused');
    assert.equal((await call(A, 'DELETE', `/${old}`)).status, 200);
    assert.equal((await call(A, 'GET')).body.revisions[old], current, 'removing again what is already removed keeps the name');
  }
  // A removal made before names existed can be restored once, and its instant is then worthless.
  await pool.query('UPDATE crewcheck_roster_archive SET roster=NULL WHERE owner_id=? AND sha256=?', [A, old]);
  const legacy = (await call(A, 'GET')).body.revisions[old];
  assert.equal(legacy, '20320101000000123000');
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: legacy }))).status, 201);
  current = await removedOne(); await freeze();
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: legacy }))).status, 409, 'the instant is not accepted again');
  // Uploads held behind the lock are judged by what is true when they get it, not by when they were sent.
  assert.equal((await call(A, 'POST', '', upload('antigo', { restore: current }))).status, 201);
  const holder = await db.connect();
  await holder.query('BEGIN');
  await holder.query('SELECT email FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE', [A]);
  const delayed = [call(A, 'POST', '', upload('antigo', at(0))), call(A, 'POST', '', upload('antigo', { restore: current }))];
  await new Promise((resolve) => setTimeout(resolve, 100));
  const latest = randomUUID();
  // Simulate the earlier removal while owning the same transaction's profile lock.
  // A separate HTTP remove now correctly takes this lock too, so awaiting it
  // before commit would deadlock the fixture rather than test concurrency.
  await holder.query('UPDATE crewcheck_roster_archive SET deleted_at=CURRENT_TIMESTAMP(3),roster=$3,pdf=NULL WHERE owner_id=$1 AND sha256=$2 AND deleted_at IS NULL',[A,old,JSON.stringify({removal:latest})]);
  await holder.query('COMMIT'); holder.release();
  for (const answer of await Promise.all(delayed)) assert.deepEqual(answer.body, { ok: false, code: 'ARCHIVE_REMOVED', revision: latest }, 'a delayed upload does not undo the removal');
  const both = await Promise.all([1, 2, 3].map(() => call(A, 'POST', '', upload('antigo', { restore: latest }))));
  assert.deepEqual(both.map((entry) => entry.status).sort(), [200, 200, 201], 'simultaneous restores store one copy');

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
  assert.equal((await late).status, 403);
  const [owners] = await pool.query('SELECT DISTINCT owner_id FROM crewcheck_roster_archive');
  assert.deepEqual(owners.map((row) => row.owner_id), [B], 'erasure removes only that account');

  // Deterministic barrier: all four requests hold a previously admitted old
  // identity. Create a replacement before they reach the store; the same
  // account email must not let old reads/writes cross into that generation.
  let admitCount=0, allAdmitted, releaseRequests;
  const admitted=new Promise(resolve=>{allAdmitted=resolve});
  holdGeneration={admit(){if(++admitCount===4)allAdmitted()},release:new Promise(resolve=>{releaseRequests=resolve})};
  await pool.query('INSERT INTO crewcheck_platform_profiles VALUES (?,?)',[A,'GEN-A']);
  const marker=hash(pdf('replacement'));
  const hold={'x-hold-generation':'yes'};
  const oldRequests=[
    call(A,'GET','',undefined,hold),
    call(A,'GET','/'+marker,undefined,hold),
    call(A,'POST','',upload('forbidden-old'),hold),
    call(A,'DELETE','/'+marker,undefined,hold),
  ];
  await admitted;
  await pool.query('DELETE FROM crewcheck_platform_profiles WHERE email=?',[A]);
  await pool.query('INSERT INTO crewcheck_platform_profiles VALUES (?,?)',[A,'GEN-A2']);
  const fresh={'x-synthetic-generation':'GEN-A2'};
  assert.equal((await call(A,'POST','',upload('replacement'),fresh)).status,201);
  releaseRequests();
  for(const reply of await Promise.all(oldRequests)) {
    assert.equal(reply.status,403,'old admitted generation rejected');
    assert.equal(reply.body.code,'ARCHIVE_OWNER_REQUIRED');
  }
  const replacementList=await call(A,'GET','',undefined,fresh);
  assert.deepEqual(replacementList.body.items.map(x=>x.sha256),[marker]);
  assert.deepEqual(replacementList.body.removed,[]);
  assert.equal((await call(A,'GET','/'+marker,undefined,fresh)).status,200);
  assert.equal((await call(B,'GET')).body.items.length,1,'other account remains isolated');


  // The same route through the real platform: signed session, its own pool options, account deletion.
  // Only the driver's destination and the pinned TLS certificate are replaced, for platform.mjs alone.
  const admin = await mysql.createConnection({ socketPath, user: 'root', multipleStatements: true });
  await admin.query('CREATE DATABASE platform_fixture; USE platform_fixture;');
  for (const file of ['20260715_003_aiven_mysql_full_platform.sql', '20260715_005_v139_recovery_bids_crewlock.sql', '20260812_015_p1_auth_verification_artifacts.sql', '20261017_020_financial_ledger_mysql.sql', '20261227_022_roster_archive_mysql.sql']) {
    await admin.query(fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  let observeCredentialLock = null;
  globalThis.syntheticPlatformPool = ({ host, port, ssl, user, password, database, ...options }) => {
    assert.equal(host, 'database.invalid');
    const connection = mysql.createPool({ ...options, socketPath, user: 'root', database: 'platform_fixture' });
    const getConnection = connection.getConnection.bind(connection);
    connection.getConnection = async () => {
      const conn = await getConnection();
      const query = conn.query.bind(conn);
      // Observe the actual locking call; leave driver and SQL unchanged.
      conn.query = (sql, args) => {
        if (observeCredentialLock && typeof sql === 'string' && sql.includes('crewcheck_platform_profiles') && sql.includes('FOR UPDATE') && args?.[0] === observeCredentialLock.email) {
          observeCredentialLock.admit();
        }
        return query(sql,args);
      };
      const release = conn.release.bind(conn);
      conn.release = () => { conn.query = query; conn.release = release; release(); };
      return conn;
    };
    routePools.push(connection); return connection;
  };
  const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
  register(stub(`const stubs = ${JSON.stringify({
    'mysql2/promise': stub('export const createPool = (options) => globalThis.syntheticPlatformPool(options);'),
    './mysql-verified-tls.mjs': stub('export const verifiedMysqlTls = () => undefined;'),
    '../mysql-verified-tls.mjs': stub('export const verifiedMysqlTls = () => undefined;'),
  })};
  export const resolve = (specifier, context, next) => stubs[specifier] && (context.parentURL?.endsWith('/server/platform.mjs') || context.parentURL?.endsWith('/server/v139/common.mjs'))
    ? { url: stubs[specifier], shortCircuit: true } : next(specifier, context);`));
  Object.assign(process.env, { NODE_ENV: 'test', CREWCHECK_AUTH_SECRET: 'synthetic-archive-test-only', DATABASE_URL: 'mysql://synthetic:synthetic@database.invalid/synthetic' });
  const { handlePlatformRoute, loadOwnedPlatformRoster } = await import('../server/platform.mjs');
  const { handleAuthRoute } = await import('../server/v139/auth.mjs');
  const { issueJwt } = await import('../server/v139/common.mjs');
  server.close();
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!await handleAuthRoute(req, res, url) && !await handlePlatformRoute(req, res, url)) res.writeHead(404).end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const session = (claims) => {
    const body = [{ alg: 'HS256', typ: 'JWT' }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    return { authorization: `Bearer ${body}.${createHmac('sha256', process.env.CREWCHECK_AUTH_SECRET).update(body).digest('base64url')}` };
  };
  const request = async (headers, method, route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, headers, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const signed = (email,id) => ({ authorization: 'Bearer '+issueJwt({email,id,role:'free',name:'Synthetic'}) });
  const C = signed('synthetic-c@example.invalid','SYNTHC'), D = signed('synthetic-d@example.invalid','SYNTHD');
  for (const headers of [C, D]) {
    // The profile exists once the account has used the platform.
    await admin.query("INSERT INTO crewcheck_platform_profiles(email,public_id,display_name) VALUES(?,?,'SYNTHETIC')", headers === C ? ['synthetic-c@example.invalid', 'SYNTHC'] : ['synthetic-d@example.invalid', 'SYNTHD']);
    await admin.query('INSERT INTO crewcheck_platform_accounts(email,password_hash,password_salt) VALUES(?,?,?)',[headers===C?'synthetic-c@example.invalid':'synthetic-d@example.invalid','a'.repeat(128),'b'.repeat(32)]);
    const current=await request(headers, 'GET', '/api/auth/me');
    assert.equal(current.status, 200);
    assert.equal(current.body.user.mustChangePassword,false);
    assert.equal(current.body.user.rank,null,'missing optional rank table is safe');
    const [[rankSchema]]=await admin.query("SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='crewcheck_platform_profile_functions'");
    assert.equal(Number(rankSchema.total),0,'read-only me must not create the optional rank table');
    assert.equal((await request(headers, 'POST', ROSTER_ARCHIVE_PATH, upload('plataforma'))).status, 201);
  }
  const sha = hash(pdf('plataforma')), item = await request(C, 'GET', `${ROSTER_ARCHIVE_PATH}/${sha}`);
  assert.deepEqual(Buffer.from(item.body.item.pdf, 'base64'), pdf('plataforma'));
  assert.deepEqual([item.body.item.roster, item.body.item.archivedAt], [upload('plataforma').roster, '2032-01-02T03:04:05.678Z'], 'the platform pool returns the same reading');
  assert.equal((await request({}, 'GET', ROSTER_ARCHIVE_PATH)).status, 403);
  assert.equal((await request(session({ email: 'synthetic-c@example.invalid', role: 'visitor', aud: 'crewcheck-visitor' }), 'GET', ROSTER_ARCHIVE_PATH)).status, 403);
  assert.equal((await request({ authorization: `${C.authorization}x` }, 'GET', ROSTER_ARCHIVE_PATH)).status, 403, 'a tampered session is refused');
  assert.equal((await request(C, 'GET', '/api/platform/finance/history')).body.code, 'FINANCIAL_LEDGER_NOT_ENABLED', 'the financial ledger keeps its own switch');
  const [[active]] = await admin.query('SELECT COUNT(*) AS total FROM crewcheck_platform_rosters');
  assert.equal(active.total, 0, 'the archive never reaches the active rosters');
  // Deletion names the account the person confirmed; the session that arrives must be that account.
  const cEmail = 'synthetic-c@example.invalid', dEmail = 'synthetic-d@example.invalid';
  const profiles = async () => (await admin.query('SELECT email FROM crewcheck_platform_profiles ORDER BY email'))[0].map((row) => row.email);
  const cookie = (headers) => ({ cookie: `crewcheck_auth_token=${headers.authorization.slice(7)}` });
  const erase = (headers, account, generation = String(account||'').trim().toLowerCase()===dEmail?'SYNTHD':'SYNTHC') => request({ ...headers, 'content-type': 'application/json', 'x-crewcheck-expected-generation': generation, ...(account === undefined ? {} : { 'x-crewcheck-expected-account': encodeURIComponent(account) }) }, 'POST', '/api/platform/account/delete', { confirmation: 'EXCLUIR' });
  for (const [name, headers, account, code] of [
    ['the session became D after the app confirmed C', D, cEmail, 'ACCOUNT_OWNER_MISMATCH'],
    ['the session became C after the app confirmed D', C, dEmail, 'ACCOUNT_OWNER_MISMATCH'],
    ['a cookie alone became D', cookie(D), cEmail, 'ACCOUNT_OWNER_MISMATCH'],
    ['the bearer became D beside the cookie of C', { ...D, ...cookie(C) }, cEmail, 'ACCOUNT_OWNER_MISMATCH'],
    ['an app that does not name the account', C, undefined, 'ACCOUNT_OWNER_UNCONFIRMED'],
    ['an empty name', C, ' ', 'ACCOUNT_OWNER_UNCONFIRMED'],
  ]) {
    const refused = await erase(headers, account);
    assert.deepEqual([refused.status, refused.body.code, refused.body.deleted], [409, code, false], name);
    assert.deepEqual(await profiles(), [cEmail, dEmail], `${name}: nothing is deleted`);
  }
  const anonymous = await erase({}, cEmail);
  assert.ok([401, 403].includes(anonymous.status), 'the route keeps its own login check');
  // Seed synthetic reset artifacts rather than dispatch any code/provider.
  const syntheticResetCode='314159';
  const seedRecovery = async email => {
    const [[profile]]=await admin.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=?',[email]);
    const [[account]]=await admin.query('SELECT password_hash,password_salt FROM crewcheck_platform_accounts WHERE email=?',[email]);
    const hmac=value=>createHmac('sha256',process.env.CREWCHECK_AUTH_SECRET).update(JSON.stringify(value)).digest('hex');
    const scope=hmac(['password-reset-identity-v1',['modern',profile?.public_id??null,account?[account.password_hash??null,account.password_salt??null]:null]]);
    const codeHash=hmac(['auth-artifact-reset-v1',email,scope,syntheticResetCode]);
    await admin.query("INSERT INTO crewcheck_platform_auth_artifacts(id,email,purpose,token_hash,code_hash,expires_at,correlation_id) VALUES(?,?,'password_reset',?,?,DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 15 MINUTE),?)",
      ['reset-'+email,email,'a'.repeat(64),codeHash,'correlation-'+email]);
    await admin.query("INSERT INTO crewcheck_platform_email_identity_state(email,verification_state) VALUES(?,'verified')",[email]);
  };
  for(const email of [cEmail,dEmail]) await seedRecovery(email);
  const recover = (email,code,password) => request({'content-type':'application/json'},'POST','/api/auth/reset-password',{email,code,password,confirmPassword:password});
  // The check and the deletion must read the same session: the bearer of C, never the cookie of D.
  const deletion = await erase({ ...C, ...cookie(D) }, ` ${cEmail.toUpperCase()} `);
  assert.equal(deletion.status, 200, JSON.stringify(deletion.body));
  const [kept] = await admin.query('SELECT owner_id FROM crewcheck_roster_archive');
  assert.deepEqual(kept.map((row) => row.owner_id), [dEmail], 'account deletion erases only its own archive');
  assert.equal((await profiles()).includes(dEmail), true, 'the other account stays');
  const [[removedAccount]] = await admin.query('SELECT COUNT(*) AS count FROM crewcheck_platform_accounts WHERE email=?',[cEmail]);
  assert.equal(Number(removedAccount.count),0,'deleted credentials removed');
  for(const headers of [C,cookie(C)]) {
    assert.equal((await request(headers,'GET','/api/auth/me')).status,401,'old session rejected');
    assert.equal((await request(headers,'GET','/api/platform/profile')).status,401,'old profile session rejected');
    assert.equal((await request(headers,'GET',ROSTER_ARCHIVE_PATH)).status,403,'old archive session rejected');
  }
  assert.deepEqual(await profiles(),[dEmail],'previous session cannot recreate profile');
  assert.equal((await request(cookie(D),'GET','/api/auth/me')).body.user.id,'SYNTHD','B cookie remains valid');
  await admin.query("INSERT INTO crewcheck_platform_profiles(email,public_id,display_name) VALUES(?,'SYNTHC2','SYNTHETIC NEW')",[cEmail]);
  const replacement=signed(cEmail,'SYNTHC2');
  for(const table of ['crewcheck_platform_auth_artifacts','crewcheck_platform_email_identity_state']) {
    const [remaining]=await admin.query('SELECT email FROM '+table+' ORDER BY email');
    assert.deepEqual(remaining.map(row=>row.email),[dEmail],'erasure removes only matching recovery state');
  }
  assert.equal((await recover(cEmail,syntheticResetCode,'synthetic-replacement-password')).status,400,'old recovery code cannot create a credential on the replacement');
  const [[noReplacementCredential]]=await admin.query('SELECT COUNT(*) AS total FROM crewcheck_platform_accounts WHERE email=?',[cEmail]);
  assert.equal(Number(noReplacementCredential.total),0);
  // Real HTTP route: every failed code counts; even the valid code is refused
  // at the five-attempt cap, with the independent credential unchanged.
  const [[credentialBefore]]=await admin.query('SELECT password_hash,password_salt FROM crewcheck_platform_accounts WHERE email=?',[dEmail]);
  for (let attempt=1;attempt<=5;attempt++) {
    assert.equal((await recover(dEmail,'000000','synthetic-invalid-password')).status,400);
    const [[artifact]]=await admin.query('SELECT attempts,used_at FROM crewcheck_platform_auth_artifacts WHERE email=?',[dEmail]);
    assert.equal(Number(artifact.attempts),attempt);assert.equal(artifact.used_at,null);
  }
  assert.equal((await recover(dEmail,syntheticResetCode,'synthetic-valid-but-locked')).status,400);
  const [[credentialAfter]]=await admin.query('SELECT password_hash,password_salt FROM crewcheck_platform_accounts WHERE email=?',[dEmail]);
  assert.deepEqual(credentialAfter,credentialBefore);
  console.log('PASS recovery: actual erasure removes canonical artifacts and verification state; old code rejected after replacement; HTTP five-attempt cap persisted.');

  assert.equal((await request(C,'GET','/api/auth/me')).status,401,'old session cannot enter replacement');
  assert.equal((await erase(C,cEmail)).status,401,'old session cannot delete replacement');
  assert.equal((await request(replacement,'GET','/api/auth/me')).body.user.id,'SYNTHC2','new session identifies replacement');
  assert.equal((await erase(cookie(replacement),cEmail)).body.code,'ACCOUNT_OWNER_MISMATCH','new cookie with old generation cannot delete replacement');
  assert.equal((await erase(cookie(replacement),cEmail,'')).body.code,'ACCOUNT_OWNER_UNCONFIRMED');
  assert.equal((await erase(replacement,cEmail,'SYNTHC2')).status,200,'new session can complete intended erasure');
  const cookieOnly = await erase(cookie(D), dEmail);
  assert.deepEqual([cookieOnly.status, cookieOnly.body.deleted], [200, true], 'a cookie-only session deletes the account it names');
  assert.equal((await profiles()).includes(dEmail), false);
  // Login must lock the profile before reading the password; an attempt that
  // arrives during replacement must not validate against the old hash and mint
  // a token whose subject is the replacement account.
  const eEmail = 'synthetic-e@example.invalid', fEmail = 'synthetic-f@example.invalid';
  const oldPassword='synthetic-old-password', newPassword='synthetic-new-password';
  const registerAccount = (email,password) => request({'content-type':'application/json'},'POST','/api/auth/register',{email,password,confirmPassword:password,name:'Synthetic',rank:'Chefe de cabine'});
  const login = (email,password) => request({'content-type':'application/json'},'POST','/api/auth/login',{email,password});
  const initial = await registerAccount(eEmail,oldPassword);
  const control = await registerAccount(fEmail,newPassword);
  assert.equal(initial.status,200); assert.equal(control.status,200);
  assert.equal(initial.body.user.rank,'Chefe de cabine');
  assert.equal((await registerAccount(eEmail,newPassword)).status,409);
  await seedRecovery(eEmail);
  // A Radar request may have passed the legacy guard just before erasure.
  // The actual loader must bind profile generation and publication in one read.
  const oldRadarReq={headers:{authorization:'Bearer '+initial.body.token}};
  const controlRadarReq={headers:{authorization:'Bearer '+control.body.token}};
  const syntheticRoster={year:2032,month:10,base:'BSB',crewId:'SYNTHETIC',days:[]};
  for (const [owner,id] of [[eEmail,'radar-old'],[fEmail,'radar-control']])
    await admin.query("INSERT INTO crewcheck_platform_rosters(id,owner_email,roster_key,roster,compliance,gym,fingerprint) VALUES(?,?,'2032-10',?,JSON_OBJECT(),JSON_OBJECT(),?)",
      [id,owner,JSON.stringify(syntheticRoster),'a'.repeat(64)]);
  assert.equal((await loadOwnedPlatformRoster(oldRadarReq,eEmail)).id,'radar-old');
  const holderAccount = await mysql.createConnection({socketPath,user:'root',database:'platform_fixture'});
  try {
    await holderAccount.beginTransaction();
    await holderAccount.query('SELECT * FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[eEmail]);
    await holderAccount.query('SELECT * FROM crewcheck_platform_accounts WHERE email=? FOR UPDATE',[eEmail]);
    const salt='c'.repeat(32), digest=scryptSync(newPassword,salt,64).toString('hex');
    await holderAccount.query('UPDATE crewcheck_platform_profiles SET public_id=? WHERE email=?',['SYNTH-E2',eEmail]);
    await holderAccount.query('UPDATE crewcheck_platform_accounts SET password_hash=?,password_salt=?,last_login_at=NULL,must_change_password=1 WHERE email=?',[digest,salt,eEmail]);
    await holderAccount.query("UPDATE crewcheck_platform_profile_functions SET crew_function='Comissário(a) de voo' WHERE email=?",[eEmail]);
    await holderAccount.query("UPDATE crewcheck_platform_rosters SET id='radar-replacement' WHERE owner_email=?",[eEmail]);
    // A non-locking single-statement read during the uncommitted replacement
    // sees the coherent old generation, without waiting on the writer.
    let readTimer;
    try {
      const oldSnapshot=await Promise.race([
        request({authorization:'Bearer '+initial.body.token},'GET','/api/auth/me'),
        new Promise((_,reject)=>{readTimer=setTimeout(()=>reject(new Error('me blocked on identity writer')),5000);}),
      ]);
      assert.deepEqual([oldSnapshot.status,oldSnapshot.body.user.id,oldSnapshot.body.user.mustChangePassword,oldSnapshot.body.user.rank],
        [200,initial.body.user.id,false,'Chefe de cabine']);
    } finally { clearTimeout(readTimer); }
    let admitted; const reached = new Promise(resolve=>{admitted=resolve;});
    observeCredentialLock={email:eEmail,admit:admitted};
    const pending=login(eEmail,oldPassword);
    let timer;
    try {
      await Promise.race([reached,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('login did not acquire generation lock')),5000);})]);
      await holderAccount.commit();
    } finally { clearTimeout(timer); observeCredentialLock=null; }
    const stale=await pending;
    // The replacement intentionally has must_change_password=1. The
    // established login contract classifies a wrong password for that state
    // as account_state, not password_mismatch; either way it must not issue
    // a session or change the replacement's last-login state.
    assert.deepEqual([stale.status,stale.body.code,stale.body.token],[401,'account_state',undefined]);
    const [[updated]]=await admin.query('SELECT last_login_at FROM crewcheck_platform_accounts WHERE email=?',[eEmail]);
    assert.equal(updated.last_login_at,null,'old password cannot update replacement');
    const activeLogin=await login(eEmail,newPassword);
    assert.equal(activeLogin.status,200);assert.equal(activeLogin.body.user.id,'SYNTH-E2');
    const freshView=await request({authorization:'Bearer '+activeLogin.body.token},'GET','/api/auth/me');
    assert.deepEqual([freshView.status,freshView.body.user.id,freshView.body.user.mustChangePassword,freshView.body.user.rank],
      [200,'SYNTH-E2',true,'Comissário(a) de voo']);
    assert.equal((await request({authorization:'Bearer '+initial.body.token},'GET','/api/auth/me')).status,401);
    assert.equal(await loadOwnedPlatformRoster(oldRadarReq,eEmail),null,'old generation cannot read replacement publication');
    let canonicalCalls=0;
    assert.equal(await loadOwnedPlatformRoster(oldRadarReq,eEmail,{flight:'LA123'},()=>{canonicalCalls++;return [];}),null);
    assert.equal(canonicalCalls,0,'old historical request cannot inspect replacement publications');
    assert.equal((await loadOwnedPlatformRoster({headers:{authorization:'Bearer '+activeLogin.body.token}},eEmail)).id,'radar-replacement');
    assert.equal((await loadOwnedPlatformRoster(controlRadarReq,fEmail)).id,'radar-control');
    console.log('PASS Radar generation-scoped actual MySQL loader: replaced identity denied, current and independent publications readable.');
    const controlView=await request({authorization:'Bearer '+control.body.token},'GET','/api/auth/me');
    assert.deepEqual([controlView.status,controlView.body.user.id,controlView.body.user.mustChangePassword,controlView.body.user.rank],
      [200,control.body.user.id,false,'Chefe de cabine']);
    console.log('PASS me snapshot: old consistent read during uncommitted replacement, fresh view after commit, old token denied and independent account unchanged.');
    const wrongControl=await login(fEmail,oldPassword);
    assert.deepEqual([wrongControl.status,wrongControl.body.code,wrongControl.body.token],[401,'password_mismatch',undefined],
      'normal credential wrong password remains distinguishable and issues no token');
    assert.equal((await login(fEmail,newPassword)).body.user.id,control.body.user.id,'independent account untouched');
  } finally { await holderAccount.rollback(); await holderAccount.end(); }
  const [[stillIssued]]=await admin.query('SELECT used_at,invalidated_at FROM crewcheck_platform_auth_artifacts WHERE email=?',[eEmail]);
  assert.deepEqual([stillIssued.used_at,stillIssued.invalidated_at],[null,null],'replacement did not delete the old recovery artifact');
  assert.equal((await recover(eEmail,syntheticResetCode,'synthetic-stale-recovery')).status,400,'same-email generation replacement cannot use old code even if artifact survives');
  assert.equal((await login(eEmail,newPassword)).status,200,'replacement credential is intact');
  await seedRecovery(fEmail);
  assert.equal((await recover(fEmail,syntheticResetCode,'synthetic-fresh-recovery')).status,200,'fresh generation recovery works');
  assert.equal((await login(fEmail,'synthetic-fresh-recovery')).status,200,'fresh recovery credential works');
  console.log('PASS generation-scoped reset: surviving old artifact rejected after replacement; independent current code still works.');
  // Failure persisting the rank rolls back the profile and credential together.
  const failEmail='synthetic-registration-failure@example.invalid';
  await admin.query("CREATE TRIGGER synthetic_rank_failure BEFORE INSERT ON crewcheck_platform_profile_functions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic registration rollback'");
  try {
    const refused=await registerAccount(failEmail,newPassword);
    assert.deepEqual([refused.status,refused.body.code,refused.body.token],[503,'BACKEND_UNAVAILABLE',undefined]);
    for(const table of ['crewcheck_platform_profiles','crewcheck_platform_accounts']) {
      const [[record]]=await admin.query('SELECT COUNT(*) AS total FROM '+table+' WHERE email=?',[failEmail]);
      assert.equal(Number(record.total),0,'registration leaves no partial identity');
    }
  } finally { await admin.query('DROP TRIGGER synthetic_rank_failure'); }
  console.log('PASS credential transaction: actual HTTP login blocked on generation lock; old password rejected, fresh session valid; failed registration rolled back.');
  await admin.end();
  console.log('PASS roster archive account copy: migration replay, dedupe, concurrency, byte fidelity, isolation, limits, removal, erasure race, platform route and account deletion');
} finally {
  server?.close();
  await pool?.end();
  for (const routePool of routePools) await routePool.end();
  if (child && child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  fs.rmSync(root, { recursive: true, force: true });
}
