// One alert per fact, each saying what was measured, in which duty and by which rule; weekly and
// monthly limits come from the LATAM ACT, or from Lei 13.475 where the ACT is silent. Synthetic data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-alerts-'));
const load = async (entry, name) => { const outfile = path.join(dir, name); await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' }); return import(outfile); };
const { analyzeCompliance } = await load('client/src/lib/complianceEngine.ts', 'engine.mjs');
const limits = await load('client/src/lib/crewWorkLimits.ts', 'limits.mjs');
const { consolidateComplianceAlerts } = await load('client/src/lib/complianceAlertConsolidation.ts', 'merge.mjs');

const YEAR = 2032, MONTH = 3; // 31 days, starts on a Monday.
const pad = value => String(value).padStart(2, '0');
const date = day => `${pad(day)}/${pad(MONTH)}/${YEAR}`;
const base = day => ({ date: date(day), dayNumber: day, month: MONTH, year: YEAR, dayOfWeek: '', base: 'GRU', legs: [], dutyReport: null, dutyDebrief: null, dutyHours: null, flyingHours: null, rawText: '', pairingCode: '' });
const off = (day, code = 'DO') => ({ ...base(day), type: code, pairingCode: code });
const duty = (day, report, debrief, type = 'CRM') => ({ ...base(day), type, pairingCode: type, dutyReport: report, dutyDebrief: debrief, dutyReportSource: 'published', dutyDebriefSource: 'published' });
/** plan: day -> duty; every other day of the month is a day off. */
const roster = plan => ({ crewName: 'SINTETICO', rank: 'CC', base: 'GRU', month: MONTH, year: YEAR, days: Array.from({ length: 31 }, (_, index) => plan[index + 1] || off(index + 1)) });
const analyze = plan => analyzeCompliance(roster(plan));
const by = (result, code) => result.alerts.filter(alert => alert.code === code);
const titled = (result, text) => result.alerts.filter(alert => alert.title.includes(text));
const days = (list, make) => Object.fromEntries(list.map(day => [day, make(day)]));

// Weekly limit: exactly 44 h is regular, one minute more is not.
const fourElevens = days([2, 3, 4, 5], day => duty(day, '08:00', '19:00'));
assert.equal(by(analyze(fourElevens), 'WEEKLY_WORK_LIMIT').length, 0, '44:00 is within the limit');
const weekly = by(analyze({ ...fourElevens, 5: duty(5, '08:00', '19:01') }), 'WEEKLY_WORK_LIMIT');
assert.equal(weekly.length, 1, '44:01 is above the limit');
assert.match(weekly[0].explain.rule, /cláusula 3\.3\.9/);
assert.match(weekly[0].explain.fact, /44h01 de trabalho; o limite é 44 h/);
assert.equal(weekly[0].severity, 'warning', 'the ACT compensates or pays the excess');

// Two separate heavy weeks: one alert, both periods named.
const twoWeeks = by(analyze({ ...days([2, 3, 4, 5, 6], day => duty(day, '08:00', '18:00')), ...days([16, 17, 18, 19, 20], day => duty(day, '08:00', '18:00')) }), 'WEEKLY_WORK_LIMIT');
assert.equal(twoWeeks.length, 1);
assert.equal(twoWeeks[0].explain.programming.split(';').length, 2, 'no distinct week is hidden');

// Unproven clocks never create an excess; a standby counts one third, a reserve in full.
const estimated = days([2, 3, 4, 5, 6], day => ({ ...duty(day, '08:00', '19:00'), dutyDebriefSource: 'estimated' }));
assert.equal(by(analyze(estimated), 'WEEKLY_WORK_LIMIT').length, 0);
assert.equal(by(analyze(days([2, 3, 4, 5, 6, 7], day => duty(day, '08:00', '20:00', 'HSB'))), 'WEEKLY_WORK_LIMIT').length, 0, '6 x 12 h standby = 24 h');
const mixed = { ...days([2, 3, 4, 5], day => duty(day, '08:00', '18:00')), 6: duty(6, '08:00', '14:00', 'HSB') };
assert.equal(by(analyze(mixed), 'WEEKLY_WORK_LIMIT').length, 0, '40 h + 2 h');
assert.equal(by(analyze({ ...mixed, 6: duty(6, '08:00', '14:00', 'ASB') }), 'WEEKLY_WORK_LIMIT').length, 1, '40 h + 6 h');

// Monthly limit comes from the law and is never confirmed below the proven sum.
const month = (count, end) => days(Array.from({ length: count }, (_, index) => index + 1), day => duty(day, '08:00', end));
assert.equal(by(analyze(month(22, '16:00')), 'MONTHLY_WORK_LIMIT').length, 0, '176:00 is within the limit');
const monthly = by(analyze(month(22, '16:01')), 'MONTHLY_WORK_LIMIT');
assert.equal(monthly.length, 1);
assert.equal(monthly[0].severity, 'error');
assert.match(monthly[0].explain.rule, /Lei 13\.475\/2017, art\. 41/);
assert.equal(monthly[0].explain.programming, 'Escala de março de 2032');

// Single days off: one per 30 days, three in the month of the opposed period.
const work = list => days(list, day => duty(day, '12:00', '18:00'));
assert.equal(by(analyze(work([2, 4])), 'SINGLE_DAY_OFF_LIMIT').length, 0, 'one single day off (03/03)');
const singles = by(analyze(work([2, 4, 6])), 'SINGLE_DAY_OFF_LIMIT');
assert.equal(singles.length, 1);
assert.equal(singles[0].explain.programming, '03/03, 05/03');
assert.match(singles[0].explain.rule, /3\.4\.10/);
const opposed = { ...work([2, 4, 6]), ...days([20, 21, 22, 23, 24, 25], day => off(day, 'DOP')) };
assert.equal(by(analyze(opposed), 'SINGLE_DAY_OFF_LIMIT').length, 0, 'up to three with the opposed period');
assert.equal(limits.singleDaysOffAboveLimit(['28/02/2032', '29/03/2032'], new Set(), 2032, 3, { per30Days: 1, opposedPeriodMonth: 3 }), null, '30 days apart');
assert.equal(limits.singleDaysOffAboveLimit(['29/02/2032', '29/03/2032'], new Set(), 2032, 3, { per30Days: 1, opposedPeriodMonth: 3 }).dates.length, 2, 'the window crosses the month');

// Weekend off: asserted only on a fully published month, whatever the number of days off.
const saturdays = [6, 13, 20, 27];
const noWeekend = titled(analyze(work(saturdays)), 'sábado e domingo');
assert.equal(noWeekend.length, 1);
assert.match(noWeekend[0].explain.rule, /3\.4\.3/);
assert.equal(titled(analyze(work([6, 13, 20])), 'sábado e domingo').length, 0);
const partial = roster(work(saturdays)); partial.days = partial.days.slice(0, 20);
assert.equal(titled(analyzeCompliance(partial), 'sábado e domingo').length, 0, 'a partial roster proves nothing');
assert.equal(limits.monthWeekendOff([{ date: '31/01/2032', off: true }, ...[3, 10, 17, 24].map(day => ({ date: `${pad(day)}/01/2032`, off: false }))], 2032, 1), 'unknown', 'Sunday 01/02 not published');

// Nine days off is one fact, not two alerts; the law and the ACT stay cited, RBAC 117 does not.
const nineOff = analyze(work(Array.from({ length: 31 }, (_, index) => index + 1).filter(day => ![1, 2, 6, 7, 13, 14, 20, 21, 28].includes(day))));
const nine = nineOff.alerts.filter(alert => /folgas/i.test(alert.title) && !/Monofolgas/.test(alert.title));
assert.equal(nine.length, 1, nine.map(alert => alert.title).join(' | '));
assert.match(nine[0].explain.rule, /3\.4\.12.*art\. 51/);
assert.match(nine[0].explain.fact, /9 folgas na escala; o previsto é 10/);
assert.match(nine[0].details, /indenização/, 'the absorbed text stays in the details');

// Rest: same duty merges, another date does not; the reviewed-alert identity fields are untouched.
const context = { year: YEAR, month: MONTH, days: [{ ...base(4), type: 'VOO', dutyReport: '05:00', legs: [{ flightNumber: 'LA3000', origin: 'GRU', destination: 'BSB' }] }], daysOff: 10, daysOffRequired: 10, daysOffFallback: 9, standbyCount: 0, standbyLimit: 8 };
const minimum = { id: '1', severity: 'error', title: 'Repouso mínimo entre jornadas não atingido', description: `${date(4)}: repouso calculado de 10.0h; mínimo parametrizado de 12h após a jornada anterior.`, legalReference: 'A', date: date(4) };
const extra = (id, day) => ({ id, severity: 'warning', title: 'Repouso adicional do ACT após jornada acima de 10h pode não ter sido observado', description: `${date(day)}: x`, legalReference: 'B', date: date(day) });
const night = { id: '9', severity: 'warning', code: 'NIGHT_WORKED_SEQUENCE', title: 'n', description: 'n' };
const merged = consolidateComplianceAlerts([minimum, extra('2', 4), extra('3', 8), night], context);
assert.deepEqual(merged.map(alert => alert.id), ['1', '3', '9']);
assert.deepEqual([merged[0].title, merged[0].legalReference, merged[0].date, merged[0].severity], [minimum.title, 'A', minimum.date, 'error']);
assert.equal(merged[0].explain.fact, 'Repouso de 10,0 h; mínimo de 12 h após a jornada anterior.');
assert.equal(merged[0].explain.programming, '04/03 · LA3000 GRU–BSB · apresentação 05:00');
assert.equal(merged[0].explain.rule, 'A · B');
assert.equal(merged[2], night, 'night alerts belong to their own block');

const run = consolidateComplianceAlerts([{ id: '1', severity: 'warning', title: 'Mais de 6 períodos de 24h sem folga formal — revisar', description: '01/03/2032 a 07/03/2032: 144h01 entre a primeira apresentação e o início da recuperação publicada.', legalReference: 'L', date: date(7) }], context)[0].explain;
assert.equal(run.fact, '144h01 entre a primeira apresentação e o início da recuperação publicada; o limite é 144 h.');
assert.equal(run.programming, 'De 01/03 a 07/03');

// Rest follows the duty just finished (Lei 13.475, art. 48; ACT 3.5.3; RBAC 117, B117.23), to the minute.
const restAlerts = (first, second) => analyze({ 9: first, 10: second }).alerts.filter(alert => /^Repouso/.test(alert.title));
const restOf = (end, next, start = '08:00', extra = {}) => restAlerts({ ...duty(9, start, end), ...extra }, duty(10, next, `${pad((Number(next.slice(0, 2)) + 4) % 24)}:00`)).map(alert => [alert.severity, alert.explain.fact]);
assert.deepEqual(restOf('17:00', '06:00'), [], '9 h duty, 13 h rest');
assert.deepEqual(restOf('18:00', '05:59'), [['error', 'Repouso de 11h59 após jornada de 10 h; o mínimo é 12 h.']], 'one minute short is not rounded away');
assert.deepEqual(restOf('18:00', '06:00'), [], '12 h after 10 h is regular: 13 h is only owed above 10 h of duty');
assert.deepEqual(restOf('18:01', '06:30'), [['warning', 'Repouso de 12h29 após jornada de 10h01; o previsto é 13 h.']], 'ACT hour above 10 h');
assert.deepEqual(restOf('20:00', '09:00'), [], '12:00 of duty: 12 h plus the ACT hour');
assert.deepEqual(restOf('20:01', '10:00'), [['error', 'Repouso de 13h59 após jornada de 12h01; o mínimo é 16 h.']]);
assert.deepEqual(restOf('19:30', '11:45', '05:00'), [['warning', 'Repouso de 16h15 após jornada de 14h30; o previsto é 18 h.']], 'RBAC 117 above the legal floor is attention, not a confirmed breach');
assert.deepEqual(restOf('20:01', '19:00', '05:00')[0], ['error', 'Repouso de 22h59 após jornada de 15h01; o mínimo é 24 h.']);
assert.deepEqual(restOf('20:01', '10:00', '08:00', { dutyDebriefSource: 'estimated' }), [], 'a duty without published clocks never raises the 12 h floor');
assert.match(restAlerts(duty(9, '08:00', '20:01'), duty(10, '10:00', '15:00'))[0].explain.rule, /Lei 13\.475\/2017, art\. 48/);

// Only a breach proven by published clocks is confirmed, and only a confirmed one reaches the phone.
const breach = extra => restAlerts({ ...duty(9, '08:00', '18:00'), ...extra }, duty(10, '05:00', '12:00'))[0].classification;
assert.deepEqual([breach({}), breach({ dutyDebriefSource: 'estimated' })], ['confirmada', 'atencao']);

// Standby and reserve: rest before and after them counts, unless the next duty is their own call-out.
const around = (first, second) => restAlerts(first, second).map(alert => [alert.severity, alert.explain.fact, alert.explain.rule.replace(/^ACT .*cláusula/, 'ACT')]);
const standby = duty(9, '08:00', '20:00', 'HSB');
assert.deepEqual(around(standby, duty(10, '08:00', '14:00')), [], '12 h after a standby not called');
assert.deepEqual(around(standby, duty(10, '07:59', '14:00')), [['error', '11h59 de repouso entre sobreaviso e jornada; o mínimo é 12 h.', 'ACT 3.3.11, § 4º']]);
assert.deepEqual(around(standby, duty(10, '02:00', '08:00')), [], 'six hours after it is read as its call-out');
assert.equal(around(standby, duty(10, '07:00', '12:00', 'ASB')).length, 1, 'a reserve is a new task too');
assert.deepEqual(around(duty(9, '08:00', '14:00', 'ASB'), duty(10, '02:00', '08:00')), [], '12 h after a reserve');
assert.deepEqual(around(duty(9, '14:00', '20:00', 'ASB'), duty(10, '07:00', '12:00')), [['error', '11 h de repouso entre reserva e jornada; o mínimo é 12 h.', 'Lei 13.475/2017, arts. 46 e 48']]);
assert.deepEqual(around(duty(9, '08:00', '20:01'), duty(10, '11:00', '20:00', 'HSB')), [['error', '14h59 de repouso entre jornada de 12h01 e sobreaviso; o mínimo é 16 h.', 'Lei 13.475/2017, arts. 46 e 48']]);
assert.deepEqual(around({ ...standby, dutyDebriefSource: 'estimated' }, duty(10, '07:00', '14:00')), [], 'an estimated clock proves nothing');
const reserve = (end, extra = {}) => titled(analyze({ 9: { ...duty(9, '08:00', end, 'ASB'), ...extra } }), 'Reserva acima').length;
assert.deepEqual([reserve('14:00'), reserve('15:00'), reserve('15:00', { rawText: 'ASB ACIONADO' })], [0, 1, 0], 'a reserve lasts up to 6 h; its own code is not a call-out');

// Every actionable alert of a crowded roster says fact, duty and rule.
const crowded = analyze(month(28, '18:00'));
for (const alert of crowded.alerts.filter(item => item.actionable !== false && item.classification !== 'dados_insuficientes' && !/madrugada/i.test(item.title))) {
  for (const field of ['headline', 'fact', 'programming', 'rule']) assert.ok(alert.explain?.[field], `${alert.title}: ${field}`);
}
console.log('PASS: clear alerts, one per fact, with ACT weekly and monthly limits');
