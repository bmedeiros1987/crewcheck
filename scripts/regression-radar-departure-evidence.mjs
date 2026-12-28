import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import * as policy from '../shared/gate-query-day.mjs';
import * as injection from '../server/cirium-radar-injection.mjs';
import * as fields from '../shared/radar-field-evidence.mjs';
import { fetchCiriumFlexOccurrence } from '../server/cirium-flex-radar.mjs';
import { selectAeroDataBoxOccurrence } from '../server/aerodatabox-occurrence.mjs';
import { selectAviationstackOccurrence } from '../server/aviationstack-occurrence.mjs';
import { runCiriumFlightAwareSequence, sequentialRadarProjection } from '../server/radar-sequential.mjs';

// Real adapters, race, public payload and app reader. Rows, clock and transport are synthetic; nothing leaves.
globalThis.fetch = () => { throw new Error('no external call'); };
const text = fs.readFileSync('server.mjs', 'utf8'), ast = ts.createSourceFile('server.mjs', text, 99, true, ts.ScriptKind.JS);
const names = ['firstKnown', 'normalizeFlightRaw', 'buildFlightContext', 'normalizeFlightAwareFlight', 'providerFlightAware', 'providerCustom', 'providerAviationstack', 'requestAviationstack', 'providerAirLabs', 'requestAirLabs', 'providerAeroDataBox', 'requestAeroDataBox', 'scoreRadar', 'publicRadarPayload', 'runRadarRace'];
// The prepared source adds its own FlightAware selection helpers.
for (const node of ast.statements) if (ts.isFunctionDeclaration(node) && ['radarAirportCode', 'flightAwareAirport', 'flightAwareScheduledDeparture', 'flightAwareOccurrenceRank', 'selectFlightAwareOccurrence'].includes(node.name?.text)) names.push(node.name.text);
const code = names.map(name => { const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name); assert(fn, name); return fn.getText(ast); }).join('\n');
const scheduledDepartureUtc = '2032-10-21T10:00:00.000Z', now = Date.parse('2032-10-21T10:20:00Z');
const identity = { flight: 'LA8138', origin: 'GRU', destination: 'SSA', departureDate: '2032-10-21', scheduledDepartureUtc };
const KEYS = { flightaware: 'FLIGHTAWARE_AEROAPI_KEY', custom: 'CREWCHECK_FLIGHT_STATUS_URL', aviationstack: 'AVIATIONSTACK_API_KEY', airlabs: 'AIRLABS_API_KEY', aerodatabox: 'AERODATABOX_API_KEY' };
let active = '', body;
const quota = { run: async (_p, _i, { call, ready }) => ready() ? call() : null, runKeys: async (_i, [{ call, ready }]) => ready() ? call() : null };
const scope = vm.createContext({ ...policy, ...injection, ...fields, sequentialRadarProjection, selectAeroDataBoxOccurrence, selectAviationstackOccurrence, customGateSourceUpdate: () => null,
  gateQueryDay: evidence => policy.gateQueryDay(evidence, now), Date: class extends Date { static now() { return now; } }, setTimeout, clearTimeout, URL,
  process: { env: { CREWCHECK_RADAR_TIMEOUT_MS: '800', RADAR_FLIGHTAWARE_FALLBACK_ENABLED: 'true' } }, envAny: keys => keys.includes(KEYS[active]) ? 'https://fixture.invalid/{flight}' : '',
  AIRLABS_KEYS: [{ provider: 'airlabs', env: 'AIRLABS_API_KEY' }], radarQuota: quota, providerAvailable: () => true, markProvider: () => {}, configuredProviders: () => [],
  jsonFetch: async () => ({ response: { ok: true, status: 200 }, payload: structuredClone(body) }) });
vm.runInContext(code, scope);
const plain = value => JSON.parse(JSON.stringify(value));
const ask = async (provider, payload) => { active = provider; body = payload; const out = await scope.runRadarRace({ ...scope.buildFlightContext('LA8138'), gateQueryEvidence: identity }, 'GRU', 'SSA'); assert.equal(out.ok, true, provider); return plain(out); };
const proof = (value, provider, receivedAt = now) => ({ value, provider, receivedAt: new Date(receivedAt).toISOString(), scheduledDepartureUtc });

const airlabs = over => ({ response: { flight_iata: 'LA8138', dep_iata: 'GRU', arr_iata: 'SSA', dep_time: '2032-10-21 07:00', dep_time_utc: '2032-10-21 10:00', status: 'scheduled', dep_gate: '18', ...over } });
const flightaware = over => ({ flights: [{ ident: 'LAN8138', status: 'Scheduled', scheduled_out: '2032-10-21T10:00:00Z', origin: { code_iata: 'GRU' }, destination: { code_iata: 'SSA' }, ...over }] });
const aerodatabox = over => [{ number: 'LA 8138', status: 'Scheduled', departure: { airport: { iata: 'GRU' }, scheduledTime: { utc: '2032-10-21 10:00Z', local: '2032-10-21 07:00-03:00' }, ...over }, arrival: { airport: { iata: 'SSA' } } }];
// A reported time travels with its source, receipt and published departure. A copy of the schedule never does.
for (const [provider, make, over, value] of [
  ['airlabs', airlabs, { dep_estimated: '2032-10-21 07:45' }, '2032-10-21 07:45'],
  ['flightaware', flightaware, { estimated_out: '2032-10-21T10:45:00Z' }, '2032-10-21T10:45:00Z'],
  ['aerodatabox', aerodatabox, { revisedTime: { utc: '2032-10-21 10:45Z', local: '2032-10-21 07:45-03:00' } }, '2032-10-21 07:45-03:00']]) {
  const told = await ask(provider, make(over)), copy = await ask(provider, make({}));
  assert.equal(told.departure, value);
  assert.deepEqual(told.departureEvidence, { status: proof(told.status, provider), departure: proof(value, provider) }, provider);
  assert.ok(copy.departure);
  assert.deepEqual(copy.departureEvidence, { status: proof(copy.status, provider) }, provider + ' schedule copy');
}
// An answer without status states none; a source without a documented clock states nothing.
assert.equal((await ask('airlabs', airlabs({ status: undefined }))).departureEvidence, null);
assert.equal((await ask('aviationstack', { data: [{ flight: { iata: 'LA8138' }, flight_status: 'scheduled', departure: { iata: 'GRU', timezone: 'America/Sao_Paulo', scheduled: '2032-10-21T07:00:00+00:00', estimated: '2032-10-21T07:45:00+00:00' }, arrival: { iata: 'SSA', timezone: 'America/Bahia' } }] })).departureEvidence, null);
assert.equal((await ask('custom', { flight: 'LA8138', origin: 'GRU', destination: 'SSA', status: 'Programado', scheduledDepartureUtc, departure: { estimated: '2032-10-21T10:45:00Z' } })).departureEvidence, null);

const base = { ok: true, provider: 'airlabs', status: 'scheduled', departure: 'x', departureReported: 'x', scheduledDepartureUtc, sourceReceivedAt: now };
const evidence = over => fields.radarDepartureEvidence({ ...base, ...over }, now);
assert.deepEqual(Object.keys(evidence({})), ['status', 'departure']);
for (const over of [{ ok: false }, { provider: 'oag' }, { provider: 'cirium-sky' }, { provider: undefined }, { scheduledDepartureUtc: '2032-10-21 07:00' }, { sourceReceivedAt: undefined }, { sourceReceivedAt: now + 1 }])
  assert.equal(evidence(over), null, JSON.stringify(over));
assert.deepEqual(Object.keys(evidence({ operationalConflicts: ['status'] })), ['departure']);
// A reused answer keeps the receipt it had.
assert.equal(evidence({ sourceReceivedAt: now - 60_000 }).departure.receivedAt, '2032-10-21T10:19:00.000Z');
// Only Flex names an effective departure here.
assert.equal(evidence({ actualDepartureUtc: '2032-10-21T10:10:00Z' }).actualDeparture, undefined);

// Flex, alone and in the sequence: a status kept from Flex on a FlightAware answer stays Flex's.
const flexRow = { carrierFsCode: 'LA', flightNumber: 8138, departureAirportFsCode: 'GRU', arrivalAirportFsCode: 'SSA', status: 'A', airportResources: {},
  operationalTimes: { scheduledGateDeparture: { dateLocal: '2032-10-21T07:00:00.000', dateUtc: scheduledDepartureUtc }, actualGateDeparture: { dateLocal: '2032-10-21T07:15:00.000', dateUtc: '2032-10-21T10:15:00.000Z' } } };
const appendix = { airlines: [{ fs: 'LA', iata: 'LA' }], airports: [{ fs: 'GRU', iata: 'GRU' }, { fs: 'SSA', iata: 'SSA' }] };
const flexAt = now - 60_000;
const flex = await fetchCiriumFlexOccurrence({ identity, credentials: { appId: 'synthetic', appKey: 'synthetic' }, now: () => flexAt, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ appendix, flightStatuses: [flexRow] }) }) });
assert.equal(flex.ok, true);
const flexPublic = plain(scope.publicRadarPayload(flex, now));
assert.deepEqual(flexPublic.departureEvidence, { status: proof('Em voo', 'cirium-flex', flexAt), departure: proof('2032-10-21T07:15:00.000', 'cirium-flex', flexAt), actualDeparture: proof('2032-10-21T10:15:00.000Z', 'cirium-flex', flexAt) });
const second = { ...scope.normalizeFlightAwareFlight(flightaware({ status: '', gate_origin: '18', estimated_out: '2032-10-21T10:45:00Z' }).flights[0], {}), provider: 'flightaware', sourceReceivedAt: now };
const mixed = await runCiriumFlightAwareSequence({ identity, now: () => now, admit: async () => true, primary: async () => flex, fallback: async () => second });
const mixedPublic = plain(scope.publicRadarPayload(mixed, now));
assert.deepEqual(mixedPublic.departureEvidence, { status: proof('Em voo', 'cirium-flex', flexAt), departure: proof('2032-10-21T10:45:00Z', 'flightaware') });

// The app reader: the shipped list is empty, so nothing moves; with synthetic admission the same payloads do.
const app = async plugins => {
  const out = await build({ stdin: { contents: "export {legDelay} from './client/src/lib/dutyDelay';", resolveDir: process.cwd() }, plugins, bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'error' });
  const module = { exports: {} };
  Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports.legDelay;
};
const synthetic = { name: 'synthetic', setup(b) { b.onLoad({ filter: /dutyDelaySources\.ts$/ }, () => ({ contents: "export const DUTY_DELAY_SOURCES=new Map(['cirium-flex','flightaware','airlabs','aerodatabox'].map(x=>[x,{authorization:'test'}]));", loader: 'ts' })); } };
const shipped = await app([]), admitted = await app([synthetic]);
const leg = { startDateTime: scheduledDepartureUtc, origin: 'GRU' };
const read = (reader, payload) => { const out = reader(leg, 0, { ...payload, operationalDeparture: payload.departure, updatedAt: payload.sourceReceivedAt }, now); return out && [out.minutes, out.kind, out.proven === true, out.source]; };
for (const [payload, expected, label] of [
  [await ask('airlabs', airlabs({ dep_estimated: '2032-10-21 07:45' })), [45, 'estimated', false, 'airlabs'], 'AirLabs estimate in the airport clock'],
  [await ask('airlabs', airlabs({})), [20, 'waiting', false, 'airlabs'], 'AirLabs, only the status'],
  [await ask('airlabs', airlabs({ status: 'en-route', dep_estimated: '2032-10-21 07:12' })), [12, 'departed', false, 'airlabs'], 'AirLabs en-route'],
  [await ask('airlabs', airlabs({ status: 'en-route' })), null, 'gone, with only the schedule'],
  [await ask('aerodatabox', aerodatabox({ revisedTime: { local: '2032-10-21 07:45-03:00' } })), [45, 'estimated', false, 'aerodatabox'], 'AeroDataBox'],
  [flexPublic, [15, 'departed', true, 'cirium-flex'], 'Flex effective departure'],
  [mixedPublic, null, 'status and time from different sources']]) {
  assert.deepEqual(read(admitted, payload), expected, label);
  assert.equal(read(shipped, payload), null, 'not admitted: ' + label);
}
console.log('PASS departure evidence: source, receipt and occurrence per field, no schedule copy, no mixing, nothing admitted by default');
