// Late login/register/verify-email responses must never restore, replace or
// override a session. Runs the real authClient module; no network, synthetic accounts.
import assert from 'node:assert/strict';
import { authFixture, flushAuth } from './auth-contract-fixture.mjs';

const A = { id: 'acct-a', email: 'a@example.invalid', name: 'A' };
const B = { id: 'acct-b', email: 'b@example.invalid', name: 'B' };
const TOKEN = 'crewcheck_auth_token', USER = 'crewcheck_auth_user';
const settle = promise => promise.then(value => ({ ok: true, value }), error => ({ ok: false, error }));
const requests = (fixture, url) => fixture.requests.filter(request => request.url === url);
const storedUser = fixture => JSON.parse(fixture.data.get(USER) ?? 'null')?.id;
const session = (token, user) => ({ ok: true, token, user });
const failures = [];
let total = 0;
async function scenario(name, run) {
  total += 1;
  try { await run(authFixture()); } catch (error) { failures.push(`${name}: ${error.message}`); }
}
function assertStale(result) {
  assert.equal(result.ok, false, 'a resposta tardia deveria ser recusada');
  assert.equal(result.error.code, 'STALE_SESSION');
}

const issuers = {
  login: ['/api/auth/login', f => f.auth.login(A.email, 'x')],
  register: ['/api/auth/register', f => f.auth.register({ email: A.email, password: 'x', confirmPassword: 'x' })],
  verifyEmail: ['/api/auth/verify-email', f => f.auth.verifyEmail(A.email, '123456')],
};
for (const [name, [url, start]] of Object.entries(issuers)) {
  await scenario(`${name}: aceito quando nada mudou`, async f => {
    const pending = settle(start(f));
    requests(f, url)[0].respond(200, session('tok-A', A));
    assert.equal((await pending).ok, true);
    assert.equal(f.data.get(TOKEN), 'tok-A');
    assert.equal(storedUser(f), A.id);
  });
  await scenario(`${name}: resposta depois do logout não restaura a sessão`, async f => {
    const pending = settle(start(f));
    await f.auth.logout();
    requests(f, url)[0].respond(200, session('tok-A', A));
    assertStale(await pending);
    assert.equal(f.data.get(TOKEN), undefined);
    assert.equal(f.data.get(USER), undefined);
  });
  await scenario(`${name}: resposta tardia não substitui a sessão gravada por outra aba`, async f => {
    const pending = settle(start(f));
    f.data.set(TOKEN, 'tok-B'); f.data.set(USER, JSON.stringify(B));
    f.window.dispatchEvent({ type: 'storage', key: TOKEN });
    requests(f, url)[0].respond(200, session('tok-A', A));
    assertStale(await pending);
    assert.equal(f.data.get(TOKEN), 'tok-B');
    assert.equal(storedUser(f), B.id);
  });
}

await scenario('login lento de A não substitui o login mais novo de B', async f => {
  const slow = settle(f.auth.login(A.email, 'x')), fresh = settle(f.auth.login(B.email, 'y'));
  const [first, second] = requests(f, '/api/auth/login');
  second.respond(200, session('tok-B', B));
  assert.equal((await fresh).ok, true);
  let events = 0;
  for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-changed']) f.window.addEventListener(name, () => { events += 1; });
  first.respond(200, session('tok-A', A));
  assertStale(await slow);
  assert.equal(f.data.get(TOKEN), 'tok-B');
  assert.equal(events, 0, 'a resposta recusada não pode anunciar troca de conta');
});
await scenario('falha do login mais novo não deixa o antigo entrar', async f => {
  const slow = settle(f.auth.login(A.email, 'x')), fresh = settle(f.auth.login(B.email, 'errada'));
  const [first, second] = requests(f, '/api/auth/login');
  second.respond(401, { ok: false, code: 'INVALID_CREDENTIALS' });
  assert.equal((await fresh).error.reason, 'invalid_credentials');
  first.respond(200, session('tok-A', A));
  assertStale(await slow);
  assert.equal(f.data.get(TOKEN), undefined);
});
await scenario('toque duplo: a tentativa mais nova prevalece', async f => {
  const slow = settle(f.auth.login(A.email, 'x')), fresh = settle(f.auth.login(A.email, 'x'));
  const [first, second] = requests(f, '/api/auth/login');
  second.respond(200, session('tok-A2', A));
  assert.equal((await fresh).ok, true);
  first.respond(200, session('tok-A1', A));
  assertStale(await slow);
  assert.equal(f.data.get(TOKEN), 'tok-A2');
});
await scenario('cadastro que exige verificação continua sem criar sessão', async f => {
  const pending = settle(issuers.register[1](f));
  requests(f, '/api/auth/register')[0].respond(200, { ok: true, verificationRequired: true });
  assert.equal((await pending).value.verificationRequired, true);
  assert.equal(f.data.get(TOKEN), undefined);
});
await scenario('nova tentativa depois de uma recusa funciona', async f => {
  const stale = settle(f.auth.login(A.email, 'x'));
  await f.auth.logout();
  const retry = settle(f.auth.login(A.email, 'x'));
  const [first, second] = requests(f, '/api/auth/login');
  first.respond(200, session('tok-A1', A));
  assertStale(await stale);
  second.respond(200, session('tok-A2', A));
  assert.equal((await retry).ok, true);
  assert.equal(f.data.get(TOKEN), 'tok-A2');
});
await flushAuth();
if (failures.length) {
  console.error(`[auth-late-session-fence] ${failures.length}/${total} falharam:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`[auth-late-session-fence] ${total}/${total} OK`);
