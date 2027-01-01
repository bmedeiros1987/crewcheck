import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
const localRequire=createRequire(import.meta.url);
import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {loadClientModules} from './lib/ts-module-harness.mjs';
const old={localStorage:globalThis.localStorage,window:globalThis.window};const data=new Map();
globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))};globalThis.window=new EventTarget();
const names=['financialActApplicability','sharedAllowanceResolution','latamAllowanceCatalog','financialStatementLearning','financialAmounts','financialJourneyGrouping','financialIntervalEvidence','compensationPolicy','financialForecastPeriods','financialHistoryPeriods','financialRules','financialSettingStore'];
const m=loadClientModules({files:names.map(n=>'client/src/lib/'+n+'.ts')});
try{
 const libs=Object.assign({},...names.map(n=>m.load(n))),j=m.load('financialActApplicability'),learning=m.load('financialStatementLearning');
 const source=fs.readFileSync('client/src/pages/Home.tsx','utf8'),ast=ts.createSourceFile('Home.tsx',source,99,true,ts.ScriptKind.TSX);
 const fnNames=['perDiemConfig','calculatePerDiem','scopedFinancialForecast','moneyBRL','moneyCurrency'];
 const fns=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&fnNames.includes(n.name?.text));assert.equal(fns.length,fnNames.length);
 const manual={},overrides={};const context=vm.createContext({...libs,readOptionalNumberSetting:k=>manual[k]??null,readNumberSetting:()=>0,loadAirportPerDiemOverrides:()=>overrides,
 isOperationalEvent:()=>true,financialEventCode:e=>e.day.type,eventStartDateTime:e=>new Date(e.start),eventEndDateTime:e=>new Date(e.end),dateChip:d=>d.toISOString().slice(0,10)});
 vm.runInContext(ts.transpileModule(fns.map(n=>n.getText(ast)).join('\n')+'\nglobalThis.subject={perDiemConfig,calculatePerDiem,scopedFinancialForecast};',{compilerOptions:{target:99}}).outputText,context);
 const {perDiemConfig:config,calculatePerDiem:calculate,scopedFinancialForecast:scoped}=context.subject;
 const paymentModule={exports:{}};vm.runInNewContext(buildSync({entryPoints:['client/src/lib/nextFinancialPayment.ts'],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text,{module:paymentModule,exports:paymentModule.exports,require:localRequire});
 let captureExpression;function visitCapture(n){if(ts.isJsxSelfClosingElement(n)&&n.tagName.getText(ast)==='CanonicalForecastCapture')captureExpression=n.attributes.properties.find(a=>a.name?.getText(ast)==='complete').initializer.expression.getText(ast);ts.forEachChild(n,visitCapture);}visitCapture(ast);assert(captureExpression);

 const login=id=>{data.set('crewcheck_auth_user',JSON.stringify({id,role:'user'}));data.set('crewcheck_auth_token','synthetic-token-'+id);window.dispatchEvent(new Event('crewcheck:auth-changed'));};
 const confirm=(id,role,from='2026-01-01')=>{const next=j.planFinancialActChange({schema:1,ownerId:id,revision:0,events:[]},0,{from,through:'2027-11-30',active:true,employer:'TAM_LINHAS_AEREAS_SA',role,coverage:'clause_1_2_included'});data.set(j.financialActStorageKey(id),JSON.stringify(next));};
 const event=(date,origin='GRU',start='11:00',end='11:15')=>({id:'synthetic-'+date+'-'+origin,kind:'duty',origin,destination:origin,start:date+'T'+start+':00-03:00',end:date+'T'+end+':00-03:00',day:{type:'ASB',pairingCode:'ASB/'+date.slice(8,10)+date.slice(5,7)+date.slice(2,4)+'/SYN-P',dutyReport:start,dutyDebrief:end,dutyReportSource:'published',dutyDebriefSource:'published'},canonical:{kind:'duty',showPresentation:true,journeyBoundary:'primeira-etapa'}});
 const run=(date,airport='GRU',start='11:00',end='11:15')=>calculate([event(date,airport,start,end)],{year:+date.slice(0,4),month:+date.slice(5,7),days:[],base:'GRU',airline:'LATAM',rank:'CCM'},new Date(date+'T15:00:00Z'));
 login('synthetic-shared');let result=run('2026-01-05');assert.equal(result.rows.length,1);assert.equal(result.monthly,109.44);assert.equal(result.rows[0].rateSource,'system_default:admin_enterprise_reference');assert.match(result.rows[0].source,/vínculo individual não confirmado/);assert.equal(data.has(j.financialActStorageKey('synthetic-shared')),false);
 // A configured forecast is not a declaration inferred from carrier/rank.
 // Unknown roles still cannot adopt that cabin product preset.
 assert(Number.isNaN(config({days:[],airline:'LATAM',rank:''},'2026-01-05').rates.domestic.mainMeal));
 const unknownRole=calculate([event('2026-01-05')],{year:2026,month:1,days:[],base:'GRU',airline:'LATAM',rank:''});assert.equal(unknownRole.rows.length,0);assert.equal(unknownRole.monthly,null);assert.equal(unknownRole.nativeSummary.complete,false);assert.match(unknownRole.unclassifiedItems[0].reason,/Empresa e ACT não confirmados/);
 for(const role of ['cabin','pilot']){
  confirm('synthetic-shared',role,'2025-12-01');
  result=run('2026-01-05');assert.equal(result.rows[0].value,109.44);assert.match(result.rows[0].rateVersion,new RegExp(':'+role+'$'));assert.equal(result.monthly,109.44);assert.equal(result.rows[0].rateSource,'admin_enterprise_reference');
  const beforeBreakfast=run('2026-01-05','GRU','04:10','12:00');assert.equal(beforeBreakfast.rows.some(r=>r.label==='Café'),role==='pilot','LATAM cabin reserve starts before breakfast; pilot keeps previous rule');
  result=run('2026-01-05','GRU','05:10','12:00');assert.equal(result.rows.find(r=>r.label==='Café').value,27.36);assert.equal(result.rows.find(r=>r.label==='Táxi').value,27.36);assert.match(result.rows.find(r=>r.label==='Táxi').source,/não consta.*ACT/);
  const december=run('2025-12-31');assert.equal(december.rows.length,0);assert.equal(december.referenceRows[0].value,109.43);assert.equal(december.monthly,null);assert.equal(december.nativeSummary.complete,false);
  const future=run('2026-12-01');assert.equal(future.rows.length,1);assert.equal(future.rows[0].value,114.79);assert.equal(future.monthly,114.79);
  const {allowanceRowMark}=m.load('latamAllowanceCatalog');assert.equal(allowanceRowMark(future.rows[0]),'','R$ 114,79 was seen in the 2026-12-23 statement');assert.equal(result.rows.some(allowanceRowMark),false);
  const dawn=run('2026-12-01','GRU','05:10','12:00').rows;assert.equal(allowanceRowMark(dawn.find(r=>r.label==='Café')),'estimativa');const taxi=dawn.find(r=>r.label==='Táxi');assert.equal(taxi.value,27.36,'taxi does not follow the breakfast value');assert.equal(allowanceRowMark(taxi),'reajuste não confirmado');
  const expired=run('2027-12-01');assert.equal(expired.rows.length,0);assert.equal(expired.monthly,null);
  const jan=run('2026-01-05','JFK'),dec=run('2026-12-05','JFK');assert.equal(jan.rows[0].value,28.7);assert.equal(dec.rows[0].value,31.7);assert.equal(jan.rows[0].currency,'USD');assert.equal(allowanceRowMark(jan.rows[0]),'mínimo do ACT');assert.equal(jan.referenceRows.length,0);assert.equal(jan.monthly,null,'no BRL total without a quote');assert.deepEqual({...jan.nativeSummary.totalsByCurrency},{USD:28.7});
  assert.equal(run('2026-01-05','CDG').rows[0].value,25);assert.equal(run('2026-12-05','CDG').rows[0].value,27);
  for(const airport of ['MEX','LHR']){const r=run('2026-01-05',airport);assert.equal(r.rows.length,0);assert.equal(r.referenceRows.length,0);assert.equal(r.referenceInspections.length,1);assert.equal(r.monthly,null);}
  for(const airport of ['ZZZ','EDI']){const r=run('2026-01-05',airport);assert.equal(r.rows.length,0);assert.equal(r.referenceRows.length,0);assert.equal(r.monthly,null,'unknown / UK outside England cannot become other international');}
  for(const airport of ['ZZZ','EDI','GLA','CWL','BFS']) for(const reverse of [false,true]) {
   const item=event('2026-01-05',reverse?airport:'GRU');item.destination=reverse?'GRU':airport;
   const r=calculate([item],{year:2026,month:1,days:[],base:'GRU'},new Date('2026-01-05T15:00:00Z'));
   assert.equal(r.rows.length,0,`${item.origin}->${item.destination}: no hidden domestic fallback`);assert.equal(r.referenceRows.length,0);assert.equal(r.monthly,null);
   for(const category of ['other_international','england','domestic']){overrides[airport]=category;const blocked=calculate([item],{year:2026,month:1,days:[],base:'GRU'});assert.equal(blocked.rows.length,0);assert.equal(blocked.referenceRows.length,0);delete overrides[airport];}
  }
  const early=event('2026-01-05','GRU','04:10','12:00');early.destination='ZZZ';
  const baseProven=calculate([early],{year:2026,month:1,days:[],base:'GRU'});
  assert.equal(baseProven.rows.find(r=>r.label==='Café').value,27.36,'independent base breakfast survives unrelated unknown destination');assert.equal(baseProven.rows.find(r=>r.label==='Táxi').value,27.36);assert.equal(baseProven.rows.some(r=>r.label==='Almoço'),false);assert.equal(baseProven.monthly,null);
  const mixedReference=calculate([event('2026-01-04','GRU'),event('2026-01-05','JFK')],{year:2026,month:1,days:[],base:'GRU'},new Date('2026-01-05T15:00:00Z'));
  assert.equal(vm.runInNewContext(captureExpression,{forecast:mixedReference}),true,'BRL and USD meals of the same week are both forecast');
  const payment=paymentModule.exports.nextAllowancePayment(mixedReference.rows,mixedReference.unclassifiedItems,['2025-12','2026-01'],new Date('2026-01-05T15:00:00Z'),['2025-12-31','2026-01-01','2026-01-02','2026-01-03','2026-01-04','2026-01-05','2026-01-06']);
  assert.deepEqual({...payment.calculationTotals},{BRL:109.44,USD:28.7},'one total per currency, never added together');assert(payment.currencyTiming.USD);
  const range={valid:true,start:'2026-01-01',end:'2026-12-31'};
  const all=scoped([{perdiem:jan},{perdiem:dec}],range,[]);assert.deepEqual({...all.nativeSummary.knownTotalsByCurrency},{USD:60.4});assert.equal(all.rows.length,2);assert.equal(all.monthly,null);assert.equal(all.nativeSummary.complete,false);
  const emptyFirst=calculate([],{year:2026,month:1,days:[],base:'GRU'});const noLeak=scoped([{perdiem:emptyFirst},{perdiem:jan},{perdiem:dec}],range,[]);assert.equal(noLeak.rows.length,2);assert.deepEqual({...noLeak.nativeSummary.knownTotalsByCurrency},{USD:60.4});
  const week=scoped([{perdiem:jan},{perdiem:dec}],{valid:true,start:'2026-12-01',end:'2026-12-07'},[]);assert.equal(week.rows.length,1);assert.deepEqual({...week.nativeSummary.knownTotalsByCurrency},{USD:31.7});assert.equal(week.unclassifiedItems.length,0);assert.equal(week.monthly,null);
  const empty=scoped([{perdiem:jan},{perdiem:dec}],{valid:true,start:'2026-02-01',end:'2026-02-07'},[]);assert.equal(empty.rows.length,0);assert.deepEqual({...empty.nativeSummary.knownTotalsByCurrency},{});
 }
 // Native foreign account manual is independent; no domestic learned amount transfers to USD.
 manual.crewcheck_perdiem_rate_north_america=44;result=run('2026-01-05','JFK');assert.equal(result.rows[0].value,44);assert.equal(result.referenceRows.length,0);assert.equal(result.rows[0].currency,'USD');assert.match(result.rows[0].source,/Calibração manual desta conta/);assert.doesNotMatch(result.rows[0].source,/Destino internacional reconhecido na tabela do ACT/);assert.equal(result.nativeSummary.complete,true);assert.equal(result.monthly,null,'missing FX remains missing');delete manual.crewcheck_perdiem_rate_north_america;
 manual.crewcheck_perdiem_rate_domestic=0;login('synthetic-unconfirmed');assert.equal(run('2026-01-05').rows[0].value,0);delete manual.crewcheck_perdiem_rate_domestic;
 const rate={key:'per_diem.lunch',label:'Synthetic bounded meal',unit:'meal',value:180,currency:'BRL',effectiveFrom:'2026-01-04',effectiveTo:'2026-01-06',sourceDocument:'synthetic-only',sourceFingerprint:'synthetic-bounded',confidence:'high',confirmed:true,valueOrigin:'printed'};
 assert.equal(learning.saveConfirmedFinancialRates(learning.mergeConfirmedRates([], [rate])),true);assert.equal(run('2026-01-05').rows[0].value,180);const afterPersonal=run('2026-01-07');assert.equal(afterPersonal.rows[0].value,109.44);assert.equal(afterPersonal.rows[0].rateSource,'system_default:admin_enterprise_reference','expired personal180 is not carried forward; current configured reference is separately identified');assert.equal(calculate([event('2026-01-07')],{year:2026,month:1,days:[],base:'GRU',airline:'LATAM',rank:''}).rows.length,0);assert.equal(run('2026-01-05','JFK').rows[0].value,28.7);
 console.log('PASS actual Home config/calculate/range with real catalog+journal+resolver: unknown employer, both profiles, owned/manual precedence, dated floors, unresolved scope, per-row provenance and native-only multi-month/week reference aggregation; TZ='+process.env.TZ);
}finally{m.cleanup();globalThis.localStorage=old.localStorage;globalThis.window=old.window;}
