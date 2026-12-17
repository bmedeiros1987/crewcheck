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
    const [leg] = reversed.days[0].legs;
    [leg.origin, leg.destination] = [leg.destination, leg.origin];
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
  }
} finally {
  if (originalTZ === undefined) delete process.env.TZ;
  else process.env.TZ = originalTZ;
}
