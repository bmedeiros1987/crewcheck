import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {loadClientModules} from './lib/ts-module-harness.mjs';
// Synthetic account and trip only. "Minha função" picks the agreement and its rates; a trip that mixes
// domestic and international legs is forecast in reais and in the foreign currency, one total each.
const data=new Map(),old={localStorage:globalThis.localStorage,window:globalThis.window};
globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};globalThis.window=new EventTarget();
const names=['rosterCrewEvidence','crewProfile','cabinFunction','actRules','personalFixedPay','financialReferenceCatalog','payrollProjectionPeriods','financialActApplicability','sharedAllowanceResolution','latamAllowanceCatalog','financialStatementLearning','financialAmounts','financialJourneyGrouping','financialIntervalEvidence','compensationPolicy','financialRules','financialForecastPeriods'];
const m=loadClientModules({files:names.map(n=>'client/src/lib/'+n+'.ts')});
try{
 const libs=Object.assign({},...names.map(n=>m.load(n)));
 data.set('crewcheck_auth_user',JSON.stringify({id:'SYN-A',role:'user'}));data.set('crewcheck_auth_token','SYN');
 const roster={days:[],airline:'LA',rank:'CCM',base:'GRU',year:2026,month:12},act=()=>libs.resolveActFinancialRules(roster),legal=()=>libs.getLegalProfile(roster);
 const choose=(role,fleet='')=>{assert(libs.writeCrewFunction(role));assert(libs.writeCrewFleet(fleet));};

 // Nothing answered: same behaviour as before.
 assert.equal(libs.currentCrewFunction(),'cms');assert.equal(libs.currentCrewFleet(''),null);assert.equal(legal().role,'cabin');assert.equal(legal().flightLimit28Days,90);
 data.set('crewcheck_profile_rank','Comandante Embraer');assert.equal(libs.currentCrewFunction(),'captain');assert.equal(libs.currentCrewFleet(libs.readStoredProfileFunction()),'embraer');assert.equal(act().functionLabel,'Comandante Embraer');
 choose('captain','');assert.equal(act().functionLabel,'Comandante','"Pela escala" replaces the registered aircraft');data.delete('crewcheck_profile_rank');

 // Function and aircraft choose the agreement, the km rate and the flight-hour limits.
 for(const [role,fleet,label,km,hours] of [['captain','a320','Comandante',.211605,90],['captain','embraer','Comandante Embraer',.158704,90],['captain','wide','Comandante',.211605,100],['copilot','embraer','Copiloto Embraer',.064521,90],['copilot','wide','Copiloto',.140262,100]]){
  choose(role,fleet);assert.match(legal().actName,/Pilotos/);assert.equal(act().functionLabel,label);assert.equal(act().salary.dayKm,km);assert.equal(legal().flightLimit28Days,hours);
  assert.equal(libs.isCabinChief(),false,'pilots have no chief gratification');
 }
 choose('ccm','wide');assert.match(legal().actName,/Comissários/);assert.equal(legal().flightLimit28Days,100);assert.equal(libs.isCabinChief(),true);
 choose('cms','a320');assert.equal(legal().flightLimit28Days,90);assert.equal(libs.isCabinChief(),false);

 // ACT 2.7 equipment pay: captains only, by aircraft, with both yearly adjustments, answered or printed in the roster.
 assert.equal(libs.captainEquipmentPayMinor('embraer','2025-12'),167270);
 choose('captain','wide');assert.equal(libs.actEquipmentPay('captain','2026-12'),7150.84);assert.equal(libs.personalFixedPay('2026-12','captain').additionsLabel,libs.EQUIPMENT_PAY_LABEL);
 assert.equal(libs.actEquipmentPay('copilot','2026-12'),null);assert.equal(libs.actEquipmentPay('captain','2028-01'),null);choose('captain','');assert.equal(libs.actEquipmentPay('captain','2026-12'),null);

 const source=fs.readFileSync('client/src/pages/Home.tsx','utf8'),ast=ts.createSourceFile('Home.tsx',source,99,true,ts.ScriptKind.TSX),fnNames=['perDiemConfig','calculatePerDiem','moneyBRL','moneyCurrency'];
 const fns=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&fnNames.includes(n.name?.text));assert.equal(fns.length,fnNames.length);
 const context=vm.createContext({...libs,readOptionalNumberSetting:()=>null,readNumberSetting:()=>0,loadAirportPerDiemOverrides:()=>({}),aimsFlightSourceCoveragePending:()=>[],isOperationalEvent:()=>true,financialEventCode:e=>e.day.type,eventStartDateTime:e=>new Date(e.start),eventEndDateTime:e=>new Date(e.end),dateChip:d=>d.toISOString().slice(0,10)});
 vm.runInContext(ts.transpileModule(fns.map(n=>n.getText(ast)).join('\n')+'\nglobalThis.calculate=calculatePerDiem;',{compilerOptions:{target:99}}).outputText,context);
 const br=iso=>iso.split('-').reverse().join('/'),duty=(id,date,report,debrief,legs)=>{const day={type:'FLT',date:br(date),dutyReport:report,dutyReportSource:'published',dutyDebrief:debrief,dutyDebriefSource:'published',legs:legs.map(([origin,destination,start,end])=>({origin,destination,departureTime:start.slice(11),arrivalTime:end.slice(11)}))};
  return legs.map(([origin,destination,start,end],legIndex)=>({id:id+legIndex,kind:'flight',origin,destination,start:start+':00-03:00',end:end+':00-03:00',day,canonical:{journeyId:id,legIndex,date:br(date),leg:{...day.legs[legIndex],...(legIndex?{}:{presentationTime:report})},startDateTime:start+':00-03:00',endDateTime:end+':00-03:00',publishedDay:day}}));};
 const stayDay={type:'PERNOITE',date:'09/12/2026',dutyReport:'05:00',dutyReportSource:'published',dutyDebrief:'06:00',dutyDebriefSource:'published'};
 const stay={id:'stay',kind:'stay',origin:'LIS',destination:'LIS',start:'2026-12-09T05:00:00-03:00',end:'2026-12-10T06:00:00-03:00',day:stayDay,canonical:{kind:'stay',date:'09/12/2026',startDateTime:'2026-12-09T05:00:00-03:00',endDateTime:'2026-12-10T06:00:00-03:00',publishedDay:stayDay}};
 // GRU-FOR at dinner time, FOR-LIS overnight, a day in Lisbon, LIS-GRU back.
 const trip=[...duty('OUT','2026-12-08','15:00','04:30',[['GRU','FOR','2026-12-08T16:00','2026-12-08T19:30'],['FOR','LIS','2026-12-08T20:40','2026-12-09T04:00']]),stay,...duty('BACK','2026-12-10','07:00','18:40',[['LIS','GRU','2026-12-10T08:30','2026-12-10T18:10']])];
 for(const [role,fleet,agreement] of [['captain','wide','pilot'],['copilot','a320','pilot'],['ccm','wide','cabin']]){
  choose(role,fleet);const result=context.calculate(trip,roster,new Date('2026-12-08T15:00:00Z')),meal=(iso,label)=>result.rows.find(r=>r.iso===iso&&r.label===label);
  assert.equal(meal('2026-12-08','Jantar').currency,'BRL',role+': dinner on the domestic leg is in reais');assert.equal(meal('2026-12-08','Jantar').value,114.79);
  for(const [iso,label] of [['2026-12-09','Ceia'],['2026-12-09','Almoço'],['2026-12-09','Jantar'],['2026-12-10','Almoço']]){assert.equal(meal(iso,label)?.currency,'EUR',role+' '+iso+' '+label+' '+JSON.stringify(result.unclassifiedItems));assert.equal(meal(iso,label).value,27);assert.equal(libs.allowanceRowMark(meal(iso,label)),'mínimo do ACT');}
  assert.deepEqual(Object.keys(result.totalsByCurrency).sort(),['BRL','EUR'],'two currencies, two totals');assert.equal(result.monthly,null,'no sum in reais without a quote');
  assert(result.rows.every(row=>row.rateVersion.includes(':'+agreement)),role+' uses its own agreement');
 }
 const setting=fs.readFileSync('client/src/components/preferences/CabinFunctionSetting.tsx','utf8');for(const text of ['Comandante','Copiloto','Embraer','Wide body','Veio da sua escala','Usar a escala'])assert(setting.includes(text));
 console.log('PASS crew function and aircraft: agreement, rates, limits, captain equipment pay, and mixed trip in BRL and EUR');
}finally{m.cleanup();Object.assign(globalThis,old);}
