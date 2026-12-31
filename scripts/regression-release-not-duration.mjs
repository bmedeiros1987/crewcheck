import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
const lib = name => JSON.stringify(path.resolve('client/src/lib', name));
const out = await build({ stdin: { contents: `export * from ${lib('regulationAutomaticScenario.ts')};export {buildCanonicalRosterEvents,normalizeRosterDays} from ${lib('canonicalRoster.ts')};export {regulationProgramDay} from ${JSON.stringify(path.resolve('shared/regulationScenarioPrefill.mjs'))}`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const m = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
// Caso relatado, com voos fictícios: apresentação 13:50, chegada 00:25, liberação 00:55 e duração 02:40 ao lado da chegada.
const legs = [
  { flightNumber: 'QA1001', origin: 'BSB', destination: 'GRU', departureTime: '14:40', arrivalTime: '16:25', workType: 'OP', aircraftType: 'A320', presentationTime: '13:50' },
  { flightNumber: 'QA1002', origin: 'GRU', destination: 'BSB', departureTime: '18:30', arrivalTime: '20:15', workType: 'OP', aircraftType: 'A320' },
  { flightNumber: 'QA1003', origin: 'BSB', destination: 'JPA', departureTime: '21:45', arrivalTime: '00:25', workType: 'OP', aircraftType: 'A320', isNextDay: true }];
const day = dutyDebrief => ({ date: '25/12/2026', day: 25, dayNumber: 25, year: 2026, month: 12, type: 'VOO', base: 'BSB', dutyReport: '13:50', dutyReportSource: 'published', dutyDebrief, dutyDebriefSource: 'published', dutyHours: 12.83, legs });
const assess = raw => {
  const events = m.buildCanonicalRosterEvents({ days: [raw], year: 2026, month: 12, base: 'BSB' }).filter(e => e.kind === 'flight');
  const ui = events.map(c => ({ id: c.id, kind: c.kind, canonical: c, day: c.publishedDay }));
  const context = m.regulationAutomaticContext(m.regulationProgramDay(ui, ui[0]), events[0]);
  return { context, result: m.regulationAutomaticAssessment(context, context.form) };
};
const right = assess(day('00:55')), misread = assess(day('02:40'));
assert.equal(misread.result.projectedDutyEnd, right.result.projectedDutyEnd, 'duration never becomes the release');
assert.equal(right.result.projectedDutyEnd, '2026-12-26T03:55:00.000Z');
assert.equal(misread.result.marginMinutes, right.result.marginMinutes);
assert.ok(right.result.marginMinutes > 0, 'the reported day is inside the simple-crew reference');
assert.notEqual(misread.context.plannedEndSource, 'published_release', 'a repaired release stays labelled as an estimate');
const saved = m.normalizeRosterDays({ days: [day('02:40')], year: 2026, month: 12 }).days[0];
assert.deepEqual([saved.dutyDebrief, saved.dutyDebriefSource, saved.dutyHours], ['00:55', 'estimated', 11.08]);
// Liberações reais não mudam, nem quando coincidem com a duração num pós-voo usual.
for (const [release, arrivalTime] of [['00:55', '00:25'], ['01:25', '00:25']]) {
  const kept = m.normalizeRosterDays({ days: [{ ...day(release), legs: [{ ...legs[2], arrivalTime }] }], year: 2026, month: 12 }).days[0];
  assert.deepEqual([kept.dutyDebrief, kept.dutyDebriefSource], [release, 'published']);
}
const coincidence = m.normalizeRosterDays({ days: [{ ...day('01:30'), legs: [{ ...legs[2], departureTime: '23:30', arrivalTime: '01:00' }] }], year: 2026, month: 12 }).days[0];
assert.deepEqual([coincidence.dutyDebrief, coincidence.dutyDebriefSource], ['01:30', 'published']);
// Liberação oficial uma hora depois da chegada, por acaso igual à duração da etapa: vale o horário publicado.
const official = m.normalizeRosterDays({ days: [{ ...day('01:45'), legs: [{ ...legs[2], departureTime: '23:00', arrivalTime: '00:45' }] }], year: 2026, month: 12 }).days[0];
assert.deepEqual([official.dutyDebrief, official.dutyDebriefSource], ['01:45', 'published'], 'a plausible published release always wins');
// Leitura do PDF: a duração cede ao pós-voo ao lado, mas a liberação igual à duração não é descartada.
const parser = fs.readFileSync('server/rosterParser.mjs', 'utf8'), pick = name => parser.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))?.[0] || parser.match(new RegExp(`function ${name}\\(.*`))[0];
const debrief = (times, leg) => new Function('isTimeToken', 'normalizeTimeToken', `const toMin=t=>{const [h,m]=t.split(':').map(Number);return h*60+m;};${pick('inferAimsDebriefV3')};return inferAimsDebriefV3`)(t => /^\d\d:\d\d$/.test(t), t => t)(['JPA', ...times], { destination: 'JPA', ...leg });
const late = { departureTime: '21:45', arrivalTime: '00:25' }, hour = { departureTime: '23:00', arrivalTime: '00:45' };
assert.equal(debrief(['00:25', '02:40', '00:55'], late), '00:55');
assert.equal(debrief(['00:25', '02:40'], late), '00:25');
assert.equal(debrief(['00:45', '01:45'], hour), '01:45');
assert.equal(debrief(['00:45', '01:45', '01:45'], hour), '01:45');
assert.equal(debrief(['00:45', '01:45', '01:15'], hour), '01:15');
assert.equal(debrief(['00:25', '00:55'], late), '00:55');
console.log('PASS release: reported night duty, saved roster repair, estimate label and real releases untouched');
