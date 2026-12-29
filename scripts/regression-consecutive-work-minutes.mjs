// CC-R009: the alert for more than 6 periods of 24h without a formal day off starts at the
// first minute past 144h. Runs the real engine on prepared source (node scripts/v139/apply.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-consecutive-'));
const day = (number, report, debrief) => ({
  date: `${String(number).padStart(2, '0')}/06/2026`, type: 'CRM', pairingCode: 'CRM', base: 'BSB', legs: [],
  dutyReport: report, dutyDebrief: debrief, dutyHours: null, flyingHours: null, isNextDay: false, hotel: null,
});
const roster = (days) => ({ crewId: '900001', crewName: 'SYNTHETIC OWNER', year: 2026, month: 6, base: 'BSB', rank: 'CC', rawText: 'SYNTHETIC', days });

try {
  const outfile = path.join(dir, 'engine.mjs');
  await build({ entryPoints: ['client/src/lib/complianceEngine.ts'], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent',
    define: { 'import.meta.env': '{}' }, alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') } });
  const { analyzeCompliance } = await import(pathToFileURL(outfile).href);
  const alertFor = (days) => analyzeCompliance(roster(days)).alerts.find((alert) => alert.title.startsWith('Mais de 6 períodos de 24h'));
  // First report on the 1st at 08:00; the sequence ends on the 7th at the given time.
  const sequence = (end) => [day(1, '08:00', '12:00'), day(4, '08:00', '12:00'), day(7, '07:00', end)];

  for (const [end, length] of [['07:59', null], ['08:00', null], ['08:01', '144h01'], ['08:02', '144h02'], ['08:03', '144h03'], ['09:30', '145h30']]) {
    const alert = alertFor(sequence(end));
    assert.equal(Boolean(alert), length !== null, `fim ${end}`);
    if (length) assert.match(alert.description, new RegExp(`: ${length} entre`), 'o texto mostra o excesso que gerou o alerta');
  }

  // A published day off still ends the sequence, and the longest sequence is the one reported.
  const dayOff = (number) => ({ ...day(number, null, null), type: 'DO', pairingCode: 'DO' });
  assert.equal(alertFor([day(1, '08:00', '12:00'), dayOff(4), day(7, '07:00', '08:02')]), undefined);
  const longest = alertFor([day(1, '08:00', '12:00'), { ...dayOff(7), dutyReport: '08:02' }, day(9, '08:00', '12:00'), day(12, '08:00', '12:00'), day(15, '07:00', '08:04')]);
  assert.match(longest.description, /^09\/06\/2026 a 15\/06\/2026: 144h04 entre/);
  console.log('PASS 6 x 24h limit compared in minutes; days off and longest sequence preserved', process.env.TZ || '');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
