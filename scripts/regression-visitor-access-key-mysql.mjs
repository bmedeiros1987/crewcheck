// A visitor request must be served only for the visitor and owner shown on the page, even when
// another tab changes the shared cookie right after the data was read. Real platform route on a
// disposable MySQL 8, after scripts/v139/apply.mjs. Synthetic people; every outside call is refused.
// VISITOR_ACCESS_TEST_MYSQLD=/usr/sbin/mysqld node scripts/regression-visitor-access-key-mysql.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { VISITOR_ACCESS_HEADER, visitorAccessKey } from '../server/visitor-access-key.mjs';

const owner = 'titular-a@example.invalid', visitorId = 'v1';
assert.match(visitorAccessKey({ visitorId, ownerEmail: owner }), /^[\w-]{43}$/);
assert.equal(visitorAccessKey({ visitorId, ownerEmail: owner.toUpperCase() }), visitorAccessKey({ visitorId, ownerEmail: owner }));
assert.notEqual(visitorAccessKey({ visitorId, ownerEmail: 'titular-b@example.invalid' }), visitorAccessKey({ visitorId, ownerEmail: owner }));
for (const identity of [null, {}, { visitorId }, { ownerEmail: owner }, { visitorId: ' ', ownerEmail: owner }, { visitorId, ownerEmail: '' }, { visitorId: 1, ownerEmail: owner }, { displayName: 'Ana', ownerEmail: owner }]) {
  assert.equal(visitorAccessKey(identity), '', 'no key without both stable identifiers');
}

const binary = process.env.VISITOR_ACCESS_TEST_MYSQLD;
if (!binary || !path.isAbsolute(binary)) throw new Error('Set VISITOR_ACCESS_TEST_MYSQLD to an installed MySQL 8 mysqld.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-visitor-')), data = path.join(root, 'data'), socketPath = path.join(root, 'db.sock');
const asRoot = process.getuid?.() === 0 ? ['--user=root'] : [];
const localFetch = globalThis.fetch;
let child, admin, server, platformPool, origin = '';
globalThis.fetch = async () => { throw new Error('outside call refused'); };
try {
  assert.equal(spawnSync(binary, ['--no-defaults', ...asRoot, '--initialize-insecure', `--datadir=${data}`]).status, 0, 'disposable initialization');
  child = spawn(binary, ['--no-defaults', ...asRoot, `--datadir=${data}`, `--socket=${socketPath}`, `--pid-file=${root}/pid`, '--skip-networking', '--secure-file-priv=NULL', '--mysqlx=OFF', '--skip-log-bin'], { stdio: 'ignore' });
  for (let attempt = 0; ; attempt += 1) {
    try { admin = await mysql.createConnection({ socketPath, user: 'root', multipleStatements: true }); break; }
    catch (error) { if (attempt > 150) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  await admin.query('CREATE DATABASE platform_fixture; USE platform_fixture;');
  for (const file of ['20260715_003_aiven_mysql_full_platform.sql', '20260715_005_v139_recovery_bids_crewlock.sql']) {
    await admin.query(fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  globalThis.syntheticPlatformPool = ({ host, port, ssl, user, password, database, ...options }) => {
    assert.equal(host, 'database.invalid');
    return platformPool = mysql.createPool({ ...options, socketPath, user: 'root', database: 'platform_fixture' });
  };
  const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
  register(stub(`const stubs = ${JSON.stringify({
    'mysql2/promise': stub('export const createPool = (options) => globalThis.syntheticPlatformPool(options);'),
    './mysql-verified-tls.mjs': stub('export const verifiedMysqlTls = () => undefined;'),
  })};
  export const resolve = (specifier, context, next) => stubs[specifier] && context.parentURL?.endsWith('/server/platform.mjs')
    ? { url: stubs[specifier], shortCircuit: true } : next(specifier, context);`));
  Object.assign(process.env, { NODE_ENV: 'test', CREWCHECK_AUTH_SECRET: 'synthetic-visitor-test-only', DATABASE_URL: 'mysql://synthetic:synthetic@database.invalid/synthetic' });
  const { handlePlatformRoute } = await import('../server/platform.mjs');
  server = http.createServer(async (req, res) => { if (!await handlePlatformRoute(req, res, new URL(req.url, 'http://localhost'))) res.writeHead(404).end('{}'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const request = async (headers, method, route, body) => {
    const response = await localFetch(origin + route, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json(), key: response.headers.get(VISITOR_ACCESS_HEADER), cookie: response.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ') };
  };
  const session = (email) => {
    const body = [{ alg: 'HS256', typ: 'JWT' }, { email, role: 'admin' }].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    return { authorization: `Bearer ${body}.${createHmac('sha256', process.env.CREWCHECK_AUTH_SECRET).update(body).digest('base64url')}` };
  };
  const enter = async (ownerEmail, publicId, email) => {
    await admin.query('INSERT IGNORE INTO crewcheck_platform_profiles(email,public_id,display_name,plan) VALUES(?,?,?,\'premium_unlimited\')', [ownerEmail, publicId, 'Mesmo Nome']);
    const invited = await request(session(ownerEmail), 'POST', '/api/platform/visitors', { email, displayName: 'Mesmo Nome', permissions: { chat: true, emergency: true } });
    assert.ok(invited.status < 300 && invited.body.link && invited.body.temporaryPassword, JSON.stringify([invited.status, invited.body.code, invited.body.message]));
    const accepted = await request({}, 'POST', '/api/platform/visitor/accept', { token: new URL(invited.body.link).searchParams.get('token'), email, temporaryPassword: invited.body.temporaryPassword, newPassword: 'synthetic-password-1' });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const read = await request({ cookie: accepted.cookie }, 'GET', '/api/platform/visitor/data');
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.ok(read.key, 'the data names the access it belongs to');
    return { cookie: accepted.cookie, key: read.key };
  };
  // B differs from A in the visitor; C is the same person, with the same name, invited by another owner.
  const A = await enter(owner, 'SYNTHA', 'visitante-a@example.invalid');
  const B = await enter(owner, 'SYNTHA', 'visitante-b@example.invalid');
  const C = await enter('titular-b@example.invalid', 'SYNTHB', 'visitante-a@example.invalid');
  assert.equal(new Set([A.key, B.key, C.key]).size, 3);
  const count = async (table) => Number((await admin.query(`SELECT COUNT(*) AS total FROM ${table}`))[0][0].total);
  const saved = async () => [await count('crewcheck_platform_chat_threads'), await count('crewcheck_platform_chat_messages'), await count('crewcheck_platform_emergencies')];
  const as = (cookie, key) => ({ cookie, ...(key === undefined ? {} : { [VISITOR_ACCESS_HEADER]: key }) });
  const calls = [['GET', '/api/platform/visitor/chat'], ['POST', '/api/platform/visitor/chat', { message: 'só para o titular de A' }], ['POST', '/api/platform/visitor/emergency', { message: 'ajuda de A', latitude: 1, longitude: 2 }]];

  assert.equal((await request(as(B.cookie, B.key), 'POST', calls[1][1], { message: 'mensagem de B' })).status, 200);
  const before = await saved();
  for (const [name, cookie, key, code] of [
    ['the cookie became another visitor after the data was read', B.cookie, A.key, 'VISITOR_ACCESS_CHANGED'],
    ['the cookie became the same person under another owner', C.cookie, A.key, 'VISITOR_ACCESS_CHANGED'],
    ['a page that does not name the access', A.cookie, undefined, 'VISITOR_ACCESS_UNCONFIRMED'],
    ['an empty name', A.cookie, '', 'VISITOR_ACCESS_UNCONFIRMED'],
  ]) {
    for (const [method, route, body] of calls) {
      const refused = await request(as(cookie, key), method, route, body);
      assert.deepEqual([refused.status, refused.body.code, refused.body.messages], [409, code, undefined], `${name}: ${method} ${route}`);
      assert.deepEqual(await saved(), before, `${name}: nothing is saved by ${method} ${route}`);
    }
  }
  for (const [method, route, body] of calls) assert.equal((await request(as('', A.key), method, route, body)).status, 401, 'without a cookie the route keeps its own check');

  // The matching access still works, for itself only.
  const sent = await request(as(A.cookie, A.key), ...calls[1]);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.messages.map((item) => item.body), ['só para o titular de A']);
  assert.deepEqual((await request(as(B.cookie, B.key), ...calls[0])).body.messages.map((item) => item.body), ['mensagem de B']);
  const help = await request(as(A.cookie, A.key), ...calls[2]);
  assert.ok(![401, 409].includes(help.status), JSON.stringify(help.body));
  const [rows] = await admin.query('SELECT owner_email FROM crewcheck_platform_emergencies');
  assert.deepEqual(rows.map((row) => row.owner_email), [owner], 'the help request belongs to the owner shown');
  console.log('PASS visitor access key: chat and help requests are refused when the cookie changes after the data was read');
} finally {
  server?.close();
  await platformPool?.end();
  await admin?.end();
  if (child && child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  fs.rmSync(root, { recursive: true, force: true });
}
