// Texto copiado da página de reserva do MyCrewCare. Dados sintéticos, na estrutura documentada em
// scripts/fixtures/mycrewcare-observed/reservation.synthetic.html.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readMyCrewCareReservationText as read } from '../shared/myCrewCareReservationText.mjs';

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
