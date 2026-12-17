// After scripts/v139/apply.mjs. All PDFs are generated in memory. The parser,
// allowance and next-payment producers, React cards and privacy control are real.
// Account storage, clock, settings and exchange-rate outage are local fixtures.
import vm from 'node:vm';
import ts from 'typescript';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import esbuild from 'esbuild';
import {jsPDF} from 'jspdf';
const require=createRequire(import.meta.url);
const modules=[
 'authClient','pdfParser','aimsParser','databaseClient','financialHistoryPeriods','financialComparisonPeriods',
 'financialForecastPeriods','financialActApplicability','sharedAllowanceResolution','latamAllowanceCatalog','financialStatementLearning','financialAmounts','financialJourneyGrouping',
 'financialIntervalEvidence','compensationPolicy','financialRules','financialFxReference','financialSettingStore',
 'nextFinancialPayment','canonicalRoster'];
const root=process.cwd();
const {outputFiles:[{text}]}=await esbuild.build({stdin:{contents:[...modules.map((name,i)=>`export * as m${i} from './client/src/lib/${name}';`),"export * as fx from './shared/financialFx.mjs';"].join('\n'),resolveDir:root,loader:'ts'},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',define:{'import.meta.env':'{}'},alias:{'@':path.join(root,'client/src'),'@shared':path.join(root,'shared')},external:[require.resolve('pdfjs-dist/legacy/build/pdf.mjs')],plugins:[{name:'pdf-worker',setup(build){
 build.onResolve({filter:/\.mjs\?url$/},()=>({path:'worker',namespace:'worker'}));
 build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:'export default '+JSON.stringify(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'))}));
 build.onResolve({filter:/pdfjs-dist\/legacy\/build\/pdf\.mjs$/},args=>({path:'file://'+require.resolve(args.path),external:true}));
}}]});
const imported=await import('data:text/javascript;base64,'+Buffer.from(text+'\n//# sourceURL=synthetic-finance-libs.mjs').toString('base64'));const libs=Object.assign({},...Object.values(imported));
async function sample(month,days){
 const doc = new jsPDF({unit:'pt'});doc.setFontSize(9);
 const length=month==='Nov'?30:31;
 const lines = ['Roster Report Date 01-'+month+'-2026 to '+length+'-'+month+'-2026', 'QA SYNTHETIC | 000923 | CCM | GRU | CC', 'Time Zone: LT', ...Array.from({length},(_,i)=> String(i+1).padStart(2,'0')+'-'+month+'-2026 '+(days[i+1]||'DO'))];
 lines.forEach((line,i)=>doc.text(line,25,32+20*i));
 return libs.parsePDF(new File([doc.output('arraybuffer')],'synthetic.pdf',{type:'application/pdf'}));
}
const route='10:00 LA9901 OP GRU 11:00 POA 12:30 LA9902 OP POA 13:30 GRU 15:00 15:30';
const doc=await sample('Dec',{9:route,10:'08:00 LA9903 PS GRU 09:00 POA 10:00 10:30',16:route,17:'CRM 11:00 12:00 GRU',18:'HSBE 08:00 11:00 GRU'});

const {JSDOM}=createRequire(process.env.CREWCHECK_QA_JSDOM_PACKAGE||import.meta.url)('jsdom');
const dom=new JSDOM('<main id="root"></main>',{url:'https://synthetic.invalid/'});
globalThis.window=dom.window;globalThis.document=window.document;globalThis.Event=window.Event;
globalThis.localStorage=window.localStorage;
window.HTMLElement.prototype.scrollTo=()=>{};
// No FX server or network. The test only supplies the original currency amounts.
globalThis.fetch=async()=>new Response(null,{status:503});
const login=owner=>{window.dispatchEvent(new Event('crewcheck:auth-will-change'));localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:owner,role:'user',name:'SYNTHETIC'}));localStorage.setItem('crewcheck_auth_token','synthetic-'+owner);window.dispatchEvent(new Event('crewcheck:auth-changed'));};
login('qa-synthetic');
const home=fs.readFileSync(path.join(root,'client/src/pages/Home.tsx'),'utf8'),ast=ts.createSourceFile('Home.tsx',home,99,true,ts.ScriptKind.TSX);
const names=['buildLegs','dedupeProjectedLegs','durationHours','safe','normalizedAirlineCode','airlineNameFor',
 'addMinutesToTime','pad2','dateChip','projectedFlightQuality','perDiemConfig','calculatePerDiem',
 'readOptionalNumberSetting','readNumberSetting','moneyCurrency','moneyBRL','financialEventCode','flightWorkType','isOperationalEvent','eventStartDateTime','eventEndDateTime',
 'loadAirportPerDiemOverrides','applyPresentationManagement','managedPresentationForEvent',
 'presentationLearningKey','presentationOverrideKey','homeAllowancePayment'];
const functions=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text));
const context=vm.createContext({...libs,Date,city:code=>code,AIRLINE_NAMES:{},loadPresentationOverrides:()=>({}),loadPresentationRules:()=>({}),storage:{get:(key,fallback='')=>libs.isFinancialSetting(key)?libs.readFinancialSetting(key,fallback):(localStorage.getItem(key)??fallback)}});
vm.runInContext(ts.transpileModule(functions.map(n=>n.getText(ast)).join('\n')+'\nglobalThis.subject={calculatePerDiem,buildLegs,homeAllowancePayment};',{compilerOptions:{target:99,jsx:ts.JsxEmit.React}}).outputText,context);
const snapshot=(roster,now)=>({roster,perdiem:context.subject.calculatePerDiem(context.subject.buildLegs(roster),roster,now)});
const nov=await sample('Nov',{9:route,16:route,17:'CRM 11:00 12:00 GRU'});
const markup = await esbuild.build({
 stdin:{contents:`
  import {createRoot} from 'react-dom/client';
  import {flushSync} from 'react-dom';
  import Estimate,{HomeFinancialEstimateProvider} from './client/src/components/finance/HomeFinancialEstimate';
  import Carousel from './client/src/components/finance/ForecastCurrencyCarousel';
  const root=createRoot(document.querySelector('#root'));
  export function render(roster,payment,calculate){
   flushSync(()=>root.render(
     <HomeFinancialEstimateProvider roster={roster} calculate={calculate}>
      <section id="home"><Estimate/></section>
      <section id="card"><Carousel payment={payment}/></section>
     </HomeFinancialEstimateProvider>
   ));
  }
  export const privacy=()=>flushSync(()=>document.querySelector('#home button').click());
  export const close=()=>root.unmount();`,resolveDir:root,loader:'tsx'},
 bundle:true,format:'cjs',platform:'node',jsx:'automatic',write:false,loader:{'.css':'empty'},
 define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
 alias:{'@':path.join(root,'client/src'),'@shared':path.join(root,'shared')}
});
const mod={exports:{}};
new Function('module','exports','require',markup.outputFiles[0].text)(mod,mod.exports,require);
function show(roster,payment,calculate=()=>payment){
 mod.exports.render(roster,payment,calculate);
 const visible=selector=>{
  const copy=document.querySelector(selector).cloneNode(true);
  copy.querySelectorAll('details').forEach(el=>el.remove());
  return copy.textContent.replace(/\s+/g,' ');
 };
 return {home:visible('#home'),card:visible('#card')};
}
function calculate(roster,day){
 const now=new Date(day+'T12:00:00Z');
 const {perdiem}=snapshot(roster,now);
 const ev=libs.aggregateAllowanceEvidence([{perdiem,roster}]);
 const payment=libs.nextAllowancePayment(ev.rows,ev.unclassifiedItems,[day.slice(0,7)],now,libs.nominalFinancialDays([roster]),[roster]);
 // Only replace the unrelated salary snapshot/cache with its per-diem part.
 // Let the Home provider supply its own roster argument (one or a history window).
 context.Date=class extends Date{constructor(...args){super(...(args.length ? args : [now.getTime()]));}};
 context.financeSnapshot=source=>snapshot(source,now);
 const homeProducer=sources=>context.subject.homeAllowancePayment(sources,now);
 return {perdiem,payment,...show(roster,payment,homeProducer)};
}
function both(view,expression){
 for(const key of ['home','card'])assert.match(view[key],expression,key+': '+view[key]);
}
const published=doc.days.find(day=>day.date==='09/12/2026'&&day.type==='VOO');
assert.deepEqual([published.dutyReport,published.dutyDebrief,published.dutyReportSource,published.dutyDebriefSource],
 ['10:00','15:30','published','published']);
assert.equal(published.legs.length,2);
const historical=calculate(nov,'2026-11-12');
assert.deepEqual([historical.perdiem.weekly,historical.perdiem.previousWeeklySummary.convertedTotalBRL,historical.perdiem.monthly],[218.88,109.44,328.32]);
both(historical,/R\$ 109,44/);
const unpaid=calculate(doc,'2026-12-17');
assert.equal(unpaid.perdiem.monthly,null);
assert.equal(unpaid.payment.totals,null);
assert.ok(unpaid.payment.issues.some(message=>message.includes('índice consolidado')));
assert.doesNotMatch(unpaid.home+unpaid.card,/R\$/);
// A bank date alone establishes neither a payable amount nor a zero.
const cycle=(rows,pending,rosters=[doc])=>libs.nextAllowancePayment(rows,pending,['2026-12'],
 new Date('2026-12-17T12:00:00Z'),libs.nominalFinancialDays(rosters),rosters);
const taxiPending=[{iso:'2026-12-09',airport:'GRU',pendingKind:'taxi_rate',reason:'Tarifa de táxi pendente'}];
const emptyCards=[cycle([],[],[]),cycle([],taxiPending)].map(payment=>{
 assert.equal(payment.expectedPaymentDates.BRL,'2026-12-17');
 assert.equal(payment.totals,null);
 assert.ok(!payment.noEligibleAllowance);
 const {card}=show(doc,payment);
 assert.match(card,/Previsão incompleta/);
 assert.match(card,/09\/12\/2026 a 15\/12\/2026/);
 return card;
});
assert.doesNotMatch(emptyCards.join(' | '),/crédito previsto|17\/12\/2026|R\$/i);
const portion=cycle([{iso:'2026-12-09',currency:'BRL',label:'Almoço',value:42,convertedBRL:42,source:'fixture'}],taxiPending);
assert.equal(portion.calculationPartial,true);
const partialCard=show(doc,portion).card;
assert.match(partialCard,/R\$ 42,00/);
assert.match(partialCard,/subtotal estimado/i);
assert.match(partialCard,/Crédito previsto · 17\/12\/2026/);
const payroll=libs.nextPayrollPayment([],new Date('2026-12-17T12:00:00Z'));
assert.ok(show(doc,payroll).card.includes(payroll.timing));
// A known original-currency subtotal is not a BRL conversion.
const usd=libs.nextAllowancePayment([11,21].map((value,i)=>({
 iso:'2026-12-09',currency:'USD',label:['Almoço','Jantar'][i],value,convertedBRL:null,source:'fixture',partial:false
})),[],['2026-12'],new Date('2026-12-17T12:00:00Z'),libs.nominalFinancialDays([doc]),[doc]);
const foreign=show(doc,usd);
mod.exports.privacy();
assert.doesNotMatch(document.querySelector('#root').textContent,/32,00|11,00|21,00/);
mod.exports.privacy();
assert.match(foreign.card,/US\$ 32,00/);
assert.match(foreign.home,/Não calculável/);
assert.doesNotMatch(foreign.home,/R\$/);
// Confirmed account inputs retain priority. No extrapolation of the November tariff.
libs.writeFinancialSetting('crewcheck_perdiem_rate_domestic','75');
const paid=calculate(doc,'2026-12-17');
const next=calculate(doc,'2026-12-18');
both(paid,/R\$ 93,75/);
both(next,/R\$ 150,00/);
assert.deepEqual(Array.from(paid.payment.lines,line=>[line.iso,line.label,line.value]),[
 ['2026-12-09','Almoço',75],['2026-12-10','Café',18.75]
]);
assert.deepEqual([paid.perdiem.weekly,paid.perdiem.previousWeeklySummary.convertedTotalBRL,paid.perdiem.monthly],[150,93.75,243.75]);
assert.ok(doc.days.some(day=>day.type==='DESCANSO_BASE_CONTINUIDADE'));
assert.equal(paid.payment.lines.some(line=>line.label==='Jantar'),false,'base rest is not an overnight away');
const overnight=calculate(await sample('Dec',{
 9:'10:00 LA9901 OP GRU 11:00 POA 12:30 13:00',
 10:'09:00 LA9902 OP POA 10:00 GRU 12:00 12:30'
}),'2026-12-17');
both(overnight,/R\$ 225,00/);
assert.equal(overnight.payment.lines.filter(line=>line.label==='Jantar'&&line.airport==='POA').length,1);
const replacement=calculate(await sample('Dec',{9:route}),'2026-12-17');
both(replacement,/R\$ 75,00/);
assert.doesNotMatch(replacement.home+replacement.card,/93,75|150,00/);
assert.equal(historical.perdiem.monthly,328.32);
login('qa-second');
const isolated=calculate(structuredClone(doc),'2026-12-17');
assert.equal(isolated.payment.totals,null);
assert.doesNotMatch(isolated.home+isolated.card,/93,75|150,00|75,00/);
console.log({unpriced:[unpaid.home,unpaid.card],missingFx:foreign.home});
mod.exports.close();window.close();
both(unpaid,/Tarifa nacional pendente/);
assert.doesNotMatch(unpaid.card,/crédito previsto/i);
assert.match(foreign.home,/US\$ 32,00/);
console.log('PASS LT import and published duty, two payment cycles, meals, roster and owner change, domestic tariff pending and original currency without FX');
