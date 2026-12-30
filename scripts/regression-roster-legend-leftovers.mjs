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
  // A standby and a day off printed without hours are duties, not the legend.
  const on = (date, list) => list.map(item => ({ ...item, date }));
  assert.deepEqual(read([...on('12/12/2026', [day('MT', 'Sat 12-Dec-2026 MT'), day('HSB', 'HSB'), day('DO', 'DO')]), off]), ['DO', 'DO', 'HSB', 'MT'], 'the legend only reaches the last day');
  assert.deepEqual(read([off, day('HSB', 'HSB BSB'), day('DR', 'DR BSB')]), ['DO', 'DR', 'HSB'], 'the printed base marks a duty');
  assert.deepEqual(read([off, day('HSB', 'HSB', { publishedWithoutClock: true }), day('DR', 'DR', { publishedWithoutClock: true }), ...legend]), ['DO', 'DR', 'HSB'], 'what the reader found on the duty line stays, and the legend still leaves');
  const again = days => { const normalized = normalizeRosterDays({ crewName: 'SYNTHETIC', crewId: 'SYN', base: 'BSB', month: 12, year: 2026, days }); return normalizeRosterDays(JSON.parse(JSON.stringify(normalized))).days.map(d => d.pairingCode).sort(); };
  assert.deepEqual(again([off, day('HSB', 'HSB', { publishedWithoutClock: true }), day('DR', 'DR', { publishedWithoutClock: true })]), ['DO', 'DR', 'HSB'], 'saving and opening again keeps them');
  console.log('PASS legend codes are not duties of the last day; published duties, single codes and unknown sources stay');
} finally { modules.cleanup(); }
