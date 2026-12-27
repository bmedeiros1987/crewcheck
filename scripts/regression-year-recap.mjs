// Year recap rules on synthetic rosters: what counts, what never counts twice, which archived file is read.
import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const modules = loadClientModules({ files: ['client/src/lib/airports.ts', 'client/src/lib/archivedMonths.ts', 'client/src/lib/yearRecap.ts'], stubs: { pdfParser: '' }, prefix: 'year-recap-' });
try {
  const { archivedRosterByMonth, isUtcCopyOf } = modules.load('archivedMonths');
  const { buildYearRecap, recapDays, recapYears, yearRecapText } = modules.load('yearRecap');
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
  const recap = buildYearRecap(days, { year: 2031, now: '2032-01-05T10:00', base: 'BSB', pointOf: point });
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

  // Same city, two airports: Congonhas is home for a Guarulhos base.
  const saoPaulo = buildYearRecap([day('01/04/2031', [leg('LA1', 'GRU', 'CGH', '08:00', '09:00')], { base: 'GRU' }), day('02/04/2031', [leg('LA2', 'CGH', 'BSB', '08:00', '09:00')], { base: 'GRU' })], { year: 2031, now: '2032-01-01T00:00' });
  assert.equal(saoPaulo.totals.stays, 0);
  assert.equal(saoPaulo.totals.cities, 1);

  // A running year stops at the current minute.
  const running = buildYearRecap(days, { year: 2031, now: '2031-03-05T12:00', base: 'BSB' });
  assert.equal(running.totals.flights, 4);
  assert.equal(running.totals.extras, 0);
  assert.equal(running.until, '2031-03-05');
  assert.deepEqual(running.missingMonths, [1, 2]);
  assert.deepEqual(recapYears(days, '2031-02-01T12:00'), []);
  assert.deepEqual(recapYears(days, '2032-02-01T12:00'), [2031]);
  // New Year: days off and a flight still ahead do not hide last year's recap.
  const newYear = [...days, day('01/01/2032', []), day('02/01/2032', [leg('LA1', 'BSB', 'GRU', '08:00', '10:00')])];
  assert.deepEqual(recapYears(newYear, '2032-01-02T09:00'), [2031]);
  assert.deepEqual(recapYears(newYear, '2032-01-02T10:00'), [2032, 2031]);

  const text = yearRecapText(recap);
  assert.match(text, /Onde mais pernoitei\n1\. Recife: 2 pernoites/);
  assert.match(text, /LA1 \(BSB → GRU\): 2 vezes/);
  assert.doesNotMatch(text, /COLLEAGUE/i, 'names of colleagues never leave the app');
  assert.ok(text.length < 4096, 'fits one Telegram message');
} finally { modules.cleanup(); }
console.log('PASS year recap: one roster per month, no double count, extras apart, stays, running year, shared text without colleagues');
