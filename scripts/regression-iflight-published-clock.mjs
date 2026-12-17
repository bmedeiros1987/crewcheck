// Execute after prepare:v139. The input is a generated, in-memory PDF, never a saved roster.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { jsPDF } from 'jspdf';
import ts from 'typescript';
import { parsePdfOnServer } from '../server/rosterParser.mjs';

const require = createRequire(import.meta.url);
const home = readFileSync('client/src/pages/Home.tsx','utf8');
assert.match(home, /async function confirmRosterImport/, 'Run node scripts/v139/apply.mjs first');
const ast = ts.createSourceFile('Home.tsx',home,99,true,ts.ScriptKind.TSX);
const names = new Set([
  'parsePDFResilient','blockedRosterClock','confirmRosterImport','importGuardianSummary','chronologicalNextRosterLeg',
  'monthNameBR','rosterPeriodFromDays','rosterPeriodLabel','currentPeriodLabel','isCurrentRosterPeriod',
  'buildLegs','dedupeProjectedLegs','durationHours','safe','normalizedAirlineCode','airlineNameFor',
  'addMinutesToTime','pad2','dateChip','projectedFlightQuality','isOperationalEvent',
  'eventStartDateTime','eventEndDateTime','applyPresentationManagement','managedPresentationForEvent',
  'presentationLearningKey','presentationOverrideKey',
]);
const functions = ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.has(n.name?.text))
  .map(n=>n.getText(ast)).join('\n');
// Keep the actual browser and server parsers and prepared guardian. Only the dialog,
// presentation preferences, formatting and HTTP boundary are stand-ins.
const source = `
import {parsePDF} from './client/src/lib/pdfParser';
import * as canonical from './client/src/lib/canonicalRoster';
import * as reference from './client/src/lib/rosterReferencePeriod';
import {countScheduleCategories, careStateForScheduleActivity, isProgramScheduleActivity} from './client/src/lib/scheduleActivityClassification';
import {auditRosterIntegrity, rosterIntegrityBlockingSummary} from './client/src/lib/rosterIntegrityGuard';
const {normalizeRosterDays, buildCanonicalRosterEvents, rosterCounters, countPublishedRosterDays}=canonical;
const {filterDaysToRosterReferencePeriod,filterEventsToRosterReferencePeriod,rosterReferencePeriod,rosterReportClock}=reference;
const storage={set(){}}, sanitizePdfImportError=()=>'', city=code=>code, AIRLINE_NAMES={};
const loadPresentationOverrides=()=>({}),loadPresentationRules=()=>({});
const rosterEventTitle=e=>e.title,programDateLabel=e=>e.day.date;
let prompts=0;
const requestCrewCheckImportConfirmation=async()=>{prompts++;return true};
let fallback = ()=>{throw Error('unexpected server fallback')};
export function setFallback(fn){fallback=fn}
const parsePDFOnServer=file=>fallback(file);
${functions}
export {parsePDFResilient,confirmRosterImport,buildLegs,rosterCounters,reference};
export const dialogs=()=>prompts;
`;
const {outputFiles:[{text}]} = await build({
  stdin:{contents:source,loader:'tsx',resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,
  alias:{'@':resolve('client/src'),'@shared':resolve('shared')},logLevel:'error',
  plugins:[{name:'pdf-worker',setup(b){
    b.onResolve({filter:/\.mjs\?url$/},()=>({path:'worker',namespace:'worker'}));
    b.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:'export default '+JSON.stringify(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'))}));
    b.onResolve({filter:/pdfjs-dist\/legacy\/build\/pdf\.mjs$/},args=>({path:pathToFileURL(require.resolve(args.path)).href,external:true}));
  }}],
});
const api = await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));
function pdf(marker,filename='roster.pdf',title='Roster Report',columns=false){
  const doc = new jsPDF({unit:'pt'});
  doc.setFontSize(8);
  const special = {
    5:'HSBE 07:20 10:20 AAA',
    6:'12:00 LA9601 OP AAA 13:00 BBB 14:00 LA9602 OP BBB 15:00 CCC 16:00 LA9603 OP CCC 17:00 AAA 18:00 18:30',
    7:'10:00 LA9604 PS AAA 11:00 BBB 12:00 12:30',
    8:'12:00 LA9605 OP BBB 13:00 AAA 14:00 14:30',
    9:'HSBE 08:10 11:10 AAA',
    30:'21:30 LA9606 OP AAA 22:30 BBB 00:10(+1) 00:40(+1)',
    31:'14:00 LA9607 OP BBB 15:00 AAA 16:00 16:30',
  };
  const lines = [title+' 01-Jan-2032 to 31-Jan-2032', 'SYNTHETIC | 000000 | CCM | AAA | CC',
    ...marker.split('\n'),...Array.from({length:31},(_,i)=>String(i+1).padStart(2,'0')+'-Jan-2032 '+(special[i+1]||'DO'))];
  if(columns){
    doc.text(title,25,32);
    doc.text('01-Jan-2032 to 31-Jan-2032',190,32);
    doc.text(marker,355,32);
    lines.splice(2,1);
    lines.shift();
  }
  lines.forEach((line,i)=>doc.text(line,25,(columns?51:32)+19*i));
  return new File([doc.output('arraybuffer')],filename,{type:'application/pdf'});
}
async function parseLocal(file){
  const parsed=await api.parsePDFResilient(file);
  assert.equal(parsed.source,'local');
  return parsed.roster;
}
async function parseServer(file){
  return (await parsePdfOnServer({filename:file.name,dataBase64:Buffer.from(await file.arrayBuffer()).toString('base64')})).roster;
}
const local = await parseLocal(pdf('Time Zone: LT','UTC.pdf'));
test('distinct published days, without losing connections, duplicate dates or overnight', async()=>{
  const preview=await api.confirmRosterImport(local,'UTC.pdf');
  assert.equal(preview.ok,true,preview.toastText);
  assert.match(preview.summaryText,/Dias publicados: 31\b/);
  assert.equal(api.rosterCounters(local).days,31);
  const legs=api.buildLegs(local).filter(e=>e.kind==='flight');
  assert.equal(legs.length,7);
  assert.deepEqual(legs.slice(0,3).map(e=>e.departure),['13:00','15:00','17:00']);
  assert.equal(legs[3].leg.workType,'PS');
  assert.equal(legs.find(e=>e.flightNumber==='LA9606').canonical.endDateTime,'2032-01-31T03:10:00.000Z');
});
test('LT is explicit in the preview, flight and duty clocks unchanged',async()=>{
  const result=await api.confirmRosterImport(local,'UTC.pdf');
  assert.match(result.summaryText,/Horários.*\bLT\b/);
  const reserve=local.days.find(d=>d.type==='HSBE');
  assert.deepEqual([reserve.dutyReport,reserve.dutyDebrief],['07:20','10:20']);
});
for(const [route,parse] of [['local',parseLocal],['server',parseServer]]){
  for(const marker of ['Time Zone: UTC','Time Mode: LT\nAll times in UTC']){
    test(route+' blocks '+marker.replaceAll('\n',' / ')+' before asking consent',async()=>{
      const roster=await parse(pdf(marker,'LT.pdf'));
      const before=api.dialogs();
      const result=await api.confirmRosterImport(roster,'LT.pdf');
      assert.equal(result.ok,false);
      assert.equal(result.integrityBlocked,true);
      assert.equal(api.dialogs(),before);
      assert.match(result.toastText,/UTC/);
      assert.match(result.toastText,/LT/);
    });
  }
}

test('an unlabelled report requires an explicit LT confirmation, filename and print date are not evidence',async()=>{
  const parsed=await parseLocal(pdf('Printed: 07-Jan-2032 06:30 UTC','roster-UTC-LT.pdf'));
  const result=await api.confirmRosterImport(parsed,'roster-UTC-LT.pdf');
  assert.equal(result.confirmLocalTime,true);
  assert.match(result.summaryText,/Fuso não informado/);
  assert.match(home,/if \(decision\.confirmLocalTime\) activate\.textContent = 'Confirmo LT e quero ativar'/);
});
test('header clocks, conflicting pages and missing evidence',()=>{
  const clock = label=>api.reference.rosterReportClock('Roster Report Current\n'+label);
  assert.equal(clock('Time Zone: LT'), 'LT');
  assert.equal(clock('Times: UTC'), 'UTC');
  assert.equal(clock('All times are UTC'), 'UTC');
  assert.equal(clock('All times in Local Time'), 'LT');
  assert.equal(clock('Fuso horário: UTC'), 'UTC');
  assert.equal(clock('Time zone: LT / UTC'),'conflict');
  assert.equal(clock('Time zone:\nLT\nTime Zone: UTC'),'conflict');
  assert.equal(clock('Updated at 09:00 UTC'),'unknown');
  assert.equal(clock('Print Time: LT'),'unknown');
  assert.equal(clock('Updated Time: UTC'),'unknown');
  assert.equal(clock('Time Zone: LT, UTC'),'conflict');
  assert.equal(clock('Time Zone: LT and UTC'),'conflict');
  assert.equal(clock('All times in LT\nUpdated Time: UTC'),'LT');
  assert.equal(clock('Roster Report Current | 01-Jan-2032 to 31-Jan-2032 | UTC'),'UTC');
  assert.equal(clock('Roster Report Current (LT)'),'LT');
  assert.equal(clock('Generated: 2029-04-17 12:10 UTC'),'unknown');
  assert.equal(clock(''), 'unknown');
  assert.equal(api.reference.rosterReportClock('Unrelated PDF\nUTC'),null);
  assert.equal(api.reference.rosterReportClock('01-Jan-2032 to 31-Jan-2032\nTime Zone: UTC'),'UTC');
  assert.equal(api.reference.rosterReportClock('01-Jan-2032 to 31-Jan-2032\nHSBE 05:00 08:00'),'unknown');
  assert.equal(api.reference.rosterReportClock('Convertida para padrao AIMS\n01-Jan-2032 to 31-Jan-2032\nTimezone Brasilia (-3)'),null);
});
test('count published dates, not duplicate occurrences or inferred days',()=>{
  const day=local.days.find(d=>d.type==='HSBE');
  const duplicate={...day,dutyReport:'15:00',dutyDebrief:'18:00'};
  const inferred={...day,date:'06/01/2032',dayNumber:6,continuityInferred:true,type:'LAYOVER'};
  const rows=[day,duplicate,inferred];
  assert.equal(api.rosterCounters({...local,days:rows}).days,1);
  assert.equal(rows.length,3);
});
test('month preview uses the published civil date including an overnight departure',()=>{
  const ref={year:2032,month:1};
  const events=[
    {canonical:{date:'31/01/2032',startDateTime:'2032-02-01T01:50:00Z'}},
    {canonical:{date:'01/02/2032',startDateTime:'2032-02-01T03:40:00Z'}},
  ];
  assert.deepEqual(api.reference.filterEventsToRosterReferencePeriod(events,ref),events.slice(0,1));
});
test('title missing and local reader unavailable, explicit UTC from server still blocks import',async()=>{
  const file=pdf('Time Zone: UTC','CrewRosterReport-LT.pdf','');
  const before=api.dialogs();
  api.setFallback(async()=>parseServer(file));
  const parsed=await api.parsePDFResilient({name:file.name,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer});
  assert.equal(parsed.source,'server-fallback');
  assert.ok(parsed.roster.days.length);
  const result=await api.confirmRosterImport(parsed.roster,file.name);
  assert.equal(result.ok,false);
  assert.equal(result.integrityBlocked,true);
  assert.equal(api.dialogs(),before);
  assert.match(result.toastText,/UTC/);
});

test('the reference period does not follow the busiest continuation month',async()=>{
  const jan=local.days.find(d=>d.type==='HSBE');
  const feb=[2,3,4].map(dayNumber=>({...jan,month:2,dayNumber,date:'0'+dayNumber+'/02/2032'}));
  const report={...local,days:[jan,...feb],month:1,year:2032};
  const result=await api.confirmRosterImport(report,'roster.pdf');
  assert.equal(result.periodLabel,'Janeiro/2032');
  assert.match(result.summaryText,/Dias publicados: 1\b/);
});

for(const [route,parse] of [['local',parseLocal],['server',parseServer]]){
  test(route+' preserves the clock in a separate column on the period line',async()=>{
    const read=label=>parse(pdf(label,'roster.pdf','Roster Report Current',true));
    const utc=await read('UTC');
    assert.equal(api.reference.rosterReportClock(utc.rawText),'UTC');
    assert.equal((await api.confirmRosterImport(utc,'roster.pdf')).integrityBlocked,true);
    assert.equal(api.reference.rosterReportClock((await read('LT')).rawText),'LT');
    assert.equal(api.reference.rosterReportClock((await read('Printed Time Zone: LT')).rawText),'unknown');
    assert.equal(api.reference.rosterReportClock((await read('Updated Time Zone: UTC')).rawText),'unknown');
  });
}
