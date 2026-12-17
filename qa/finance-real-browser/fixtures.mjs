// Reuse the candidate's PDF reader and integrity checks. The browser receives
// only PDF bytes. Parsed objects never enter the app or database from this script.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import {jsPDF} from 'jspdf';
const require = createRequire(import.meta.url);
const root = process.cwd();
const {outputFiles:[{text}]} = await esbuild.build({
  stdin:{contents:[
    "export {parsePDF} from './client/src/lib/pdfParser';",
    "export {rosterReportClock} from './client/src/lib/rosterReferencePeriod';",
    "export {auditRosterIntegrity} from './client/src/lib/rosterIntegrityGuard';"
  ].join('\n'), resolveDir:root, loader:'ts'},
  bundle:true, format:'esm', platform:'node', write:false, logLevel:'silent',
  define:{'import.meta.env':'{}'}, alias:{'@':path.join(root,'client/src'),'@shared':path.join(root,'shared')},
  plugins:[{name:'pdf-worker',setup(build){
    build.onResolve({filter:/\.mjs\?url$/},()=>({path:'worker',namespace:'worker'}));
    build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:'export default '+JSON.stringify(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'))}));
    build.onResolve({filter:/pdfjs-dist\/legacy\/build\/pdf\.mjs$/},args=>({path:'file://'+require.resolve(args.path),external:true}));
  }}]
});
const libs=await import('data:text/javascript;base64,'+Buffer.from(text+'\n//# sourceURL=synthetic-finance-parser.mjs').toString('base64'));
// Invented examples. IATA codes let the app use its own airport catalogue.
// Neither timestamps nor service numbers are based on a person's roster.
const pair='10:26 LA8873 OP FOR 11:26 NAT 12:10 LA8874 OP NAT 13:21 FOR 14:09 14:39';
const examples=[
  ['01','Aug',2026,31,'LT',{8:pair,15:pair,16:'CRM 11:21 12:28 FOR',29:pair},6],
  ['02','Sep',2026,30,'LT',{1:pair,10:pair,11:'07:34 LA8875 PS FOR 08:34 NAT 09:21 09:51',15:pair,16:'CRM 11:21 12:28 FOR',18:'HSBE 07:28 10:28 FOR'},7],
  ['03','Feb',2026,28,'LT',{28:'20:24 LA8862 OP FOR 21:24 CWB 05:24 05:54'},1],
  ['04','Apr',2031,30,'UTC',{14:'HSBE 15:32 18:32 FOR'},0],
  ['05','Jun',2027,30,'LT',{12:pair},2]
];
const dir=path.resolve(root,'../pdf');
fs.mkdirSync(dir,{mode:0o700,recursive:true});
for (const [index,month,year,length,clock,days,total] of examples) {
  const doc = new jsPDF({unit:'pt'});
  doc.setFontSize(9);
  const suffix='-'+month+'-'+year;
  const lines=['Roster Report Date 01'+suffix+' to '+length+suffix,
    'CREW QA TEST | 008881 | CCM | FOR | CC', 'Time Zone: '+clock,
    ...Array.from({length},(_,i)=>String(i+1).padStart(2,'0')+suffix+' '+(days[i+1]||'DO'))];
  lines.forEach((line,i)=>doc.text(line,25,32+20*i));
  const bytes=Buffer.from(doc.output('arraybuffer'));
  const name='fixture-'+index+'.pdf';
  const roster=await libs.parsePDF(new File([bytes],name,{type:'application/pdf'}));
  const legs=roster.days.flatMap(d=>d.legs||[]);
  assert.equal(roster.month,({Aug:8,Sep:9,Feb:2,Apr:4,Jun:6})[month]);
  assert.equal(roster.year,year);
  assert.equal(new Set(roster.days.map(d=>d.date)).size,length);
  assert.equal(roster.days.length,({'01':32,'02':32})[index]??length);
  assert.equal(roster.base,'FOR');
  assert.equal(roster.crewId,'008881');
  assert.equal(libs.rosterReportClock(roster.rawText),clock);
  assert.equal(legs.length,total);
  if(clock==='LT') assert.equal(libs.auditRosterIntegrity(roster).ok,true,'integrity '+name);
  if(month==='Feb') {
    const leg=legs[0];
    assert.deepEqual([leg.origin,leg.destination,leg.departureTime,leg.arrivalTime],['FOR','CWB','21:24','05:24']);
    assert.equal(roster.rank,'CC');
  }
  fs.writeFileSync(path.join(dir,name),bytes);
  console.log('parser-only',name,clock,roster.month,length,'days',legs.length,'legs');
}
