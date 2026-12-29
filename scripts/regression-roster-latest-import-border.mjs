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
        export { selectNextFlight } from ${lib('nextFlightGate.ts')};`,
      resolveDir: root,
    },
    bundle: true, platform: 'node', format: 'esm', outfile: path.join(outDir, 'actual.mjs'), logLevel: 'silent',
    define: { 'import.meta.env': '{}' },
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

  console.log('PASS last imported roster wins on HOME and calendar: both orders, reimport, vacation, account/crew isolation, undated snapshot');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
