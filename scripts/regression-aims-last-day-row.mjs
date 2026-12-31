// Na grade AIMS as datas vêm todas numa linha só: o texto depois da última não é a programação dela. Dados fictícios.
import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';
const modules = loadClientModules({ files: ['client/src/lib/aimsParser.ts'], prefix: 'aims-last-day-' });
try {
  const { parseAimsRoster } = modules.load('aimsParser');
  const flight = (number, from, to, report, off, on, end) => `LA ${number} ${report} ${off} ${from} ${to} ${on} ${end} (320)`;
  const grid = last => {
    const columns = Array.from({ length: 31 }, (_, i) => i % 6 === 0 ? flight(9001 + i, 'BSB', 'GRU', '06:00', '07:00', '08:40', '09:10')
      : i % 6 === 1 ? flight(9001 + i, 'GRU', 'BSB', '10:00', '11:00', '12:40', '13:10')
      : i % 6 === 2 ? 'ASB 08:00 08:00 BSB BSB 14:00 14:00' : i % 6 === 3 ? 'HSB 09:00 09:00 BSB BSB 21:00 21:00' : i % 6 === 4 ? 'DO 10:00 BSB' : 'DR BSB');
    columns[30] = last;
    const rows = [], lines = [];
    const height = Math.max(...columns.map(column => column.split(' ').length));
    const add = (text, x, y) => rows.push({ page: 1, key: y, text, items: [{ str: text, x, y, page: 1, width: 20 }] });
    columns.forEach((column, i) => { add(`${String(i + 1).padStart(2, '0')}Aug`, 40 + i * 60, 760); column.split(' ').forEach((token, row) => add(token, 40 + i * 60, 740 - row * 12)); });
    // PDF.js reads the page row by row, across every column.
    for (let row = 0; row < height; row += 1) lines.push(columns.map(column => column.split(' ')[row]).filter(Boolean).join(' '));
    const text = ['Escala de Tripulante Convertida para padrao AIMS', 'Tripulante: SYNTHETIC TEST - BP: 99999999 - Base: BSB - 01/08/2032 31/08/2032',
      columns.map((_, i) => `${String(i + 1).padStart(2, '0')}Aug`).join(' '), ...lines, 'Timezone -3: Brasilia'].join('\n');
    return parseAimsRoster(text, rows).days;
  };
  const on = (days, day) => days.filter(item => item.date === `${day}/08/2032`).map(item => [item.legs?.length ? 'VOO' : item.pairingCode, item.dutyReport]).sort();
  assert.deepEqual(on(grid('HSB 09:00 09:00 BSB BSB 21:00 21:00'), '31'), [['HSB', '09:00']], 'only what the column of the last day prints');
  assert.deepEqual(on(grid('DO 10:00 BSB'), '31'), [['DO', null]]);
  const days = grid(flight(9999, 'BSB', 'GRU', '06:00', '07:00', '08:40', '09:10'));
  assert.deepEqual(days.filter(item => item.date === '31/08/2032').flatMap(item => item.legs.map(leg => leg.flightNumber)), ['LA9999'], 'the flight of the last day stays');
  assert.equal(days.flatMap(item => item.legs || []).length, 11, 'no flight of another day is lost or repeated');
  assert.deepEqual([on(days, '03'), on(days, '04'), on(days, '05'), on(days, '06')], [[['ASB', '08:00']], [['HSB', '09:00']], [['DO', null]], [['DR', null]]], 'the other days are untouched');

  // Text printed day by day keeps its last day: each date is followed by its own activity.
  const listed = ['Escala de Tripulante Convertida para padrao AIMS', 'Tripulante: SYNTHETIC TEST - BP: 99999999 - Base: BSB - 01/08/2032 31/08/2032',
    ...Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(2, '0')}Aug Mon LA ${9001 + i} 06:05 07:00 BSB GRU 08:00 08:30`),
    '12Aug Wed DO BSB', '13Aug Thu DO BSB', '14Aug Fri DR BSB', '15Aug Sat HSB 08:00 20:00 BSB', 'Timezone -3: Brasilia'].join('\n');
  assert.deepEqual(on(parseAimsRoster(listed).days, '15'), [['HSB', '08:00']]);
  console.log('PASS the last day of an AIMS grid keeps only its own column');
} finally { modules.cleanup(); }
