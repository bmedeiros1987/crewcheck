import assert from 'node:assert/strict';
import { authFixture, flushAuth, syntheticUser } from './auth-contract-fixture.mjs';

const email = syntheticUser.email;
const password = 'synthetic-password';
const response = { ok: true, token: 'synthetic-current', user: syntheticUser };
const operations = {
  login: auth => auth.login(email.toUpperCase(), password),
  register: auth => auth.register({ email, password, confirmPassword: password, rank: 'Copiloto' }),
  verify: auth => auth.verifyEmail(email, '123456'),
};

function assertDemoEnded(f) {
  assert.equal(f.sessionData.has('crewcheck_demo_active'), false);
  for (const key of ['crewcheck_demo_mode_seen', 'crewcheck_partner_demo_account', 'crewcheck_partner_name']) {
    assert.equal(f.data.has(key), false, key);
  }
}

for (const begin of Object.values(operations)) {
  const f = authFixture();
  assert.equal(f.auth.startAnonymousDemo(), true);
  const pending = begin(f.auth);
  f.requests[0].respond(200, response);
  await pending;
  assertDemoEnded(f);
  assert.equal(f.auth.startAnonymousDemo(), false, 'a real login cannot turn into a demo');
  assert.equal(f.auth.getToken(), response.token);
  assert.equal(f.auth.getStoredUser().id, syntheticUser.id);

  for (const invalid of [null, {}, { ok: true }, { ...response, token: ' ' }, { ...response, user: { email: 'other@example.invalid' } }]) {
    const bad = authFixture();
    const request = begin(bad.auth);
    bad.requests[0].respond(200, invalid);
    await assert.rejects(request, e => e.code === 'INVALID_SESSION_RESPONSE');
    assert.equal(bad.auth.getToken(), null);
    assert.equal(bad.auth.getStoredUser(), null);
  }

  for (const action of ['logout', 'demo', 'switch']) {
    const late = authFixture();
    const request = begin(late.auth);
    if (action === 'logout') await late.auth.logout();
    if (action === 'demo') late.auth.startAnonymousDemo();
    if (action === 'switch') late.seed('new-session', { id: 'B', email: 'b@example.invalid' });
    late.requests[0].respond(200, response);
    await assert.rejects(request, e => e.code === 'STALE_SESSION');
    assert.equal(late.auth.getToken(), action === 'switch' ? 'new-session' : null);
    assert.equal(late.sessionData.has('crewcheck_demo_active'), action === 'demo');
  }
}

{
  const f = authFixture();
  const stale = operations.login(f.auth);
  const current = operations.register(f.auth);
  f.requests[0].respond(200, response);
  await assert.rejects(stale, e => e.code === 'STALE_SESSION');
  f.requests[1].respond(200, { ok: true, verificationRequired: true });
  assert.equal((await current).verificationRequired, true);
  assert.equal(f.auth.isAuthenticated(), false);
}

// An empty 2xx response must not erase the previous profile or activate a partner demo.
for (const invalid of [null, {}, { ok: true, user: {} }, { ok: true, authenticated: false, user: syntheticUser }]) {
  const f = authFixture();
  f.seed('existing-token');
  const pending = f.auth.getMe();
  f.requests[0].respond(200, invalid);
  await assert.rejects(pending, e => e.code === 'INVALID_SESSION_RESPONSE');
  assert.equal(f.auth.getToken(), 'existing-token');
  assert.equal(f.auth.getStoredUser().id, syntheticUser.id);
  assert.equal(f.auth.captureConfirmedGetMe(), null);
}

// The old first-login marker must not suppress a fresh partner authorization.
{
  const f = authFixture();
  const choiceKey = 'crewcheck_roster_choice_v1_' + syntheticUser.id;
  const choice = JSON.stringify({ owner: syntheticUser.id, selection: 'explicit', roster: { crewId: 'SYNTHETIC' } });
  for (const token of ['first', 'returning', 'owner', 'disabled']) {
    if (token === 'returning') f.data.set('crewcheck_partner_demo_loaded:' + syntheticUser.id, '1');
    if (token === 'owner') f.data.set(choiceKey, choice);
    const pending = operations.login(f.auth);
    f.requests.at(-1).respond(200, { ...response, token });
    await pending;
    f.mount();
    f.requests.at(-1).respond(200, { ok: true, authenticated: true, user: syntheticUser });
    await flushAuth();
    const profile = f.requests.at(-1);
    assert.equal(profile.url, '/api/partner/demo-profile');
    assert.equal(profile.options.headers.authorization, 'Bearer ' + token);
    profile.respond(200, { ok: true, partner: true, demoRosterEnabled: token !== 'disabled' });
    await flushAuth();
    if (token === 'disabled') assertDemoEnded(f);
    else {
      assert.equal(f.sessionData.get('crewcheck_demo_active'), '1');
      assert.equal(f.data.get('crewcheck_partner_demo_account'), syntheticUser.id);
    }
    if (token === 'owner') assert.equal(f.data.get(choiceKey), choice);
    f.unmount();
    await f.auth.logout();
    f.requests.at(-1).respond(200, { ok: true });
    assertDemoEnded(f);
  }
}

// Exercise the actual Protected route after a partner or guest leaves the demo.
for (const action of ['logout', 'expireSession']) {
  const f = authFixture();
  f.auth.startAnonymousDemo();
  f.seed();
  f.data.set('crewcheck_partner_demo_account', syntheticUser.id);
  f.data.set('crewcheck_partner_name', 'Synthetic Partner');
  f.data.set('crewcheck_roster_choice_v1_auth-contract', 'synthetic-choice');
  await f.auth[action]();
  assertDemoEnded(f);
  f.mount();
  assert.deepEqual(f.routes, ['/login']);
  assert.equal(f.states.includes(true), false);
  f.unmount();
  if (action === 'expireSession') {
    assert.equal(f.auth.getStoredUser().id, syntheticUser.id, 'same-account recovery is preserved');
    assert.equal(f.auth.startAnonymousDemo(), true);
    assert.equal(f.auth.getStoredUser(), null, 'anonymous demo cannot inherit the expired profile');
  }
  assert.equal(f.data.get('crewcheck_roster_choice_v1_auth-contract'), 'synthetic-choice');
}

{
  const f = authFixture();
  f.auth.startAnonymousDemo();
  f.seed('other-tab-token');
  f.window.dispatchEvent({ type: 'storage', key: 'crewcheck_auth_token' });
  assert.equal(f.sessionData.has('crewcheck_demo_active'), false);
}

console.log('PASS auth entry: complete current sessions only, guest/partner demo isolation, logout, expiry and stale responses');
