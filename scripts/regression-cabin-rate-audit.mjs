import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {loadClientModules} from './lib/ts-module-harness.mjs';
const m=loadClientModules({files:['client/src/lib/financialPayrollPeriods.ts','client/src/lib/financialReferenceCatalog.ts','client/src/lib/cabinSalaryRateReference.ts','client/src/lib/financialRules.ts','client/src/lib/chiefGratification.ts'],prefix:'synthetic-cabin-rate-audit-'});
try{
 const {cabinSalaryRateReference:reference}=m.load('cabinSalaryRateReference');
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
  // Contraprova independente: valor impresso x 1,0209 (50% de 4,18%) x 1,0489 (INPC integral, IBGE nov/2026).
  for(const month of ['2026-11','2026-12','2027-10']){const next=reference(month);if(month==='2027-10'){assert.equal(next,null,'after the agreement ends nothing is carried forward');continue;}
   assert.equal(next.dayKm,6141057145149/1e14);assert.equal(next.nightKm,12282114290298/1e14);assert.equal(next.reserveHour,522025729875/1e10);assert.equal(next.standbyHour,174008576625/1e10);assert.equal(next.adjustmentBasisPoints,489);assert.equal(next.referenceEffectiveFrom,'2026-12-01');assert.match(next.description,/4,89% em 2026-12 \(100% INPC 4,89%\)/);}
  assert.equal(reference('2027-09').rateMonth,'2027-10');assert.equal(reference('2032-05'),null);assert.equal(reference('invalid'),null);
 }
 const source=fs.readFileSync('client/src/pages/Home.tsx','utf8'),ast=ts.createSourceFile('Home.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='loadActCompensationConfig');assert(fn);
 let overrides={},learned={};
 const scope=vm.createContext({isCabinChief:()=>false,actSalaryRole:()=>null,actBasePay:()=>null,actEquipmentPay:()=>null,storage:{get:(_key,fallback)=>fallback},...m.load('chiefGratification'),cabinSalaryRateReference:reference,cabinSalaryRatePendingScope:m.load('cabinSalaryRateReference').cabinSalaryRatePendingScope,pilotSalaryRates:m.load('cabinSalaryRateReference').pilotSalaryRates,resolveActFinancialRules:()=>({profileLabel:'Comissário(a) - ACT 2025/2027',legalReference:'ACT3.2.7/3.2.8',salary:{dayKm:.057349,nightKm:.114698,reserveHour:48.75,standbyHour:16.25}}),rosterFinancialDate:r=>r.year+'-'+String(r.month).padStart(2,'0')+'-01',readOptionalNumberSetting:k=>overrides[k]??null,readNumberSetting:(k,d)=>d,confirmedRateValueAt:k=>learned[k]??null,readMonthlyFinancialSettings:()=>null,applyMonthlySalaryInputs:x=>x});
 vm.runInContext(ts.transpileModule(fn.getText(ast)+'\nglobalThis.load=loadActCompensationConfig',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
 const actual=scope.load({days:[],year:2026,month:10});assert.equal(actual.dayKmMetric,reference('2026-10').dayKm);assert.notEqual(actual.dayKmMetric,.057349,'counterproof: previous printed rate understated the derived reference');
 overrides={crewcheck_act_day_km_metric_brl:2};learned={'salary.nightKm':3};const personal=scope.load({days:[],year:2026,month:10});assert.equal(personal.dayKmMetric,2);assert.equal(personal.nightKmMetric,3,'reviewed rates are never indexed a second time');assert.equal(personal.reserveHourMetric,reference('2026-10').reserveHour);
 overrides={};learned={};const december=scope.load({days:[],year:2026,month:11,rank:'CC'});assert.equal(december.dayKmMetric,reference('2026-11').dayKm);assert.equal(december.pendingTariff,undefined,'published INPC resolves December');
 // Marca de estimativa: só nas tarifas padrão de dezembro, nunca nas conferidas ou manuais.
 assert.equal(december.tariffEstimate?.km,true);assert.equal(actual.tariffEstimate,undefined,'November rate is not an estimate');
 overrides={crewcheck_act_day_km_metric_brl:2};learned={'salary.nightKm':3};assert.equal(scope.load({days:[],year:2026,month:11,rank:'CC'}).tariffEstimate?.km,false,'only the hourly rates are still estimated');
 overrides={...overrides,crewcheck_act_reserve_hour_brl:50,crewcheck_act_standby_hour_brl:17};assert.equal(scope.load({days:[],year:2026,month:11,rank:'CC'}).tariffEstimate,undefined,'reviewed rates are never marked');overrides={};learned={};
 // O aviso de tarifa pendente continua valendo quando faltar um índice.
 const published=scope.cabinSalaryRateReference;scope.cabinSalaryRateReference=()=>null;const pending=scope.load({days:[],year:2026,month:11,rank:'CC'});assert(Number.isNaN(pending.dayKmMetric));
 assert(pending.pendingTariff,'loader must expose the specific missing tariff reference');assert.deepEqual(JSON.parse(JSON.stringify(pending.pendingTariff)),{productionMonth:'2026-11',rateMonth:'2026-12',reason:'awaiting_december_2026_inpc'});
 assert.equal(actual.pendingTariff,undefined,'known reference has no pending index');
 overrides={crewcheck_act_day_km_metric_brl:2,crewcheck_act_night_km_metric_brl:3};assert.equal(scope.load({days:[],year:2026,month:11,rank:'CC'}).pendingTariff,undefined,'complete reviewed/manual rates keep precedence');
 overrides={};assert.equal(scope.load({days:[],year:2026,month:12}).pendingTariff,undefined,'specific December reason is not extrapolated to later years/months');
 const baseResolver=scope.resolveActFinancialRules;
 scope.resolveActFinancialRules=()=>({...baseResolver(),requiresManualFunction:true});assert.equal(scope.load({days:[],year:2026,month:11,rank:'CC'}).pendingTariff,undefined,'unconfirmed function does not acquire a cabin index reason');
 scope.resolveActFinancialRules=()=>({...baseResolver(),profileLabel:'Copiloto(a)'});assert.equal(scope.load({days:[],year:2026,month:11,rank:'CC'}).pendingTariff,undefined,'pilot tariff scope is not reclassified');
 scope.resolveActFinancialRules=baseResolver;
 const realResolver=m.load('financialRules').resolveActFinancialRules;
 scope.resolveActFinancialRules=realResolver;
 const unknown={year:2026,month:11,rank:'',rawText:'',crewName:'',days:[]};
 assert.equal(realResolver(unknown).requiresManualFunction,false,'counterproof: unknown real role does not set manual guard');
 assert.equal(scope.load(unknown).pendingTariff,undefined,'unknown default cabin is not evidence');
 assert.equal(scope.load({...unknown,rank:'CC'}).pendingTariff.rateMonth,'2026-12');
 assert.equal(scope.load({...unknown,rank:'FO'}).pendingTariff,undefined);
 const memory=new Map([['crewcheck_profile_rank','Comissário']]);globalThis.localStorage={getItem:key=>memory.get(key)??null};
 assert.equal(scope.load({...unknown,rank:'FO'}).pendingTariff,undefined,'cabin profile conflicting with pilot roster is not a grant');
 memory.set('crewcheck_profile_rank','Copiloto');assert.equal(scope.load({...unknown,rank:'CC'}).pendingTariff,undefined,'pilot profile cannot acquire cabin reason');
 delete globalThis.localStorage;scope.resolveActFinancialRules=baseResolver;

 for(const tz of ['UTC','America/Sao_Paulo','Pacific/Auckland']){process.env.TZ=tz;assert.equal(scope.load({days:[],year:2026,month:11,rank:'CC'}).pendingTariff.rateMonth,'2026-12');}

 scope.cabinSalaryRateReference=published;
 const productionStatements=[];
 function collect(n){if(ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>['dayProduction','nightProduction','production'].includes(d.name.getText(ast))))productionStatements.push(n.getText(ast));ts.forEachChild(n,collect);}
 const calc=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='calculateSalary');collect(calc);
 const selected=productionStatements.filter(s=>s.includes('dayKm === 0')||s.includes('nightKm === 0')||s.includes('timeKnown ? dayProduction + nightProduction'));assert.equal(selected.length,3);
 for(const [dayKm,nightKm,dayRateApplied,nightRateApplied,expected] of [[1000,0,1,NaN,1000],[0,1000,NaN,2,2000],[1000,1,1,NaN,NaN]]){const c=vm.createContext({dayKm,nightKm,dayRateApplied,nightRateApplied,timeKnown:true});vm.runInContext(selected.join('\n')+'\nglobalThis.result=production',c);assert(Object.is(c.result,expected));}
 const pilotRates=m.load('cabinSalaryRateReference').pilotSalaryRates;
 for(const [printed,expected] of [
  [[0.140262,0.285240,119.22,39.74],['0.150196','0.305441','127.66','42.55']],[[0.211605,0.423250,179.86,59.95],['0.226591','0.453225','192.60','64.20']],
  [[0.064521,0.129042,54.84,18.28],['0.069091','0.138181','58.72','19.57']],[[0.158704,0.317408,134.90,44.96],['0.169944','0.339887','144.45','48.14']]]){
  const source={dayKm:printed[0],nightKm:printed[1],reserveHour:printed[2],standbyHour:printed[3]},values=r=>[r.rates.dayKm,r.rates.nightKm,r.rates.reserveHour,r.rates.standbyHour];
  // ACT dos pilotos 3.2.7/3.2.8: 50% do INPC de 4,18% desde 01/12/2025.
  for(const month of ['2025-12','2026-10']){const first=pilotRates(month,source);values(first).forEach((v,k)=>assert(Math.abs(v-printed[k]*1.0209)<1e-9,month+' has the 2.09% step only'));assert.equal(first.estimated,false);}
  assert.equal(pilotRates('2026-11',source).estimated,true);
  assert.deepEqual(values(pilotRates('2025-11',source)),printed,'cycles before the ACT stay printed');
  assert.deepEqual(values(pilotRates('2026-11',source)).map((v,k)=>v.toFixed(k<2?6:2)),expected);
  assert.deepEqual(values(pilotRates('2026-11',source,true)),printed,'undefined function receives no index');
  assert(values(pilotRates('2027-11',source)).every(Number.isNaN),'nothing is carried past the ACT');
 }
 console.log('PASS independent ACT/IBGE integer counterproof + actual Home loader3TZ: 2.09% once for bounded M+1 default reference; personal/reviewed precedence, published December index, no carry-forward after the agreement, exact tariff precision; no writes.');
}finally{m.cleanup();}
