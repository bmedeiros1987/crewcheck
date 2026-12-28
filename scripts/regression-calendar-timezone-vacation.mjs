// The calendar must show a published airport clock as the instant it means and
// a vacation as a vacation. Synthetic roster, no calendar account, no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';

if (!process.argv[2]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-calendar-')), out = path.join(dir, 'bundle.mjs');
  try {
    await build({
      stdin: {contents: "export {generateICalendar} from './client/src/lib/calendarExport'; export {__parse} from './client/src/lib/googleCalendarSync';", resolveDir: process.cwd(), loader: 'ts'},
      bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
      alias: {'@': path.resolve('client/src'), '@shared': path.resolve('shared')}, define: {'import.meta.env': '{}'},
      plugins: [{name: 'expose-parser', setup(b) {
        b.onLoad({filter: /googleCalendarSync\.ts$/}, args => ({loader: 'ts', contents: fs.readFileSync(args.path, 'utf8') + '\nexport {parseIcalEvents as __parse};\n'}));
      }}],
    });
    // The same roster on phones set to other zones must produce the same calendar.
    const results = ['America/Sao_Paulo', 'UTC', 'Asia/Tokyo', 'America/Rio_Branco'].map(TZ =>
      execFileSync(process.execPath, [process.argv[1], out], {env: {...process.env, TZ}, encoding: 'utf8'}));
    for (const result of results) assert.equal(result, results[0], 'the device zone changed the calendar');
    console.log('PASS calendar: airport clocks keep their instant, unknown zones are declared, vacation and day-off codes keep their name, any device zone');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
} else {
  const {generateICalendar, __parse} = await import('file://' + process.argv[2]);
  const leg = (flightNumber, origin, destination, departureTime, arrivalTime, isNextDay = false) => ({flightNumber, origin, destination, departureTime, arrivalTime, isNextDay, workType: 'OP'});
  const rest = (date, type, pairingCode) => ({date, type, pairingCode, base: 'BSB', legs: []});
  const roster = {crewName: 'PESSOA SINTETICA', crewId: '', rank: 'CCM', base: 'BSB', month: 12, year: 2026, days: [
    {date: '01/12/2026', type: 'FLIGHT', pairingCode: 'X1', base: 'BSB', dutyReport: '12:40', dutyDebrief: '20:00', legs: [leg('LA9001', 'BSB', 'OPS', '13:30', '14:20'), leg('LA9002', 'OPS', 'BSB', '15:00', '19:30')]},
    {date: '02/12/2026', type: 'FLIGHT', pairingCode: 'X2', base: 'BSB', dutyReport: '21:00', dutyDebrief: '00:50', isNextDay: true, legs: [leg('LA9003', 'BSB', 'MAO', '22:00', '00:20', true)]},
    {date: '03/12/2026', type: 'ASB', pairingCode: 'ASB', base: 'MAO', dutyReport: '08:00', dutyDebrief: '14:00', legs: []},
    {date: '04/12/2026', type: 'FLIGHT', pairingCode: 'X3', base: 'BSB', dutyReport: '09:00', dutyDebrief: '12:30', legs: [leg('LA9004', 'BSB', 'ZZZ', '10:00', '12:00')]},
    rest('05/12/2026', 'DO', 'VC'), rest('06/12/2026', 'DO', 'DO'), rest('07/12/2026', 'DO', 'DOP'), rest('08/12/2026', 'DO', 'OFF'), rest('09/12/2026', 'DR', 'DR'), rest('10/12/2026', 'DOF', 'DOF'), rest('11/12/2026', 'DO', ''),
    {date: '12/12/2026', type: 'FLIGHT', pairingCode: 'X4', base: 'BSB', dutyReport: '09:00', dutyDebrief: '12:30', legs: [leg('LA9005', 'BSB', 'MAO', '10:00', '12:00')]},
  ]};
  const ical = generateICalendar(roster, [], {mode: 'all', calendarStyle: 'legacy-detailed'}), events = __parse(ical, '2026-12');
  const find = text => { const all = events.filter(event => event.summary.includes(text)); assert.equal(all.length, 1, text + ': ' + all.length); return all[0]; };
  const instant = point => {
    const wall = Date.parse(point.dateTime + 'Z'), parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: point.timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'}).formatToParts(wall).map(p => [p.type, +p.value]));
    return new Date(wall - (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - wall)).toISOString().slice(0, 16);
  };
  const span = event => [instant(event.start), instant(event.end)];
  // Sinop is one hour behind Brasilia: 14:20 there is 15:20 in Brasilia.
  assert.deepEqual(span(find('LA9001')), ['2026-12-01T16:30', '2026-12-01T18:20']);
  assert.deepEqual(span(find('LA9002')), ['2026-12-01T19:00', '2026-12-01T22:30']);
  assert.deepEqual(span(find('LA9003')), ['2026-12-03T01:00', '2026-12-03T04:20']);
  assert.match(find('LA9001').description, /18:20 UTC \(14:20 LOCAL\)\n\s+14:20 America\/Cuiaba/);
  assert.match(find('LA9001').description, /16:30 UTC \(13:30 LOCAL\)/);
  const pairing = events.find(event => event.start.dateTime === '2026-12-02T21:00:00' && event.end.dateTime === '2026-12-03T00:50:00');
  assert.deepEqual(span(pairing), ['2026-12-03T00:00', '2026-12-03T04:50']);
  assert.match(pairing.description, /04:50 UTC \(00:50 LOCAL \+1\)/);
  const standby = events.find(event => event.start.dateTime === '2026-12-03T08:00:00');
  assert.deepEqual(span(standby), ['2026-12-03T12:00', '2026-12-03T18:00']);
  // An airport nobody reviewed keeps the published clock and says so.
  const unknown = find('LA9004');
  assert.equal(unknown.end.dateTime, '2026-12-04T12:00:00');
  assert.match(unknown.description, /UTC não confirmado \(12:00 LOCAL\)/);
  assert.match(unknown.description, /fuso de ZZZ não confirmado/);
  const title = date => events.find(event => event.start.date === date).summary;
  assert.deepEqual(['05', '06', '07', '08', '09', '10', '11'].map(day => title('2026-12-' + day)),
    ['VC · Férias', 'DO · Folga', 'DOP · Folga', 'OFF · Extensão do descanso', 'DR · Descanso regulamentar', 'DOF · Folga', 'DO · Folga']);
  assert.match(events.find(event => event.start.date === '2026-12-05').description, /Férias registradas na escala \(VC\)/);
  // This reminder exists only after the build is prepared; it follows the last airport.
  const reminder = events.find(event => event.summary === 'Verificar escala oficial' && event.start.dateTime === '2026-12-12T12:30:00');
  if (fs.readFileSync('client/src/lib/calendarExport.ts', 'utf8').includes('Verificar escala oficial')) assert.equal(reminder?.start.timeZone, 'America/Manaus');
  else assert.equal(reminder, undefined);
  process.stdout.write(ical.replace(/DTSTAMP:.*/g, ''));
}
