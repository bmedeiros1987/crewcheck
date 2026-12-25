import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// P0 #530: every assertion below must remain invariant across process.env.TZ.
async function loadBundledModule(entryPoint) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-p0-530-tz-'));
  const bundle = path.join(tmp, 'module.mjs');
  try {
    await build({ entryPoints: [entryPoint], bundle: true, platform: 'node', format: 'esm', outfile: bundle });
    return await import(pathToFileURL(bundle).href);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const mod = await loadBundledModule('client/src/lib/canonicalRoster.ts');
const roster = {
  crewName: 'Synthetic Crew', base: 'AAA', month: 9, year: 2026, rawText: '',
  days: [{
    date: '10/09/2026', dayNumber: 10, month: 9, year: 2026, dayOfWeek: 'qui',
    type: 'VOO', pairingCode: 'SYNTH', dutyReport: '17:30', dutyDebrief: '22:30',
    legs: [{ flightNumber: 'LA9001', origin: 'AAA', destination: 'BBB', departureTime: '18:00', arrivalTime: '21:00', presentationTime: '17:30' }],
    dutyHours: 5, flyingHours: 3, isNextDay: false, hotel: null, base: 'AAA', rawText: 'synthetic',
  }],
};
const events = mod.buildCanonicalRosterEvents(roster).filter(e => e.kind === 'flight');
assert.equal(events.length, 1);
assert.equal(events[0].startDateTime, '2026-09-10T21:00:00.000Z');
assert.equal(events[0].endDateTime, '2026-09-11T00:00:00.000Z');
const active = mod.selectNextRosterEvent(events, new Date('2026-09-10T22:00:00.000Z'));
assert.equal(active?.flightNumber, 'LA9001');
console.log(JSON.stringify({ start: events[0].startDateTime, end: events[0].endDateTime, active: active?.flightNumber }));

const continuity = await loadBundledModule('client/src/lib/rosterContinuity.ts');
const continuityRoster = {
  crewName: 'Synthetic Crew', base: 'AAA', month: 9, year: 2026, rawText: '',
  days: [
    {
      date: '10/09/2026', dayNumber: 10, month: 9, year: 2026, dayOfWeek: 'qui',
      type: 'VOO', pairingCode: 'SYNTH-A', dutyReport: '17:30', dutyDebrief: '22:30',
      legs: [{ flightNumber: 'LA9101', origin: 'AAA', destination: 'BBB', departureTime: '18:00', arrivalTime: '22:00', presentationTime: '17:30' }],
      dutyHours: 5, flyingHours: 4, isNextDay: false, hotel: null, base: 'AAA', rawText: 'synthetic A',
    },
    {
      date: '11/09/2026', dayNumber: 11, month: 9, year: 2026, dayOfWeek: 'sex',
      type: 'VOO', pairingCode: 'SYNTH-B', dutyReport: '10:30', dutyDebrief: '13:00',
      legs: [{ flightNumber: 'LA9102', origin: 'BBB', destination: 'AAA', departureTime: '11:00', arrivalTime: '12:30', presentationTime: '10:30' }],
      dutyHours: 2.5, flyingHours: 1.5, isNextDay: false, hotel: null, base: 'AAA', rawText: 'synthetic B',
    },
  ],
};
const continuityDays = continuity.completeContinuityDays(continuityRoster.days, continuityRoster);
const inferred = continuityDays.find(day => day.continuityInferred);
assert.ok(inferred, 'intervalo de 12h entre jornadas no mesmo local deve produzir continuidade inferida');
assert.equal(inferred.date, '10/09/2026', 'data operacional da continuidade deve permanecer em 10/09 em qualquer TZ do runtime');
assert.equal(inferred.dutyReport, '22:30');
assert.equal(inferred.dutyDebrief, '10:30');
assert.equal(inferred.continuityStart, '2026-09-11T01:30:00.000Z');
assert.equal(inferred.continuityEnd, '2026-09-11T13:30:00.000Z');
assert.equal(inferred.isNextDay, true);
console.log(JSON.stringify({ tz: process.env.TZ, continuityDate: inferred.date, continuityStart: inferred.continuityStart, continuityEnd: inferred.continuityEnd }));

const compliance = await loadBundledModule('client/src/lib/complianceEngine.ts');
const boundaryRoster = {
  crewName: 'Synthetic Crew', base: 'AAA', month: 9, year: 2026, rawText: '',
  days: [
    {
      date: '01/09/2026', dayNumber: 1, month: 9, year: 2026, dayOfWeek: 'ter',
      type: 'OTHER', pairingCode: 'CRM', dutyReport: '00:00', dutyDebrief: '02:00',
      dutyHours: 2, flyingHours: 0, isNextDay: false, hotel: null, base: 'AAA', legs: [], rawText: 'CRM synthetic',
    },
    {
      date: '08/09/2026', dayNumber: 8, month: 9, year: 2026, dayOfWeek: 'ter',
      type: 'VOO', pairingCode: 'SYNTH', dutyReport: '00:00', dutyDebrief: '01:00',
      dutyHours: 1, flyingHours: 1, isNextDay: false, hotel: null, base: 'AAA', rawText: 'synthetic flight',
      legs: [{ flightNumber: 'LA9002', origin: 'AAA', destination: 'BBB', departureTime: '00:00', arrivalTime: '01:00', presentationTime: '00:00' }],
    },
  ],
};
const complianceResult = compliance.analyzeCompliance(boundaryRoster);
assert.equal(complianceResult.metrics.maxNightOps168hCount, 1, 'janela semiaberta: ocorrência exatamente +168h inicia a próxima janela e deve permanecer invariável por TZ');
console.log(JSON.stringify({ tz: process.env.TZ, maxNightOps168hCount: complianceResult.metrics.maxNightOps168hCount }));
