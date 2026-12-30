import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import ts from 'typescript';

// Use Home's real canonical projection. Only labels and presentation overrides
// are stubbed. No account, clock, fare table or remote roster is required.
const home = ts.createSourceFile('Home.tsx', fs.readFileSync('client/src/pages/Home.tsx', 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set([
  'buildLegs', 'dedupeProjectedLegs', 'projectedFlightQuality', 'durationHours', 'eventStartDateTime',
  'eventEndDateTime', 'safe', 'dateChip', 'pad2',
]);
const parts = home.statements.filter(node => {
  if (ts.isImportDeclaration(node)) return ['@/lib/canonicalRoster', '@/lib/rosterDisplayDate'].includes(node.moduleSpecifier.text);
  return ts.isFunctionDeclaration(node) && names.delete(node.name?.text);
});
assert.deepEqual([...names], [], 'missing Home producer');
const built = await build({
  stdin: {
    contents: parts.map(node => node.getText(home)).join('\n') + '\nglobalThis.subject = { buildLegs, dedupeProjectedLegs };',
    loader: 'tsx', resolveDir: process.cwd(),
  },
  alias: { '@': path.resolve('client/src') }, platform: 'node', format: 'cjs', bundle: true, write: false,
});
const sandbox = {
  Date, Intl, applyPresentationManagement: event => event, addMinutesToTime: () => '',
  city: code => code, normalizedAirlineCode: () => 'QA', airlineNameFor: () => 'Synthetic',
};
vm.runInNewContext(built.outputFiles[0].text, sandbox);
const { buildLegs, dedupeProjectedLegs } = sandbox.subject;

const leg = (flightNumber, origin, destination, departureTime, arrivalTime) =>
  ({ flightNumber, origin, destination, departureTime, arrivalTime, workType: 'OP' });
const outbound = (start, end) => leg('QA1000', 'POA', 'GRU', start, end);
const day = (date, dutyReport, dutyDebrief, ...legs) => ({
  date: date + '/01/2026', year: 2026, month: 1, type: 'VOO', pairingCode: 'SYNTHETIC', rawText: '',
  dutyReport, dutyDebrief, dutyReportSource: 'published', dutyDebriefSource: 'published', legs,
});
const first = day(28, '21:00', '23:30', outbound('22:00', '23:00'));
const next = day(29, '16:00', '20:30', leg('QA1001', 'GRU', 'POA', '17:00', '18:00'), outbound('19:00', '20:00'));
const midnight = day(28, '23:30', '02:00', outbound('00:30', '01:30'));
const reprint = day(29, '00:00', '02:00', outbound('00:30', '01:30'));
const later = day(29, '20:00', '23:30', outbound('22:00', '23:00'));
const inbound = origin => day(29, '01:45', '04:00', leg('QA1001', origin, 'POA', '02:15', '03:45'));
const originalTZ = process.env.TZ;
try {
  for (const zone of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
    process.env.TZ = zone;
    for (const [reason, source, displayed, selected, pending] of [
      ['same UTC day, separate published departures', [first, next], 3, 3, 0],
      ['one flight printed under two report dates', [midnight, reprint], 1, 1, 0],
      ['same operational day, no return', [midnight, later], 2, 1, 1],
      ['unrelated inbound', [midnight, inbound('FOR'), later], 3, 2, 1],
      ['confirmed return', [midnight, inbound('GRU'), later], 3, 3, 0],
    ]) {
      for (const days of [source, source.toReversed()]) {
        const events = buildLegs({ year: 2026, month: 1, rank: 'CC', days }).filter(row => row.kind === 'flight');
        assert.equal(events.length, displayed, reason);
        const before = JSON.stringify(events);
        const uncertain = new Set();
        const retained = dedupeProjectedLegs([...events, ...structuredClone(events)], uncertain);
        assert.equal(retained.length, selected, reason);
        if (source[0] === first) {
          assert.deepEqual(Array.from(retained, row => row.date.toISOString()), [
            '2026-01-29T01:00:00.000Z', '2026-01-29T20:00:00.000Z', '2026-01-29T22:00:00.000Z',
          ], 'all three departures belong to the same UTC date');
        }
        assert.equal(uncertain.size, pending, reason);
        for (const row of uncertain) assert.ok(retained.includes(row) && row.flightNumber === 'QA1000', reason);
        assert.equal(JSON.stringify(events), before, 'selection leaves the published schedule intact');
      }
    }
    console.log('PASS', zone, 'projected departures, midnight, replay and return evidence in both orders');
  }
} finally {
  if (originalTZ === undefined) delete process.env.TZ;
  else process.env.TZ = originalTZ;
}
