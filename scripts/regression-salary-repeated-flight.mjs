import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import ts from 'typescript';

// Run from the repository root after prepare:v139. Keep the actual canonical
// projection, distance table, clock and salary calculator. Only
// unrelated itinerary labels/presentation controls are stubbed. No account.
const source = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
const home = ts.createSourceFile('Home.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const modules = new Set([
  'authClient', 'brazilNationalHolidays', 'canonicalRoster', 'cabinSalaryRateReference', 'financialJourneyGrouping',
  'financialMonthlySettings', 'financialReserveCredits', 'financialRules', 'financialSettingStore',
  'financialStatementLearning', 'monthlySalaryInputs', 'notificationPreferences', 'rosterComparison',
  'rosterDisplayDate', 'salaryActivityEvidence', 'salaryDisplayBasis', 'salaryDsrConsumer', 'salaryKmClock', 'airportDistancePoints', 'chiefGratification',
  'personalFixedPay', 'cabinFunction',
]);
const names = new Set([
  'AIRPORT_MAP_POINTS', 'storage', 'pad2', 'safe', 'dateChip', 'airportPoint', 'routeDistanceKm',
  'flightDistanceKmFromEvent', 'buildLegs', 'dedupeProjectedLegs', 'projectedFlightQuality',
  'eventStartDateTime', 'eventEndDateTime', 'durationHours', 'isOperationalEvent', 'flightWorkType',
  'financialFlightRule', 'financialEventCode', 'nightHoursInsideWindow', 'isSundayOrConfiguredHoliday','isSpecialSalaryDate',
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
let saved = () => null;
const sandbox = {
  Date, Intl, localStorage: { getItem: key => saved(key) },
  applyPresentationManagement: event => event, addMinutesToTime: () => '',
  city: code => code, normalizedAirlineCode: () => 'QA', airlineNameFor: () => 'Synthetic',
};
vm.runInNewContext(built.outputFiles[0].text, sandbox);
const {buildLegs, calculateSalary} = sandbox.subject;

const baseDay = {
  date: '31/01/2026', year: 2026, month: 1, type: 'VOO', pairingCode: 'SYNTHETIC',
  rawText: '', dutyReport: '20:00', dutyDebrief: '06:30',
  dutyReportSource: 'published', dutyDebriefSource: 'published', legs: [],
};
// The first and last outbound legs have the same flight number. Their
// instants fall on the same UTC date but on two published operational days.
const leg = (flightNumber, origin, destination, departureTime, arrivalTime) =>
  ({flightNumber, origin, destination, departureTime, arrivalTime, workType:'OP'});
const repeatedRoute = {year:2026, month:1, rank:'CC', days:[
  {...baseDay, date:'28/01/2026', dutyReport:'21:00', dutyDebrief:'23:30',
    legs:[leg('QA1000','POA','GRU','22:00','23:00')]},
  {...baseDay, date:'29/01/2026', dutyReport:'16:00', dutyDebrief:'20:30',
    legs:[leg('QA1001','GRU','POA','17:00','18:00'),leg('QA1000','POA','GRU','19:00','20:00')]},
]};
const originalTZ = process.env.TZ;
try {
  for (const tz of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
    process.env.TZ = tz;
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

// Chief profile on the real calculation: regular legs only, exceptions kept, KM untouched.
const settings = {};
saved = key => key === 'crewcheck_auth_token' ? 'synthetic' : key === 'crewcheck_auth_user' ? '{"id":"synthetic-qa"}'
  : settings[key.split(':').pop()] ?? null;
const chiefRoster = {...repeatedRoute, days:[
  {...baseDay, date:'20/01/2026', dutyReport:'07:00', dutyDebrief:'12:30', legs:[
    leg('QA1000','POA','GRU','08:00','09:00'), leg('QA1001','GRU','POA','09:30','10:30'),
    {...leg('QA1002','POA','GRU','11:00','12:00'), workType:'PS'}]},
  {...baseDay, type:'CANCEL', date:'22/01/2026', dutyReport:'07:00', dutyDebrief:'09:30', legs:[leg('QA1003','POA','GRU','08:00','09:00')]},
]};
const estimate = () => { const result = calculateSalary(buildLegs(chiefRoster), chiefRoster); return {result, marks:Array.from(result.rows, row => row.chiefEligible)}; };
// One ACT salary per function (3.013,65 x 1,0209): the chief needs only the mark.
settings.crewcheck_act_chief_months = '["2026-01"]';
const actPay = over => { const roster = {...chiefRoster, airline:'LA', ...over}; const {config, chief} = calculateSalary(buildLegs(roster), roster); return {base: config.baseConfigured ? config.basePay : null, act: config.baseFromAct, chief}; };
assert.equal(actPay().base, 3076.64); assert.equal(actPay().act, true); assert.ok(actPay().chief > 3076.64 * .4 / 30);
for (const over of [{airline:'QA'}, {airline:undefined}, {rank:undefined}, {rank:'QA?'}]) assert.equal(actPay(over).base, null, 'unknown company or function presumes nothing');
settings.crewcheck_salary_base_brl = '3000';
assert.equal(actPay().base, 3000); assert.equal(actPay().act, false, 'the typed amount wins');
delete settings.crewcheck_act_chief_months;
const plain = estimate();
assert.deepEqual(plain.marks, [false,false,false,false], 'no profile, nothing is marked');
settings.crewcheck_act_chief_profile = '1';
assert.deepEqual(estimate().marks, plain.marks, 'the earlier all-months switch marks nothing');
settings.crewcheck_act_chief_months = '["2025-12","2026-02"]';
assert.deepEqual(estimate().marks, plain.marks, 'a month the user did not choose is never presumed');
settings.crewcheck_act_chief_months = '["2026-01"]';
const profile = estimate();
assert.deepEqual(profile.marks, [true,true,false,false], 'extra and cancelled flights are not pre-marked');
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-6, value + ' != ' + expected);
near(profile.result.chief, 40 + (profile.result.rows[0].production + profile.result.rows[1].production) * .1);
for (const key of ['kmTotal','production','reserve','standby']) assert.equal(profile.result[key], plain.result[key], key + ' does not depend on the chief mark');
settings.crewcheck_act_chief_legs = JSON.stringify({[profile.result.rows[0].chiefKey]:false});
const exception = estimate();
assert.deepEqual(exception.marks, [false,true,false,false], 'the unmarked flight stays out');
near(exception.result.chief, 40 + exception.result.rows[1].production * .1);
// CCM in the profile needs no month: same amounts, and the exception above still wins.
delete settings.crewcheck_act_chief_months; settings.crewcheck_act_cabin_function = 'ccm';
near(estimate().result.chief, exception.result.chief);
delete settings.crewcheck_act_chief_legs; near(estimate().result.chief, profile.result.chief);
settings.crewcheck_act_cabin_function = 'cms'; assert.equal(estimate().result.chief, plain.result.chief);
delete settings.crewcheck_act_cabin_function; settings.crewcheck_act_chief_months = '["2026-01"]';
console.log('PASS chief profile pre-marks regular flights and keeps exceptions');

// Instruction: the switch alone pays nothing; marked legs pay one share per duty and move nothing else.
settings.crewcheck_instructor = '1';
const switched = estimate();
assert.equal(switched.result.instructorPay, 0, 'the switch does not add every flight');
settings.crewcheck_act_instruction_legs = JSON.stringify(Object.fromEntries(switched.result.rows.slice(0, 2).map(row => [row.legKey, true])));
const taught = estimate();
near(taught.result.instructorPay, 20);
for (const key of ['kmTotal','production','chief','reserve','standby']) assert.equal(taught.result[key], switched.result[key], key + ' does not depend on instruction');
settings.crewcheck_act_instructor_sector_brl = '7';
near(estimate().result.instructorPay, 14);
settings.crewcheck_instructor = '0';
assert.equal(estimate().result.instructorPay, 0, 'switched off, marks are kept but not paid');
console.log('PASS instruction counts only marked flights, once per duty');
