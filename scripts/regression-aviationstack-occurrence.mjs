import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import * as policy from '../shared/gate-query-day.mjs';
import * as injection from '../server/cirium-radar-injection.mjs';
import * as fields from '../shared/radar-field-evidence.mjs';
import { selectAviationstackOccurrence } from '../server/aviationstack-occurrence.mjs';

// Real adapter -> race -> public projection -> card resolver. Synthetic flight, transport and clock.
const ast = ts.createSourceFile('server.mjs', fs.readFileSync('server.mjs', 'utf8'), 99, true, ts.ScriptKind.JS);
const source = ['firstKnown', 'normalizeFlightRaw', 'buildFlightContext', 'providerAviationstack', 'requestAviationstack', 'scoreRadar', 'publicRadarPayload', 'runRadarRace']
  .map(name => { const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name); assert(fn, name); return fn.getText(ast); }).join('\n');
const now = Date.parse('2032-10-21T16:45:00Z');
const occurrence = { flight: 'LA9901', origin: 'BSB', destination: 'AJU', departureDate: '2032-10-21', scheduledDepartureUtc: '2032-10-21T17:40:00.000Z' };
let data, calls = 0, failures = 0;
const scope = vm.createContext({ radarQuota:{run:async(_provider,_identity,{call,ready})=>ready()?call():null,usage:()=>null}, ...policy, ...injection, ...fields, selectAviationstackOccurrence, gateQueryDay: evidence => policy.gateQueryDay(evidence, now),
  Date: class extends Date { static now() { return now; } }, URL, setTimeout, clearTimeout,
  process: { env: { CREWCHECK_RADAR_TIMEOUT_MS: '800' } }, envAny: keys => keys.includes('AVIATIONSTACK_API_KEY') ? 'SYNTHETIC_ONLY' : '',
  providerAvailable: () => true, markProvider: (_name, ok) => { if (!ok) failures++; },
  jsonFetch: async () => { calls++; return { response: { ok: true, status: 200 }, payload: { data } }; },
  providerFlightAware: async () => null, providerCustom: async () => null, providerAirLabs: async () => null, providerAeroDataBox: async () => null,
  configuredProviders: () => [{ key: 'aviationstack', available: true }] });
vm.runInContext(source, scope);

const row = (day, dep = {}, arr = {}) => ({ flight_status: 'scheduled', flight: { iata: 'LA9901', icao: 'LAN9901' },
  departure: { iata: 'BSB', timezone: 'America/Sao_Paulo', gate: 'QA7', scheduled: `${day}T14:40:00+00:00`, estimated: `${day}T14:55:00+00:00`, actual: null, ...dep },
  arrival: { iata: 'AJU', timezone: 'America/Maceio', gate: 'QA99', scheduled: `${day}T16:50:00+00:00`, ...arr } });
const today = row('2032-10-21'), yesterday = row('2032-10-20', { gate: 'QA1' }), tomorrow = row('2032-10-22', { gate: 'QA2' });
const query = () => scope.runRadarRace({ ...scope.buildFlightContext('LA9901'), gateQueryEvidence: occurrence }, 'BSB', 'AJU');

const bundle = await build({ stdin: { contents: "export { resolveNextFlightGate } from './client/src/lib/nextFlightGate';", resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
const mod = { exports: {} }; Function('module', 'exports', 'require', bundle.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const event = { id: 'synthetic', kind: 'flight', flightNumber: 'LA9901', origin: 'BSB', destination: 'AJU', departure: '14:40', day: { date: '21/10/2032' }, canonical: { startDateTime: occurrence.scheduledDepartureUtc } };

const accepted = [
  ['wall clock labelled +00:00', [today]],
  ['other days listed first', [tomorrow, yesterday, today]],
  ['other route of the same number', [row('2032-10-21', { iata: 'GRU' }), today]],
  ['true UTC instant', [row('2032-10-21', { scheduled: '2032-10-21T17:40:00+00:00', estimated: '2032-10-21T17:55:00+00:00' })]],
];
for (const [name, rows] of accepted) {
  data = rows; const result = await query();
  assert.equal(result.ok, true, name); assert.equal(result.gate, 'QA7', name);
  assert.equal(Date.parse(result.departure), Date.parse('2032-10-21T17:55:00Z'), 'estimate is never three hours off: ' + name);
  const card = mod.exports.resolveNextFlightGate({ event, radar: { ...result, sourceOrigin: result.origin, sourceDestination: result.destination, updatedAt: result.sourceReceivedAt }, now });
  assert.equal(card.gate, 'QA7', name); assert.equal(card.gateSource, 'reported', 'still provider-reported, never confirmed: ' + name);
}
data = [today]; assert.equal(Date.parse((await query()).arrival), Date.parse('2032-10-21T19:50:00Z'), 'arrival uses the destination zone');
data = [row('2032-10-21', {}, { timezone: null })]; assert(!(await query()).arrival, 'an unconvertible arrival is dropped, not shifted');

const rejected = [
  ['no rows', []], ['only other days', [yesterday, tomorrow]], ['duplicated occurrence', [today, today]],
  ['other time', [row('2032-10-21', { scheduled: '2032-10-21T14:45:00+00:00' })]],
  ['zone disagrees with the airport', [row('2032-10-21', { timezone: 'America/Manaus' })]],
  ['zone missing', [row('2032-10-21', { timezone: null })]],
  ['clock without the fixed label', [row('2032-10-21', { scheduled: '2032-10-21T14:40:00' })]],
  ['missing schedule', [row('2032-10-21', { scheduled: null })]],
  ['other flight', [{ ...today, flight: { iata: 'LA9902' } }]],
  ['other destination', [row('2032-10-21', {}, { iata: 'SSA' })]],
];
for (const [name, rows] of rejected) { data = rows; const result = await query(); assert.equal(result.ok, false, name); assert(!result.gate, name); }
assert.equal(failures, 0, 'a valid answer without this occurrence never pauses the provider');
assert.equal(calls, accepted.length + 2 + rejected.length, 'one request per query, as before');
console.log(`PASS AviationStack occurrence: ${accepted.length} accepted, ${rejected.length} rejected, adapter -> race -> card, zero network (${process.env.TZ || 'UTC'})`);
