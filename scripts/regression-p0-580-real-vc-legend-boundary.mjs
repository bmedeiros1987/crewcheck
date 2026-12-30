import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';

const root = process.cwd();
const sourcePath = path.join(root, 'client/src/lib/pdfParser.ts');
let source = fs.readFileSync(sourcePath, 'utf8');
source = source
  .replace("import { isAimsFormat, parseAimsRoster } from './aimsParser';", "const isAimsFormat = () => false; const parseAimsRoster = () => ({ days: [] });")
  .replace("import { getRosterCodeDefinition, isKnownRosterCode } from './rosterCodes';", "const getRosterCodeDefinition = () => null; const isKnownRosterCode = () => false;")
  .replace("import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';", "const pdfWorkerUrl = '';")
  .replace("import { normalizeRosterDays } from './canonicalRoster';", "const normalizeRosterDays = (roster) => roster;")
  .replace("import { keepPublishedRestWindows } from './freeDayStartEvidence';", 'const keepPublishedRestWindows = roster => roster;')
  .replace('function parseCrewRosterReportRows(', 'export function parseCrewRosterReportRows(');

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-580-real-vc-legend-'));
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;
fs.writeFileSync(path.join(outDir, 'pdfParser.js'), compiled + `
let observedCrewScope;
const actualCrewRecords = parseGenericTripulationRecords;
parseGenericTripulationRecords = function(...args) { observedCrewScope = { text: args[0], rows: args[4] }; return actualCrewRecords(...args); };
exports.observedCrewScope = () => observedCrewScope;
`);
// Compile the real new parser dependency; retain every boundary assertion.
fs.writeFileSync(path.join(outDir, 'crewOccurrenceAssociation.js'), ts.transpileModule(fs.readFileSync(path.join(root, 'client/src/lib/crewOccurrenceAssociation.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText);
const require = createRequire(import.meta.url);
const { parseCrewRosterReportRows, observedCrewScope } = require(path.join(outDir, 'pdfParser.js'));

function item(str, x, y, page) {
  return { str, x, y, page, width: 10 };
}
function horizontalRow(page, y, values) {
  const items = values.map((value, index) => item(value, 60 + index * 30, y, page));
  return { page, key: y, text: values.join(' '), items };
}

const rows = [];
for (let day = 17; day <= 20; day += 1) {
  const dateToken = `${String(day).padStart(2, '0')}-Sep-2026`;
  const x = 60 + (day - 17) * 30;
  rows.push({
    page: 2,
    key: day,
    text: `${dateToken} VC BSB 00:00 BSB 23:59`,
    items: [item(dateToken, x, 31, 2), item('VC', x, 213, 2), item('BSB 00:00', x, 594, 2), item('BSB', x, 673, 2), item('23:59', x, 702, 2)],
  });
}

// This is the geometry that matters in CrewRosterReport-11.pdf: the final
// operational date band is horizontal, and date tokens sit near the page top
// (y <= 35), above weekdays and activity codes. A parser that only accepts
// y > 35 silently loses these dates and lets row-wise parsing collapse them.
const page = 3;
const finalDates = Array.from({ length: 10 }, (_, index) => `${String(index + 21).padStart(2, '0')}-Sep-2026`);
rows.push(horizontalRow(page, 129, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed']));
rows.push(horizontalRow(page, 212, Array.from({ length: 10 }, () => 'VC')));
rows.push(horizontalRow(page, 594, Array.from({ length: 10 }, () => 'BSB')));
rows.push(horizontalRow(page, 664, Array.from({ length: 10 }, () => 'BSB')));
rows.push(horizontalRow(page, 702, Array.from({ length: 10 }, () => '00:00')));
rows.push(horizontalRow(page, 758, Array.from({ length: 10 }, () => '23:59')));
rows.push(horizontalRow(page, 847, Array.from({ length: 10 }, () => '00:00')));
rows.push(horizontalRow(page, 927, Array.from({ length: 10 }, () => '00:00')));

const dateAndLegendItems = [
  ...finalDates.map((value, index) => item(value, 60 + index * 30, 31, page)),
  item('LEGEND', 373, 30, page),
  item('HSB', 396, 28, page),
  item('DO', 417, 28, page),
  item('VC', 438, 28, page),
  item('DR', 459, 28, page),
  item('<==', 480, 28, page),
];
rows.push({ page, key: 31, text: [...finalDates, 'LEGEND', 'HSB', 'DO', 'VC', 'DR', '<=='].join(' '), items: dateAndLegendItems });

// LEGEND follows the operational band. Its descriptions intentionally use
// valid activity labels and therefore prove the terminal boundary as well.
rows.push({ page, key: 88, text: 'Home Stand by Day off Vacation Requested day off Pairing/Flight extends to previous day(s)', items: [item('Home Stand by Day off Vacation Requested day off Pairing/Flight extends to previous day(s)', 60, 88, page)] });

// Crew-looking material after LEGEND must never enter either text or visual
// crew acquisition. No flight needs to be invented to observe that boundary.
rows.push(horizontalRow(4, 800, ['Tripulações']));
rows.push(horizontalRow(4, 760, ['CP Synthetic Sentinel FO Synthetic Other']));
rows.push(horizontalRow(4, 750, ['21/09/2026', 'LA9001', 'CC Synthetic Tail']));

const fullText = ['Roster Report 01-Sep-2026 to 01-Oct-2026', ...rows.map((row) => row.text)].join('\n');
const roster = parseCrewRosterReportRows(rows, fullText);
const vcDates = roster.days
  .filter((day) => String(day.pairingCode || '').toUpperCase() === 'VC')
  .map((day) => day.date);
const expected = Array.from({ length: 14 }, (_, index) => `${String(index + 17).padStart(2, '0')}/09/2026`);
assert.deepEqual([...new Set(vcDates)], expected, '17–30 must remain fourteen independent VC days');
for (const day of roster.days.filter((entry) => expected.includes(entry.date))) {
  assert.equal((day.rawText || '').match(/\b\d{2}-[A-Za-z]{3}-\d{4}\b/g)?.length || 0, 1, `one date token per day: ${day.date}`);
  assert.ok(!/\bLEGEND\b|Home Stand by|Day off|Vacation|Requested day off|Pairing\/Flight extends to previous day\(s\)/i.test(day.rawText || ''), `legend leaked into ${day.date}`);
}
assert.ok(!roster.days.some((day) => /\bLEGEND\b|Home Stand by|Requested day off/i.test(day.rawText || '')), 'legend must remain terminal');

const crewScope = observedCrewScope();
assert(crewScope && !crewScope.text.includes('Synthetic Sentinel'), 'post-legend crew text must be excluded');
if (source.includes('leadingCrewVisualRecords')) {
  assert(Array.isArray(crewScope.rows), 'visual crew reader must receive the bounded rows');
  assert(!crewScope.rows.some(row => row.page === 4), 'post-legend visual crew rows must be excluded');
}
// A legenda pode vir acima da palavra LEGEND, uma sigla por coluna: nada disso é programação do dia 31.
{
  const dates=Array.from({length:31},(_,i)=>`${String(i+1).padStart(2,'0')}-Dec-2026`),pages=[dates.slice(0,16),dates.slice(16)];
  const legendRows=pages.flatMap((list,n)=>{
    const p=n+1;
    return [horizontalRow(p,40,list),horizontalRow(p,212,list.map((_,i)=>n===0&&i===2?'HSB':'DO')),
      ...(n===0?[{page:p,key:594,text:'BSB 10:00',items:[item('BSB 10:00',120,594,p)]},{page:p,key:664,text:'BSB 22:00',items:[item('BSB 22:00',120,664,p)]}]:[])];
  });
  legendRows.push({page:2,key:52,text:'ASB HSBE HSB DO',items:['ASB','HSBE','HSB','DO'].map((code,i)=>item(code,540+i*30,52,2))});
  legendRows.push({page:2,key:30,text:'LEGEND',items:[item('LEGEND',515,30,2)]});
  const parsed=parseCrewRosterReportRows(legendRows,['Roster Report 01-Dec-2026 to 31-Dec-2026',...legendRows.map(row=>row.text)].join('\n'));
  assert.deepEqual(parsed.days.filter(day=>day.date==='31/12/2026').map(day=>day.pairingCode),['DO'],'legend codes are not duties of the last day');
  assert.equal(parsed.days.find(day=>day.date==='03/12/2026')?.pairingCode,'HSB','a dated standby stays');
}
// Sobreaviso e folga sem horário na linha das programações ficam no dia; a legenda, em outra linha, continua fora.
for(const lastDay of [false,true]){
  const dates=Array.from({length:31},(_,i)=>`${String(i+1).padStart(2,'0')}-Dec-2026`),busy=lastDay?31:12;
  const untimedRows=[dates.slice(0,16),dates.slice(16)].flatMap((list,n)=>{
    const p=n+1,has=list.includes(dates[busy-1]);
    // Duas colunas sem data entram logo depois da coluna do dia, como o PDF faz com mais de uma programação.
    const x=index=>60+index*30+(has&&index>(busy-1)-n*16?60:0),at=(busy-1)-n*16;
    const codes=list.map((_,i)=>item(has&&i===at?'MT':'DO',x(i),212,p));
    if(has)codes.push(item('HSB',x(at)+30,212,p),item('DR',x(at)+60,212,p));
    return [{page:p,key:40,text:list.join(' '),items:list.map((value,i)=>item(value,x(i),40,p))},{page:p,key:212,text:codes.map(code=>code.str).join(' '),items:codes},
      ...(has?[{page:p,key:594,text:'BSB 09:10',items:[item('BSB 09:10',x(at),594,p)]},{page:p,key:664,text:'BSB 12:20',items:[item('BSB 12:20',x(at),664,p)]}]:[])];
  });
  untimedRows.push({page:2,key:52,text:'ASB HSBE CRM',items:['ASB','HSBE','CRM'].map((code,i)=>item(code,640+i*30,52,2))},{page:2,key:30,text:'LEGEND',items:[item('LEGEND',615,30,2)]});
  const parsed=parseCrewRosterReportRows(untimedRows,['Roster Report 01-Dec-2026 to 31-Dec-2026',...untimedRows.map(row=>row.text)].join('\n'));
  const on=date=>parsed.days.filter(day=>day.date===date);
  assert.deepEqual(on(`${busy}/12/2026`).map(day=>[day.pairingCode,day.dutyReport]).sort(),[['DR',null],['HSB',null],['MT','09:10']],'untimed standby and day off stay on day '+busy);
  if(!lastDay)assert.deepEqual(on('31/12/2026').map(day=>day.pairingCode),['DO'],'the legend still leaves the last day');
}
// NS, DM e equivalentes continuam na escala lida por colunas: com a sigla e sem horário de jornada.
for(const code of ['NS','NSJ','DM','SICK','IJ']){
  const dates=Array.from({length:31},(_,i)=>`${String(i+1).padStart(2,'0')}-Dec-2026`);
  const absenceRows=[dates.slice(0,16),dates.slice(16)].flatMap((list,n)=>[horizontalRow(n+1,40,list),horizontalRow(n+1,212,list.map((_,i)=>n===0&&i===2?code:'DO'))]);
  absenceRows.push({page:1,key:594,text:'BSB 00:00',items:[item('BSB 00:00',120,594,1)]},{page:1,key:664,text:'BSB 23:59',items:[item('BSB 23:59',120,664,1)]});
  const parsed=parseCrewRosterReportRows(absenceRows,['Roster Report 01-Dec-2026 to 31-Dec-2026',...absenceRows.map(row=>row.text)].join('\n'));
  const found=parsed.days.filter(day=>day.date==='03/12/2026');
  assert.deepEqual(found.map(day=>[day.pairingCode,day.dutyReport,day.dutyDebrief]),[[code,null,null]],code+' stays as a day without duty');
  assert.equal(new Set(parsed.days.map(day=>day.date)).size,31,'no day disappears');
}
console.log('PASS regression-p0-580-real-vc-legend-boundary');
fs.rmSync(outDir, { recursive: true, force: true });
