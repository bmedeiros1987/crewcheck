import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fetchCiriumFlexOccurrence } from '../server/cirium-flex-radar.mjs';
import { runCiriumFlightAwareSequence } from '../server/radar-sequential.mjs';
import { findPublishedGateOccurrence, originFlightDate } from '../shared/gate-query-day.mjs';

// Public schedules used only as occurrence identities, not as proof of crew duty.
// Every provider field below, including the aircraft and status, is a test value.
const scenarios = [
  { flight: 'LA8084', origin: 'GRU', destination: 'LHR', localDay: '2026-12-05', out: '23:55', in: '14:25', inBrt: '11:25', arrivalUtc: '2026-12-06T14:25:00.000Z', utc: '2026-12-06T02:55:00.000Z', aircraft: '77W' },
  { flight: 'LA3556', origin: 'BSB', destination: 'JPA', localDay: '2026-12-05', out: '21:45', in: '00:25', utc: '2026-12-06T00:45:00.000Z' },
  { flight: 'LA3557', origin: 'JPA', destination: 'BSB', localDay: '2026-12-05', out: '04:15', in: '07:00', utc: '2026-12-05T07:15:00.000Z' },
];
const compiled = await build({ stdin: { contents: "export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster.ts'; export {resolveNextFlightGate} from './client/src/lib/nextFlightGate.ts';", resolveDir: new URL('../', import.meta.url).pathname }, bundle: true, write: false, platform: 'node', format: 'esm' });
const { buildCanonicalRosterEvents, resolveNextFlightGate } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const appendix = { airlines: [{ fs: 'LAXX', iata: 'LA' }], airports: [{ fs: 'BSB', iata: 'BSB' }, { fs: 'JPA', iata: 'JPA' }, { fs: 'GRU', iata: 'GRU' }, { fs: 'LHR', iata: 'LHR' }] };
for (const flight of scenarios) {
  const leg = { flightNumber: flight.flight, origin: flight.origin, destination: flight.destination, departureTime: flight.out, arrivalTime: flight.inBrt || flight.in };
  const published = flight.localDay.split('-').reverse().join('/');
  const roster = { year: 2026, month: 12, base: 'BSB', days: [{ date: published, type: 'VOO', legs: [leg] }] };
  const canonical = buildCanonicalRosterEvents(roster);
  const event = canonical.find(e => e.kind === 'flight');
  assert.equal(event?.startDateTime, flight.utc);
  if (flight.arrivalUtc) assert.equal(event?.endDateTime, flight.arrivalUtc, 'published BRT clock must not be parsed as London wall time');
  const identity = findPublishedGateOccurrence(roster, { ...flight, departureDate: flight.localDay, scheduledDepartureUtc: flight.utc }, canonical);
  assert.ok(identity, 'published schedule preserves local day when UTC rolls to tomorrow');
  const originUtc = Date.parse(flight.utc);
  const now = originUtc - 60 * 60_000;
  const localArrivalDay = originFlightDate(event.endDateTime, flight.destination);
  assert.equal(localArrivalDay, ['LA3556','LA8084'].includes(flight.flight) ? '2026-12-06' : flight.localDay);
  const row = { carrierFsCode: 'LAXX', flightNumber: flight.flight.slice(2), departureAirportFsCode: flight.origin, arrivalAirportFsCode: flight.destination,
    status: 'S', operationalTimes: { scheduledGateDeparture: { dateUtc: flight.utc, dateLocal: flight.localDay + 'T' + flight.out + ':00' },
      scheduledGateArrival: { dateLocal: localArrivalDay + 'T' + flight.in + ':00' } },
    airportResources: { arrivalGate: '91' }, flightEquipment: { tailNumber: 'PR-QAX', scheduledEquipmentIataCode: flight.aircraft || '320' } };
  const wrongDay = { ...row, airportResources: { departureGate: '99' }, operationalTimes: { scheduledGateDeparture: { dateUtc: new Date(originUtc - 86400000).toISOString() } } };
  const wrongRoute = { ...row, airportResources: { departureGate: '98' }, arrivalAirportFsCode: flight.origin };
  const fetchOne = async (rows, at) => fetchCiriumFlexOccurrence({ identity, credentials: { appId: 'fixture', appKey: 'fixture' }, now: () => at,
    fetchImpl: async (url) => { assert.equal(url.searchParams.get('airport'), flight.origin); assert.ok(url.pathname.endsWith('/2026/12/05')); return { ok: true, json: async () => ({ appendix, flightStatuses: rows }) }; } });
  const primary = await fetchOne([wrongDay, wrongRoute, row], now - 60_000);
  assert.equal(primary.gate, '', 'arrival gate, other day and other route never fill a boarding gate');
  assert.equal(primary.registration, 'PR-QAX');
  assert.equal(primary.status, 'Programado');
  assert.equal(primary.aircraft, flight.aircraft || '320');
  assert.equal((await fetchOne([row, row], now)).ok, false, 'no first-match guess for duplicate source occurrences');
  const fallback = { ...identity, ok: true, provider: 'flightaware', gate: '42', sourceReceivedAt: now, cancelled: false };
  const run = (a, b) => runCiriumFlightAwareSequence({ identity, primary: async () => a, fallback: async () => b, admit: async () => true, now: () => now });
  const joined = await run(primary, fallback);
  assert.deepEqual([joined.gate, joined.status, joined.registration], ['42', 'Programado', 'PR-QAX'], 'complementary gate must not erase the primary registration or status');
  assert.equal(joined.provenance.fields.registration.provider, 'cirium-flex');
  assert.equal(joined.provenance.fields.registration.receivedAt, new Date(now - 60_000).toISOString());
  assert.equal(joined.provenance.fields.registration.observedAt, null);
  const project = (radar, at = now) => resolveNextFlightGate({ event: { ...event, canonical: event },
    radar: { ...radar, sourceOrigin: radar.origin, sourceDestination: radar.destination, updatedAt: radar.sourceReceivedAt }, now: at });
  const preview = project(joined);
  assert.equal(preview.gateSource, 'reported');
  assert.equal(preview.status, '', 'unconfirmed provider status stays out of the confirmed slot');
  assert.equal(preview.registration, '', 'unconfirmed provider registration stays out of the confirmed slot');
  assert.equal(preview.reportedDetails.status.value, 'Programado');
  assert.equal(preview.reportedDetails.registration.value, 'PR-QAX');
  assert.equal(preview.automaticFieldValidUntilEpochMs.registration, now + 29 * 60_000);
  assert.equal(project(joined, now + 29 * 60_000 + 1).reportedDetails.registration, undefined, 'later fallback receipt must not extend the primary field');
  assert.equal(project({ ...joined, destination: flight.origin }).reportedDetails.registration, undefined);
  assert.equal(project({ ...joined, registration: 'PR-WWW' }).reportedDetails.registration, undefined);
  assert.equal(project({ ...joined, operationalEvidence: { registration: { version: 1, conflict: true } } }).reportedDetails.registration, undefined);
  const conflict = await run(primary, { ...fallback, registration: 'PR-QAY' });
  assert.equal(conflict.registration, '');
  assert.ok(conflict.operationalConflicts.includes('registration'));
  assert.equal(conflict.gate, '42');
  const stalePrimary = await fetchOne([row], now - 31 * 60_000);
  assert.equal((await run(stalePrimary, fallback)).registration, '');
  const fallbackOwn = await run({ ok: false }, { ...fallback, registration: 'PR-QAY', status: 'Embarcando' });
  assert.equal(fallbackOwn.registration, 'PR-QAY');
  assert.equal(fallbackOwn.provenance.fields.registration.provider, 'flightaware');
  const airborne = await fetchOne([{ ...row, status: 'A', airportResources: { departureGate: '42', arrivalGate: '91' } }], originUtc + 10 * 60_000);
  assert.equal(airborne.status, 'Em voo');
  assert.equal(airborne.gate, '42');
}
console.log('PASS: 3 public flight identities (including GRU–LHR widebody) in synthetic roster, simulated provider snapshots, no external queries.');
