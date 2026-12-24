import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {loadClientModules} from './lib/ts-module-harness.mjs';
const m=loadClientModules({files:['client/src/lib/financialPayrollPeriods.ts','client/src/lib/financialReferenceCatalog.ts','client/src/lib/cabinSalaryRateReference.ts','client/src/lib/financialRules.ts'],prefix:'synthetic-cabin-rate-audit-'});
try{
 const {cabinSalaryRateReference:reference,defaultSalaryRates}=m.load('cabinSalaryRateReference');
 for(const tz of ['UTC','America/Sao_Paulo','Asia/Tokyo']){
  process.env.TZ=tz;
  const result=reference('2026-10');assert.equal(result.rateMonth,'2026-11');
  assert.equal(result.referenceEffectiveFrom,'2025-12-01');assert.equal(result.referenceEffectiveTo,'2026-11-30');
  assert.match(result.description,/produção 2026-10 · mês tarifário 2026-11/);
  assert.match(result.description,/intervalo desta referência derivada: 2025-12 a 2026-11/);assert.doesNotMatch(result.description,/referência vigente/);
  assert.equal(reference('2025-11'),null,'cross-ACT operational cycle is not backfilled');
  const first=reference('2025-12'),prior=reference('2026-09');
  assert.equal(first.rateMonth,'2026-01');assert.equal(prior.rateMonth,'2026-10');
  for(const key of ['dayKm','nightKm','reserveHour','standbyHour','excessHour'])assert.equal(first[key],result[key],'same bounded reference, no future index: '+key);
  assert.equal(result.dayKm,585475941/1e10);assert.equal(result.nightKm,1170951882/1e10);
  assert.equal(result.reserveHour,49768875/1e6);assert.equal(result.standbyHour,16589625/1e6);
  assert.equal(result.estimated,false);
  // Production month M is paid at the M+1 rate: November production starts the December2026 estimate.
  for(const month of ['2026-11','2026-12','2027-09']){const next=reference(month);assert.equal(next.estimated,true,month);
   assert.equal(next.referenceEffectiveFrom,'2026-12-01');assert.match(next.description,/^Estimativa/);assert.equal(next.sources.length,3);
   assert.deepEqual([next.dayKm,next.nightKm].map(v=>v.toFixed(6)),['0.061411','0.122821']);
   assert.deepEqual([next.reserveHour,next.standbyHour,next.excessHour].map(v=>v.toFixed(2)),['52.20','17.40','52.20']);}
  assert.equal(reference('2027-10'),null,'nothing is carried past the ACT');assert.equal(reference('2032-05'),null);assert.equal(reference('invalid'),null);
 }
 const source=fs.readFileSync('client/src/pages/Home.tsx','utf8'),ast=ts.createSourceFile('Home.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='loadActCompensationConfig');assert(fn);
 let overrides={},learned={};
 const scope=vm.createContext({defaultSalaryRates,resolveActFinancialRules:()=>({profileLabel:'Comissário(a) - ACT 2025/2027',legalReference:'ACT3.2.7/3.2.8',salary:{dayKm:.057349,nightKm:.114698,reserveHour:48.75,standbyHour:16.25}}),rosterFinancialDate:r=>r.year+'-'+String(r.month).padStart(2,'0')+'-01',readOptionalNumberSetting:k=>overrides[k]??null,readNumberSetting:(k,d)=>d,confirmedRateValueAt:k=>learned[k]??null,readMonthlyFinancialSettings:()=>null,applyMonthlySalaryInputs:x=>x});
 vm.runInContext(ts.transpileModule(fn.getText(ast)+'\nglobalThis.load=loadActCompensationConfig',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
 const actual=scope.load({days:[],year:2026,month:10});assert.equal(actual.dayKmMetric,reference('2026-10').dayKm);assert.notEqual(actual.dayKmMetric,.057349,'counterproof: previous printed rate understated the derived reference');
 overrides={crewcheck_act_day_km_metric_brl:2};learned={'salary.nightKm':3};const personal=scope.load({days:[],year:2026,month:10});assert.equal(personal.dayKmMetric,2);assert.equal(personal.nightKmMetric,3,'reviewed rates are never indexed a second time');assert.equal(personal.reserveHourMetric,reference('2026-10').reserveHour);
 const nearly=(a,b)=>assert(Math.abs(a-b)<1e-12,a+' != '+b);
 const load=(year,month,extra={})=>JSON.parse(JSON.stringify(scope.load({days:[],year,month,rank:'CC',...extra})));
 overrides={};learned={};
 assert.equal(load(2026,10).tariffEstimate,undefined,'earlier rate months are neither changed nor marked');
 const estimated=load(2026,11);nearly(estimated.dayKmMetric,0.057349*1.0209*1.0489);
 assert.deepEqual(estimated.tariffEstimate,{rateMonth:'2026-12',km:true});assert.match(estimated.source,/Estimativa/);
 overrides={crewcheck_act_day_km_metric_brl:2,crewcheck_act_night_km_metric_brl:0};
 const manualKm=load(2026,11);assert.equal(manualKm.dayKmMetric,2);assert.equal(manualKm.nightKmMetric,0,'manual zero keeps precedence and is never indexed');
 assert.deepEqual(manualKm.tariffEstimate,{rateMonth:'2026-12',km:false},'only default hour rates remain estimates');
 learned={'salary.reserveHour':50,'salary.standbyHour':17};assert.equal(load(2026,11).tariffEstimate,undefined,'fully reviewed/manual rates are not marked as estimates');
 overrides={};learned={};
 // Actual resolver: every pilot profile, dated only from rate month 2026-12.
 const baseResolver=scope.resolveActFinancialRules;scope.resolveActFinancialRules=m.load('financialRules').resolveActFinancialRules;
 const memory=new Map();globalThis.localStorage={getItem:key=>memory.get(key)??null};
 for(const [rank,printed,expected] of [
  ['Copiloto',[0.140262,0.285240,119.22,39.74],['0.150196','0.305441','127.66','42.55']],
  ['Comandante',[0.211605,0.423250,179.86,59.95],['0.226591','0.453225','192.60','64.20']],
  ['Copiloto Embraer',[0.064521,0.129042,54.84,18.28],['0.069091','0.138181','58.72','19.57']],
  ['Comandante Embraer',[0.158704,0.317408,134.90,44.96],['0.169944','0.339887','144.45','48.14']]]){
  memory.set('crewcheck_profile_rank',rank);
  const values=c=>[c.dayKmMetric,c.nightKmMetric,c.reserveHourMetric,c.standbyHourMetric];
  const before=load(2026,10,{rank:'FO'}),after=load(2026,11,{rank:'FO'});
  assert.deepEqual(values(before),printed,rank+': earlier months stay as they were');assert.equal(before.tariffEstimate,undefined);
  assert.deepEqual(values(after).map((v,i)=>v.toFixed(i<2?6:2)),expected,rank);assert.equal(after.tariffEstimate.rateMonth,'2026-12');
  assert.equal(load(2027,10,{rank:'FO'}).dayKmMetric,null,'no fallback to the old printed rate after the ACT');
 }
 memory.set('crewcheck_profile_rank','Piloto');const undefinedPilot=load(2026,11,{rank:'PILOT'});
 assert.equal(undefinedPilot.requiresManualFunction,true);assert.equal(undefinedPilot.tariffEstimate,undefined,'undefined pilot function receives no estimate');assert.equal(undefinedPilot.dayKmMetric,0);
 delete globalThis.localStorage;scope.resolveActFinancialRules=baseResolver;

 const productionStatements=[];
 function collect(n){if(ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>['dayProduction','nightProduction','production'].includes(d.name.getText(ast))))productionStatements.push(n.getText(ast));ts.forEachChild(n,collect);}
 const calc=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='calculateSalary');collect(calc);
 const selected=productionStatements.filter(s=>s.includes('dayKm === 0')||s.includes('nightKm === 0')||s.includes('timeKnown ? dayProduction + nightProduction'));assert.equal(selected.length,3);
 for(const [dayKm,nightKm,dayRateApplied,nightRateApplied,expected] of [[1000,0,1,NaN,1000],[0,1000,NaN,2,2000],[1000,1,1,NaN,NaN]]){const c=vm.createContext({dayKm,nightKm,dayRateApplied,nightRateApplied,timeKnown:true});vm.runInContext(selected.join('\n')+'\nglobalThis.result=production',c);assert(Object.is(c.result,expected));}
 console.log('PASS independent ACT/IBGE integer counterproof + actual Home loader3TZ: 2.09% once through rate month 2026-11, then 2.09% and 4.89% once each as a marked estimate; pilots dated from 2026-12; personal/reviewed precedence, exact tariff precision; no writes.');
}finally{m.cleanup();}
