import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
import {loadClientModules} from './lib/ts-module-harness.mjs';
const adapterDir=fs.mkdtempSync(path.join(os.tmpdir(),'salary-caller-dsr-')),adapterFile=path.join(adapterDir,'adapter.cjs');
await build({entryPoints:['client/src/lib/salaryDsrConsumer.ts'],bundle:true,platform:'node',format:'cjs',outfile:adapterFile});
const dsrAdapter=createRequire(import.meta.url)(adapterFile);
// The actual salary caller now mounts these real components. Keep them in its
// dependency graph rather than suppressing the new surfaces with empty mocks.
const forecastFile=path.join(adapterDir,'forecasts.cjs'),runtimeRequire=createRequire(import.meta.url);
await build({stdin:{contents:`
export {observedPayrollPart} from './client/src/lib/payrollPaymentComposition';
export {default as VacationForecast} from './client/src/components/finance/VacationForecast';
export {default as ThirteenthForecast} from './client/src/components/finance/ThirteenthForecast';
export {default as PayrollPaymentCard} from './client/src/components/finance/PayrollPaymentCard';
export {default as PayrollNetEstimate} from './client/src/components/finance/PayrollNetEstimate';
export {SalaryBasisAmount} from './client/src/components/finance/SalaryDisplayBasis';
export {isMonthlyFinancialSettingsKey,readMonthlyFinancialSettings} from './client/src/lib/financialMonthlySettings';
export {extractPrivatePayroll} from './client/src/lib/privatePayrollExtraction';
export {payrollDeductionRows,planReviewedPayrollDeductions} from './client/src/lib/reviewedPayrollDeductions';
`.trim(),resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',outfile:forecastFile,alias:{'@':path.resolve('client/src')},loader:{'.css':'empty'},plugins:[{name:'same-react-runtime',setup(b){b.onResolve({filter:/^react(?:\/.*)?$/},args=>({path:runtimeRequire.resolve(args.path),external:true}));}}]});
const forecastViews=runtimeRequire(forecastFile);

const monthlySettingsKey=(owner,month)=>`crewcheck_financial_month_settings_v1:${encodeURIComponent(owner)}:${month}`;
const keyOwner='synthetic:owner/source';
for(const month of ['2026-10','2026-11'])assert.equal(forecastViews.isMonthlyFinancialSettingsKey(monthlySettingsKey(keyOwner,month),keyOwner),true);
for(const key of [null,monthlySettingsKey(`${keyOwner}:other`,'2026-10'),monthlySettingsKey('synthetic','2026-10'),
 monthlySettingsKey(keyOwner,'2026-00'),monthlySettingsKey(keyOwner,'2026-13'),monthlySettingsKey(keyOwner,'2026-1'),
 monthlySettingsKey(keyOwner,'2026-10:extra'),monthlySettingsKey(keyOwner,'2026-10').replace('_v1:','_v2:'),
 `crewcheck_financial_month_settings_v1:${keyOwner}:2026-10`])assert.equal(forecastViews.isMonthlyFinancialSettingsKey(key,keyOwner),false);
assert.equal(forecastViews.isMonthlyFinancialSettingsKey(monthlySettingsKey('','2026-10'),''),false);

const modules=loadClientModules({files:['client/src/lib/payrollProjectionPeriods.ts','client/src/lib/financialActApplicability.ts','client/src/lib/financialPayrollPeriods.ts','client/src/lib/salaryDisplayBasis.ts','client/src/lib/salaryActivityEvidence.ts','client/src/lib/salaryCalculationDiagnostic.ts','client/src/lib/financialHistoryPeriods.ts','client/src/lib/rosterReferencePeriod.ts','client/src/lib/rosterDisplayDate.ts','client/src/lib/financialReserveCredits.ts','client/src/lib/financialJourneyGrouping.ts'],prefix:'salary-review-callers-'});
const home=fs.readFileSync('client/src/pages/Home.tsx','utf8'),ast=ts.createSourceFile('Home.tsx',home,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const names=['airportPoint','routeDistanceKm','flightDistanceKmFromEvent','calculateSalary','nightHoursInsideWindow','salaryDiagnosticItem','salaryForecastMetric','SalaryReliableView','KpiCard','moneyBRL'];
const nodes=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)==='AIRPORT_MAP_POINTS'));
assert.equal(nodes.length,names.length+1);
const cfg={configured:true,baseConfigured:false,requiresManualFunction:false,basePay:0,fixedAdditions:0,dayKmMetric:1,nightKmMetric:2,chiefPerSector:0,instructorPerSector:0,reserveHourMetric:0,standbyHourMetric:0,inssDeduction:0,irrfDeduction:0,otherDeductions:0,fgtsRate:0,source:'synthetic'};
let basis='gross',monthlyRecord=null,chiefEligible=false,chiefTariff=null;
const c=vm.createContext({...dsrAdapter,...forecastViews,financialPresetScope:modules.load('payrollProjectionPeriods').financialPresetScope,readFinancialActApplicability:modules.load('financialActApplicability').readFinancialActApplicability,captureAuthSession:()=>({isCurrent:()=>true}),financialRateOwner:()=>'synthetic',confirmedPayrollDsrContext:()=>null,confirmedRateAt:()=>null,rosterFinancialDate:()=>'2032-02-01',rosterFingerprint:roster=>JSON.stringify(roster.days),readOptionalNumberSetting:key=>key==='crewcheck_act_chief_sector_brl'?chiefTariff:null,...modules.load('financialPayrollPeriods'),...modules.load('salaryDisplayBasis'),useSalaryDisplayBasis:()=>({basis,choose:()=>true}),readMonthlyFinancialSettings:()=>monthlyRecord,FinancialScreen:p=>p.children,FinancialFreeDayDetails:()=>null,salaryDeductionEvidence:()=>({inss:false,irrf:false,otherDeductions:false,complete:false}),SalaryBreakdownChart:()=>null,PayrollPaymentCard:()=>null,useFinancialPrivacy:()=>({hidden:false,text:value=>value,amount:value=>value}),...modules.load('salaryActivityEvidence'),React,...modules.load('salaryCalculationDiagnostic'),...modules.load('financialHistoryPeriods'),...modules.load('rosterReferencePeriod'),...modules.load('rosterDisplayDate'),...modules.load('financialReserveCredits'),...modules.load('financialJourneyGrouping'),loadActCompensationConfig:()=>cfg,storage:{get:()=> '0'},dedupeProjectedLegs:events=>events,durationHours:()=>2,financialFlightRule:()=>({extra:false,reason:'synthetic'}),isSundayOrConfiguredHoliday:()=>false,userIsFirstCcm:()=>chiefEligible,flightWorkType:()=> 'OP',safe:(v,f)=>v||f,dateChip:()=> '02/02',isOperationalEvent:()=>true,financialEventCode:()=> 'CRM',eventStartDateTime:e=>new Date(e.iso+'T12:00:00Z'),eventEndDateTime:e=>new Date(e.iso+'T14:00:00Z'),reviewedPayrollCycleForOperationalMonth:()=>null,financeSnapshot:()=>{},FinancialHistoryExplorer:'explorer',Brand:()=>null,DollarSign:()=>null,SalaryCalculationStatus:()=>null,MoneyText:p=>React.createElement('span',null,p.value)});
const coverageSource=fs.readFileSync('client/src/lib/payrollPaymentComposition.ts','utf8'),coverageAst=ts.createSourceFile('payrollPaymentComposition.ts',coverageSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const coverageNode=coverageAst.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='payrollOperationalCoverage');assert(coverageNode);
vm.runInContext(ts.transpileModule(coverageNode.getText(coverageAst).replace(/^export\s+/,''),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,c);
vm.runInContext(ts.transpileModule(nodes.map(n=>n.getText(ast)).join('\n')+'\nglobalThis.subject={calculateSalary,SalaryReliableView};',{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}}).outputText,c);
const roster={year:2032,month:2,days:[{}]},range=c.financialRange('month','2032-02','','','');
const event=destination=>({id:'synthetic-flight',iso:'2032-02-02',date:new Date('2032-02-02T12:00:00Z'),day:{date:'02/02/2032'},kind:'flight',origin:'BSB',destination,flightNumber:'QA1001'});
function check(destination,pending,base){Object.assign(cfg,{requiresManualFunction:pending,baseConfigured:base,basePay:base?2400:0});const salary=c.subject.calculateSalary([event(destination)],roster),snapshot={roster,salary},caller=c.subject.SalaryReliableView({bundle:{roster}}).props;assert.equal(salary.rows.length,1);const knownProduction=destination==='GRU'&&!pending?salary.rows[0].production:0;const expectedKnown=base||knownProduction?(base?240000:0)+Math.round(knownProduction*100):null;assert.equal(salary.dsr.observedSubtotalMinor,expectedKnown,'same known pre-DSR component cents preserved');assert.ok(Number.isNaN(salary.gross),'inventory incompleteness blocks complete gross, never known subtotal');const available=destination==='GRU'&&!pending&&base;assert.deepEqual(JSON.parse(JSON.stringify(caller.metric(snapshot))),{});assert.deepEqual(JSON.parse(JSON.stringify(caller.rangeMetric(snapshot,range))),{});const node=caller.render({snapshots:[{roster,snapshot,source:'synthetic'}],range,missing:[],controls:null,graph:null});const html=renderToStaticMarkup(node);assert.match(html,/Previsão de férias/,'real vacation view remains mounted');assert.match(html,/<details[^>]*data-thirteenth-forecast="true"[^>]*><summary>13º salário · previsão<\/summary>/,'real thirteenth view remains mounted with its summary');if(expectedKnown!==null){const kpi=html.match(/<small>Subtotal bruto estimado no período<\/small>[\s\S]*?<strong>([\s\S]*?)<\/strong>/)?.[1];assert.ok(kpi&&!kpi.includes('Não calculável'),'Known canonical subtotal must survive the statement header with incomplete inventory');assert.match(html,/Parcelas observadas, sem DSR/);}if(!available)assert.match(html,/Não calculável/);if(destination!=='GRU'||pending){assert.match(html,/Variáveis e total: não calculáveis/);assert.doesNotMatch(html,/Líquido simulado da competência: R/);assert.match(html,/Componentes por voo[\s\S]*Não calculável/);}if(destination!=='GRU'){assert.equal(salary.rows[0].distanceKnown,false);assert.match(html,/Distância operacional desconhecida/);assert.doesNotMatch(html,/0 km diurno/);}return salary;}
const jfk=check('JFK',false,false);assert.equal(jfk.rows[0].km,0,'real airport table reproduces missing JFK, without adding airport or changing engine');check('ZZZ',false,true);check('GRU',true,true);check('GRU',false,true);console.log('PASS actual engine airport table + actual SalaryReliableView metric/rangeMetric/render: unknown JFK/ZZZ and pending function blocked across all salary surfaces; known route subtotal remains available; incomplete inventory keeps full gross pending');

chiefEligible=true;chiefTariff=17;Object.assign(cfg,{requiresManualFunction:false,baseConfigured:false,basePay:0,chiefPerSector:17});
const chiefSalary=c.subject.calculateSalary([event('JFK')],roster);assert.equal(chiefSalary.rows[0].distanceKnown,false);assert.equal(chiefSalary.rows[0].chief,17);assert.equal(chiefSalary.dsr.observedParts.find(p=>p.key==='chief').amountMinor,1700);assert.equal(chiefSalary.dsr.observedParts.find(p=>p.key==='instructor').amountMinor,null);assert.equal(chiefSalary.dsr.observedSubtotalMinor,1700);
const chiefHtml=renderToStaticMarkup(c.subject.SalaryReliableView({bundle:{roster}}).props.render({snapshots:[{roster,snapshot:{roster,salary:chiefSalary},source:'synthetic'}],range,missing:[],controls:null,graph:null}));assert.match(chiefHtml,/chefe R\$\s*17,00/);assert.match(chiefHtml,/instrutor Não informado/);assert.doesNotMatch(chiefHtml,/chefe\/instrutor/);
chiefEligible=false;chiefTariff=null;cfg.chiefPerSector=0;
console.log('PASS actual salary engine/UI: chief sector17 remains known with missing KM, instructor absence stays unknown');

Object.assign(cfg,{requiresManualFunction:false,baseConfigured:true,basePay:2400});
const invalidEvent={...event('GRU'),canonical:{startDateTime:'2032-02-02T12:00:00',endDateTime:'2032-02-02T14:00:00Z'}};
const invalidSalary=c.subject.calculateSalary([invalidEvent],roster),invalidSnapshot={roster,salary:invalidSalary},invalidCaller=c.subject.SalaryReliableView({bundle:{roster}}).props;
assert.equal(invalidSalary.rows[0].timeKnown,false);assert.ok(Number.isNaN(invalidSalary.gross));assert.deepEqual(JSON.parse(JSON.stringify(invalidCaller.metric(invalidSnapshot))),{});
const invalidHtml=renderToStaticMarkup(invalidCaller.render({snapshots:[{roster,snapshot:invalidSnapshot,source:'synthetic'}],range,missing:[],controls:null,graph:null}));
assert.match(invalidHtml,/Horários ou fuso operacional ausentes ou ambíguos/);assert.match(invalidHtml,/Componentes por voo[\s\S]*Não calculável/);assert.doesNotMatch(invalidHtml,/NaN|0 km diurno/);
console.log('PASS actual salary UI: ambiguous canonical clock blocks aggregate and row amounts');

// Real salary caller: a ready diagnostic alone is not full monthly coverage.
basis='net';
const v=amountMinor=>({amountMinor,kind:'deduction',currency:'BRL',source:'manual',sourceId:'synthetic',recurrence:'once'});
monthlyRecord={schema:1,ownerId:'synthetic',month:'2032-02',revision:1,closed:false,values:{inss:v(10000),irrf:v(0),other_deductions:v(5000)}};
const fullDays=Array.from({length:29},(_,i)=>({date:`${String(i+1).padStart(2,'0')}/02/2032`}));
for(const [days,complete] of [[fullDays,true],[fullDays.slice(0,1),false],[Array(29).fill(fullDays[0]),false],[fullDays.slice(0,28).concat({date:'01/03/2032'}),false]]){
 const scopedRoster={...roster,days},salary=c.subject.calculateSalary([event('GRU')],scopedRoster),snapshot={roster:scopedRoster,salary};
 const caller=c.subject.SalaryReliableView({bundle:{roster:scopedRoster}}).props;
 assert.equal(c.payrollOperationalCoverage('2032-02',days.map(day=>day.date)).complete,complete,'existing distinct-day coverage counterproof is preserved');assert.equal(salary.dsr.observedSubtotalMinor,240000+Math.round(salary.rows[0].production*100),'known base and work retained even without complete net');const expected={};
 assert.deepEqual(JSON.parse(JSON.stringify(caller.metric(snapshot))),expected,'monthly graph net requires distinct proved days');
 assert.deepEqual(JSON.parse(JSON.stringify(caller.rangeMetric(snapshot,range))),expected,'range net uses same coverage proof');
 const html=renderToStaticMarkup(caller.render({snapshots:[{roster:scopedRoster,snapshot,source:'synthetic'}],range,missing:[],controls:null,graph:null}));
 if(!complete){assert.match(html,/Líquido previsto no período[\s\S]*Não calculável|Não calculável/);assert.match(html,/Falta conferir/);}
}
console.log('PASS actual net callers: full leap month vs1/29days, duplicate-day count and out-of-month coverage never invent complete net');

// The actual producer's category observations, not a legacy row total, own
// the payment subtotal. A global instructor flag is not owner-bound proof.
Object.assign(cfg,{configured:true,baseConfigured:true,fixedAdditionsConfigured:true,basePay:2400,fixedAdditions:0,requiresManualFunction:false,instructorPerSector:19});
c.storage={get:key=>key==='crewcheck_instructor'?'1':'0'};
const auditedRoster={...roster,days:fullDays},produced=c.subject.calculateSalary([event('GRU')],auditedRoster);
assert.equal(produced.rows[0].instructor,19);assert.equal(produced.dsr.observedParts.find(p=>p.key==='instructor').amountMinor,null);assert.equal(produced.dsr.inventoryComplete,false);assert(Number.isNaN(produced.gross));
const paymentFile=path.join(adapterDir,'payment.cjs');await build({entryPoints:['client/src/lib/payrollPaymentComposition.ts'],bundle:true,platform:'node',format:'cjs',outfile:paymentFile});
const {composeOperationalPayrollEstimate}=createRequire(import.meta.url)(paymentFile);
const projected=composeOperationalPayrollEstimate({month:'2032-02',salary:produced,publishedDays:fullDays.map(d=>d.date)});
assert.equal(projected.totals,null);assert.equal(projected.calculationPartial,true);assert.equal(Math.round(projected.calculationTotals.BRL*100),produced.dsr.observedSubtotalMinor,'actual Home and summary share the exact observed component subtotal');assert.equal(projected.lines.find(line=>line.label==='Instrutoria').value,null);
console.log('PASS real producer to payment: scalar inputs and global instructor flag never certify inventory or inflate observed canonical subtotal');

// Fully observed components and modeled DSR still require evidence that the
// inventory is exhaustive. Supply explicit deductions to the real payment UI.
const month='2027-02',ownerId=monthlyRecord.ownerId;
const source={ownerId,competence:month,sourceId:'synthetic-payroll',revision:1,effectiveFrom:month+'-01',effectiveTo:month+'-28'};
const dsrContext={
 profile:{...source,company:'TAM',role:'cabin',regime:'NB',review:'confirmed',sourceKind:'employer_document'},
 basisReview:{...source,review:'confirmed'},
 reportedDsr:{...source,amountMinor:8000,currency:'BRL',status:'confirmed'},
 sourcePayrollMonth:'2027-03',sourceOperationalMonth:month,derivation:'reconciled_paid_dsr',
};
const fence={isCurrent:()=>true};
const receipt=dsrAdapter.salaryDsrReceipt(ownerId,month,'synthetic-full-inventory-inputs',fence,'payment-card');
const parts=['base','fixedAdditions','production','reserve','standby','chief','instructor']
 .map(key=>{
  const amount=({base:2400,production:220})[key]??0;
  return {key,amount,knownAmount:amount,complete:true};
 });
const dsr=dsrAdapter.consumeSalaryDsr({ownerId,month,receipt,context:dsrContext,parts,isCurrent:fence.isCurrent});
assert.equal(dsr.composition.state,'complete');
assert.equal(dsr.composition.dsr.state,'complete');
assert.equal(dsr.inventoryComplete,false);
const cardSnapshot={month,salary:{...produced,dsr},
 publishedDays:Array.from({length:28},(_,i)=>month+'-'+String(i+1).padStart(2,'0')),
};
assert.equal(c.payrollOperationalCoverage(month,cardSnapshot.publishedDays).complete,true);
const cardPayment=composeOperationalPayrollEstimate(cardSnapshot);
assert.equal(cardPayment.calculationTotals.BRL,2620);
assert.equal(cardPayment.totals,null);
assert.equal(cardPayment.calculationPartial,true);

const browserStorage=new Map([
 ['crewcheck_auth_user',JSON.stringify({id:ownerId,role:'user'})],
 ['crewcheck_auth_token','synthetic-only'],
 [`crewcheck_financial_month_settings_v1:${ownerId}:${month}`,JSON.stringify({...monthlyRecord,month})],
]);
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
 getItem:key=>browserStorage.get(key)??null,
}});
try{
 const deductions=forecastViews.readMonthlyFinancialSettings(month);
 assert.equal(deductions.values.irrf.amountMinor,0,'explicit zero IRRF is available to the card');
 const summary=c.salaryDisplaySummary('net',dsr.composition.grossMinor/100,true,[month],[deductions]);
 assert.equal(summary.amount,2550,'deductions work independently with a complete gross supplied');
 const renderPaymentAmount=(displayBasis,snapshots)=>{
  const html=renderToStaticMarkup(React.createElement(forecastViews.PayrollPaymentCard,{basis:displayBasis,snapshots,chooseBasis:()=>{},requestRange:()=>{}}));
  return html.match(/<section class="cc-payroll-net-preview"[^>]*>(.*?)<\/section>/s)?.[1]
    ??html.match(/<div class="cc-salary-basis-amount"[^>]*>(.*?)<\/div>/s)?.[1];
 };
 const netAmount=renderPaymentAmount('net',[cardSnapshot]);
 assert.match(netAmount,/class="cc-salary-basis-amount"[^>]*><strong>Não calculável<\/strong>/);
 assert.doesNotMatch(netAmount,/data-payroll-standard-net|data-payroll-individual-net/);
 assert.match(netAmount,/Falta confirmar todas as rubricas do salário bruto/);
 assert.doesNotMatch(netAmount,/Falta confirmar (INSS|IRRF|outros descontos)/);
 assert.match(renderPaymentAmount('gross',[cardSnapshot]),/subtotal bruto estimado/);
 assert.match(renderPaymentAmount('net',[]),/Não calculável/);
 const missingBase={...cardSnapshot,salary:{...cardSnapshot.salary,dsr:undefined,
  config:{...cardSnapshot.salary.config,baseConfigured:false},
 }};
 assert.match(renderPaymentAmount('net',[missingBase]),/Salário-base desta competência não informado/);
 const missingDay={...cardSnapshot,publishedDays:cardSnapshot.publishedDays.slice(1)};
 assert.match(renderPaymentAmount('net',[missingDay]),/1 dia\(s\) sem cobertura publicada/);

 // Supplied proof tests presentation only. The real producer above cannot certify it.
 const certified={...cardSnapshot,salary:{...cardSnapshot.salary,dsr:{...dsr,inventoryComplete:true}}};
 const partial={...certified,publishedDays:certified.publishedDays.slice(1)};
 assert.match(renderPaymentAmount('net',[partial]),/1 dia\(s\) sem cobertura publicada/);
 assert.match(renderPaymentAmount('net',[certified]),/Líquido padrão estimado/);
 const {irrf,...incompleteDeductions}=deductions.values;
 browserStorage.set(`crewcheck_financial_month_settings_v1:${ownerId}:${month}`,JSON.stringify({...deductions,values:incompleteDeductions}));
 assert.match(renderPaymentAmount('net',[certified]),/Pendente para calcular o líquido: IRRF/);
 const privateReason=renderToStaticMarkup(React.createElement(forecastViews.SalaryBasisAmount,{
  summary:{basis:'net',amount:null,complete:false,reason:'Valor de R$ 123,45 em 2027-02 a confirmar.'},
 }));
 assert.match(privateReason,/R\$ ••• em 2027-02/);
 assert.doesNotMatch(privateReason,/123,45/);
 console.log('PASS real payment card: full month, modeled DSR and known deductions still show inventory pending, with no invented net');

 const deductionMonth='2026-10',creditMonth='2026-11',otherOwner=`${ownerId}:other`;
 const savedValues={
  inss:{...v(13500),source:'reviewed_statement',sourceId:`sha256:${'a'.repeat(64)}`},
  irrf:v(0),
  other_deductions:{...v(2100),source:'derived_reference'},
 };
 const savedRecord={...deductions,month:deductionMonth,revision:2,values:savedValues};
 const saveFixture=(keyOwner,keyMonth,record)=>browserStorage.set(monthlySettingsKey(keyOwner,keyMonth),JSON.stringify(record));
 saveFixture(ownerId,deductionMonth,savedRecord);
 saveFixture(ownerId,creditMonth,{...savedRecord,month:creditMonth,values:{irrf:{...v(88800),source:'reviewed_statement'}}});
 saveFixture(otherOwner,deductionMonth,{...savedRecord,ownerId:otherOwner,values:{inss:v(5500),other_deductions:v(0)}});
 const renderEstimate=(overrides={})=>renderToStaticMarkup(React.createElement(forecastViews.PayrollNetEstimate,{
  gross:5000,complete:true,month:deductionMonth,paymentMonth:creditMonth,compositionKey:'synthetic-composition',...overrides,
 }));
 const reused=renderEstimate();
 assert.match(reused,/Competência dos descontos: 2026-10\. Crédito previsto: 2026-11/);
 assert.match(reused,/INSS: R\$ ••• \(holerite revisado\)/);
 assert.match(reused,/IRRF: R\$ ••• \(informado\)/);
 assert.match(reused,/Descontos pessoais: R\$ ••• \(referência\)/);
 assert.match(reused,/Líquido padrão estimado: R\$ •••/);
 assert.match(reused,/Líquido individual a confirmar/);
 assert.equal([...reused.matchAll(/data-payroll-standard-net/g)].length,1);
 assert.doesNotMatch(reused,/Não calculável|data-payroll-individual-net|135,00|21,00|4\.844,00|sha256:/);
 const reloaded=forecastViews.readMonthlyFinancialSettings(deductionMonth);
 assert.equal(reloaded.revision,2);
 assert.equal(c.salaryDisplaySummary('net',5000,true,[deductionMonth],[reloaded]).amount,4844);
 const partialReviewed=renderEstimate({complete:false});
 assert.match(partialReviewed,/Saldo parcial após os descontos disponíveis: R\$ •••/);
 assert.doesNotMatch(partialReviewed,/data-payroll-standard-net|data-payroll-individual-net|\(estimado\)/);

 const {inss,other_deductions}=savedValues;
 saveFixture(ownerId,deductionMonth,{...savedRecord,revision:3,values:{inss,other_deductions}});
 const absent=renderEstimate();
 assert.match(absent,/class="cc-salary-basis-amount"[^>]*><strong>Não calculável<\/strong>/);
 assert.match(absent,/IRRF: pendente/);
 assert.match(absent,/Descontos pessoais: R\$ ••• \(referência\)/);
 assert.doesNotMatch(absent,/data-payroll-standard-net|data-payroll-individual-net|888,00/,'the next credit month must not supply reviewed IRRF');
 const partialGross=renderEstimate({complete:false});
 assert.match(partialGross,/Ganhos e fixos incompletos/);
 assert.doesNotMatch(partialGross,/data-payroll-standard-net|data-payroll-individual-net|\(estimado\)/);

 for(const mismatch of [{month:creditMonth},{ownerId:otherOwner}]){
  saveFixture(ownerId,deductionMonth,{...savedRecord,...mismatch});
  assert.equal(forecastViews.readMonthlyFinancialSettings(deductionMonth),null);
  const rejected=renderEstimate();
  assert.match(rejected,/INSS: pendente\. IRRF: pendente\./);
  assert.match(rejected,/Descontos pessoais: pendentes/);
  assert.doesNotMatch(rejected,/holerite revisado|data-payroll-standard-net|data-payroll-individual-net/);
 }
 saveFixture(ownerId,deductionMonth,savedRecord);
 browserStorage.set('crewcheck_auth_user',JSON.stringify({id:otherOwner,role:'user'}));
 browserStorage.set('crewcheck_auth_token','synthetic-other');
 const differentAccount=renderEstimate();
 assert.match(differentAccount,/INSS: R\$ ••• \(informado\).*IRRF: pendente/);
 assert.match(differentAccount,/Descontos pessoais: R\$ ••• \(informado\)/);
 assert.doesNotMatch(differentAccount,/\(holerite revisado\)|\(referência\)|data-payroll-standard-net|data-payroll-individual-net/);

 const {extractPrivatePayroll,payrollDeductionRows,planReviewedPayrollDeductions}=forecastViews;
 const extraction=extractPrivatePayroll([
  'Competência 10/2026','DESCONTOS','INSS 0,00','IRRF 0,00',
  'Plano de saúde titular custeado pela empresa informativo 200,00',
  'Plano dependente 45,00','Coparticipação 22,50','Empréstimo consignado MC 81,00',
  'TOTAIS 5000,00 148,50','Líquido 4851,50',
 ].join('\n'));
 const rows=payrollDeductionRows(extraction);
 const reviewContext={
  ownerId,expectedSession:'synthetic-session',currentSession:'synthetic-session',
  documentFingerprint:'sha256:'+'c'.repeat(64),documentKind:'monthly',month:deductionMonth,current:savedRecord,expectedRevision:2,
  extraction,selection:rows.filter(row=>row.eligible).map(({rowId,bucket})=>({rowId,bucket})),
  completeBuckets:['inss','irrf','other_deductions'],ownershipAndMonthConfirmed:true,
 };
 const usual=planReviewedPayrollDeductions(reviewContext);
 assert.equal(usual.reviewable,true);
 assert.equal(usual.changes.inss.amountMinor,0);
 assert.equal(usual.changes.irrf.amountMinor,0);
 assert.equal(usual.changes.other_deductions.amountMinor,14850);
 assert.equal(rows.find(row=>row.label.includes('titular')).eligible,false);
 const isolatedMc=extractPrivatePayroll('Competência 10/2026\nDESCONTOS\nINSS 0,00\nMC 20,00');
 assert.equal(payrollDeductionRows(isolatedMc).find(row=>row.label==='MC')?.classification,'unknown');
 assert.equal(planReviewedPayrollDeductions({...reviewContext,extraction:isolatedMc,selection:[{rowId:'row-0',bucket:'inss'}]}).reviewable,false);
 assert.equal(planReviewedPayrollDeductions({...reviewContext,ownerId:otherOwner}).reviewable,false);
 assert.equal(planReviewedPayrollDeductions({...reviewContext,month:creditMonth}).reviewable,false);
 browserStorage.set('crewcheck_auth_user',JSON.stringify({id:ownerId,role:'user'}));
 browserStorage.set('crewcheck_auth_token','synthetic-only');
 saveFixture(ownerId,deductionMonth,{...savedRecord,values:{
  ...usual.changes,rubric_dependente:{...usual.changes.other_deductions,amountMinor:4500},
  rubric_coparticipacao:{...usual.changes.other_deductions,amountMinor:2250},
  rubric_consignado:{...usual.changes.other_deductions,amountMinor:8100},
 }});
 const individual=renderEstimate();
 assert.match(individual,/data-payroll-standard-net.*Líquido padrão estimado/);
 assert.match(individual,/data-payroll-individual-net.*Líquido individual estimado/);
 console.log('PASS monthly deduction keys and real net preview: scoped settings, origins, zero, unknowns, masked amounts and partial gross');
}finally{
 delete globalThis.localStorage;
}

const statementValue=(salary,items,selectedRange=range)=>{
 const html=renderToStaticMarkup(c.subject.SalaryReliableView({bundle:{roster}}).props.render({snapshots:items||[{roster,snapshot:{roster,salary},source:'synthetic'}],range:selectedRange,missing:[],controls:null,graph:null}));
 return html.match(/<small>Subtotal bruto estimado no período<\/small>[\s\S]*?<strong>([\s\S]*?)<\/strong>/)?.[1];
};
basis='gross';
for(const dsr of [{...produced.dsr,isCurrent:()=>false},{...produced.dsr,composition:{...produced.dsr.composition,ownerId:'other-account'}},{...produced.dsr,composition:{...produced.dsr.composition,competence:'2032-01'}}])assert.match(statementValue({...produced,dsr}),/Não calculável/);
const duplicate={roster,snapshot:{roster,salary:produced},source:'synthetic'};
assert.match(statementValue(produced,[duplicate,duplicate]),/Não calculável/,'Duplicate monthly sources must not inflate a subtotal');
assert.match(statementValue(produced,undefined,c.financialRange('day','2032-02','2032-02-02','','')),/Não calculável/,'Monthly observations must not be assigned to a single day');
Object.assign(cfg,{baseConfigured:true,basePay:0,fixedAdditionsConfigured:false,requiresManualFunction:true});
const explicitZero=c.subject.calculateSalary([event('ZZZ')],roster);
assert.equal(explicitZero.dsr.observedSubtotalMinor,0);assert.ok(!statementValue(explicitZero).includes('Não calculável'),'Confirmed zero remains a known subtotal');
assert.ok(Number.isNaN(explicitZero.gross));
console.log('PASS statement observed subtotal: revoked/foreign/stale competence, duplicate month, day scope refused; explicit zero retained without certifying gross/net');
// Exercise the real projection and salary screens, including a rate gap.
Object.assign(cfg,{configured:true,requiresManualFunction:false,dayKmMetric:1,nightKmMetric:2});
const projection=(salary,extra={})=>renderToStaticMarkup(c.subject.SalaryReliableView({bundle:{roster}}).props.render({
  snapshots:[{roster,snapshot:{roster,salary},source:'synthetic'}],range,missing:[],controls:null,graph:null,...extra,
}));
const kmPanel=html=>html.match(/<section[^>]*data-salary-km-estimate[^>]*>([\s\S]*?)<\/section>/)?.[1];
const fresh=c.subject.calculateSalary([event('GRU')],roster);
const km=fresh.rows[0].km;assert(km>0);
const displayed=kmPanel(projection(fresh));
assert.ok(displayed,'salary view must expose the geographic estimate independently of final gross');
assert.ok(displayed.includes(km.toLocaleString('pt-BR')+' km'));
assert.match(displayed,/linha reta/);
assert.ok(displayed.includes('R$ '+km.toLocaleString('pt-BR',{minimumFractionDigits:2})), 'Only the observed production, excluding fixed and sector additions');
assert.match(projection(fresh),/Rateio estimado por duração/);
for(const dsr of [{...fresh.dsr,isCurrent:()=>false},{...fresh.dsr,composition:{...fresh.dsr.composition,ownerId:'synthetic-b'}},{...fresh.dsr,composition:{...fresh.dsr.composition,competence:'2032-01'}}]){
 const hidden=projection({...fresh,dsr});assert.equal(kmPanel(hidden),undefined);
 assert.doesNotMatch(hidden,/QA1001/,'No previous or foreign route in the items list');
}
const duplicateSource={roster,snapshot:{roster,salary:fresh},source:'synthetic'};
assert.equal(kmPanel(projection(fresh,{snapshots:[duplicateSource,duplicateSource]})),undefined);
const hiddenSettings=c.useFinancialPrivacy;
// The financial text masker only replaces currency, not raw distances.
c.useFinancialPrivacy=()=>({hidden:true,text:value=>value,amount:()=> 'R$ •••'});c.hiddenValue='R$ •••';
assert.doesNotMatch(kmPanel(projection(fresh)),/R\$\s*\d|\d+ km/);
assert.doesNotMatch(projection(fresh),/Rateio estimado por duração/);
c.useFinancialPrivacy=hiddenSettings;
const revised=c.subject.calculateSalary([event('GRU'),{...event('ZZZ'),id:'synthetic-other'}],roster);
assert.equal(kmPanel(projection(revised,{range:c.financialRange('day','2032-02','2032-02-03','','')})),undefined,'exclude flights outside selected date');
assert.equal(kmPanel(projection(fresh)),undefined,'old source receipt invalid after roster revision');
assert.match(kmPanel(projection(revised)),/1 de 2 trechos/);
assert.match(kmPanel(projection(revised)),/parcial/i);
Object.assign(cfg,{nightKmMetric:NaN});
const oneRate=c.subject.calculateSalary([event('GRU')],roster);
assert.match(kmPanel(projection(oneRate)),/R\$\s*[\d.]+,00/);
assert.doesNotMatch(projection(oneRate),/NaN/,'unused tariff should not print NaN');
Object.assign(cfg,{dayKmMetric:NaN,nightKmMetric:NaN});
const noRate=c.subject.calculateSalary([event('GRU')],roster);
assert.ok(kmPanel(projection(noRate)).includes(km.toLocaleString('pt-BR')+' km'));
assert.match(kmPanel(projection(noRate)),/tarifa/i);
assert.doesNotMatch(kmPanel(projection(noRate)),/R\$/,'No monetary fallback for missing tariff');
const noRoute=c.subject.calculateSalary([event('ZZZ')],roster);
assert.match(kmPanel(projection(noRoute)),/Distância pendente/);assert.doesNotMatch(kmPanel(projection(noRoute)),/0 km|R\$/);
console.log('PASS current, unique, owned source · straight-line estimate · privacy · missing route/rate · revision');

// A full-period KM panel must agree with the observed monthly production
// components. Neither the fixed base nor per-flight display rounding belongs in it.
{
  const periodItem = (nominalMonth, dates, perLeg) => {
   const mm=String(nominalMonth).padStart(2,'0');
   const source={year:2032,month:nominalMonth,days:dates.map(d=>({date:d+'/'+mm+'/2032'}))};
   const flights=dates.map(d=>{
    const iso='2032-'+mm+'-'+d;
    return {...event('GRU'),id:'synthetic-'+iso,iso,day:{date:d+'/'+mm+'/2032'},date:new Date(iso+'T12:00:00Z')};
   });
   Object.assign(cfg,{baseConfigured:true,basePay:100,dayKmMetric:perLeg/km,nightKmMetric:perLeg/km});
   const salary=c.subject.calculateSalary(flights,source);
   assert.equal(salary.rows.length,dates.length);
   return {roster:source,snapshot:{roster:source,salary},source:'synthetic'};
  };
  const january=periodItem(1,['02','23'],1.002),february=periodItem(2,['02'],1.004);
  const periodPanel=(items,start='2032-01-01',end='2032-02-29')=>kmPanel(projection(items[0].snapshot.salary,{
   snapshots:items,range:c.financialRange('custom','','',start,end)
  }));
  for(const item of [january,february])assert.equal(item.snapshot.salary.dsr.observedParts.find(p=>p.key==='production').amountMinor,item===january?200:100);
  assert.match(periodPanel([january,february]),/R\$ 3,00/,'sum the observed monthly cents, independent of raw flight precision and gross');
  assert.match(periodPanel([january,february],'2032-01-20','2032-02-05'),/R\$ 2,01/,'only selected lines when the range cuts through a month');
  const sourceDsr=january.snapshot.salary.dsr;
  const overrideDsr=change=>({...january,snapshot:{...january.snapshot,salary:{...january.snapshot.salary,dsr:{...sourceDsr,...change}}}});
  const changeProduction=(items,fields)=>items.map(p=>p.key==='production'?{...p,...fields}:p);
  for(const change of [
   {observedParts:sourceDsr.observedParts.filter(p=>p.key!=='production')},
   {observedParts:[...sourceDsr.observedParts,sourceDsr.observedParts.find(p=>p.key==='production')]},
   {observedParts:changeProduction(sourceDsr.observedParts,{amountMinor:Number.MAX_SAFE_INTEGER})},
   {components:changeProduction(sourceDsr.components,{revision:0})},
   {components:changeProduction(sourceDsr.components,{revision:sourceDsr.composition.revision+1})},
   {components:changeProduction(sourceDsr.components,{ownerId:'synthetic-b'})},
   {components:changeProduction(sourceDsr.components,{effectiveTo:'2032-01-10'})},
  ]){
   const panel=periodPanel([overrideDsr(change),february]);
   assert.doesNotMatch(panel,/R\$/,'inconsistent monthly evidence must not display an amount');
   assert.match(panel,/linha reta/);
  }
  const explicitZero=periodItem(3,['02'],0);
  assert.match(periodPanel([explicitZero],'2032-03-01','2032-03-31'),/R\$ 0,00/);
console.log('PASS monthly production cents, independent gross, partial range, invalid component and explicit zero');
}
fs.rmSync(adapterDir,{recursive:true,force:true});
