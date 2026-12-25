// Online courses never open the departure planner; in-person training always does. Synthetic data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'online-training-')), entry = path.join(dir, 'entry.ts'), outfile = path.join(dir, 'entry.mjs');
const lib = name => JSON.stringify(path.resolve('client/src/lib', name));
fs.writeFileSync(entry, `export * from ${lib('scheduleActivityClassification.ts')};export { ROSTER_CODES } from ${lib('rosterCodes.ts')};export { buildCanonicalRosterEvents } from ${lib('canonicalRoster.ts')};`);
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', alias: { '@': path.resolve('client/src') } });
const { ROSTER_CODES, buildCanonicalRosterEvents, isSmartDepartureEligible, isProgramScheduleActivity } = await import(outfile);

const activity = (code, { type = code, rawText = `${code} 08:00 12:00`, title = code } = {}) => {
  const day = { date: '10/03/2032', dayNumber: 10, month: 3, year: 2032, type, pairingCode: code, rawText, legs: [], dutyReport: '08:00', dutyDebrief: '12:00', dutyReportSource: 'published', dutyDebriefSource: 'published' };
  return { canonical: buildCanonicalRosterEvents({ base: 'GRU', month: 3, year: 2032, days: [day] })[0], day, kind: 'duty', title, flightNumber: code, presentation: '08:00' };
};
const online = [], inPerson = [];
for (const { code, description } of Object.values(ROSTER_CODES)) {
  if (/^(?:EAD\b|\[Online|(?:Corporate )?Online\b)/i.test(description)) online.push(code);
  else if (/presencial/i.test(description)) inPerson.push(code);
}
assert.ok(online.length >= 16 && inPerson.length >= 7, 'the glossary still describes both kinds');
for (const code of online) {
  assert.equal(isSmartDepartureEligible(activity(code)), false, `${code} is online`);
  assert.equal(isSmartDepartureEligible(activity(code, { type: 'CRM' })), false, `${code} imported as a generic CRM`);
  assert.equal(isProgramScheduleActivity(activity(code)), true, `${code} still counts as a program`);
}
for (const code of [...inPerson, 'CRM', 'CRMBSB', 'SIM_JJ', 'TRNG']) assert.equal(isSmartDepartureEligible(activity(code)), true, `${code} needs the trip`);
assert.equal(isSmartDepartureEligible(activity('CBF', { rawText: 'CBF PRESENCIAL 08:00 12:00' })), true, 'an explicit in-person mark wins');
assert.equal(isSmartDepartureEligible(activity('CBF', { title: 'CBF + MCK' })), true, 'a day with an in-person part needs the trip');
console.log(`PASS online training: ${online.length} online codes without departure, ${inPerson.length} in-person codes with it`);
