// Texto copiado da página de reserva do MyCrewCare. Dados sintéticos, na estrutura documentada em
// scripts/fixtures/mycrewcare-observed/reservation.synthetic.html.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readMyCrewCareReservationText as read } from '../shared/myCrewCareReservationText.mjs';
import { reconcileMyCrewCareLogistics } from '../shared/myCrewCareLogistics.mjs';
import { calculateStayWakeup, inspectStayPickup, planStayAlarm, reconcileStayDraft } from '../shared/stay-edit-plan.mjs';

const fixture = readFileSync(new URL('./fixtures/mycrewcare-observed/reservation.synthetic.html', import.meta.url), 'utf8');
const copied = fixture.replace(/<title>.*?<\/title>|<!--.*?-->/gs, '').replace(/<br>|<\/(?:p|div|h2)>/g, '\n').replace(/<[^>]+>/g, '');
const fails = (text, code) => assert.throws(() => read(text), { code });

test('lê hotel, datas e os dois transfers', () => {
  const stay = read(copied);
  assert.equal(stay.airport, 'AAA');
  assert.equal(stay.hotelName, 'Synthetic Harbor Hotel');
  assert.equal(stay.checkInWallDateTime, '2031-11-19T22:30');
  assert.equal(stay.checkOutWallDateTime, '2031-11-20T06:45');
  assert.equal(stay.status.display, 'Planejada');
  assert.deepEqual(stay.transportToHotel, { providerName: 'Synthetic Airport Shuttle', pickupWallTime: '21:50', pickupDate: null, transitMinutes: 40 });
  assert.deepEqual(stay.transportToAirport, { providerName: 'Synthetic Return Shuttle', pickupWallTime: '07:05', pickupDate: null, transitMinutes: 50 });
  assert.equal(stay.departure.wallDateTime, '2031-11-20T09:10');
});

test('não devolve nome, telefone, endereço nem Pairing ID', () => {
  assert.doesNotMatch(JSON.stringify(read(copied)), /Welcome|Crew Member|\+1|555|Example Road|PAIRING/i);
});

test('recusa voos de pareamentos diferentes no mesmo aeroporto sem expor o identificador', () => {
  const label = 'Pairing ID: SYNTHETIC-PAIRING-001';
  for (const value of ['Pairing ID: OTHER', label + '\nPairing ID : OTHER']) {
    assert.throws(() => read(copied.replace(label, value)), {
      code: 'mycrewcare-text-ambiguous', message: 'mycrewcare-text-ambiguous',
    });
  }
  // Um ID ausente não vira vínculo com a escala ou com o outro voo.
  assert.deepEqual(read(copied.replace(label, '')), read(copied));
  assert.deepEqual(read(copied.replaceAll(label, '')), read(copied));
});

test('não devolve dados privados colados na mesma linha de um campo exibido', () => {
  for (const line of ['Synthetic Harbor Hotel', 'Synthetic Return Shuttle', 'Confirmation: Planned']) {
    fails(copied.replace(line, line + '\tPhone : +1 202 555 0199'), 'mycrewcare-text-ambiguous');
  }
  fails(copied.replace('Synthetic Harbor Hotel\nPhone', 'Synthetic Harbor HotelPhone'), 'mycrewcare-text-ambiguous');
  fails(copied.replace('Confirmation: Planned', 'Confirmation: Planned Pairing ID: SYNTHETIC'), 'mycrewcare-text-ambiguous');
  fails(copied.replace('Confirmation: Planned', 'Confirmation: Planned Confirmation: Cancelled'), 'mycrewcare-text-ambiguous');
});

test('recusa outra situação ou pareamento escondido em linhas descartadas ou incompletas', () => {
  fails(copied.replace('555 0102', '555 0102 Confirmation: Cancelled'), 'mycrewcare-text-ambiguous');
  fails(copied.replace('21:10\nPairing ID: SYNTHETIC-PAIRING-001', '21:10 Pairing ID: OTHER'), 'mycrewcare-text-ambiguous');
  fails(copied.replace('Transit time: 50 minutes', 'Transit time: 50 minutes Pick-up time: 04:00'), 'mycrewcare-text-ambiguous');
});

test('prévia não permite completar o pickup ou alterar o voo e a situação após a leitura', () => {
  const preview = read(copied);
  for (const part of [preview.arrival, preview.departure, preview.transportToHotel, preview.transportToAirport, preview.status]) {
    assert.equal(Object.isFrozen(part), true);
  }
  assert.throws(() => { preview.transportToAirport.pickupDate = '2031-11-20'; }, TypeError);
  assert.throws(() => { preview.arrival.airport = 'BBB'; }, TypeError);
});

test('tolera espaços do celular e transfer ausente, sem inventar valores', () => {
  assert.deepEqual(read(copied.replace(/ /g, '\u00a0').replace(/\n/g, '\r\n\r\n')), read(copied));
  const noReturn = read(copied.replace(/Transportation To Airport[\s\S]*?(?=Departure Flight)/, ''));
  assert.equal(noReturn.transportToAirport, null);
  assert.equal(noReturn.transportToHotel.pickupWallTime, '21:50');
  assert.equal(read(copied.replace('Pick-up time: 07:05', 'Pick-up time: TBD')).transportToAirport, null);
});

test('preserva o cancelamento com espaço inseparável antes dos dois-pontos', () => {
  const stay = read(copied.replace('Confirmation: Planned', 'Confirmation\u00a0: Cancelled'));
  assert.deepEqual(stay.status, { raw: 'Cancelled', display: 'Cancelada' });
});

test('aceita espaços antes dos dois-pontos nos horários e na duração do transfer', () => {
  const spaced = copied.replace(/(Check-In|Check-Out|Pick-up time|Transit time):/g, '$1 :');
  assert.deepEqual(read(spaced), read(copied));
});

test('recusa horários de pickup duplicados mesmo com espaços diferentes no rótulo', () => {
  const duplicate = copied.replace('Pick-up time: 07:05', 'Pick-up time: 07:05\nPick-up time : 08:05');
  fails(duplicate, 'mycrewcare-text-ambiguous');
});

test('recusa outra página, texto parcial, datas inválidas e duas reservas juntas', () => {
  fails('', 'mycrewcare-text-not-reservation');
  fails('My Travel\nSynthetic Harbor Hotel', 'mycrewcare-text-not-reservation');
  fails(copied.replace(/Check-Out:.*/, ''), 'mycrewcare-text-incomplete');
  fails(copied.replace('20 Nov 2031 06:45', '31 Nov 2031 06:45'), 'mycrewcare-text-incomplete');
  fails(copied.replace('20 Nov 2031 06:45', '18 Nov 2031 06:45'), 'mycrewcare-text-incomplete');
  fails(copied + copied, 'mycrewcare-text-ambiguous');
  fails(copied.replace('AAA - Flight: 1002', 'BBB - Flight: 1002'), 'mycrewcare-text-ambiguous');
  fails('x'.repeat(20_001), 'mycrewcare-text-too-long');
});

test('situação desconhecida é preservada como veio', () => {
  assert.equal(read(copied.replace('Confirmation: Planned', 'Confirmation: Waitlisted')).status.display, 'Waitlisted');
});

test('exige um único cabeçalho de reserva antes dos blocos de logística', () => {
  fails(copied.replace('Reservation', 'My Travel'), 'mycrewcare-text-not-reservation');
  fails(copied.replace('Reservation', '') + '\nReservation', 'mycrewcare-text-not-reservation');
  fails(copied + '\nReservation', 'mycrewcare-text-ambiguous');
  assert.deepEqual(read(copied.replace('Reservation', '  RESERVATION  ')), read(copied));
});

test('exige situação explícita no hotel e não usa a de outro bloco', () => {
  const absent = copied.replace('Confirmation: Planned', '');
  fails(absent, 'mycrewcare-text-incomplete');
  fails(absent + '\nConfirmation: Planned', 'mycrewcare-text-incomplete');
  fails(copied.replace('Confirmation: Planned', 'Confirmation :  '), 'mycrewcare-text-incomplete');
  fails(copied.replace('Confirmation: Planned', 'Confirmation: Planned\nConfirmation : Cancelled'), 'mycrewcare-text-ambiguous');
});

test('texto copiado não prova titularidade nem autoriza importação em nenhuma conta', () => {
  const now = Date.parse('2031-11-19T20:00:00Z');
  for (const status of ['Planned', 'Cancelled', 'Waitlisted']) {
    const stay = read(copied.replace('Confirmation: Planned', 'Confirmation: ' + status));
    assert.equal(stay.operationalImportAllowed, false);
    assert.equal(Object.isFrozen(stay), true);
    assert.equal(stay.timeZone, null);
    assert.equal(stay.transportToAirport.pickupDate, null);
    for (const key of ['accountId', 'providerSubject', 'pairingId', 'presentation', 'rawText']) {
      assert.equal(Object.hasOwn(stay, key), false);
    }
    for (const accountId of ['synthetic-A', 'synthetic-B']) {
      const context = { accountId, rosterId: 'roster', rosterRevision: 'r1', providerSubject: 'subject-' + accountId };
      const empty = { observedAt: new Date(now).toISOString(), records: [], emptyConfirmed: true };
      assert.equal(reconcileMyCrewCareLogistics({ context, stays: [], snapshot: empty, now }).accepted, true);
      const snapshot = { ...empty, ...stay };
      const result = reconcileMyCrewCareLogistics({ context, stays: [], snapshot, now });
      assert.equal(result.error, 'invalid-snapshot');
      assert.equal(result.accepted, false);
      assert.deepEqual(result.facts, []);
    }
  }
});

test('a prévia não é um rascunho de pernoite, pickup confirmado ou apresentação no hotel', () => {
  const now = Date.parse('2031-11-19T23:00:00Z');
  const scope = { accountId: 'synthetic-A', rosterId: 'roster', rosterRevision: 'r1' };
  const stay = { ...scope, id: 'stay', eventId: 'event', airport: 'AAA', timeZone: 'UTC',
    startAt: '2031-11-19T21:10:00Z', endAt: '2031-11-20T09:10:00Z' };
  const link = { ...scope, stayId: stay.id, rosterEventId: stay.eventId };
  const options = { scope, stay, now, defaultLeadMinutes: 60 };
  const manual = { ...link, source: 'manual', confirmed: true, timeZone: 'UTC', hotelReportAt: '2031-11-20T06:30:00Z' };
  const control = calculateStayWakeup({ ...options, hotelApz: manual });
  assert.equal(control.scheduledAt, '2031-11-20T05:30:00.000Z');
  assert.equal(control.schedulingState, 'not-programmed');
  for (const status of ['Planned', 'Cancelled', 'Waitlisted']) {
    const preview = read(copied.replace('Confirmation: Planned', 'Confirmation: ' + status));
    assert.equal(reconcileStayDraft(null, preview, scope), null);
    const linked = { ...preview, ...link };
    assert.equal(inspectStayPickup({ ...options, fact: linked }).reason, 'invalid-contract');
    assert.equal(calculateStayWakeup({ ...options, hotelApz: linked }).reason, 'hotel-apz-provider-contract-unavailable');
    assert.deepEqual(planStayAlarm({ ...options, hotelApz: linked }), { action: 'none', reason: 'integration-disabled' });
  }
});
