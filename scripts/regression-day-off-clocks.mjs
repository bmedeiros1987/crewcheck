// Início e fim impressos ao lado de cada folga chegam ao cartão da escala. Dados fictícios.
import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';
const modules = loadClientModules({ files: ['client/src/lib/freeDayStartEvidence.ts', 'client/src/lib/rosterPresentation.ts', 'client/src/lib/aimsParser.ts'], prefix: 'day-off-clocks-' });
try {
  const { capturePublishedRestWindow: read, continuedRestEnd: continued, publishedRestWindowInRow: inRow, keepPublishedRestWindows: keep } = modules.load('freeDayStartEvidence');
  const { rosterCardPresentation } = modules.load('rosterPresentation');
  const { parseAimsRoster } = modules.load('aimsParser');
  const tokens = text => text.split(' ');

  // Same column of the AIMS grid.
  assert.deepEqual(read(tokens('VC 00:00 00:00 BSB BSB 23:59 23:59')), { start: '00:00', end: '23:59' });
  assert.deepEqual(read(tokens('DO 17:06 17:06 BSB (...)')), { start: '17:06', end: null }, 'the next column is needed');
  assert.deepEqual(read(tokens('DO 17:06 17:06 BSB BSB 09:00 09:00')), { start: '17:06', end: null }, 'an earlier clock without a day suffix is not an end');
  assert.deepEqual(read(tokens('DO 01:46 23:59 BSB')), { start: '01:46', end: '23:59' });

  // The end printed at the top of the next column.
  const day = tokens('DO 17:06 17:06 BSB (...)');
  assert.deepEqual(continued(day, tokens('(...) BSB 17:05 17:05 DO 17:06')), { code: 'DO', start: '17:06', end: '17:05(+1)' });
  for (const [next, why] of [['(...) GRU 17:05 17:05', 'another station'], ['BSB 17:05 17:05', 'no continuation mark'], ['(...) BSB 17:05 18:00', 'two different clocks'], ['(...) BSB 19:05 19:05', 'more than a day'], ['(...) BSB', 'no clock']])
    assert.equal(continued(day, tokens(next)), null, why);
  assert.equal(continued(tokens('LA 9001 17:06 17:06 BSB (...)'), tokens('(...) BSB 17:05 17:05')), null, 'a flight is not a day off');

  // Roster Report rows, also from rosters saved before this change.
  assert.deepEqual(inRow('12-Dec-2032 DO 22:00 BSB 22:00 BSB 21:59(+1) 21:59(+1) 0:00', 'DO'), { start: '22:00', end: '21:59(+1)' });
  assert.deepEqual(inRow('Sun DO BSB 22:00 BSB 21:59(+1) 22:00 23:46', 'DO'), { start: '22:00', end: '21:59(+1)' });
  assert.deepEqual(inRow('12-Dec-2032 VC 00:00 BSB 00:00 BSB 23:59 23:59 0:00', 'VC'), { start: '00:00', end: '23:59' });
  assert.equal(inRow('Sun 12-Dec-2032 DO', 'DO'), undefined, 'nothing printed, nothing shown');
  assert.equal(inRow('DO BSB 22:00 GRU 21:59(+1)', 'DO'), undefined);
  assert.equal(inRow('DO BSB 22:00 BSB 21:59', 'DO'), undefined);
  assert.equal(inRow('HSB BSB 10:00 BSB 22:00 DO', 'DO'), undefined, 'the clocks of a standby stay with it');

  const card = extra => {
    const published = { date: '12/12/2032', type: 'DO', pairingCode: 'DO', base: 'BSB', dutyReport: null, dutyDebrief: null, legs: [], ...extra };
    const { mode, start, end, startDate, endDate, datesUnconfirmed } = rosterCardPresentation({ kind: 'dayoff', title: 'DO', day: published,
      canonical: { kind: 'dayoff', code: 'DO', publishedDay: published, startDateTime: '2032-12-12T00:00:00-03:00', endDateTime: '2032-12-12T23:59:00-03:00' } }, '2032-12-12');
    return { mode, start, end, startDate, endDate, datesUnconfirmed };
  };
  assert.deepEqual(card({ publishedRestWindow: { start: '17:06', end: '17:05(+1)' } }), { mode: 'rest', start: '17:06', end: '17:05', startDate: '', endDate: 'dia seguinte', datesUnconfirmed: false });
  assert.deepEqual(card({ rawText: '12-Dec-2032 DO 22:00 BSB 22:00 BSB 21:59(+1) 21:59(+1) 0:00' }), { mode: 'rest', start: '22:00', end: '21:59', startDate: '', endDate: 'dia seguinte', datesUnconfirmed: false });
  assert.deepEqual(card({ rawText: 'Sun 12-Dec-2032 DO' }), { mode: 'rest', start: '—', end: '—', startDate: '', endDate: '', datesUnconfirmed: false });

  // The account copy loses the source text: a Roster Report clock must already be a field by then.
  const report = extra => ({ year: 2032, month: 12, days: [{ date: '12/12/2032', type: 'DO', pairingCode: 'DO', legs: [], dutyReport: null, dutyDebrief: null, rawText: '12-Dec-2032 DO 22:00 BSB 22:00 BSB 21:59(+1) 21:59(+1) 0:00', ...extra }] });
  const saved = roster => ({ ...keep(roster).days[0], rawText: '' });
  assert.deepEqual([card({ ...report().days[0], rawText: '' }).start, card(saved(report())).start, card(saved(report())).end, card(saved(report())).endDate], ['—', '22:00', '21:59', 'dia seguinte']);
  assert.deepEqual([saved(report()).dutyReport, saved(report()).dutyDebrief], [null, null], 'still never a duty');
  for (const extra of [{ rawText: 'Sun 12-Dec-2032 DO' }, { rawText: 'DO BSB 22:00 GRU 21:59(+1)' }, { pairingCode: 'HSB', type: 'HSB' }, { legs: [{}] }]) {
    const roster = report(extra); assert.equal(keep(roster), roster, 'nothing printed or not a day off: untouched');
  }
  const stored = report({ publishedRestWindow: { start: '17:06', end: null } }); assert.equal(keep(stored), stored, 'a stored window is never replaced');

  // The whole AIMS grid: two days off in a row, then a standby that must not take the clocks of the day off.
  const columns = [
    ...Array.from({ length: 8 }, () => 'HSB 08:00 08:00 BSB BSB 20:00 20:00'),
    'DO 17:06 17:06 BSB (...)', '(...) BSB 17:05 17:05 DO 17:06 17:06 BSB (...)', '(...) BSB 17:05 17:05 HSB 18:00 18:00 BSB BSB 23:00 23:00', 'VC 00:00 00:00 BSB BSB 23:59 23:59', 'DR BSB',
  ];
  const rows = [], add = (text, x, y) => rows.push({ page: 1, key: y, text, items: [{ str: text, x, y, page: 1, width: 20 }] });
  columns.forEach((column, index) => { add(`${String(index + 1).padStart(2, '0')}Aug`, 40 + index * 60, 760); tokens(column).forEach((token, row) => add(token, 40 + index * 60, 740 - row * 12)); });
  const text = ['Escala de Tripulante Convertida para padrao AIMS', 'Tripulante: SYNTHETIC TEST - BP: 99999999 - Base: BSB - 01/08/2032 31/08/2032', columns.map((_, i) => `${String(i + 1).padStart(2, '0')}Aug`).join(' '),
    ...columns, 'Timezone -3: Brasilia'].join('\n');
  const parsed = parseAimsRoster(text, rows).days, on = (date, code) => parsed.find(item => item.date === `${date}/08/2032` && item.pairingCode === code);
  assert.deepEqual(['09', '10'].map(date => on(date, 'DO')?.publishedRestWindow), Array(2).fill({ start: '17:06', end: '17:05(+1)' }));
  assert.deepEqual([on('11', 'HSB')?.dutyReport, on('11', 'HSB')?.dutyDebrief], ['18:00', '23:00'], 'the standby keeps its own clocks');
  assert.deepEqual(on('12', 'VC')?.publishedRestWindow, { start: '00:00', end: '23:59' });
  assert.equal(on('13', 'DR')?.publishedRestWindow, undefined);
  for (const rest of parsed.filter(item => /^(DO|DR|VC)$/.test(item.pairingCode))) assert.deepEqual([rest.dutyReport, rest.dutyDebrief], [null, null], 'a day off is never a duty');
  console.log('PASS printed start and end of days off and vacations, in both roster layouts');
} finally { modules.cleanup(); }
