// Real MySQL/MariaDB + real HTTPS receiver. Needs PARTNER_GATE_TEST_DB (disposable database) and openssl.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { createPartnerGateSandbox, createPartnerKey } from '../server/v1413/partnerGateSandbox.mjs';
import { createWebhookSender, isPublicAddress, normalizeWebhookUrl } from '../server/v1413/partnerGateDelivery.mjs';

const uri = process.env.PARTNER_GATE_TEST_DB || '';
assert.match(uri, /\/crewcheck_partner_gate_qa$/, 'refuses any database other than crewcheck_partner_gate_qa');
const db = mysql.createPool({ uri, dateStrings: true, multipleStatements: true, connectionLimit: 8 });
for (const t of ['keys', 'sandbox', 'hooks', 'watch', 'outbox']) await db.query(`DROP TABLE IF EXISTS crewcheck_partner_gate_${t}`);
await db.query(readFileSync(new URL('../migrations/20261222_022_partner_gate_sandbox.sql', import.meta.url), 'utf8'));

const dir = mkdtempSync(path.join(tmpdir(), 'partner-gate-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=hooks.partner.test', '-addext', 'subjectAltName=DNS:hooks.partner.test',
  '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
const cert = readFileSync(`${dir}/cert.pem`), received = [];
let answer = 200;
const receiver = https.createServer({ key: readFileSync(`${dir}/key.pem`), cert }, (req, res) => {
  let raw = ''; req.on('data', x => { raw += x; });
  req.on('end', () => { received.push({ headers: req.headers, raw }); res.writeHead(answer, answer === 302 ? { location: 'https://127.0.0.1/' } : {}); res.end('ok'); });
});
await new Promise(r => receiver.listen(0, '127.0.0.1', r));

let clock = Date.parse('2030-01-01T12:00:00Z');
const toLoopback = (host, options, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]);
const port = receiver.address().port;
const service = createPartnerGateSandbox({ enabled: true, pool: async () => db, encryptionKey: 'synthetic-test-key-at-least-32-characters', now: () => clock,
  send: createWebhookSender({ lookup: toLoopback, isAllowed: () => true, ca: cert, port }) });
const app = http.createServer(async (req, res) => { if (!await service.handle(req, res, new URL(req.url, 'http://x'))) { res.writeHead(404); res.end('{}'); } });
await new Promise(r => app.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.address().port}/api/v1`;
const call = async (token, method, route, body) => {
  const r = await fetch(base + route, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
// Requests also start the loop in the background; wait for it, then run one full pass.
const run = async () => { for (;;) { const r = await service.runOnce(); if (r.skipped !== 'busy') return r; await new Promise(x => setTimeout(x, 10)); } };
const flight = { flight: 'ZZ1001', origin: 'GRU', destination: 'BSB', scheduledDepartureUtc: '2030-01-01T15:00:00Z' };

try {
  const a = await createPartnerKey(db, 'Partner A', clock), b = await createPartnerKey(db, 'Partner B', clock);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM crewcheck_partner_gate_keys'))[0]).includes(a.token), 'key stored only as hash');

  // Access
  assert.equal((await call('', 'GET', '/watches')).status, 401);
  assert.equal((await call(a.token.replace('ck_test_', 'ck_live_'), 'GET', '/watches')).status, 401);
  assert.equal((await call(a.token, 'POST', '/watches', { ...flight, flight: 'LA3377' })).body.code, 'SANDBOX_FLIGHT_REQUIRED');
  assert.equal((await call(a.token, 'POST', '/watches', { ...flight, scheduledDepartureUtc: '2030-02-31T15:00:00Z' })).body.code, 'INVALID_DEPARTURE');
  assert.equal((await call(a.token, 'POST', '/watches', { ...flight, scheduledDepartureUtc: '2030-01-01T15:00:00-03:00' })).body.code, 'INVALID_DEPARTURE');
  const malformed = await fetch(`${base}/watches`, { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: '{' });
  assert.equal(malformed.status, 400);

  // SSRF
  for (const url of ['http://hooks.partner.test/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://2130706433/x', 'https://localhost/x', 'https://a.internal/x', 'https://u:p@a.test/x', 'https://a.test:8443/x']) {
    assert.equal(normalizeWebhookUrl(url), '', url);
    assert.equal((await call(a.token, 'POST', '/webhooks', { url })).status, 400);
  }
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '100.64.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', 'fd00::1', 'fe80::1', '2002:7f00:1::']) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
  const blocked = await createWebhookSender({ lookup: toLoopback, ca: cert, port })({ url: 'https://hooks.partner.test/x', headers: {}, raw: '{}' });
  assert.equal(blocked.error, 'BLOCKED_ADDRESS'); assert.equal(received.length, 0, 'public name pointing to a private address is never contacted');

  // Test event and signature, verified independently of the server helper
  const hook = (await call(a.token, 'POST', '/webhooks', { url: 'https://hooks.partner.test/crewcheck' })).body;
  assert.match(hook.signingSecret, /^whsec_/);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM crewcheck_partner_gate_hooks'))[0]).includes(hook.signingSecret));
  assert.equal((await call(a.token, 'POST', '/webhooks', { url: 'https://hooks.partner.test/crewcheck' })).status, 409);
  assert.equal((await call(a.token, 'POST', `/webhooks/${hook.webhook.id}/test`)).status, 202); await run();
  assert.equal(received.length, 1);
  const valid = m => m.headers['x-crewcheck-signature'] === 'v1=' + crypto.createHmac('sha256', hook.signingSecret).update(m.headers['x-crewcheck-timestamp'] + '.' + m.raw).digest('hex');
  assert.ok(valid(received[0])); assert.ok(!valid({ ...received[0], raw: received[0].raw + ' ' }));

  // Assigned -> unchanged -> changed
  const watch = (await call(a.token, 'POST', '/watches', flight)).body.watch; await run();
  assert.equal(received.length, 1, 'no gate, no event');
  const setGate = async gate => { clock += 1000; assert.equal((await call(a.token, 'POST', '/sandbox/gates', { ...flight, gate })).status, 202); await run(); };
  await setGate('12');
  let event = JSON.parse(received.at(-1).raw);
  assert.equal(received.length, 2); assert.ok(valid(received.at(-1)));
  assert.deepEqual([event.type, event.sandbox, event.data.gate, event.data.previousGate, event.data.reason, event.data.watchId], ['flight.gate.updated', true, '12', null, 'assigned', watch.id]);
  await setGate('12'); assert.equal(received.length, 2, 'same gate is not repeated');
  await setGate('14'); event = JSON.parse(received.at(-1).raw);
  assert.deepEqual([received.length, event.data.previousGate, event.data.gate, event.data.reason], [3, '12', '14', 'changed']);
  assert.equal((await call(a.token, 'POST', '/watches', flight)).body.watch.id, watch.id); await run();
  assert.equal(received.length, 3, 'repeating a watch does not repeat the event');

  // GET, freshness and partner isolation
  assert.equal((await call(a.token, 'GET', '/flights/ZZ1001/gate')).body.gate, '14');
  clock += 16 * 60_000;
  assert.equal((await call(a.token, 'GET', '/flights/ZZ1001/gate')).body.gate, null, 'older than 15 min is not reported as current');
  assert.equal((await call(b.token, 'GET', '/flights/ZZ1001/gate')).body.code, 'OCCURRENCE_UNAVAILABLE');
  assert.equal((await call(b.token, 'DELETE', `/watches/${watch.id}`)).status, 404);
  assert.equal((await call(b.token, 'DELETE', `/webhooks/${hook.webhook.id}`)).status, 404);
  assert.equal((await call(b.token, 'POST', `/webhooks/${hook.webhook.id}/test`)).status, 404);
  assert.deepEqual((await call(b.token, 'GET', '/webhook-deliveries')).body.deliveries, []);

  // Failure, retry with the same event id, and no stale announcement
  answer = 500; await setGate('20'); const firstId = JSON.parse(received.at(-1).raw).id;
  let n = received.length; await run(); assert.equal(received.length, n, 'waits before retrying');
  answer = 200; clock += 31_000; await run();
  assert.equal(received.length, n + 1); assert.equal(JSON.parse(received.at(-1).raw).id, firstId);
  answer = 500; await setGate('21'); answer = 200; await setGate('22'); n = received.length;
  clock += 3_600_000; await run(); assert.equal(received.length, n, 'replaced gate 21 is never sent late');
  assert.equal(JSON.parse(received.at(-1).raw).data.gate, '22');
  answer = 302; await setGate('23'); n = received.length;
  assert.equal((await call(a.token, 'GET', '/webhook-deliveries')).body.deliveries[0].error, 'REDIRECT_REJECTED');
  answer = 500; for (let i = 0; i < 8; i++) { clock += 31 * 60_000; if (i > 1) await db.query('UPDATE crewcheck_partner_gate_watch SET active=1,expires_at=?', ['2031-01-01 00:00:00']); else await db.query('UPDATE crewcheck_partner_gate_watch SET expires_at=?', ['2031-01-01 00:00:00']); await run(); }
  const last = (await call(a.token, 'GET', '/webhook-deliveries')).body.deliveries[0];
  assert.deepEqual([last.state, last.attempts], ['failed', 6], 'gives up after 6 attempts');
  answer = 200;

  // Concurrent workers send once
  clock += 1000; await db.query("UPDATE crewcheck_partner_gate_sandbox SET gate='30',observed_at=?", [new Date(clock).toISOString().slice(0, 23).replace('T', ' ')]);
  n = received.length; await Promise.all(Array.from({ length: 5 }, () => service.runOnce())); await run();
  assert.equal(received.length, n + 1);

  // Revoked key: no access and nothing pending goes out
  answer = 500; await setGate('31'); answer = 200; n = received.length;
  await db.query('UPDATE crewcheck_partner_gate_keys SET active=0 WHERE id=?', [a.id]); clock += 60_000; await run();
  assert.equal(received.length, n); assert.equal((await call(a.token, 'GET', '/watches')).status, 401);

  // Rate limit
  let status; for (let i = 0; i < 61; i++) status = (await call(b.token, 'GET', '/watches')).status;
  assert.equal(status, 429); clock += 61_000; assert.equal((await call(b.token, 'GET', '/watches')).status, 200);

  // Off by default
  assert.deepEqual(await createPartnerGateSandbox({ pool: () => assert.fail('no database access while off') }).runOnce(), { skipped: 'disabled' });
  console.log('PASS partner gate sandbox: access, isolation, SSRF, signature, assigned/changed, retry, supersede, concurrency, revocation, rate limit');
} finally {
  app.closeAllConnections(); receiver.closeAllConnections(); app.close(); receiver.close(); await db.end(); rmSync(dir, { recursive: true, force: true });
}
