import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import vm from 'node:vm';
import * as common from '../server/v139/common.mjs';
import { handleAuthRoute } from '../server/v139/auth.mjs';

// Exercise register and the real profile, digest, JWT and cookie helpers without a pool.
const auth = fs.readFileSync('server/v139/auth.mjs', 'utf8');
const register = vm.runInNewContext(
  auth.slice(auth.indexOf('const LEGACY_COLLATION_REPORT_COLUMNS ='), auth.indexOf('function legacyAuditErrorCode(')) +
  auth.slice(auth.indexOf('const CREW_FUNCTIONS ='), auth.indexOf('async function login(req, res, db)')) + '\nregister',
  { ...common, crypto },
);
const email = 'pilot@example.invalid';
process.env.CREWCHECK_ADMIN_EMAILS = 'admin@example.invalid';
process.env.CREWCHECK_BLOCKED_EMAIL_DOMAINS = 'employer.invalid';
process.env.CREWCHECK_AUTH_SECRET = crypto.randomBytes(32).toString('hex');

async function attempt(scenario, input = email) {
  const password = 'synthetic-test-password';
  const req = Readable.from([JSON.stringify({ email: input, name: 'Synthetic', password, confirmPassword: password, rank: 'Copiloto' })]);
  req.method = 'POST';
  const result = { events: [] };
  const res = {
    setHeader(key) { assert.equal(key, 'Set-Cookie'); result.events.push('cookie'); },
    writeHead(status) { result.status = status; },
    end(body) { result.body = JSON.parse(body); },
  };
  let profile;
  const duplicate = () => Object.assign(new Error('synthetic unique constraint'), { code: 'ER_DUP_ENTRY' });
  const connection = {
    async beginTransaction() { result.events.push('begin'); },
    async query(sql, values) {
      assert.equal(values[0], email);
      if (sql.includes('INSERT INTO crewcheck_platform_profiles')) {
        result.events.push('profile');
        if (scenario === 'profile-race' || (scenario === 'id-retry' && !profile)) {
          profile = {};
          throw duplicate();
        }
        profile = { public_id: values[1], display_name: values[2], plan: values[5] };
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('FROM crewcheck_platform_profiles')) {
        if (sql.includes('FOR UPDATE')) return [scenario === 'profile-race' ? [{ email }] : []];
        return [profile ? [profile] : []];
      }
      if (sql.includes('INSERT INTO crewcheck_platform_accounts')) {
        result.events.push('credential');
        assert.doesNotMatch(sql, /ON DUPLICATE KEY/i);
        if (scenario === 'account-race') throw duplicate();
        assert.equal(values[1], crypto.scryptSync(password, values[2], 64).toString('hex'));
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('INSERT INTO crewcheck_platform_profile_functions')) {
        result.events.push('rank');
        if (scenario === 'rank-failure') throw new Error('synthetic rank failure');
        assert.equal(values[1], 'Copiloto');
        return [{ affectedRows: 1 }];
      }
      assert.fail('Unexpected query or DDL inside the transaction');
    },
    async commit() { result.events.push('commit'); },
    async rollback() { result.events.push('rollback'); },
    release() { result.events.push('release'); },
  };
  const db = {
    async query(sql, values) {
      if (sql.includes('information_schema.tables')) {
        if (scenario === 'lookup-failure') throw new Error('synthetic lookup failure');
        return [scenario.startsWith('legacy-') ? [{ name: 'crewcheck_users' }] : []];
      }
      if (sql.includes('information_schema.columns')) return [[{ name: 'email', charset: 'utf8mb4', collation: 'utf8mb4_unicode_ci' }]];
      if (sql.includes('COUNT(*) AS variantCount FROM crewcheck_users')) {
        assert.match(sql, /LOWER\(TRIM\(email\)\)/);
        assert.equal(values[0], email);
        return [[{ variantCount: { 'legacy-only': 1, 'legacy-ambiguous': 2, 'legacy-new': 0 }[scenario] }]];
      }
      if (sql.includes('CREATE TABLE')) {
        result.events.push('ddl');
        return [{}];
      }
      assert.match(sql, /FROM crewcheck_platform_profiles WHERE email=\?/);
      assert.match(sql, /FROM crewcheck_platform_accounts WHERE email=\?/);
      assert.deepEqual([...values], [email, email]);
      const taken = scenario === 'profile-only' || scenario === 'account-only';
      return [taken ? [{ found: 1 }] : []];
    },
    async getConnection() { return connection; },
  };
  if (scenario === 'rank-failure') await assert.rejects(register(req, res, db), /synthetic rank failure/);
  else if (scenario === 'lookup-failure') await assert.rejects(register(req, res, db), /synthetic lookup failure/);
  else await register(req, res, db);
  return result;
}

const reserved = await attempt('admin', '  ADMIN@example.invalid ');
assert.equal(reserved.status, 409);
assert.match(reserved.body.message, /Esqueci minha senha/);
assert.deepEqual(reserved.events, []);
assert.deepEqual((await attempt('lookup-failure')).events, []);
for (const scenario of ['profile-only', 'account-only', 'legacy-only', 'legacy-ambiguous', 'profile-race', 'account-race']) {
  const result = await attempt(scenario);
  assert.equal(result.status, 409);
  assert.deepEqual(result.body, reserved.body);
  const expected = scenario.endsWith('-race')
    ? ['ddl', 'begin', 'profile', ...(scenario === 'account-race' ? ['credential'] : []), 'rollback', 'release']
    : [];
  assert.deepEqual(result.events, expected);
}
assert.deepEqual((await attempt('rank-failure')).events, ['ddl', 'begin', 'profile', 'credential', 'rank', 'rollback', 'release']);
for (const scenario of ['new', 'legacy-new', 'id-retry']) {
  const result = await attempt(scenario, email.toUpperCase());
  assert.equal(result.status, 200);
  assert.deepEqual(result.events, ['ddl', 'begin', 'profile', ...(scenario === 'id-retry' ? ['profile'] : []), 'credential', 'rank', 'commit', 'release', 'cookie']);
  assert.equal(result.body.user.rank, 'Copiloto');
  assert.equal(result.body.user.plan, 'free');
  assert.equal(common.verifyJwt(result.body.token).email, email);
}
console.log('PASS signup: reserved identities, unique races, atomic rollback, ID retry and post-commit session');

for (const name of ['DATABASE_URL', 'MYSQL_URL', 'CREWCHECK_DATABASE_URL']) delete process.env[name];
const headers = {};
let status;
const handled = await handleAuthRoute({ method: 'POST' }, {
  setHeader(name, value) { headers[name] = value; },
  writeHead(value) { status = value; },
  end(body) { assert.equal(JSON.parse(body).ok, true); },
}, new URL('http://localhost/api/auth/logout'));
assert.equal(handled, true);
assert.equal(status, 200);
assert.match(headers['Set-Cookie'], /^crewcheck_auth_token=;.*Max-Age=0/);
console.log('PASS logout clears the cookie without MySQL');
