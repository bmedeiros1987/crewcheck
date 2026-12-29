import assert from 'node:assert/strict';
import { authFixture, flushAuth, syntheticUser } from './auth-contract-fixture.mjs';

// Exercise the actual Protected/auth/demo functions, with deferred synthetic I/O.
for (const phase of ['headers', 'body']) {
  const f = authFixture(); f.seed(); f.mount();
  f.requests[0].respond(200, { ok: true, user: syntheticUser }); await flushAuth();
  // The first verified owner can restart startup; finish the current request.
  while (f.requests.at(-1).url === '/api/auth/me') {
    f.requests.at(-1).respond(200, { ok: true, user: syntheticUser }); await flushAuth();
  }
  const profile = f.requests.at(-1);
  assert.equal(profile.url, '/api/partner/demo-profile');
  let releaseBody;
  if (phase === 'body') {
    profile.respond(200, new Promise(resolve => { releaseBody = resolve; }));
    await flushAuth();
  }
  assert(!f.states.includes(true), 'startup must await the optional profile within its budget');
  await f.advance(5_000);
  assert(f.states.includes(true), `stalled profile ${phase} must release startup within 5s`);
  assert(f.data.get('crewcheck_auth_token'), 'optional timeout must preserve authentication');
  // A response arriving after the deadline cannot activate demo mode later.
  const payload = { partner: true, demoRosterEnabled: true, partnerName: 'SYNTHETIC' };
  if (releaseBody) releaseBody(payload); else profile.respond(200, payload);
  await flushAuth();
  assert.equal(f.data.get('crewcheck_demo_mode_seen'), undefined);
  assert.equal(f.sessionData.get('crewcheck_demo_active'), undefined);
  f.unmount();
}
console.log('PASS startup profile deadline: deferred headers/body and fenced late responses');

// An identified owner's choice is exactly the fail-closed demo suppression in
// prepared Home. A real, automatic, cleared or corrupt owned marker must not
// start a redundant demo request or be promoted into a real roster here.
for (const value of ['{"owner":"auth-contract","selection":"explicit"}', '{"owner":"auth-contract","selection":"automatic"}', '{"owner":"auth-contract","cleared":true}', 'corrupt']) {
  const f = authFixture(); f.seed();
  f.data.set('crewcheck_roster_choice_v1_auth-contract', value);
  f.mount(); assert.equal(f.requests.length, 1);
  assert(!f.states.includes(true), 'must wait for the original getMe gate');
  f.requests[0].respond(200, { ok:true, user:syntheticUser }); await flushAuth();
  assert.equal(f.requests.length, 1, 'owned choice means demo profile cannot affect roster');
  assert(f.states.includes(true), 'skip only the optional bootstrap once getMe releases');
  assert.equal(f.data.get('crewcheck_roster_choice_v1_auth-contract'), value, 'do not parse, rewrite or promote cache');
  assert.equal(f.sessionData.get('crewcheck_demo_active'), undefined);
  f.unmount();
}
// A different account's choice never suppresses this account's partner bootstrap.
{
  const f=authFixture(); f.seed(); f.data.set('crewcheck_roster_choice_v1_other', '{}'); f.mount();
  f.requests[0].respond(200,{ok:true,user:syntheticUser}); await flushAuth();
  assert.equal(f.requests.length,2); assert(!f.states.includes(true));
  f.requests[1].respond(200,{ok:true,partner:false}); await flushAuth();
  assert(f.states.includes(true)); f.unmount();
}
console.log('PASS owned choice fast path: original getMe gate; no redundant demo lookup or cross-account cache');
