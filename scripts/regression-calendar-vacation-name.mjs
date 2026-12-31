// The calendar keeps the published name of a vacation or day off, in the file
// and in the Google event made from it. Synthetic roster, no account, no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-calendar-')), outfile = path.join(dir, 'bundle.mjs');
try {
  await build({
    stdin: {contents: "export {generateICalendar} from './client/src/lib/calendarExport'; export {__parse} from './client/src/lib/googleCalendarSync';", resolveDir: process.cwd(), loader: 'ts'},
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error',
    alias: {'@': path.resolve('client/src'), '@shared': path.resolve('shared')}, define: {'import.meta.env': '{}'},
    plugins: [{name: 'expose-parser', setup(b) {
      b.onLoad({filter: /googleCalendarSync\.ts$/}, args => ({loader: 'ts', contents: fs.readFileSync(args.path, 'utf8') + '\nexport {parseIcalEvents as __parse};\n'}));
    }}],
  });
  const {generateICalendar, __parse} = await import('file://' + outfile);
  const cases = [['DO', 'VC', 'VC · Férias', 'Férias registradas na escala (VC).'], ['DO', 'DO', 'DO · Folga', 'Folga formal registrada na escala (DO).'],
    ['DO', 'DOP', 'DOP · Folga', 'DOP'], ['DO', 'DOPR', 'DOPR · Folga', 'DOPR'], ['DO', 'OFF', 'OFF · Extensão do descanso', 'Extensão do descanso registrada na escala (OFF).'],
    ['DR', 'DR', 'DR · Descanso regulamentar', '(DR)'], ['DOF', 'DOF', 'DOF · Folga', '(DOF)'], ['DO', '', 'DO · Folga', '(DO)'], ['DO', 'DM', 'DO · Folga', '(DO)'], ['DO', 'dop ', 'DOP · Folga', 'DOP']];
  const roster = {crewName: 'PESSOA SINTETICA', crewId: '', rank: 'CCM', base: 'BSB', month: 12, year: 2026,
    days: cases.map(([type, pairingCode], index) => ({date: String(index + 1).padStart(2, '0') + '/12/2026', type, pairingCode, base: 'BSB', legs: []}))};
  for (const mode of ['all', 'rest', 'flights-rest']) {
    const events = __parse(generateICalendar(roster, [], {mode}), '2026-12');
    assert.equal(events.length, cases.length, mode);
    events.forEach((event, index) => {
      const [, , summary, text] = cases[index];
      assert.equal(event.start.date, '2026-12-' + String(index + 1).padStart(2, '0'));
      assert.equal(event.summary, summary, mode); assert(event.description.includes(text), summary + ': ' + event.description);
    });
  }
  console.log('PASS calendar: vacation and day-off codes keep their published name in the file and in Google events');
} finally { fs.rmSync(dir, {recursive: true, force: true}); }
