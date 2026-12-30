// Runs on prepared source: the real database client, HOME projection and next-flight selector.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = process.cwd();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-latest-import-'));

class MemoryStorage {
  #values = new Map();
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
  clear() { this.#values.clear(); }
}

const flight = (date, flightNumber) => ({
  date, type: 'VOO', pairingCode: 'VOO', base: 'AAA',
  legs: [{ flightNumber, origin: 'BBB', destination: 'AAA', departureTime: '13:40', arrivalTime: '15:40', workType: 'OP' }],
});
const code = (date, type) => ({ date, type, pairingCode: type, legs: [], base: 'AAA' });
const publication = (month, days, crewId = '900001') => ({
  crewId, crewName: 'SYNTHETIC OWNER', month, year: 2033, base: 'AAA', rawText: `SYNTHETIC ${month}`, days,
});

const NativeDate = Date;
let clock = NativeDate.parse('2033-01-20T12:00:00Z');
globalThis.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
};

try {
  const lib = (name) => JSON.stringify(path.join(root, 'client/src/lib', name));
  await build({
    stdin: {
      contents: `export { saveRosterAnalysis, openRosterDisplayWindow } from ${lib('databaseClient.ts')};
        export { homeOperationalRoster } from ${lib('homeOperationalRoster.ts')};
        export { buildCanonicalRosterEvents } from ${lib('canonicalRoster.ts')};
        export { selectNextFlight } from ${lib('nextFlightGate.ts')};
        export { parseCrewRosterReportRows } from ${lib('pdfParser.ts')};
        export { addPublishedRestContinuations, rosterCardPresentation, rosterOccurrenceCounts } from ${lib('rosterPresentation.ts')};`,
      resolveDir: root,
    },
    bundle: true, platform: 'node', format: 'esm', outfile: path.join(outDir, 'actual.mjs'), logLevel: 'silent',
    define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'roster-fixture-entry', setup(build) {
      build.onResolve({filter: /pdf\.worker\.min\.mjs\?url$/}, () => ({path:'worker', namespace:'fixture-worker'}));
      build.onLoad({filter: /.*/, namespace:'fixture-worker'}, () => ({contents: "export default ''"}));
      build.onLoad({filter: /\/pdfParser\.ts$/}, args => ({ contents: fs.readFileSync(args.path, 'utf8') + '\nexport { parseCrewRosterReportRows };', loader: 'ts' }));
    }}],

    alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') },
  });

  globalThis.localStorage = new MemoryStorage();
  globalThis.sessionStorage = new MemoryStorage();
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://crewcheck.test' } });
  const app = await import(pathToFileURL(path.join(outDir, 'actual.mjs')).href);

  const signIn = (id) => localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id }));
  const importPdf = async (roster) => {
    clock += 60_000;
    await app.saveRosterAnalysis({ roster, compliance: { score: 100, alerts: [] }, gym: [], sourceFileName: `${roster.month}.pdf` });
  };
  const nextFlight = (roster) => app.selectNextFlight(
    app.buildCanonicalRosterEvents(roster).map((event) => ({ ...event, canonical: event })), clock,
  )?.flightNumber ?? null;
  const screens = async (active) => {
    const calendar = await app.openRosterDisplayWindow(active);
    const home = app.homeOperationalRoster(active, calendar).roster;
    return { calendar: nextFlight(calendar), home: nextFlight(home), days: calendar.days };
  };
  const reset = () => { localStorage.clear(); signIn('synthetic-a'); };

  const january = publication(1, [code('31/01/2033', 'DO'), flight('01/02/2033', 'JAN100')]);
  const february = publication(2, [flight('01/02/2033', 'FEB200'), code('02/02/2033', 'DO')]);

  // Whichever roster is active, both screens show the one imported last.
  for (const [order, expected] of [[[january, february], 'FEB200'], [[february, january], 'JAN100']]) {
    reset();
    for (const roster of order) await importPdf(roster);
    for (const active of [january, february]) {
      const { calendar, home, days } = await screens(active);
      assert.equal(calendar, expected, `calendário segue a última importação (ativa: ${active.month})`);
      assert.equal(home, expected, `Home segue a última importação (ativa: ${active.month})`);
      assert.equal(days.filter((day) => day.date === '01/02/2033').length, 1, 'uma única escala por data');
      assert.equal(days.length, 3, 'datas sem disputa continuam visíveis');
    }
  }

  // Reimporting the old PDF makes it count again, without touching the other month's own days.
  reset();
  for (const roster of [january, february, january]) await importPdf(roster);
  const reimported = await screens(february);
  assert.deepEqual([reimported.calendar, reimported.home], ['JAN100', 'JAN100']);
  assert(reimported.days.some((day) => day.date === '02/02/2033'));

  // Vacation published after an archived flight removes that flight from both screens.
  reset();
  const vacation = publication(1, [code('31/01/2033', 'VC'), code('01/02/2033', 'VC')]);
  await importPdf(february);
  await importPdf(vacation);
  const onVacation = await screens(vacation);
  assert.deepEqual([onVacation.calendar, onVacation.home], [null, null]);

  // Neither another account on the device nor another crew member can claim a date.
  signIn('synthetic-b');
  const own = publication(1, [code('31/01/2033', 'DO')]);
  await importPdf(own);
  assert.deepEqual((await screens(own)).days, own.days, 'nada da conta anterior aparece');
  await importPdf(publication(2, [flight('01/02/2033', 'OTHER300')], '900002'));
  assert.deepEqual((await screens(own)).days, own.days, 'escala de outro tripulante não entra');

  // A device snapshot without a real import date must not pass as "just imported".
  reset();
  await importPdf(february);
  localStorage.setItem('crewcheck_active_roster_snapshot_synthetic-a', JSON.stringify({ roster: january }));
  clock += 60_000;
  assert.equal((await screens(january)).home, 'FEB200', 'sem data de importação confiável, vale o mês da data');

  // The next report can start on day 4 and print a date-less <== rest for
  // the previous day; the date is only recoverable with agreeing anchors.
  const reportRows = (rest, next = '<== Tue LA9001/040133/ 13:30 LA9001 OP BSB 14:25 FLN 16:40 00:00 00:00 321') => {
    const lines = ['Roster Report 04-Jan-2033 to 31-Jan-2033 SYNTHETIC OWNER | 900001 | JJCC320 BSB CCM',
      rest, next, 'JJCC320-P',
      ...Array.from({length: 8}, (_, i) => `${String(i+7).padStart(2,'0')}-Jan-2033 DO BSB 07:45 BSB 07:44(+1) 00:00 00:00`), 'LEGEND', 'DO Day off'];
    return lines.map((text, i) => ({ page: 1, key: 760-i*20, text, items: [{str:text, x:80, y:760-i*20, page:1, width:20}]}));
  };
  const report = (rest, next) => {
    const rows = reportRows(rest, next);
    return app.parseCrewRosterReportRows(rows, rows.map(r=>r.text).join('\n'));
  };
  const januaryReport = report('<== Mon DO BSB 11:15 BSB 11:14(+1) 00:00 00:00');
  const january3 = januaryReport.days.filter(day=>day.date==='03/01/2033');
  assert.equal(january3.length, 1, 'leading published rest must not disappear');
  assert.equal(january3[0].pairingCode, 'DO');
  assert.deepEqual(january3[0].publishedRestWindow, {start:'11:15',end:'11:14(+1)'});
  assert(!report('<== Mon DH GRU 11:15 GRU 11:14(+1) 00:00 00:00').days.some(day=>day.date==='03/01/2033'), 'a foreign station cannot become the base by inference');
  assert(!report('<== Sun DO BSB 11:15 BSB 11:14(+1) 00:00 00:00').days.some(day=>day.date==='03/01/2033'), 'weekday mismatch is not proof');
  assert(!report('<== Mon DO BSB 11:15 BSB 11:14(+1) 00:00 00:00','<== Tue LA9001/050133/ 13:30 LA9001 OP BSB 14:25 FLN 16:40 00:00 00:00 321').days.some(day=>day.date==='03/01/2033'), 'pairing mismatch is not proof');

  // The window is not the active PDF: a newer report beginning on day 6 must
  // not cause normalize/buildCanonicalRosterEvents to discard confirmed days
  // from the previous publication (even before its three-day grace).
  reset();
  const december = {...publication(12,[code('31/12/2032','DO'),code('01/01/2033','DH'),code('02/01/2033','DO'),code('03/01/2033','DO'),flight('04/01/2033','LA9004')]),year:2032};
  const newJanuary = {...publication(1,[flight('04/01/2033','LA9005'),code('06/01/2033','DO')]),rawText:'Roster Report 06-Jan-2033 to 31-Jan-2033'};
  await importPdf(december); await importPdf(newJanuary);
  const windowRoster = await app.openRosterDisplayWindow(newJanuary);
  const canonical = app.buildCanonicalRosterEvents(windowRoster);
  for (const iso of ['2032-12-31','2033-01-01','2033-01-02','2033-01-03']) assert(canonical.some(e=>e.date===iso || e.publishedDay.date===iso.split('-').reverse().join('/')), 'keep independently published date '+iso);
  assert.equal(canonical.filter(e=>e.kind==='flight'&&e.publishedDay.date==='04/01/2033').map(e=>e.flightNumber).join(','),'LA9005','new import owns conflicting whole date');
  assert(!app.buildCanonicalRosterEvents(newJanuary).some(e=>e.publishedDay.date==='01/01/2033'),'single-publication path is unchanged');
  assert(!app.buildCanonicalRosterEvents(JSON.parse(JSON.stringify(windowRoster))).some(e=>e.publishedDay.date==='01/01/2033'),'serialized data cannot claim the trusted window marker');
  // AIMS can print only the end of a rest on the next date. That is a visible
  // continuation, NOT a second day counted, and cannot contradict a new row.
  const restDay = {...code('01/01/2033','DO'),pairingCode:'DH',publishedRestWindow:{start:'11:48',end:'11:47(+1)'}};
  const sourceEvent = {id:'published-rest',kind:'rest',day:restDay,canonical:{kind:'rest',date:'2033-01-01',publishedDay:restDay},origin:'BSB',destination:'BSB'};
  const extended = app.addPublishedRestContinuations([sourceEvent]);
  assert.equal(extended.length,2);
  const continuation = extended[1];
  assert.equal(continuation.canonical.date,'2033-01-02');
  assert.equal(continuation.restContinuation.end,'11:47');
  const shown = app.rosterCardPresentation(continuation);
  assert.match(shown.title,/Continuação/);
  assert.equal(shown.start,'11:48'); assert.equal(shown.end,'11:47'); assert.equal(shown.startDate,'01/01/2033');
  assert.equal(app.rosterOccurrenceCounts(extended).total,1,'not a second day off');
  assert.equal(app.addPublishedRestContinuations(extended).length,2,'no duplicate on re-render');
  const nextDay = {id:'new-real-duty',kind:'flight',day:flight('02/01/2033','LA9123'),canonical:{kind:'flight',date:'2033-01-02',publishedDay:flight('02/01/2033','LA9123')}};
  assert.equal(app.addPublishedRestContinuations([sourceEvent,nextDay]).length,2,'a new publication on the same date wins');
  const unknownEnd = {...sourceEvent,day:{...restDay,publishedRestWindow:{start:'11:48',end:null}},canonical:{kind:'rest',date:'2033-01-01',publishedDay:{...restDay,publishedRestWindow:{start:'11:48',end:null}}}};
  assert.equal(app.addPublishedRestContinuations([unknownEnd]).length,1,'no end evidence: no fabricated continuation');
  reset();
  const earlier = {...december,days:[restDay]};
  const changed = {...newJanuary,days:[{...restDay,publishedRestWindow:{start:'12:15',end:'12:14(+1)'}}]};
  await importPdf(earlier); await importPdf(changed);
  const newerWindow = await app.openRosterDisplayWindow(changed);
  assert.deepEqual(newerWindow.days.filter(d=>d.date==='01/01/2033').map(d=>d.publishedRestWindow), [{start:'12:15',end:'12:14(+1)'}],'changed rest time is kept from the latest import');
  assert.equal(app.addPublishedRestContinuations([sourceEvent,{...sourceEvent,id:'conflict',canonical:{...sourceEvent.canonical,publishedDay:{...restDay,publishedRestWindow:{start:'11:49',end:'11:46(+1)'}}}}]).length,2,'conflicting windows: no guess');
  console.log('PASS last imported roster wins on HOME and calendar: both orders, reimport, vacation, account/crew isolation, undated snapshot');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
