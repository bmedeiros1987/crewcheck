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

// Days off of the month when the open roster starts on day 4 and days 1 to 3 are at the end of the previous one.
const work = day => duty(day, '08:00', '14:00');
const OFFS = [6, 7, 13, 14, 20, 21, 27, 28];
const lateStart = () => { const plan = roster(Object.fromEntries(Array.from({ length: 31 }, (_, index) => index + 1).filter(day => !OFFS.includes(day)).map(day => [day, work(day)]))); return { ...plan, days: plan.days.slice(3) }; };
const coded = (day, code) => ({ ...off(day), type: code === 'DO' ? 'DO' : 'OTHER', pairingCode: code });
const previous = extra => ({ ...roster({}), month: MONTH - 1, days: [{ ...off(28), date: `28/02/${YEAR}`, month: 2 }, { ...off(29), date: `29/02/${YEAR}`, month: 2 }, ...extra] });
const count = (active, history = []) => { const before = JSON.stringify([active, history]); const result = analyzeCompliance(active, 'auto', history); assert.equal(JSON.stringify([active, history]), before, 'the count never changes a roster'); return { ...result, row: result.checks.find(check => check.key === 'days-off'), about: result.alerts.filter(alert => /folgas/i.test(alert.title) && !/sábado/.test(alert.title)).map(alert => alert.code || alert.title) }; };

const alone = count(lateStart());
assert.equal(alone.metrics.totalDaysOff, 8);
assert.deepEqual(alone.about, ['DAYS_OFF_DATA_GAP'], 'three unread days could reach the minimum: a gap, not a violation');
assert.equal(alone.row.state, 'partial');
assert.match(alone.row.note, /Contagem incompleta\. A escala não mostra 3 dias do mês: 01\/03 a 03\/03\./);

const lead = [coded(1, 'DH'), coded(2, 'DO'), coded(3, 'DO')];
const joined = count(lateStart(), [previous(lead)]);
assert.equal(joined.metrics.totalDaysOff, 11, 'DH + DO + DO of days 1 to 3; February days off stay out');
assert.equal(joined.metrics.daysOffFromPreviousRoster, 3);
assert.deepEqual(joined.about, []);
assert.equal(joined.row.state, 'ok');
assert.equal(joined.row.value, '10 + 1 DH (3 da escala anterior)', 'DO and DH are told apart');
assert.equal(joined.metrics.totalStandby, alone.metrics.totalStandby);
assert.equal(joined.metrics.totalDutyHours, alone.metrics.totalDutyHours, 'only days off are carried');

assert.equal(count(lateStart(), [previous([...lead, ...lead]), previous(lead)]).metrics.totalDaysOff, 11, 'one per date, however many copies');
const overlap = lateStart(); overlap.days.unshift(off(3));
assert.equal(count(overlap, [previous(lead)]).metrics.totalDaysOff, 11, 'a date the open roster shows is not added again');
const flown = lateStart(); flown.days.unshift(work(1));
const flownCount = count(flown, [previous(lead)]);
assert.equal(flownCount.metrics.totalDaysOff, 8, 'history never fills a gap after the first published day');
assert.match(flownCount.row.note, /2 dias do mês: 02\/03 a 03\/03/);
assert.equal(count(lateStart(), [previous([coded(2, 'DO'), work(3)])]).metrics.totalDaysOff, 9, 'work is read as work');
assert.match(count(lateStart(), [previous([coded(2, 'DO'), work(3)])]).row.note, /1 dia do mês: 01\/03\./, 'an unread day is never a day off');
assert.equal(count(lateStart(), [previous([])]).metrics.totalDaysOff, 8, 'a previous roster without those days changes nothing');

// Two readings of the same date that disagree are never a confirmed day off, in any order.
const said = [previous([coded(2, 'DO'), coded(3, 'DO')]), previous([work(2), coded(3, 'DO')])];
for (const history of [said, [...said].reverse(), [previous([coded(2, 'DO'), work(2), coded(3, 'DO')])], [previous([work(2), coded(2, 'DO'), coded(3, 'DO')])]]) {
  const disputed = count(lateStart(), history);
  assert.equal(disputed.metrics.totalDaysOff, 9, 'only 03/03 is agreed');
  assert.deepEqual(disputed.metrics.daysOffConflictingDates, ['02/03/2032']);
  assert.deepEqual(disputed.metrics.daysOffMissingDates, ['01/03/2032']);
  assert.match(disputed.row.note, /Leituras diferentes na escala anterior em 02\/03/);
}
assert.deepEqual(count(lateStart(), [previous([coded(3, 'DO')]), previous([coded(3, 'DH')])]).metrics.daysOffConflictingDates, ['03/03/2032'], 'DO against DH is also a disagreement');

// DH is shown apart and proves neither the minimum nor the nine-day compensation.
const monthWith = codes => { const plan = roster(Object.fromEntries(Array.from({ length: 31 }, (_, index) => [index + 1, codes[index] ? coded(index + 1, codes[index]) : work(index + 1)]))); return count(plan); };
const list = (dos, dhs) => [...Array(dos).fill('DO'), ...Array(dhs).fill('DH')];
const nineDh = monthWith(list(9, 1));
assert.equal(nineDh.row.value, '9 + 1 DH');
assert.equal(nineDh.row.state, 'partial', 'the minimum depends on the DH: to confirm, never regular');
assert.match(nineDh.row.note, /Não está comprovado que a DH/);
assert.deepEqual(nineDh.about, ['DAYS_OFF_DATA_GAP'], 'no violation and no compensation claim');
assert.deepEqual(monthWith(list(8, 1)).about, ['Quantidade mensal de folgas abaixo do parâmetro principal'], '9 with the DH: short either way');
assert.deepEqual(monthWith(list(9, 0)).about, ['Quantidade mensal de folgas abaixo do parâmetro principal'], 'nine proven days off keep the alert they already had');
const onlyDh = monthWith(list(0, 1));
assert.equal(onlyDh.row.value, '0 + 1 DH');
assert.deepEqual(onlyDh.about, ['Quantidade mensal de folgas abaixo do patamar mínimo']);
const tenDh = monthWith(list(10, 1));
assert.equal(tenDh.row.state, 'ok', 'ten proven days off do not need the DH');
assert.deepEqual(tenDh.about, []);

// Month and year edges: only dates of the open month, whatever else the previous roster holds.
const yearEdge = lateStart(); yearEdge.month = 1; yearEdge.days = yearEdge.days.map(day => ({ ...day, month: 1, date: day.date.replace('/03/', '/01/') }));
const decemberDay = (date, code) => ({ ...coded(1, code), date });
const december = { ...roster({}), month: 12, year: YEAR - 1, days: [decemberDay(`30/12/${YEAR - 1}`, 'DO'), decemberDay(`31/12/${YEAR - 1}`, 'DH'), decemberDay(`01/01/${YEAR}`, 'DH'), decemberDay(`02/01/${YEAR}`, 'DO'), decemberDay(`03/01/${YEAR}`, 'DO'), decemberDay(`01/02/${YEAR}`, 'DO')] };
const edge = count(yearEdge, [december]);
assert.equal(edge.row.value, '10 + 1 DH (3 da escala anterior)');
assert.deepEqual(edge.metrics.daysOffMissingDates, []);

const few = lateStart(); few.days = few.days.map(day => day.type === 'DO' && day.dayNumber > 14 ? work(day.dayNumber) : day);
assert.deepEqual(count(few).about, ['Quantidade mensal de folgas abaixo do patamar mínimo'], '4 + 3 unread days stay below the floor: still a violation');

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
