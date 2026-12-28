// Every checked rule has one row, and a row is only "regular" when all it depends on was read. Synthetic data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checks-'));
const outfile = path.join(dir, 'engine.mjs');
await build({ entryPoints: ['client/src/lib/complianceEngine.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' });
const { analyzeCompliance } = await import(outfile);

const YEAR = 2032, MONTH = 3, pad = value => String(value).padStart(2, '0');
const base = day => ({ date: `${pad(day)}/03/${YEAR}`, dayNumber: day, month: MONTH, year: YEAR, dayOfWeek: '', base: 'GRU', legs: [], dutyReport: null, dutyDebrief: null, dutyHours: null, flyingHours: null, rawText: '', pairingCode: '' });
const off = day => ({ ...base(day), type: 'DO', pairingCode: 'DO' });
const duty = (day, report, debrief, type = 'CRM', source = 'published') => ({ ...base(day), type, pairingCode: type, dutyReport: report, dutyDebrief: debrief, dutyReportSource: source, dutyDebriefSource: source });
const roster = (plan, length = 31) => ({ crewName: 'SINTETICO', rank: 'CC', base: 'GRU', month: MONTH, year: YEAR, days: Array.from({ length }, (_, index) => plan[index + 1] || off(index + 1)) });
const days = (list, make) => Object.fromEntries(list.map(day => [day, make(day)]));
const analyze = (plan, length) => { const result = analyzeCompliance(roster(plan, length)); return { ...result, row: key => result.checks.find(check => check.key === key) }; };

const calm = analyze(days([2, 3, 4, 5], day => duty(day, '08:00', '16:00')));
assert.equal(new Set(calm.checks.map(check => check.key)).size, calm.checks.length, 'one row per rule');
assert.ok(calm.checks.every(check => check.title && check.limit && check.rule), 'every row states the limit and its source');
for (const key of ['week', 'month', 'rest', 'rest-act', 'nights-streak', 'nights-168', 'days-off', 'weekend', 'single-off', 'days-in-a-row', 'standby-count']) assert.equal(calm.row(key).state, 'ok', key);
assert.equal(calm.row('week').value, '32h');
assert.equal(calm.row('days-off').value, '27');
for (const key of ['duty', 'standby-hours', 'reserve-hours', 'rest-availability', 'ground']) assert.equal(calm.row(key).state, 'none', `${key}: nothing to check is not "regular"`);
assert.equal(calm.row('flight365').state, 'partial', 'one month never proves a year');
assert.match(calm.row('flight365').note, /de 365 dias/);
assert.equal(calm.row('flight28').state, 'partial', 'the previous month is missing');

// Same limits as the alerts, up to the minute.
const elevens = days([2, 3, 4, 5], day => duty(day, '08:00', '19:00'));
assert.equal(analyze(elevens).row('week').state, 'ok', '44h00');
const heavy = analyze({ ...elevens, 5: duty(5, '08:00', '19:01') });
assert.equal(heavy.row('week').state, 'above');
assert.equal(heavy.row('week').value, '44h01');

// Unproven clocks and missing days: never regular, never above.
const estimated = analyze(days([2, 3, 4], day => duty(day, '08:00', '18:00', 'CRM', 'estimated')));
for (const key of ['week', 'month', 'rest']) assert.equal(estimated.row(key).state, 'partial', key);
const short = analyze(days([2, 3], day => duty(day, '08:00', '16:00')), 20);
for (const key of ['month', 'days-off', 'single-off']) { assert.equal(short.row(key).state, 'partial', key); assert.match(short.row(key).note, /não mostra 11 dias/); }

const rest = analyze({ 2: duty(2, '12:00', '22:00'), 3: duty(3, '08:00', '14:00') });
assert.equal(rest.row('rest').state, 'above', '10 h of rest');
const standbys = analyze(days([1, 3, 5, 7, 9, 11, 13, 15, 17], day => duty(day, '08:00', '14:00', 'HSB')));
assert.equal(standbys.row('standby-count').state, 'above');
assert.equal(standbys.row('standby-hours').state, 'ok');
assert.equal(analyze({ 2: duty(2, '08:00', '14:00', 'HSB', 'estimated') }).row('standby-hours').state, 'partial');

const nights = analyze(days([2, 3, 4], day => duty(day, '00:30', '05:30')));
assert.equal(nights.row('nights-streak').state, 'above');
assert.equal(nights.row('nights-streak').value, '3');
assert.equal(nights.row('nights-168').state, 'partial', 'the other night rule keeps its own answer');
assert.match(nights.row('nights-168').note, /últimos dias do mês anterior/);
const later = days([12, 13], day => duty(day, '00:30', '05:30'));
for (const key of ['nights-streak', 'nights-168']) {
  assert.equal(analyze(later).row(key).state, 'ok', `${key}: far from the start of the month`);
  assert.equal(analyze(later, 20).row(key).state, 'partial', `${key}: the roster stops before the month does`);
}
// The checklist, the night panel and the alert give one answer.
const apart = analyze(days([12, 13, 15, 16], day => duty(day, '00:30', '05:30')));
assert.equal(apart.row('nights-streak').value, '2', 'a night without work in between restarts the streak');
assert.equal(apart.row('nights-streak').state, 'ok');
const extraReturn = analyze(days([2, 3, 4], day => day < 4 ? duty(day, '00:30', '05:30') : ({ ...duty(day, '00:30', '05:30', 'VOO'),
  legs: [{ flightNumber: 'LA9904', origin: 'REC', destination: 'GRU', departureTime: '01:30', arrivalTime: '05:00', presentationTime: '00:30', workType: 'PS' }] })));
assert.equal(extraReturn.row('nights-streak').value, '3');
assert.equal(extraReturn.row('nights-streak').state, 'partial', 'a possible permitted third night is never shown as regular');
assert.match(extraReturn.row('nights-streak').note, /extra no retorno à base.*Confira/);

// A visible alert about a checked rule always shows in its row, and rows create no alert.
for (const result of [calm, heavy, rest, standbys, nights]) {
  const visible = result.alerts.filter(alert => alert.actionable !== false).length;
  if (visible) assert.ok(result.checks.some(check => check.state === 'above' || check.state === 'near'), result.alerts.map(alert => alert.title).join('; '));
}
assert.equal(calm.alerts.filter(alert => alert.actionable !== false).length, 0);
console.log('PASS compliance checks: every rule listed, regular only when fully read');
