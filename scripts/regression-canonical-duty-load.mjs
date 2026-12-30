// "Carga e limites": hours against each limit, with the same sums as the alerts. A total that leaves
// something out says so, and stale cached metrics never replace the published roster. Synthetic data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hour-bars-'));
fs.writeFileSync(path.join(dir, 'entry.tsx'), `
export { workHourProgress } from '${root}/client/src/lib/workHourProgress';
export { analyzeCompliance } from '${root}/client/src/lib/complianceEngine';
import { WorkHourBars } from '${root}/client/src/components/load/WorkHourBars';
import { renderToStaticMarkup } from 'react-dom/server';
export const html = (props: any) => renderToStaticMarkup(<WorkHourBars {...props}/>);`);
const outfile = path.join(dir, 'app.cjs');
await build({ entryPoints: [path.join(dir, 'entry.tsx')], bundle: true, jsx: 'automatic', format: 'cjs', platform: 'node', outfile, logLevel: 'silent', loader: { '.css': 'empty' }, alias: { '@': path.join(root, 'client/src') }, nodePaths: [path.join(root, 'node_modules')] });
const { workHourProgress, analyzeCompliance, html } = createRequire(import.meta.url)(outfile);

const pad = value => String(value).padStart(2, '0');
const base = day => ({ date: `${pad(day)}/03/2032`, dayNumber: day, month: 3, year: 2032, dayOfWeek: '', base: 'GRU', legs: [], dutyReport: null, dutyDebrief: null, rawText: '', pairingCode: '' });
const off = day => ({ ...base(day), type: 'DO', pairingCode: 'DO' });
const duty = (day, report, debrief, type = 'CRM') => ({ ...base(day), type, pairingCode: type, dutyReport: report, dutyDebrief: debrief, dutyReportSource: 'published', dutyDebriefSource: 'published' });
const roster = plan => ({ crewName: 'SINTETICO', rank: 'CC', base: 'GRU', month: 3, year: 2032, days: Array.from({ length: 31 }, (_, i) => plan[i + 1] || off(i + 1)) });
const at = (day, clock) => Date.parse(`2032-03-${pad(day)}T${clock}:00-03:00`);
const bars = (value, now) => Object.fromEntries(workHourProgress(value, analyzeCompliance(value), now).map(item => [item.key, item]));

// Five 10 h duties, seen in the middle of the third one.
const plan = Object.fromEntries([8, 9, 10, 11, 12].map(day => [day, duty(day, '08:00', '18:00')]));
let b = bars(roster(plan), at(10, '13:00'));
assert.deepEqual([b.day.title, b.day.hours, b.day.scheduled], ['Jornada de hoje', 10, 5]);
assert.match(b.day.notes[0], /provisório, para tripulação simples/);
assert.deepEqual([b.week.hours, b.week.scheduled, b.week.limit], [50, 25, 44]);
assert.match(b.week.rule, /3\.3\.9/);
assert.deepEqual([b.month.hours, b.month.scheduled, b.month.limit, b.month.notes.length], [50, 25, 176, 0]);
assert.match(b.month.rule, /art\. 41/);
// Same number and limit as the alert.
const alert = analyzeCompliance(roster(plan)).alerts.find(item => item.code === 'WEEKLY_WORK_LIMIT');
assert.match(alert.explain.fact, /50h de trabalho/);
// A closed month is all done and shows its heaviest week and longest duty.
b = bars(roster({ ...plan, 20: duty(20, '08:00', '19:30') }), Date.parse('2032-05-01T12:00:00-03:00'));
assert.deepEqual([b.day.title, b.day.hours, b.week.hours, b.week.scheduled, b.month.scheduled], ['Jornada mais longa do mês', 11.5, 50, 0, 0]);
b = bars(roster(plan), at(1, '12:00'));
assert.deepEqual([b.day.title, b.day.scheduled, b.month.scheduled], ['Próxima jornada', 10, 50]);
// Days off never become pending hours; unproven hours never become a complete total.
b = bars(roster({}), at(10, '12:00'));
assert.deepEqual([b.day.hours, b.week.hours, b.month.hours], [null, 0, 0]);
b = bars(roster({ 10: { ...duty(10, '08:00', '18:00'), dutyDebrief: null } }), at(10, '12:00'));
assert.deepEqual([b.day.hours, b.week.hours, b.month.hours], [null, null, null]);
assert.match(b.month.notes[0], /Total parcial: 1 programação/);
const short = roster(plan); short.days = short.days.slice(0, 20);
assert.match(bars(short, at(10, '12:00')).month.notes[0], /não mostra 11 dias/);
// Annual bar: flight hours only, with its coverage.
assert.equal(b.flight365.limit, 900);
assert.match(b.flight365.notes[0], /cobre 31 de 365 dias/);
assert.match(b.flight28.notes[0], /faltam 27 dias/);

const value = roster({ ...plan, 13: duty(13, '08:00', '18:00') });
const markup = html({ roster: value, compliance: { ...analyzeCompliance(value), metrics: { ...analyzeCompliance(value).metrics, totalDutyHours: 999 } }, now: at(20, '12:00') });
assert.doesNotMatch(markup, /999/, 'a stale cached total is never shown');
assert.match(markup, /data-hours="week" data-state="ok"/, 'the week of day 20 has no duty above the limit');
assert.match(html({ roster: value, compliance: analyzeCompliance(value), now: at(11, '12:00') }), /data-hours="week" data-state="above"[\s\S]*?16h acima do limite/);
assert.equal(html({ roster: { ...value, days: [] }, compliance: analyzeCompliance(value), now: 0 }), '');
const home = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
assert.ok(home.includes('<WorkHourBars roster={bundle.roster} compliance={compliance}/>'));
console.log('PASS: hour bars match the alerts, split done and scheduled, and declare partial totals');
