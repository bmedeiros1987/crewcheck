import assert from 'node:assert/strict';
import { fetchCiriumFlexOccurrence } from '../server/cirium-flex-radar.mjs';
import { createRadarAttemptDiagnostics } from '../server/radar-attempt-diagnostics.mjs';
import { createPaidRadarSource, createRadarSourceCache } from '../server/radar-paid-sources.mjs';
import { runCiriumFlightAwareSequence } from '../server/radar-sequential.mjs';

const at = Date.parse('2032-10-31T12:00:00Z');
const identity = { flight: 'LA4774', origin: 'BSB', destination: 'AJU', departureDate: '2032-10-31', scheduledDepartureUtc: '2032-10-31T15:00:00Z' };
const base = { carrierFsCode: 'M1', flightNumber: '4774', departureAirportFsCode: 'O1', arrivalAirportFsCode: 'D1',
  operationalTimes: { scheduledGateDeparture: { dateUtc: identity.scheduledDepartureUtc } }, airportResources: { departureGate: '12', departureTerminal: '2', arrivalGate: '99' } };
const appendix = { airlines: [{ fs: 'M1', iata: 'LA' }], airports: [{ fs: 'O1', iata: 'BSB' }, { fs: 'D1', iata: 'AJU' }] };
let calls = 0;
async function read(row, rows = [row]) {
  return fetchCiriumFlexOccurrence({ identity, credentials: { appId: 'synthetic', appKey: 'synthetic' }, now: () => at,
    fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ appendix, flightStatuses: rows }) }; } });
}
for (const status of [undefined, null, '', 'BOGUS', {}, 'toString', '__proto__']) {
  const result = await read({ ...base, status });
  assert.equal(result.ok, true);
  assert.equal(result.status, '', 'Absent/unrecognized status is not a provider assertion');
  assert.equal(result.provenance.fields.status, undefined);
  assert.equal(result.gate, '12');
  assert.equal(result.terminal, '2');
  assert.equal(result.gateUpdate, null);
  assert.equal(result.provenance.fields.departureGate.observedAt, null);
  const projected = await runCiriumFlightAwareSequence({ identity, primary: async () => result, fallback: null, admit: async () => true, now: () => at });
  assert.equal(projected.status, '');
  assert.equal(projected.provenance.fields.status, undefined);
  assert.equal(projected.fallbackAttempted, false);
}
for (const [status, label] of Object.entries({ S: 'Programado', A: 'Em voo', L: 'Pousou', C: 'Cancelado', D: 'Alternado', R: 'Redirecionado', NO: 'Não operacional', U: 'Desconhecido' })) {
  const result = await read({ ...base, status });
  assert.equal(result.status, label);
  assert.equal(result.provenance.fields.status.value, label);
  assert.equal(result.provenance.fields.status.observedAt, null);
  assert.equal(result.cancelled, status === 'C');
}
for (const rows of [[{ ...base, flightNumber: '4775' }], [{ ...base, departureAirportFsCode: 'D1' }], [{ ...base, operationalTimes: { scheduledGateDeparture: { dateUtc: '2032-11-01T15:00:00Z' } } }], [base, base]]) {
  const result = await read(base, rows);
  assert.equal(result.ok, false);
  assert.equal(result.providerState, 'not_found');
}
const noGate = await read({ ...base, status: 'S', airportResources: { arrivalGate: '99' } });
assert.equal(noGate.gate, '');
assert.equal(noGate.provenance.fields.departureGate, undefined);
assert.equal(noGate.status, 'Programado');
assert.equal(calls, 20);
const diagnostics = createRadarAttemptDiagnostics({ now: () => at });
const metrics = () => diagnostics.snapshot().providers.find(entry => entry.provider === 'cirium-flex');
const credentials = { appId: 'NEVER_RECORD_APP_ID', appKey: 'NEVER_RECORD_APP_KEY' };
const args = { identity, credentials, now: () => at, diagnostics };
assert.equal(metrics().instrumented, true);
assert.equal(metrics().counts.networkAttempts, 0);
let reservations = 0, upstream = 0;
const paid = createPaidRadarSource({
  ledger: { reserve: async () => (++reservations, { ok: true }) },
  cache: createRadarSourceCache({ now: () => at }),
  env: { CIRIUM_FLEX_COST_PER_CALL_USD: '0.01' },
});
const transport = () => fetchCiriumFlexOccurrence({ ...args, fetchImpl: async () => {
  upstream++; return { ok: true, status: 200, json: async () => ({ appendix, flightStatuses: [base] }) };
} });
const request = () => paid('cirium-flex', identity, transport, () => true);
assert((await Promise.all([request(), request(), request()])).every(value => value.gate === '12'));
assert.equal((await request()).cached, true);
assert.equal(upstream, 1);
assert.equal(reservations, 1);
assert.equal(metrics().counts.networkAttempts, 1);
assert.equal(metrics().counts.matchedWithGateResults, 1);
await fetchCiriumFlexOccurrence({ ...args, credentials: {}, fetchImpl: () => assert.fail('missing credentials cannot call provider') });
assert.equal(metrics().counts.networkAttempts, 1);
const feed = rows => fetchCiriumFlexOccurrence({ ...args, fetchImpl: async () => ({
  status: 200, ok: true, json: async () => ({ appendix, flightStatuses: rows }),
}) });
assert.equal((await feed([{ ...base, airportResources: { arrivalGate: '99' } }])).gate, '');
assert.equal((await feed([base, base])).providerState, 'not_found');
assert.equal(metrics().counts.matchedWithoutGateResults, 1);
assert.equal(metrics().counts.unavailableResults, 1);
assert.equal(metrics().counts.normalizedResults, 3);
assert.equal(metrics().counts.transportFailures, 0);
await fetchCiriumFlexOccurrence({ ...args, fetchImpl: async () => ({ status: 429, ok: false }) });
assert.equal(metrics().counts.httpErrorResponses, 1);
assert.equal(metrics().lastHttpStatus, 429);
await fetchCiriumFlexOccurrence({ ...args, fetchImpl: async () => ({ status: 200, ok: true, json: async () => { throw SyntaxError('NEVER_RECORD_BODY'); } }) });
assert.equal(metrics().counts.invalidJsonResponses, 1);
await fetchCiriumFlexOccurrence({ ...args, fetchImpl: async () => { throw Error('NEVER_RECORD_URL'); } });
await fetchCiriumFlexOccurrence({ ...args, timeoutMs: 5, fetchImpl: (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', reject, { once: true })) });
assert.equal(metrics().counts.transportFailures, 2);
assert.equal(metrics().counts.timeouts, 1);
assert.equal(metrics().counts.networkAttempts, 7);
assert.equal(metrics().counts.httpResponses, 5);
assert.deepEqual(metrics().confirmedBilledUsage, { state: 'unknown', units: null });
// Flex reports failures in the body of HTTP 200 by default. A failed body must
// never become an occurrence miss or admit even a matching flight.
const envelope = payload => fetchCiriumFlexOccurrence({ ...args, fetchImpl: async () => ({
  status: 200, ok: true, json: async () => payload,
}) });
const beforeEnvelopes = metrics().counts;
for (const flightStatuses of [[], [base]]) {
  const result = await envelope({ appendix, flightStatuses, error: { errorCode: 'NEVER_RECORD_CODE', errorMessage: 'NEVER_RECORD_ERROR' } });
  assert.equal(result.providerState, 'provider_error');
  assert.equal(result.ok, false);
  assert.equal(result.gate, undefined);
  assert.doesNotMatch(JSON.stringify(result), /NEVER_RECORD/);
}
for (const error of [undefined, null, {}, '', '  ', []]) {
  assert.equal((await envelope({ appendix, flightStatuses: [base], error })).gate, '12');
}
assert.equal((await envelope({ appendix, flightStatuses: [], error: {} })).providerState, 'not_found');
const afterEnvelopes = metrics().counts;
assert.equal(afterEnvelopes.providerBodyErrors - beforeEnvelopes.providerBodyErrors, 2);
assert.equal(afterEnvelopes.unavailableResults - beforeEnvelopes.unavailableResults, 1);
assert.equal(afterEnvelopes.matchedWithGateResults - beforeEnvelopes.matchedWithGateResults, 6);
assert.equal(afterEnvelopes.httpResponses - beforeEnvelopes.httpResponses, 9);
assert.equal(afterEnvelopes.httpErrorResponses, beforeEnvelopes.httpErrorResponses);
assert.equal(afterEnvelopes.transportFailures, beforeEnvelopes.transportFailures);
assert.doesNotMatch(JSON.stringify(diagnostics.snapshot()), /NEVER_RECORD|LA4774|AJU|flightstats/);
console.log('PASS Cirium Flex diagnostics: genuine attempts only; with gate, without gate, unmatched, HTTP, JSON, transport, timeout, no secrets');
console.log('PASS Cirium Flex: missing/invalid status has no invented provenance; eight explicit codes, exact occurrence, arrival gate isolation, no external calls');
