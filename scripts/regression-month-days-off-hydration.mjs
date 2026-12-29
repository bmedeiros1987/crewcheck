// Days off of the month from the saved rosters to what is shown: account read, recount, Alertas and PDF.
// A row repeated in the saved copy never changes a total. Run on the prepared sources. Synthetic data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const YEAR = 2032, MONTH = 3, pad = value => String(value).padStart(2, '0');
const civil = (day, month = MONTH) => `${pad(day)}/${pad(month)}/${YEAR}`;
const clone = value => JSON.parse(JSON.stringify(value));
const row = (date, code, extra = {}) => ({ date, dayNumber: Number(date.slice(0, 2)), month: Number(date.slice(3, 5)), year: YEAR, dayOfWeek: '', base: 'BSB', type: code === 'DH' ? 'OTHER' : code, pairingCode: code, legs: [], dutyReport: null, dutyDebrief: null, dutyHours: null, flyingHours: null, rawText: code, ...extra });
const work = date => row(date, 'CRM', { dutyReport: '08:00', dutyDebrief: '14:00', dutyReportSource: 'published', dutyDebriefSource: 'published' });
const crew = { crewName: 'TRIPULANTE SINTETICO', crewId: 'BP12345678', base: 'BSB', rank: 'CCM', airline: 'LATAM', rawText: 'A320' };

const OFFS = [6, 7, 13, 14, 20, 21, 27, 28];
const activeRows = (codes = {}) => Array.from({ length: 28 }, (_, index) => index + 4).map(day => codes[day] ? row(civil(day), codes[day]) : OFFS.includes(day) ? row(civil(day), 'DO') : work(civil(day)));
const active = (days = activeRows()) => ({ ...crew, year: YEAR, month: MONTH, days });
const lead = [row(civil(1), 'DH'), row(civil(2), 'DO'), row(civil(3), 'DO')];
const previous = tail => ({ ...crew, year: YEAR, month: MONTH - 1, days: [...Array.from({ length: 29 }, (_, index) => work(civil(index + 1, 2))), ...tail] });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'month-days-off-'));
try {
  const outfile = path.join(dir, 'app.mjs');
  await build({
    stdin: { contents: [
      "export { recomputeComplianceWithRegulatoryHistory } from './client/src/lib/databaseClient';",
      "export { normalizeRosterDays } from './client/src/lib/canonicalRoster';",
      "export { exportReport } from './client/src/lib/pdfExport';",
    ].join('\n'), resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent',
    alias: { '@': path.resolve('client/src'), '@shared': path.resolve('shared') },
    define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'recording-pdf', setup(b) {
      // Keeps the tables of the real report, draws nothing.
      b.onResolve({ filter: /^jspdf(-autotable)?$/ }, args => ({ path: args.path, namespace: 'qa' }));
      b.onLoad({ filter: /^jspdf$/, namespace: 'qa' }, () => ({ loader: 'js', contents: `
        export class jsPDF { constructor() { globalThis.__tables = [];
          this.internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 }, getNumberOfPages: () => 1 };
          return new Proxy(this, { get: (target, key) => key in target ? target[key]
            : key === 'splitTextToSize' ? value => [String(value)]
            : key === 'getNumberOfPages' ? () => 1
            : key === 'getTextWidth' ? () => 10
            : key === 'output' ? () => new Blob(['%PDF-qa'], { type: 'application/pdf' })
            : () => undefined }); } }` }));
      b.onLoad({ filter: /^jspdf-autotable$/, namespace: 'qa' }, () => ({ loader: 'js', contents: 'export default function autoTable(doc, options) { globalThis.__tables.push(options.body); doc.lastAutoTable = { finalY: 120 }; }' }));
    } }],
  });

  const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), clear: () => values.clear(), key: index => [...values.keys()][index] ?? null, get length() { return values.size; } }; };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout, location: { origin: 'https://crewcheck.test' } });
  localStorage.setItem('crewcheck_auth_token', 'synthetic-token');
  localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'crew-days-off', email: 'crew@example.test' }));
  const app = await import(pathToFileURL(outfile).href);

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const summary = { id: 'previous-id', checksum: 'previous', createdAt: '2032-02-28T12:00:00.000Z', ...crew, year: YEAR, month: MONTH - 1, isActive: false };
  /** The open roster and the saved previous one, through the account read, to the two places that show the total. */
  const shown = async (open, saved) => {
    globalThis.fetch = async input => {
      const url = String(input);
      if (url.startsWith('/api/rosters?')) return json({ ok: true, rosters: [summary] });
      if (url.includes('/api/rosters/previous-id')) return json({ ok: true, data: { roster: saved, compliance: null, gym: [] } });
      return json({ ok: false }, 404);
    };
    const { compliance } = await app.recomputeComplianceWithRegulatoryHistory(open);
    await app.exportReport(clone(open), compliance, []);
    const pdf = globalThis.__tables.flat().find(cells => cells?.[0] === 'Folgas no mês')?.[1];
    const { totalDaysOff, daysOff, restDays, daysOffYearEnd } = compliance.metrics;
    return { totalDaysOff, daysOff, restDays, daysOffYearEnd, alertas: compliance.checks.find(check => check.key === 'days-off').value, pdf, state: compliance.checks.find(check => check.key === 'days-off').state };
  };

  const clean = await shown(active(), previous(lead));
  assert.deepEqual(clean, { totalDaysOff: 11, daysOff: 11, restDays: 11, daysOffYearEnd: 1, alertas: '10 + 1 DH (3 da escala anterior)', pdf: '10 + 1 DH dias', state: 'ok' });

  // The same published DO twice in the open roster, and the previous rows twice as well.
  const repeated = active(); repeated.days.splice(3, 0, clone(repeated.days.find(day => day.pairingCode === 'DO')));
  assert.deepEqual(await shown(repeated, previous([...lead, ...clone(lead)])), clean, 'repeated DO');
  assert.deepEqual(await shown(app.normalizeRosterDays(repeated), previous([...lead, ...clone(lead)])), clean, 'repeated DO, after the normalization of the open roster');

  // The same with a DH published in the open roster.
  const withDh = active(activeRows({ 6: 'DH', 8: 'DO', 9: 'DO' }));
  const dhClean = await shown(withDh, previous(lead.slice(1)));
  assert.equal(dhClean.state, 'partial', 'day 1 is not in any of the rosters');
  assert.equal(dhClean.alertas, '11 + 1 DH (2 da escala anterior)');
  assert.match(dhClean.pdf, /^11 \+ 1 DH dias \(contagem incompleta\)$/);
  const dhRepeated = clone(withDh); dhRepeated.days.splice(3, 0, clone(dhRepeated.days.find(day => day.pairingCode === 'DH')));
  assert.deepEqual(await shown(dhRepeated, previous(lead.slice(1))), dhClean, 'repeated DH');

  // A day off printed after a duty of the same date is one more day off, repeated or not.
  const embedded = active();
  embedded.days = embedded.days.map(day => day.dayNumber === 10 ? { ...day, rawText: 'CRM 08:00 14:00 DO 20:00 20:00' } : day);
  const one = await shown(embedded, previous(lead));
  assert.equal(one.alertas, '11 + 1 DH (3 da escala anterior)', 'the day off after the duty still counts');
  const twice = clone(embedded); twice.days.splice(3, 0, clone(twice.days.find(day => day.pairingCode === 'DO')));
  assert.deepEqual(await shown(twice, previous(lead)), one, 'removing the repeated DO does not remove the one after the duty');

  console.log('PASS month days off: account read, Alertas and PDF agree, and repeated rows never change the total');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
