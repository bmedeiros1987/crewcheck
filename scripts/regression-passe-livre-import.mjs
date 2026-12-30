import assert from 'node:assert/strict';
import { parsePasseLivre as parse } from '../shared/passeLivreImport.mjs';

const row = (flight, origin = '', destination = '', date = '', departure = '', arrival = '') =>
  ({ flight, origin, destination, date, departure, arrival });
const day = '2030-02-10';

assert.deepEqual(parse(`
  Passe Livre • Nova Reserva
  Brasília (BSB) → João Pessoa (JPA)
  10/02/2030
  LA 1234 08:30 11:00   Direto
  G32345 9h10 11h45 0 paradas
  AD 4567 12:00 14:35 sem conexão
`), { rows: [
  row('LA1234', 'BSB', 'JPA', day, '08:30', '11:00'),
  row('G32345', 'BSB', 'JPA', day, '09:10', '11:45'),
  row('AD4567', 'BSB', 'JPA', day, '12:00', '14:35'),
], skipped: 0 });

assert.deepEqual(parse(`
  Meus voos
  Localizador: LA8999
  passageiro@exemplo.invalid
  Voo LA-1234
  2030-02-10
  BSB 23:30
  JPA 02:00
  Embarque 22:50
  Voo LA 1235
  12/02/2030
  JPA 14:15
  BSB 16:35
  PNR: AD9999
`).rows, [
  row('LA1234', 'BSB', 'JPA', day, '23:30', '02:00'),
  row('LA1235', 'JPA', 'BSB', '2030-02-12', '14:15', '16:35'),
]);
assert.deepEqual(parse('10/02/2030 BSB 08:30 REC 11:00\nLA 1234\n11/02/2030 REC 12:00 BSB 14:30\nLA 1235').rows,
  [row('LA1234', 'BSB', 'REC', day, '08:30', '11:00'), row('LA1235', 'REC', 'BSB', '2030-02-11', '12:00', '14:30')]);
assert.deepEqual(parse('LA 1234 BSB 08:30\nJPA 11:00').rows,
  [row('LA1234', 'BSB', 'JPA', '', '08:30', '11:00')]);
assert.deepEqual(parse('10/02/2030 BSB → JPA\nLA1234\n08 : 30 11 : 00\nLA1235\n17:20 20:05').rows,
  [row('LA1234', 'BSB', 'JPA', day, '08:30', '11:00'), row('LA1235', 'BSB', 'JPA', day, '17:20', '20:05')]);

// Missing details stay empty, especially when the gap could belong to either card.
assert.deepEqual(parse('LA 1234\n08:00 09:00\nLA 1235').rows, [row('LA1234'), row('LA1235')]);
assert.deepEqual(parse('LA3535 10/02/2030 BSB JPA 08:30\nLA3434 Chegada: 11:00').rows,
  [row('LA3535', 'BSB', 'JPA', day, '08:30'), row('LA3434', '', '', '', '', '11:00')]);
assert.deepEqual(parse('Voo LA1234 QUA FEV XXX 10/02 08:00').rows, [row('LA1234', '', '', '', '08:00')]);
assert.deepEqual(parse('https://example.invalid/LA1234 LA6789@exemplo.invalid PNR LA2222').rows, []);
assert.deepEqual(parse('Localizador:\nLA4567\nPassageiro: MIA LIS\nLA 1234').rows, [row('LA1234')]);
assert.deepEqual(parse('12:01 5G 51%\nBSB → JPA\n10/02/2030\nLA1234 BSB JPA\n08:30 11:00\nLA1235\n17:20 20:05').rows,
  [row('LA1234', 'BSB', 'JPA', day, '08:30', '11:00'), row('LA1235', 'BSB', 'JPA', day, '17:20', '20:05')]);
assert.deepEqual(parse('LA1111 BSB GRU 08:30\nConexão\nLA2222 GRU JPA 11:00'), { rows: [], skipped: 2 });
assert.deepEqual(parse('LA1111 BSB → JPA via REC 08:30 11:30').rows, []);
assert.deepEqual(parse('LA1111 LA2222 BSB JPA 08:30 11:00'), { rows: [], skipped: 2 });
for (const bad of ['31/02/2030', '2027-02-29', '24:30', '13:65', '23:00 11:00 10:30',
  'BSB BSB', 'BSB GRU JPA', 'cancelado', '2 escalas', '10/02/2030 20/03/2030']) {
  assert.deepEqual(parse('LA 1234 ' + bad), { rows: [], skipped: 1 }, bad);
}
assert.deepEqual(parse('LA1234 09:30\nLA 1234 09:30'), { rows: [row('LA1234', '', '', '', '09:30')], skipped: 1 });
const many = Array.from({length: 22}, (_, n) => 'LA' + (1000 + n) + ' BSB JPA 10:00').join('\n');
assert.equal(parse(many).rows.length, 20);
assert.equal(parse(many).skipped, 2);
for (const bad of [undefined, null, {}, 555, '', '   ', 'A'.repeat(20_000)]) assert.deepEqual(parse(bad).rows, []);
assert.deepEqual(parse('LA1234 ' + 'A'.repeat(20_000)), {rows: [], skipped: 1});
console.log('PASS Passe Livre import: two layouts, shared headers, partial fields, privacy, connection rejection and bounds');
