import assert from 'node:assert/strict';
import { inspectCiriumFlexGateDelta } from '../server/cirium-flex-gate-delta-off.mjs';
const identity = {flight:'LA3556',origin:'BSB',destination:'JPA',departureDate:'2026-12-05',scheduledDepartureUtc:'2026-12-06T00:45:00.000Z'};
const appendix = { airlines:[{fs:'LA',iata:'LA'}],airports:[{fs:'BSB',iata:'BSB'},{fs:'JPA',iata:'JPA'}] };
const at = {now: Date.parse('2026-12-06T00:12:00Z'), receivedAt: Date.parse('2026-12-06T00:11:59Z')};
const delta = (field='DGT', originalText='A2', newText='A4', dateUtc='2026-12-06T00:10:00Z') => ({updatedAt:{dateUtc},updatedTextFields:[{field,originalText,newText}]});
const row = {carrierFsCode:'LA',flightNumber:'3556',departureAirportFsCode:'BSB',arrivalAirportFsCode:'JPA',
  status:'S', operationalTimes:{scheduledGateDeparture:{dateUtc:identity.scheduledDepartureUtc}},airportResources:{departureGate:'A4',arrivalGate:'F5'}};
const fixture = (updates, replace={}) => ({...row,flightStatusUpdates:updates,...replace});
const inspect = (rows, clock=at, key=identity) => inspectCiriumFlexGateDelta({appendix,flightStatuses:rows},key,clock);
const good = fixture([delta(),delta('AGT','F3','F5','2026-12-06T00:11:00Z'),delta('DGT','A1','A2','2026-12-06T00:05:00Z')]);
assert.deepEqual(inspect([good]),{provider:'cirium-flex',kind:'departure-gate-change-recorded',flight:'LA3556',origin:'BSB',destination:'JPA',
  scheduledDepartureUtc:identity.scheduledDepartureUtc,oldGate:'A2',newGate:'A4',providerAppliedAt:'2026-12-06T00:10:00.000Z',sourceReceivedAt:'2026-12-06T00:11:59.000Z'});
const offset = fixture([delta('DGT','A2','A4','2026-12-05T21:10:00.000-03:00')]);
const positiveOffset = fixture([delta('DGT','A2','A4','2026-12-06T02:10:00.000+02:00')]);
assert.deepEqual(inspect([offset]),inspect([good]),'negative offset is the same source instant');
assert.deepEqual(inspect([positiveOffset]),inspect([good]),'positive offset is the same source instant');
const negatives = [
  [fixture([delta('DGT','A2','A4','2026-12-05T21:12:00-03:00')])],
  [fixture([delta('DGT','A2','A4','2026-12-05T20:56:59-03:00')])],
  [fixture([delta('DGT','A2','A4','2026-12-05T21:10:00-15:00')])],
  [fixture([delta(),delta('DGT','A2','A4','2026-12-05T21:10:00-03:00')])],
  [],[good,good],[fixture([])],[fixture([delta('AGT')])],[fixture([delta('STS')])],
  [fixture([delta('DGT','','A4')])],[fixture([delta('DGT','A4','A4')])],[fixture([delta('DGT','A2','A5')])],
  [fixture([delta('DGT','A2','A4','2026-12-06T00:12:00Z')])],[fixture([delta('DGT','A2','A4','2026-12-06T00:10:00')])],
  [fixture([delta('DGT','A2','A4','2026-12-05T23:56:59Z')])],[fixture([delta(),delta()])],
  [fixture([delta(),{updatedAt:{dateUtc:'2026-12-06T00:11:00Z'},updatedTextFields:[{field:'DGT',originalText:'A4'}]}])],
  [fixture([delta(),delta('DGT','A1','A5','2026-12-06T00:05:00Z')])],[{...good,status:'C'}],
  [{...good,arrivalAirportFsCode:'BSB'}],[{...good,flightNumber:'3557'}],
  [{...good,operationalTimes:{scheduledGateDeparture:{dateUtc:'2026-12-05T00:45:00Z'}}}],
  [fixture([delta()],{airportResources:{arrivalGate:'A4'}})]
];
for (const [i, rows] of negatives.entries()) assert.equal(inspect(rows),null,'reject case '+i);
assert.equal(inspect([good],{...at,receivedAt:at.now+1}),null);
assert.equal(inspect([good],at,{...identity,departureDate:'2026-12-06'}),null);
assert.equal(inspect([good],at,{...identity,scheduledDepartureUtc:'2026-12-06T00:46:00Z'}),null);
console.log('PASS exact Cirium DGT change; 25 denials of unrelated/ambiguous/stale data, no queries or notifications');
