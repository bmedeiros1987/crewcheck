// Siglas da legenda do PDF gravadas como atividades do último dia não são programação. Dados fictícios.
import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';
const modules = loadClientModules({ files: ['client/src/lib/canonicalRoster.ts'], prefix: 'legend-leftovers-' });
try {
  const { normalizeRosterDays } = modules.load('canonicalRoster');
  const day = (code, rawText, extra = {}) => ({ date: '31/12/2026', type: code, pairingCode: code, base: 'BSB', dutyReport: null, dutyDebrief: null, legs: [], rawText, ...extra });
  const read = days => normalizeRosterDays({ crewName: 'SYNTHETIC', crewId: 'SYN', base: 'BSB', month: 12, year: 2026, days }).days.map(d => d.pairingCode).sort();
  const off = day('DO', 'Thu 31-Dec-2026 DO');
  const legend = ['ASB', 'HSBE', 'HSB'].map(code => day(code, code));
  assert.deepEqual(read([off, ...legend]), ['DO'], 'legend codes leave the last day');
  const standby = day('HSB', '31-Dec-2026 HSB BSB 10:00 BSB 22:00', { dutyReport: '10:00', dutyDebrief: '22:00' });
  assert.deepEqual(read([standby, ...legend, day('DO', 'DO')]), ['HSB'], 'the published duty stays, with its clock');
  assert.deepEqual(read([off, day('ASB', 'ASB')]), ['ASB', 'DO'], 'a single code is never discarded');
  assert.deepEqual(read(legend).length, 3, 'without the published line of that day nothing is discarded');
  assert.deepEqual(read([off, day('ASB', ''), day('HSB', '')]).length, 3, 'without source text nothing is discarded');
  console.log('PASS legend codes are not duties of the last day; published duties, single codes and unknown sources stay');
} finally { modules.cleanup(); }
