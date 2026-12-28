import assert from 'node:assert/strict';
import { authFixture, flushAuth } from './auth-contract-fixture.mjs';
import { loadClientModules } from './lib/ts-module-harness.mjs';

// 1. A roster window with years of days cannot build one Intl formatter per inferred stay.
const RealFormat = Intl.DateTimeFormat;
let built = 0;
Intl.DateTimeFormat = new Proxy(RealFormat, {
  construct(target, args) { built += 1; return new target(...args); },
  apply(target, self, args) { built += 1; return target(...args); },
});
const realLocaleDate = Date.prototype.toLocaleDateString;
Date.prototype.toLocaleDateString = function (...args) { built += 1; return realLocaleDate.apply(this, args); };
try {
  const { completeContinuityDays } = loadClientModules({ files: ['client/src/lib/rosterContinuity.ts'] }).load('rosterContinuity');
  const pad = value => String(value).padStart(2, '0');
  const days = [];
  for (let index = 0; index < 720; index += 2) {
    const date = new Date(Date.UTC(2030, 0, 1 + index)), away = index % 4 === 0;
    days.push({ date: `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`, dayOfWeek: 'SYN', type: 'VOO', pairingCode: 'SYN', dutyReport: '08:00', dutyDebrief: '12:00', isNextDay: false, hotel: null, base: 'BSB', dutyHours: 4, flyingHours: 2,
      legs: [{ flightNumber: 'QA0001', origin: away ? 'BSB' : 'REC', destination: away ? 'REC' : 'BSB', departureTime: '09:00', arrivalTime: '11:00', workType: 'OP' }] });
  }
  built = 0;
  const completed = completeContinuityDays(days, { crewName: 'SYNTHETIC', crewId: '1', base: 'BSB', rank: 'CMS', month: 1, year: 2030, days, rawText: '' });
  const inferred = completed.filter(day => day.continuityInferred);
  assert(inferred.length > 300, `synthetic window must infer stays, got ${inferred.length}`);
  // BSB and REC, whose clock this roster does not declare: one formatter per zone, never one per stay.
  assert(built <= 2, `inferred stays share the formatters, built ${built}`);
  for (const day of inferred) assert.equal(day.dayOfWeek, realLocaleDate.call(new Date(Date.UTC(day.year, day.month - 1, day.dayNumber)), 'pt-BR', { weekday: 'short', timeZone: 'UTC' }), 'same weekday label as before');

  // 2. The time zone list is rendered on every keystroke: only the first pass may build formatters.
  const zones = await import('../shared/timezone-choice.mjs');
  const instant = '2030-01-15T12:00:00Z', labels = () => zones.timeZoneChoices().map(zone => zones.validTimeZone(zone) && zones.timeZoneOffsetLabel(zone, instant));
  const first = labels();
  assert(first.length > 100 && first.every(Boolean));
  built = 0;
  assert.deepEqual(labels(), first);
  assert.equal(built, 0, 'second pass reuses the formatters');
  assert.equal(zones.validTimeZone('Not/AZone'), false);
  assert.equal(zones.timeZoneOffsetLabel('America/New_York', '2030-07-15T12:00:00Z'), 'UTC-04:00', 'a shared formatter still follows daylight saving time');
  assert.equal(zones.timeZoneOffsetLabel('America/New_York', instant), 'UTC-05:00');
} finally { Intl.DateTimeFormat = RealFormat; Date.prototype.toLocaleDateString = realLocaleDate; }

// 3. A read that never answers ends as "server unavailable" and keeps the session.
{
  const f = authFixture(); f.seed();
  let outcome; f.auth.authFetch('/api/rosters').then(() => { outcome = 'ok'; }, error => { outcome = error; });
  await f.advance(59_999); assert.equal(outcome, undefined, 'a cold server still has a minute');
  await f.advance(60_000); await flushAuth();
  assert.equal(outcome?.reason, 'backend_unavailable'); assert.equal(f.data.get('crewcheck_auth_token'), 'expired-synthetic-token');
}
// 4. A write is never given up on: that would not say whether it was saved.
{
  const f = authFixture(); f.seed(); void f.auth.authFetch('/api/rosters', { method: 'POST', body: '{}' }).catch(() => {});
  assert.equal(f.requests[0].options.signal, undefined); assert.equal(f.timers.size, 0);
}
// 5. An answer cut in half is a failure, not an empty success that would erase the saved profile.
for (const name of ['AbortError', 'TypeError']) {
  const f = authFixture(); f.seed(); const before = f.data.get('crewcheck_auth_user');
  const pending = f.auth.getMe().then(() => null, error => error);
  f.requests[0].resolve({ ok: true, status: 200, json: async () => { throw Object.assign(new Error('cut'), { name }); } });
  assert.equal((await pending)?.reason, 'backend_unavailable'); assert.equal(f.data.get('crewcheck_auth_user'), before);
}
console.log('PASS app responsiveness: shared formatters, bounded reads, unbounded writes, cut answers fail.');
