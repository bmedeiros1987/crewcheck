import assert from 'node:assert/strict';
import { parsePasseLivre as parse } from '../shared/passeLivreImport.mjs';

const row = (flight, origin = '', destination = '', date = '', departure = '', arrival = '') =>
  ({ flight, origin, destination, date, departure, arrival });
const day = '2030-02-10';

// Mobile results repeat the header's airport pair. The number comes AFTER the
// clocks, durations are not arrival times and the connection switch is not a leg.
const header = '12:06 · LTE 84%\nGRU → REC · 10/02/2030    Alterar busca\n2 voos   Voos com conexão';
const first = '06:10 GRU ----- REC 09:20\nVoo direto · 3h 10m\nLA1212';
const second = '13:25 GRU ----- REC 16:30\nVoo direto · 3h 05m\nLA3434';
const direct = [row('LA1212','GRU','REC',day,'06:10','09:20'), row('LA3434','GRU','REC',day,'13:25','16:30')];
assert.deepEqual(parse([header,first+' L 21 assentos','Ver detalhes > Selecionar voo',second+' 0 assentos'].join('\n')),
  { rows:[{...direct[0],seats:21},{...direct[1],seats:0}], skipped:0 });
assert.deepEqual(parse([header,first+' Consultando',second+' Consultando'].join('\n')), {rows:direct,skipped:0});
assert.deepEqual(parse([
  '12:06','LTE 84%', 'GRU > REC - 10/02/2030', 'Alterar busca', '2voos', 'Vv', 'Voos com conexão',
  '13:25 GRU', 'o', 'REC 16:30','LA3434','L 1 assento', 'Ver detalhes', 'Selecionado','✓ IDA · LA3434','Prosseguir'
].join('\n')), { rows:[{...direct[1],seats:1}], skipped:0, suggested:true });
assert.deepEqual(parse(header+'\n'+second+'\nIDA · LA3434 Prosseguir').rows, [direct[1]]);
assert.deepEqual(parse('12:07\nLTE 81%\nConfirmação do voo\nSomente ida\n10/02/2030\nGRU\nREC\n13:25\n16:30\nVoo direto\nVoo LA3434\nInformações importantes\nCompareça às 12:15.'),
  {rows:[direct[1]],skipped:0,suggested:true});
assert.deepEqual(parse('Meus Voos\nAtivos 0 Cancelados 12 Histórico 8\nVocê não tem voos ativos.').rows, []);
assert.deepEqual(parse('A emissão foi realizada com sucesso!').rows, []);
assert.deepEqual(parse(header+'\n'+second.replace('REC','JPA')).rows, []);
assert.deepEqual(parse(header+'\n'+second.replace('Voo direto','1 conexão')).rows, []);
assert.deepEqual(parse(header+'\n'+second+' 1000 assentos').rows, [direct[1]]);
assert.deepEqual(parse(header+'\n'+second+' 12 assentos 5 assentos').rows, [direct[1]]);
assert.deepEqual(parse(header+'\n'+second+' cancelado').rows, []);

// Issued passes use dated departure/arrival rows, including arrivals next day.
// The repeated flight, tab counters, ticket, phone clock and locator are not legs.
const active = [
  '18:29 4G 80%', 'Ativos 1 Cancelados 9 Histórico 6', '10/02/2030 Cód. reserva LA8888',
  'GRU REC', '23:45 02:50', 'Voo direto', 'LA1212 @ ATIVO',
  'PARTIDA 10/02/2030 · 23:45', 'CHEGADA 11/02/2030 · 02:50',
  'TICKET 1234567890123', 'Trecho 1 · LA1212 (GRU→REC)',
  '8 assentos 2 Stand by', 'Web Check-in', 'Cancelar reserva',
].join('\n');
const issued = {...row('LA1212','GRU','REC',day,'23:45','02:50'),seats:8,standby:2};
assert.deepEqual(parse(active),{rows:[issued],skipped:0,active:true,suggested:true});
assert.deepEqual(parse(active.replace('1234567890123','LA5678').replace('8 assentos 2','8assentos (2')
  .replace('GRU→REC','GRU>REC').replace('Trecho 1 · ','Trecho 1\n')).rows,[issued]);
assert.deepEqual(parse(active.replace('1234567890123','').replace('2 Stand by','0 Standby')).rows,[{...issued,standby:0}]);
assert.deepEqual(parse(active.replace('2 Stand by','12 Stand-by')).rows,[{...issued,standby:12}]);
assert.deepEqual(parse(active.replace('8 assentos 2','1 assento ( 02')).rows,[{...issued,seats:1}]);
for (const ambiguous of ['(92 Stand by','(,222 Stand by','Stand by','2 Stand by 4 Stand by']) {
  const {standby,...withoutCount} = issued;
  assert.deepEqual(parse(active.replace('2 Stand by',ambiguous)).rows,[withoutCount]);
}
for (const invalid of [
  active.replace('ATIVO','CANCELADO'),active.replace('ATIVO','INATIVO'),active.replace('ATIVO',''),
  active.replace('LA1212 @','LA3434 @'),active.replace('11/02/2030','31/02/2030'),
  active.replace('PARTIDA 10/02/2030 · 23:45','PARTIDA 10/02/2030 · 25:45'),
  active.replace('Trecho 1','Trecho 2'),active.replace('Trecho 1','?'),
  active.replace('GRU→REC','GRU→GRU'), active.replace('GRU→REC','GRU→GIG→REC'),
  active + '\nTrecho 2 · LA9999 (REC→GIG)',
]) assert.deepEqual(parse(invalid).rows,[]);
assert.deepEqual(parse(active+'\n'+active).rows,[issued]);
const multiple = parse(active+'\n'+active.replaceAll('LA1212','LA3434'));
assert.deepEqual(multiple.rows,[issued,{...issued,flight:'LA3434'}]);
assert.equal(multiple.suggested,false);
assert.deepEqual(parse('Cód. reserva LA8888\nTICKET LA9999').rows,[]);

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
console.log('PASS Passe Livre import: mobile results, sparse OCR, seat counts, selection, confirmation, shared headers, privacy and bounds');
