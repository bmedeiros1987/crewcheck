// The deletion guard over real HTTP, with synthetic sessions: bearer first, then the shared cookie.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { ACCOUNT_DELETION_PATH, EXPECTED_ACCOUNT_HEADER, EXPECTED_GENERATION_HEADER, createAccountDeletionOwnerGuard } from '../server/account-deletion-owner.mjs';

const A = 'synthetic-a@example.invalid', B = 'synthetic-b@example.invalid';
const accounts = { A, B };
const session = (req) => accounts[/^Bearer (\w)$/.exec(req.headers.authorization || '')?.[1]] || accounts[/qa=(\w)/.exec(req.headers.cookie || '')?.[1]];
let broken = false;
let generationA='GEN-A';
const guard = createAccountDeletionOwnerGuard({ identityProvider: async (req) => {
  if (broken) throw new Error('synthetic outage');
  const ownerId = session(req);
  return ownerId ? { authenticated: true, role: 'owner', ownerId, publicId: ownerId===A?generationA:'GEN-B' } : { authenticated: false };
} });
const deleted = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (await guard(req, res, url)) return;
  let body = ''; for await (const part of req) body += part;
  const owner = session(req);
  if (url.pathname === ACCOUNT_DELETION_PATH && owner) { assert.equal(JSON.parse(body).confirmation, 'EXCLUIR', 'the guard leaves the body unread'); deleted.push(owner); }
  res.writeHead(owner ? 200 : 401).end('{}');
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const call = async (headers, expected, path = ACCOUNT_DELETION_PATH, generation = 'GEN-A') => {
  deleted.length = 0;
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST', body: JSON.stringify({ confirmation: 'EXCLUIR' }), headers: { ...headers, [EXPECTED_GENERATION_HEADER]: generation, ...(expected === undefined ? {} : { [EXPECTED_ACCOUNT_HEADER]: expected }) } });
  return [response.status, (await response.json()).code, [...deleted]];
};
const cookie = (owner) => ({ cookie: `qa=${owner}` }), bearer = (owner) => ({ authorization: `Bearer ${owner}` });
const named = encodeURIComponent;
try {
  assert.deepEqual(await call(cookie('A'), named(A)), [200, undefined, [A]], 'cookie only, same account');
  assert.deepEqual(await call(cookie('A'), named(` ${A.toUpperCase()} `)), [200, undefined, [A]], 'case and spaces do not matter');
  assert.deepEqual(await call(cookie('B'), named(A)), [409, 'ACCOUNT_OWNER_MISMATCH', []], 'the cookie became B after the app confirmed A');
  assert.deepEqual(await call({ ...bearer('B'), ...cookie('A') }, named(A)), [409, 'ACCOUNT_OWNER_MISMATCH', []], 'the bearer became B');
  assert.deepEqual(await call({ ...bearer('A'), ...cookie('B') }, named(A)), [200, undefined, [A]], 'judged by the session the deletion itself uses');
  for (const missing of [undefined, '', '%20', '%E0%A4%A', 'x'.repeat(1025)]) assert.deepEqual(await call(bearer('A'), missing), [409, 'ACCOUNT_OWNER_UNCONFIRMED', []], `no usable name: ${String(missing).slice(0, 12)}`);
  assert.deepEqual(await call({}, named(A)), [401, undefined, []], 'without a session the route answers by itself');
  assert.deepEqual(await call(cookie('B'), undefined, '/api/platform/other'), [200, undefined, []], 'other routes are untouched');
  generationA='GEN-A2';
  assert.deepEqual(await call(cookie('A'), named(A)), [409, 'ACCOUNT_OWNER_MISMATCH', []], 'same email new cookie generation cannot confirm old deletion');
  assert.deepEqual(await call(cookie('A'), named(A), ACCOUNT_DELETION_PATH, ''), [409, 'ACCOUNT_OWNER_UNCONFIRMED', []]);
  assert.deepEqual(await call(cookie('A'), named(A), ACCOUNT_DELETION_PATH, generationA), [200, undefined, [A]], 'fresh confirmation works');
  broken = true;
  assert.deepEqual(await call(cookie('A'), named(A)), [503, 'ACCOUNT_OWNER_UNAVAILABLE', []], 'an unanswered identity deletes nothing');
  console.log('PASS account deletion guard: the account named by the app must be the session in the same request');
} finally { server.close(); }
