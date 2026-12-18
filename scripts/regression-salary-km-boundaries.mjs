import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import ts from 'typescript';

// Run from the repository root after prepare:v139. Keep the actual canonical
// projection, tariff loader, distance table, clock and salary calculator. Only
// unrelated itinerary labels/presentation controls are stubbed. No account.
const source = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
const home = ts.createSourceFile('Home.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const modules = new Set([
  'authClient', 'canonicalRoster', 'cabinSalaryRateReference', 'financialJourneyGrouping',
  'financialMonthlySettings', 'financialReserveCredits', 'financialRules', 'financialSettingStore',
  'financialStatementLearning', 'monthlySalaryInputs', 'notificationPreferences', 'rosterComparison',
  'rosterDisplayDate', 'salaryActivityEvidence', 'salaryDisplayBasis', 'salaryDsrConsumer',
]);
const names = new Set([
  'AIRPORT_MAP_POINTS', 'storage', 'pad2', 'safe', 'dateChip', 'airportPoint', 'routeDistanceKm',
  'flightDistanceKmFromEvent', 'buildLegs', 'dedupeProjectedLegs', 'projectedFlightQuality',
  'eventStartDateTime', 'eventEndDateTime', 'durationHours', 'isOperationalEvent', 'flightWorkType',
  'financialFlightRule', 'financialEventCode', 'nightHoursInsideWindow', 'isSundayOrConfiguredHoliday',
  'normalizeCrewNameForFinance', 'currentUserNameTokens', 'firstCrewListed', 'userIsFirstCcm',
  'readNumberSetting', 'readOptionalNumberSetting', 'rosterFinancialDate', 'loadActCompensationConfig',
  'calculateSalary',
]);
const parts = home.statements.filter(node => {
  if (ts.isImportDeclaration(node)) return modules.has(node.moduleSpecifier.text.replace(/^@\/lib\//, ''));
  if (ts.isFunctionDeclaration(node)) return names.delete(node.name?.text);
  return ts.isVariableStatement(node) && node.declarationList.declarations.some(d => names.delete(d.name.getText(home)));
});
assert.deepEqual([...names], [], 'Missing Home producer');
const built = await build({
  stdin: {
    contents: parts.map(node => node.getText(home)).join('\n') +
      '\nglobalThis.subject = {buildLegs, calculateSalary, cabinSalaryRateReference};',
    loader: 'tsx', resolveDir: process.cwd(),
  },
  alias: { '@': path.resolve('client/src') }, platform: 'node', format: 'cjs', bundle: true, write: false,
});
const sandbox = {
  Date, Intl, localStorage: { getItem: () => null },
  applyPresentationManagement: event => event, addMinutesToTime: () => '',
  city: code => code, normalizedAirlineCode: () => 'QA', airlineNameFor: () => 'Synthetic',
};
vm.runInNewContext(built.outputFiles[0].text, sandbox);
const {buildLegs, calculateSalary, cabinSalaryRateReference} = sandbox.subject;

// Saturday 21:00 to Sunday 06:00, operational UTC−03. Midnight is also the
// month boundary. 06:00 is the arrival, never an invented tariff threshold.
// The existing 22–05 window overlaps Sunday for five of the nine hours.
const roster = {year: 2026, month: 1, rank: 'CC', days: [{
  date: '31/01/2026', year: 2026, month: 1, type: 'VOO', pairingCode: 'SYNTHETIC',
  rawText: '', dutyReport: '20:00', dutyDebrief: '06:30',
  dutyReportSource: 'published', dutyDebriefSource: 'published',
  legs: [{flightNumber: 'QA9000', origin: 'POA', destination: 'BVB',
    departureTime: '21:00', arrivalTime: '06:00', workType: 'OP'}],
}]};
const initial = JSON.stringify(roster);
const reference = cabinSalaryRateReference('2026-01');
assert.equal(reference?.rateMonth, '2026-02');
// The first and last outbound legs have the same flight number. Their
// instants fall on the same UTC date but on two published operational days.
const leg = (flightNumber, origin, destination, departureTime, arrivalTime) =>
  ({flightNumber, origin, destination, departureTime, arrivalTime, workType:'OP'});
const repeatedRoute = {year:2026, month:1, rank:'CC', days:[
  {...roster.days[0], date:'28/01/2026', dutyReport:'21:00', dutyDebrief:'23:30',
    legs:[leg('QA1000','POA','GRU','22:00','23:00')]},
  {...roster.days[0], date:'29/01/2026', dutyReport:'16:00', dutyDebrief:'20:30',
    legs:[leg('QA1001','GRU','POA','17:00','18:00'),leg('QA1000','POA','GRU','19:00','20:00')]},
]};
const originalTZ = process.env.TZ;
try {
  for (const tz of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
    process.env.TZ = tz;
    const events = buildLegs(roster);
    assert.equal(events.length, 1);
    assert.equal(events[0].canonical.startDateTime, '2026-02-01T00:00:00.000Z');
    assert.equal(events[0].canonical.endDateTime, '2026-02-01T09:00:00.000Z');
    const salary = calculateSalary(events, roster);
    assert.equal(salary.rows.length, 1);
    assert.equal(salary.sectors, 1);
    const [row] = salary.rows;
    assert.equal(row.iso, '2026-01-31');
    assert.equal(row.extraFlight, false);
    assert.equal(row.distanceBasis, 'geographic_estimate');
    assert.equal(row.confirmedRemunerableKm, null);
    assert.equal(row.km, 3789, 'geographic estimate from the existing coordinate table');
    assert.equal(salary.nightHours, 7);
    // Exactly 421 km per synthetic hour. Neither the 5-hour overlap nor
    // Sunday's 05–06 daytime hour may be counted twice or omitted.
    assert.equal(row.dayKm, 421, 'only Saturday 21–22 belongs to the base tariff');
    assert.equal(row.nightKm, 3368, 'seven night hours plus Sunday 05–06 once');
    assert.deepEqual({...row.estimatedKmBands}, {
      regularDay: 421, regularNight: 842, specialDay: 421, specialNight: 2105,
    });
    assert.equal(row.dayKm + row.nightKm, salary.kmTotal);
    assert.equal(salary.kmTotal, row.km);
    const reversed = structuredClone(roster);
    const [backLeg] = reversed.days[0].legs;
    [backLeg.origin, backLeg.destination] = [backLeg.destination, backLeg.origin];
    const [reverse] = calculateSalary(buildLegs(reversed), reversed).rows;
    assert.equal(reverse.km, row.km, 'straight-line fallback is symmetric');
    assert.equal(reverse.distanceBasis, 'geographic_estimate');
    assert.equal(reverse.confirmedRemunerableKm, null);
    assert.equal(row.dayProduction, 421 * reference.dayKm);
    assert.equal(row.nightProduction, 3368 * reference.nightKm);
    assert.equal(salary.production, row.dayProduction + row.nightProduction);
    assert.ok(Number.isNaN(salary.gross), 'a single flight cannot prove the complete monthly inventory');
    assert.equal(calculateSalary(events, {...roster, month: 2, days: []}).rows.length, 0);
    assert.equal(JSON.stringify(roster), initial);
    console.log('PASS', tz, 'one nominal flight · base 421 + premium 3368 = 3789 estimated km');
    for (const days of [repeatedRoute.days, repeatedRoute.days.toReversed()]) {
      const input = {...repeatedRoute, days};
      const projected = buildLegs(input).filter(event => event.kind === 'flight');
      assert.equal(projected.length, 3, 'preserve the second outbound on the next published day');
      const replay = calculateSalary([...projected, ...structuredClone(projected)], input);
      assert.equal(replay.sectors, 3, 'exact retry must not add sectors');
      assert.deepEqual(Array.from(replay.rows, row => [row.flight, row.iso]), [
        ['QA1000','2026-01-28'], ['QA1001','2026-01-29'], ['QA1000','2026-01-29'],
      ]);
      assert.ok(replay.rows[0].km > 0);
      assert.equal(replay.kmTotal, 3 * replay.rows[0].km);
    }
    console.log('PASS', tz, 'three stages on two nominal dates in both orders, one copy per occurrence');
    // One published day can itself contain two rotations of the same number.
    const day = repeatedRoute.days[0];
    for (const [first, back, last] of [
      [['21:30','22:30'], ['23:00','00:00'], ['00:30','01:30']],
      [['08:00','09:00'], ['09:30','10:30'], ['11:00','12:00']],
    ]) {
      const turns = {...repeatedRoute, days:[{...day, dutyReport:first[0] === '08:00' ? '07:00' : '20:30',
        dutyDebrief:last[1], legs:[
          leg('QA1000','POA','GRU',...first), leg('QA1001','GRU','POA',...back), leg('QA1000','POA','GRU',...last),
        ]}]};
      const events = buildLegs(turns);
      const result = calculateSalary([...events,...events], turns);
      assert.equal(result.sectors, 3, 'keep distinct returns to the same route in one duty');
      assert.equal(result.kmTotal, 3 * result.rows[0].km);
    }
    // The exact same departure can be printed under the previous APZ or the
    // departure day. Distinct publication dates do not make two departures.
    const outbound = leg('QA1000','POA','GRU','00:30','01:30');
    const overlapping = {...repeatedRoute, days:[
      {...day,dutyReport:'23:30',dutyDebrief:'02:00',legs:[outbound]},
      {...day,date:'29/01/2026',dutyReport:'00:00',dutyDebrief:'02:00',legs:[outbound]},
    ]};
    const same = calculateSalary(buildLegs(overlapping),overlapping);
    assert.equal(same.sectors, 1, 'same physical start repeated under two published dates');
    assert.equal(same.kmTotal, same.rows[0].km);
    // A late APZ and a new report date can describe the same local departure
    // day. A different clock alone cannot establish a second rotation.
    const stage = (report, flight, from, to, dep, arr) => ({
      ...day, date:'29/01/2026', dutyReport:report, dutyDebrief:arr,
      legs:[leg(flight,from,to,dep,arr)],
    });
    const later = stage('10:30','QA1000','POA','GRU','11:00','12:00');
    const late = stage('20:00','QA1000','POA','GRU','22:00','23:00');
    for(const days of [[overlapping.days[0],late],[late,overlapping.days[0]]]){
      const current = {...repeatedRoute,days};
      const result = calculateSalary(buildLegs(current),current);
      assert.equal(result.kmTotal,866,'the same operational date must not depend on the device timezone');
      assert.equal(result.rows[0].rotationPending,true);
    }
    const back = stage('01:45','QA1001','GRU','POA','02:15','03:45');
    const unrelated = stage('05:30','QA1002','FOR','POA','06:00','10:00');
    const via = stage('01:45','QA1003','GRU','FOR','02:00','05:00');
    const sameDay = stage('00:00','QA1000','POA','GRU','00:30','01:30');
    for (const [name, first, connections, count] of [
      ['adjacent publications', overlapping.days[0], [], 1],
      ['unrelated inbound', sameDay, [unrelated], 1],
      ['direct return', overlapping.days[0], [back], 2],
      ['connected return', sameDay, [via, unrelated], 2],
      ['distinct local days', day, [], 2],
    ]) {
      const ordered = [first, ...connections, later];
      for (const days of [ordered, ordered.toReversed()]) {
        const input = {...repeatedRoute, days};
        const projection = buildLegs(input).filter(event => event.kind === 'flight');
        assert.equal(projection.length, ordered.length, 'preserve the original schedule projection');
        const before = JSON.stringify(projection);
        const forecast = calculateSalary([...projection, ...structuredClone(projection)], input);
        const outboundRows = forecast.rows.filter(row => row.flight === 'QA1000');
        assert.equal(outboundRows.reduce((km,row) => km + row.km, 0), count * same.kmTotal, name);
        assert.equal(forecast.sectors, count + connections.length, name);
        assert.equal(forecast.dayKmTotal + forecast.nightKmTotal, forecast.kmTotal, name);
        assert.equal(forecast.rows.filter(row => row.rotationPending).length, count === 1 ? 1 : 0, name);
        assert.equal(JSON.stringify(projection), before, 'payroll leaves the source events intact');
      }
    }
    const unproven = {...repeatedRoute, days:[overlapping.days[0],back,later]};
    const clocks = buildLegs(unproven).map(event => event.flightNumber === 'QA1001'
      ? {...event, salaryClockKnown:false} : event);
    const partial = calculateSalary(clocks, unproven);
    assert.equal(partial.sectors, 2, 'an unconfirmed connection clock cannot prove a second outbound');
    assert.equal(partial.rows.find(row => row.flight === 'QA1001').timeKnown, false,
      'the connecting flight remains in the statement with its own missing time');
    assert.equal(partial.rows.find(row => row.flight === 'QA1000').rotationPending, true);
    assert.ok(!same.rows[0].rotationPending, 'an identical replay is not a conflicting clock');
    console.log('PASS', tz, 'operational date, unrelated inbound, direct and connected returns, replay');
    for (const versions of [
      [{...day,dutyReport:'20:30',legs:[leg('QA1000','POA','GRU','21:30','22:30')]},
       {...day,dutyReport:'21:00',legs:[leg('QA1000','POA','GRU','21:45','22:45')]}],
      [overlapping.days[0],{...overlapping.days[1],legs:[leg('QA1000','POA','GRU','00:45','01:45')]}],
    ]) {
      for (const days of [versions,versions.toReversed()]) {
        const revised = {...repeatedRoute,days};
        const corrected = calculateSalary(buildLegs(revised), revised);
        assert.equal(corrected.sectors, 1, 'overlapping corrections cannot pay twice');
        assert.equal(corrected.kmTotal, same.kmTotal);
      }
    }
    const [known] = buildLegs({...repeatedRoute, days:[day]});
    const incomplete = structuredClone(known);
    incomplete.leg.departureTime = '';
    incomplete.salaryClockKnown = false;
    incomplete.canonical.startDateTime = '2026-01-28T03:00:00.000Z';
    incomplete.canonical.endDateTime = '2026-01-29T02:00:00.000Z';
    for (const pair of [[known,incomplete],[incomplete,known]]) {
      const partial = calculateSalary(pair, repeatedRoute);
      assert.equal(partial.sectors, 1, 'an unproven midnight fallback cannot invent another sector');
      assert.equal(partial.rows[0].timeKnown, true, 'retain the existing higher-quality record');
    }
    const turns = {...repeatedRoute,days:[{...day, legs:[
      leg('QA1000','POA','GRU','21:30','22:30'),leg('QA1001','GRU','POA','23:00','00:00'),
      leg('QA1000','POA','GRU','00:30','01:30'),
    ]}]};
    const rotations = buildLegs(turns).filter(e => e.kind === 'flight');
    for (const group of [[...rotations,incomplete],[incomplete,...rotations.toReversed()]]) {
      const mixed = calculateSalary(group, turns);
      assert.equal(mixed.sectors, 3, 'one unproven duplicate cannot erase two complete rotations');
      assert.equal(mixed.kmTotal, 3 * same.kmTotal);
    }
    const withoutReturn = {...repeatedRoute,days:[
      {...day,dutyReport:'20:30',legs:[leg('QA1000','POA','GRU','21:30','22:30')]},
      {...day,dutyReport:'22:00',legs:[leg('QA1000','POA','GRU','23:30','00:30')]},
    ]};
    assert.equal(calculateSalary(buildLegs(withoutReturn), withoutReturn).sectors, 1,
      'different clocks alone cannot prove a second rotation on the same published day');
    const missing = structuredClone(overlapping);
    missing.days[1].legs[0] = {...outbound, departureTime:''};
    assert.equal(calculateSalary(buildLegs(missing), missing).sectors, 1,
      'a missing departure with the same published arrival is not a new rotation');
    console.log('PASS', tz, 'two rotations on one duty, overlapping publications and retries');
  }
} finally {
  if (originalTZ === undefined) delete process.env.TZ;
  else process.env.TZ = originalTZ;
}
