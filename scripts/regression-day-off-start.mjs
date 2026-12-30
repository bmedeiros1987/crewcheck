// A day off starts after the regular rest (ACT 3.4.4, § 1). Synthetic data only; clocks come from the roster, never filled in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'day-off-start-'));
const outfile = path.join(dir, 'engine.mjs');
await build({ entryPoints: ['client/src/lib/complianceEngine.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' });
const { analyzeCompliance } = await import(outfile);

const YEAR = 2032, MONTH = 3, pad = value => String(value).padStart(2, '0');
const base = day => ({ date: `${pad(day)}/03/${YEAR}`, dayNumber: day, month: MONTH, year: YEAR, dayOfWeek: '', base: 'GRU', legs: [], dutyReport: null, dutyDebrief: null, dutyHours: null, flyingHours: null, rawText: '', pairingCode: '' });
const off = (day, clock = null, code = 'DO') => ({ ...base(day), type: code, pairingCode: code, freeDayStartEvidence: { date: base(day).date, code, clock, clockSource: clock ? 'published' : 'absent',
  utcOffsetMinutes: null, timeZoneSource: 'unknown', tokenExcerpt: `${code} ${clock || ''}`.trim(), origin: 'AIMS published rest tokens', convertedDocument: false } });
const duty = (day, report, debrief, extra = {}) => ({ ...base(day), type: 'CRM', pairingCode: 'CRM', dutyReport: report, dutyDebrief: debrief, dutyReportSource: 'published', dutyDebriefSource: 'published', ...extra });
// Two rest days close the previous month, unless the case is about not having them.
const PREVIOUS = [28, 29].map(day => ({ ...off(day, '00:00'), date: `${day}/02/${YEAR}`, month: 2 }));
const analyze = (plan, rank = 'CC', previous = PREVIOUS) => {
  const result = analyzeCompliance({ crewName: 'SINTETICO', rank, base: 'GRU', month: MONTH, year: YEAR, days: [...previous, ...Array.from({ length: 31 }, (_, index) => plan[index + 1] === null ? [] : plan[index + 1] || off(index + 1)).flat()] });
  return { alerts: result.alerts.filter(alert => alert.code === 'DAY_OFF_START'), row: result.checks.find(check => check.key === 'day-off-start') };
};
// Day 1 opens the month resting, so only the run that starts after the duty is under test.
const after = (last, first) => analyze({ 1: off(1, '00:00'), 9: last, 10: first });

// Exactly 12 h after the duty is regular; one minute earlier is not.
const exact = after(duty(9, '08:00', '16:00'), off(10, '04:00'));
assert.equal(exact.alerts.length, 0);
assert.equal(exact.row.state, 'ok');
const short = after(duty(9, '08:00', '16:00'), off(10, '03:59'));
assert.equal(short.alerts.length, 1);
assert.equal(short.row.state, 'above');
assert.equal(short.alerts[0].title, 'Folga começa antes do fim do repouso');
assert.match(short.alerts[0].description, /10\/03 às 03:59, 0h01 antes do fim do repouso de 12h, em 10\/03 às 04:00/);
assert.match(short.alerts[0].legalReference, /3\.4\.4/);

// The rest grows with the duty: 13 h of duty ask for 16 h.
assert.equal(after(duty(9, '06:00', '19:00'), off(10, '11:00')).alerts.length, 0);
assert.match(after(duty(9, '06:00', '19:00'), off(10, '07:00')).alerts[0].description, /4h antes do fim do repouso de 16h/);

// A duty that crosses midnight and ends inside the day off.
const inside = after(duty(9, '16:00', '01:30', { isNextDay: true }), off(10, '00:00'));
assert.equal(inside.alerts.length, 1);
assert.equal(inside.alerts[0].title, 'Jornada termina dentro da folga');
assert.match(inside.alerts[0].description, /até 10\/03 às 01:30: 1h30 dentro da folga/);

// A day off printed inside the duty day itself.
const embedded = clock => analyze({ 1: off(1, '00:00'), 9: duty(9, '02:00', '07:53', { rawText: `CRM 02:00 07:53 DO ${clock} ${clock}` }), 10: off(10, '00:00') });
assert.equal(embedded('19:53').alerts.length, 0, '12 h exactly');
assert.equal(embedded('19:53').row.state, 'ok', 'the next calendar day belongs to the same run');
assert.equal(embedded('18:53').alerts.length, 1);
assert.equal(analyze({ 1: off(1, '00:00'), 9: off(9, '10:00'), 10: off(10, '00:00') }).row.state, 'none', 'days in the middle of a run are not starts');

// A standby that was not called also asks for 12 h, whatever its length.
const standby = { type: 'HSB', pairingCode: 'HSB' };
assert.equal(after(duty(9, '08:00', '20:00', standby), off(10, '08:00')).alerts.length, 0);
assert.match(after(duty(9, '08:00', '20:00', standby), off(10, '07:00')).alerts[0].description, /1h antes do fim do repouso de 12h/);

// What was not printed is never invented: no alert, and never "regular".
for (const [label, last, first] of [
  ['no day-off clock', duty(9, '08:00', '23:00'), off(10)],
  ['whole-day mark', duty(9, '08:00', '18:00'), off(10, '00:00')],
  ['estimated duty end', duty(9, '08:00', '23:00', { dutyDebriefSource: 'estimated' }), off(10, '01:00')],
]) {
  const result = after(last, first);
  assert.equal(result.alerts.length, 0, label);
  assert.equal(result.row.state, 'partial', label);
  assert.match(result.row.note, /1 folga sem horário/, label);
}

// OFF only extends the rest, and pilots follow their own ACT with the same clause.
assert.equal(analyze({ 1: off(1, '00:00'), 9: duty(9, '08:00', '16:00'), 10: off(10, '01:00', 'OFF'), 11: off(11, '00:00') }).alerts.length, 0);
assert.match(analyze({ 1: off(1, '00:00'), 9: duty(9, '08:00', '16:00'), 10: off(10, '01:00') }, 'CP').alerts[0].legalReference, /Pilotos/);
// A standby on the day of the day off starts a new run, even right after a rest day.
const withStandby = clock => analyze({ 1: off(1, '00:00'), 9: off(9, '00:00', 'OFF'), 10: [duty(10, '06:00', '09:00', standby), off(10, clock)], 11: off(11, '00:00') });
assert.equal(withStandby('21:00').alerts.length, 0);
assert.equal(withStandby('21:00').row.state, 'ok');
assert.match(withStandby('10:00').alerts[0].description, /10\/03 às 10:00, 11h antes do fim do repouso de 12h/);

// Without the days before it, a day off is unread even when another one in the month is fine.
const opening = analyze({ 1: off(1, '04:00'), 9: duty(9, '08:00', '16:00'), 10: off(10, '04:00') }, 'CC', []);
assert.equal(opening.alerts.length, 0);
assert.equal(opening.row.state, 'partial');
assert.match(opening.row.note, /1 folga sem horário ou dia anterior/);
const gap = analyze({ 9: null, 10: off(10, '04:00') });
assert.equal(gap.row.state, 'partial', 'the day before was not published');
// A proven early start stays an alert even when another day before it is missing.
assert.equal(analyze({ 8: null, 9: duty(9, '08:00', '16:00'), 10: off(10, '01:00') }).alerts.length, 1);
console.log('PASS day-off start: compared with the end of duty and rest, only from printed clocks');
