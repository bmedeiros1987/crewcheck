// Year recap rules on synthetic rosters: what counts, what never counts twice, which archived file is read.
import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const modules = loadClientModules({ files: ['client/src/lib/airports.ts', 'client/src/lib/archivedMonths.ts', 'client/src/lib/yearRecap.ts', 'client/src/lib/recapMilestones.ts'], stubs: { pdfParser: '' }, prefix: 'year-recap-' });
try {
  const { recapDistanceMilestones, recapFlightTime, EARTH_CIRCUMFERENCE_KM, MOON_MEAN_DISTANCE_KM } = modules.load('recapMilestones');
  assert.equal(EARTH_CIRCUMFERENCE_KM, 40075);
  assert.equal(MOON_MEAN_DISTANCE_KM, 384400);
  for (const km of [undefined, null, NaN, Infinity, -1, 0]) assert.equal(recapDistanceMilestones(km), null, 'unknown or zero measured distance is not a reached milestone');
  const before = recapDistanceMilestones(384399);
  assert.equal(before.next.id, 'moon');
  assert.equal(before.last.id, 'earth-five');
  assert.equal(before.remainingKm, 1);
  assert.ok(before.stagePercent < 100, 'never call an unachieved milestone complete');
  const moon = recapDistanceMilestones(MOON_MEAN_DISTANCE_KM);
  assert.equal(moon.last.id, 'moon');
  assert.equal(moon.next.id, 'earth-ten');
  assert.equal(moon.moonTrips, 1);
  assert.equal(moon.stagePercent, 0, 'new stage starts at threshold; accumulated distance is preserved');
  assert.equal(moon.remainingKm, EARTH_CIRCUMFERENCE_KM * 10 - MOON_MEAN_DISTANCE_KM);
  assert.equal(recapDistanceMilestones(EARTH_CIRCUMFERENCE_KM).last.id, 'earth-one');
  assert.equal(recapDistanceMilestones(900000).last.id, 'moon-return', 'crossed multiple thresholds in order');
  assert.equal(recapDistanceMilestones(900000).next.id, 'million');
  assert.ok(recapDistanceMilestones(900000).moonTrips > 2);
  const huge = recapDistanceMilestones(1e8);
  assert.equal(huge.last.id, 'mars-min');
  assert.equal(huge.next, null);
  assert.equal(huge.remainingKm, null);
  assert.equal(huge.stagePercent, null);
  // The next landmark is a cumulative target, not only the segment since the
  // preceding landmark. The older stagePercent remains a compatibility value.
  const screenshot = recapDistanceMilestones(342430);
  assert.equal(screenshot.stagePercent, 77);
  assert.equal(screenshot.next.id, 'moon');
  assert.equal(screenshot.remainingKm, 41970);
  assert.equal(screenshot.moonPercent, 89);
  assert.equal(screenshot.nextProgressPercent, screenshot.moonPercent);
  assert.equal(before.nextProgressPercent, 99.9, 'just below a target is never 100%');
  assert.equal(moon.nextProgressPercent, 95.9, 'new target retains already accumulated kilometres');
  assert.equal(moon.moonPercent, 100);
  assert.equal(huge.nextProgressPercent, null);
  const targets = [40075, 200375, 384400, 400750, 768800, 1000000, 10000000, 54600000];
  for (const [index, target] of targets.entries()) {
    for (const km of [target - 1, target - .01, target, target + 1]) {
      const result = recapDistanceMilestones(km);
      const nextTarget = targets.find(value => value > km);
      assert.equal(result.next?.km, nextTarget, 'strictly next cumulative target');
      assert.equal(result.remainingKm, nextTarget ? Math.ceil(nextTarget - km) : null);
      assert.equal(result.nextProgressPercent, nextTarget ? Math.min(99.9, Math.floor(km / nextTarget * 1000) / 10) : null);
      if (km >= target) assert.equal(result.last.km, target);
      if (index < targets.length - 1) assert.ok(result.nextProgressPercent < 100);
      if (result.next?.id === 'moon') assert.equal(result.nextProgressPercent, result.moonPercent);
    }
  }
  assert.deepEqual(recapFlightTime(635 + 22/60), {days: 26, hours: 11, minutes: 22});

  assert.deepEqual(recapFlightTime(48.5), { days: 2, hours: 0, minutes: 30 });
  for (const hours of [NaN, Infinity, -1, null, undefined]) assert.equal(recapFlightTime(hours), null);
  assert.deepEqual(recapFlightTime(0), { days: 0, hours: 0, minutes: 0 });
  const { archivedRosterByMonth, isUtcCopyOf } = modules.load('archivedMonths');
  const { buildYearRecap, recapDays, recapChanges, recapOpening, recapPeriods, yearRecapText } = modules.load('yearRecap');
  const leg = (flightNumber, origin, destination, departureTime, arrivalTime, extra = {}) => ({ flightNumber, origin, destination, departureTime, arrivalTime, workType: 'OP', aircraftType: 'A320', ...extra });
  const day = (date, legs, extra = {}) => ({ date, type: legs.length ? 'VOO' : 'DO', pairingCode: '', base: 'BSB', legs, dutyReport: null, dutyDebrief: null, dutyHours: legs.length ? 6 : 0, flyingHours: null, isNextDay: false, hotel: null, ...extra });
  const roster = (month, days, year = 2031) => ({ crewName: 'SYNTHETIC', crewId: '1', base: 'BSB', rank: '', month, year, days, rawText: '' });
  const archived = (sha256, item, archivedAt = '2031-12-01T00:00:00Z') => ({ sha256, owner: 'x', fileName: `${sha256}.pdf`, size: 1, archivedAt, year: item?.year ?? null, month: item?.month ?? null, roster: item });

  const crew = [{ role: 'CC', name: 'Synthetic Colleague', order: 1 }, { role: 'CC', name: 'SYNTHETIC', order: 2, isCurrentCrew: true }];
  const march = roster(3, [
    day('01/03/2031', [leg('LA1', 'BSB', 'GRU', '08:00', '10:00', { crew }), leg('LA2', 'GRU', 'REC', '11:00', '14:00', { crew })]),
    day('02/03/2031', [leg('LA3', 'REC', 'BSB', '09:00', '11:30')]),
    day('05/03/2031', [leg('LA1', 'BSB', 'GRU', '08:00', '10:00'), leg('LA9', 'GRU', 'BSB', '20:00', '22:00', { workType: 'PS' })]),
    // Leaves after midnight on the same duty; the stay is counted from the real arrival.
    day('10/03/2031', [leg('LA5', 'BSB', 'REC', '22:30', '01:00', { isNextDay: true })]),
    day('11/03/2031', [leg('LA6', 'REC', 'BSB', '14:00', '16:30')]),
    day('12/03/2031', []),
  ]);
  const shifted = (source, hours) => ({ ...source, days: source.days.map((item) => ({ ...item, legs: item.legs.map((entry) => ({ ...entry, ...Object.fromEntries(['departureTime', 'arrivalTime'].map((key) => [key, `${String((Number(entry[key].slice(0, 2)) + hours) % 24).padStart(2, '0')}${entry[key].slice(2)}`])) })) })) });
  const utc = shifted(march, 3);
  assert.equal(isUtcCopyOf(utc, march), true);
  assert.equal(isUtcCopyOf(march, utc), false);
  assert.equal(isUtcCopyOf(march, march), false);

  const shorter = roster(3, march.days.slice(0, 2));
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
    const files = [archived('a', march), archived('b', utc, '2031-12-09T00:00:00Z'), archived('c', shorter, '2031-12-09T00:00:00Z')];
    const [month, ...rest] = archivedRosterByMonth([...order.map((index) => files[index]), archived('d', null)]);
    assert.equal(rest.length, 0);
    assert.equal(month.chosen.sha256, 'a', 'local time and the most complete file win, whatever the order');
    assert.equal(month.others.length, 2);
  }

  const months = archivedRosterByMonth([archived('a', march), archived('b', utc)]);
  // The account already has 01/03 with another flight: its version of that date wins and nothing doubles.
  const account = [day('01/03/2031', [leg('LA7', 'BSB', 'CNF', '08:00', '09:00')])];
  const merged = recapDays(account, months);
  assert.equal(merged.filter((item) => item.date === '01/03/2031').length, 1);
  assert.equal(merged[0].legs[0].flightNumber, 'LA7');

  const days = recapDays([], months);
  const point = (code) => ({ BSB: { code, lat: -15, lon: -47 }, GRU: { code, lat: -23, lon: -46 }, REC: { code, lat: -8, lon: -34 } })[code] || null;
  const recap = buildYearRecap(days, { period: '2031', now: '2032-01-05T10:00', base: 'BSB', pointOf: point });
  const items = (id) => recap.rankings.find((ranking) => ranking.id === id)?.items.map((item) => [item.label, item.count]);
  assert.equal(recap.totals.flights, 6, 'extra flights are not flown');
  assert.equal(recap.totals.extras, 1);
  assert.equal(recap.totals.hours, 2 + 3 + 2.5 + 2 + 2.5 + 2.5);
  assert.deepEqual(items('stays'), [['Recife', 2]], 'a ten-hour wait inside one duty is not a stay');
  assert.deepEqual(items('places'), [['Recife', 2], ['São Paulo', 2]]);
  assert.deepEqual(items('flights')[0], ['LA1', 2]);
  assert.deepEqual(items('routes').slice(0, 2), [['BSB ⇄ REC', 3], ['BSB ⇄ GRU', 2]]);
  assert.deepEqual(items('days'), [['Voo', 5], ['Folga', 1]]);
  assert.deepEqual(items('colleagues'), [['SYNTHETIC COLLEAGUE', 2]], 'the crew member is not their own colleague');
  assert.deepEqual(recap.missingMonths, [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(recap.records[0].value, '3h00');
  assert.ok(recap.totals.km > 0);

  // A source without a proved clock can currently fall back to printed times.
  // Retrospectiva shows the equivalent as estimated; no timezone correction is invented here.
  const unprovenClock = buildYearRecap([day('01/04/2031', [leg('LA901', 'BSB', 'MAO', '09:00', '10:55')], { clockBasis: 'unknown' })], { period: '2031-04', now: '2031-04-30T20:00' });
  assert.deepEqual(recapFlightTime(unprovenClock.totals.hours), { days: 0, hours: 1, minutes: 55 });

  // Same city, two airports: Congonhas is home for a Guarulhos base.
  const saoPaulo = buildYearRecap([day('01/04/2031', [leg('LA1', 'GRU', 'CGH', '08:00', '09:00')], { base: 'GRU' }), day('02/04/2031', [leg('LA2', 'CGH', 'BSB', '08:00', '09:00')], { base: 'GRU' })], { period: '2031', now: '2032-01-01T00:00' });
  assert.equal(saoPaulo.totals.stays, 0);
  assert.equal(saoPaulo.totals.cities, 1);

  // A running year stops at the current minute.
  const running = buildYearRecap(days, { period: '2031', now: '2031-03-05T12:00', base: 'BSB' });
  assert.equal(running.totals.flights, 4);
  assert.equal(running.totals.extras, 0);
  assert.equal(running.until, '2031-03-05');
  assert.deepEqual(running.missingMonths, [1, 2]);
  assert.deepEqual(recapPeriods(days, '2031-02-01T12:00').years, []);
  assert.deepEqual(recapPeriods(days, '2032-02-01T12:00').years, ['2031']);
  // New Year: days off and a flight still ahead do not hide last year's recap.
  const newYear = [...days, day('01/01/2032', []), day('02/01/2032', [leg('LA1', 'BSB', 'GRU', '08:00', '10:00')])];
  assert.deepEqual(recapPeriods(newYear, '2032-01-02T09:00').years, ['2031']);
  assert.deepEqual(recapPeriods(newYear, '2032-01-02T10:00').years, ['2032', '2031']);

  // One month on its own: no other month's flights, no month ranking, no "missing months".
  const twoMonths = [...days, day('02/04/2031', [leg('LA8', 'BSB', 'CNF', '08:00', '09:00')])];
  assert.deepEqual(recapPeriods(twoMonths, '2031-04-10T12:00').months, ['2031-04', '2031-03']);
  const april = buildYearRecap(twoMonths, { period: '2031-04', now: '2031-04-10T12:00', base: 'BSB' });
  assert.equal(april.totals.flights, 1);
  assert.equal(april.title, 'Abril de 2031');
  assert.deepEqual([april.until, april.complete, april.missingMonths], ['2031-04-10', false, []]);
  assert.equal(april.rankings.some((ranking) => ranking.id === 'months'), false);
  const inMarch = buildYearRecap(twoMonths, { period: '2031-03', now: '2031-04-10T12:00', base: 'BSB' });
  assert.deepEqual([inMarch.totals.flights, inMarch.until, inMarch.complete], [6, '2031-03-31', true]);
  assert.match(yearRecapText(inMarch), /^✈️ Meu março de 2031 no CrewCheck\n\n6 voos/);

  // One recap at a time: the year at the turn of the year, the month the rest of the time, and the period that just ended first.
  const offered = { years: ['2032', '2031'], months: ['2032-02', '2032-01', '2031-12'] };
  assert.deepEqual(recapOpening({ years: ['2031'], months: ['2031-12', '2031-11'] }, '2031-12-20T10:00'), { monthly: false, year: '2031', month: '2031-12' });
  assert.deepEqual(recapOpening({ years: ['2032', '2031'], months: ['2032-01', '2031-12'] }, '2032-01-05T10:00'), { monthly: false, year: '2031', month: '2031-12' });
  assert.deepEqual(recapOpening(offered, '2032-02-03T10:00'), { monthly: true, year: '2032', month: '2032-01' });
  assert.deepEqual(recapOpening(offered, '2032-02-20T10:00'), { monthly: true, year: '2032', month: '2032-02' });
  assert.equal(recapOpening({ years: ['2032'], months: ['2032-02'] }, '2032-02-03T10:00').month, '2032-02');

  // Hotels and rooms count only on a stay the roster confirms, once each; gyms once per day.
  const saved = [
    { date: '2031-03-01', airport: 'REC', hotel: 'Synthetic Inn', room: '512' },
    { date: '2031-03-01', airport: 'REC', hotel: 'Synthetic Inn', room: '512' },
    { date: '2031-03-10', airport: 'REC', hotel: 'Synthetic Inn', room: '7' },
    { date: '2031-03-20', airport: 'REC', hotel: 'Never There', room: '1' },
  ];
  const gyms = [{ date: '2031-03-01', gym: 'Gym A' }, { date: '2031-03-01', gym: 'gym a' }, { date: '2031-03-02', gym: 'Gym A' }, { date: '2031-04-02', gym: 'Gym B' }];
  const sick = [...days, ...['20', '21', '25'].map((date) => day(`${date}/03/2031`, [], { type: 'OTHER', pairingCode: 'DM' })), day('27/03/2031', [], { type: 'OTHER', pairingCode: 'NS' }), day('28/03/2031', [], { type: 'OTHER', pairingCode: 'NS' })];
  const places = buildYearRecap(sick, { period: '2031-03', now: '2031-04-10T12:00', base: 'BSB', stays: saved, gyms, absenceAnswers: { '2031-03-28': 'justified' } });
  const listed = (id) => places.rankings.find((ranking) => ranking.id === id)?.items.map((item) => [item.label, item.detail, item.count]);
  assert.deepEqual(listed('hotels'), [['Synthetic Inn', 'Recife', 2]]);
  assert.deepEqual(listed('rooms'), [['Quarto 512', 'Synthetic Inn', 1], ['Quarto 7', 'Synthetic Inn', 1]]);
  assert.deepEqual(listed('gyms'), [['Gym A', undefined, 2]]);
  assert.deepEqual(places.absences.map((item) => [item.reason, item.days, item.times]), [['medical', 3, 2], ['missed', 1, 1], ['justified', 1, 1]]);
  assert.doesNotMatch(yearRecapText(places), /Quarto|Licença|Falta/, 'rooms and absences never leave the app');

  // A month that lost money and a month that gained are not netted; a month without an estimate is named.
  const change = (period, variable, allowances = []) => ({ period, changes: 2, days: 1, daysOffLost: 1, variable, allowances });
  const changes = [change('2031-03', -100, [{ currency: 'BRL', value: -20 }, { currency: 'USD', value: -5 }]), change('2031-01', 50), change('2031-02', null), change('2031-05', -10, null), change('2030-12', -999)];
  assert.deepEqual(recapChanges(changes, '2031'), { changes: 8, days: 4, daysOffLost: 4, months: ['2031-01', '2031-02', '2031-03', '2031-05'], lost: [{ currency: 'BRL', value: 130 }, { currency: 'USD', value: 5 }], gained: [{ currency: 'BRL', value: 50 }], unknownPay: ['2031-02'], unknownAllowances: ['2031-05'] });
  assert.equal(recapChanges(changes, '2031-04'), null);

  const text = yearRecapText(recap);
  assert.match(text, /Onde mais pernoitei\n1\. Recife: 2 pernoites/);
  assert.match(text, /LA1 \(BSB → GRU\): 2 vezes/);
  assert.doesNotMatch(text, /COLLEAGUE/i, 'names of colleagues never leave the app');
  assert.ok(text.length < 4096, 'fits one Telegram message');
} finally { modules.cleanup(); }
console.log('PASS year recap: one roster per month, no double count, extras apart, stays, running year, single months, hotels, rooms, gyms, absences, roster changes, shared text without private data');
