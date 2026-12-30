import {installAllowanceDependencies} from './lib/shared-allowance-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const modules = loadClientModules({ files: ['client/src/lib/canonicalRoster.ts', 'client/src/lib/financialIntervalEvidence.ts', 'client/src/lib/compensationPolicy.ts', 'client/src/lib/financialJourneyGrouping.ts', 'client/src/lib/financialForecastPeriods.ts', 'client/src/lib/financialAmounts.ts'], prefix: 'synthetic-operational-clock-' });
try {
  const policy = modules.load('compensationPolicy');
  const home = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
  const ast = ts.createSourceFile('Home.tsx', home, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['eventStartDateTime', 'eventEndDateTime', 'calculatePerDiem'];
  const functions = ast.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text));
  assert.equal(functions.length, names.length);
  const context = vm.createContext({ ...(fs.existsSync('client/src/lib/financialIntervalEvidence.ts') ? modules.load('financialIntervalEvidence') : {}), ...policy, ...modules.load('financialJourneyGrouping'), ...modules.load('financialForecastPeriods'), ...modules.load('financialAmounts'),
    perDiemConfig: () => ({ rates: { domestic: { mainMeal: 100, currency: 'BRL', label: 'SYNTHETIC' }, other_international: { mainMeal: 20, currency: 'USD', label: 'SYNTHETIC' } }, domesticBreakfast: 25, domesticMainMealSource: 'synthetic', domesticBreakfastSource: 'synthetic', breakfastPercent: .25, exchangeRates: { BRL: 1 }, source: 'SYNTHETIC — not a tariff', act: { version: 'SYNTHETIC' } }),
    loadAirportPerDiemOverrides: () => ({}), resolvePerDiemRule: origin => ({ rateKey: origin === 'INT' ? 'other_international' : 'domestic', airport: origin, reason: 'synthetic fixture' }),
    isOperationalEvent: () => true, financialEventCode: e => e.day.type, readOptionalNumberSetting: () => null,
    dateChip: d => d.toISOString().slice(0, 10), moneyCurrency: (v, c) => `${c} ${v}`,
  });
  vm.runInContext(ts.transpileModule(functions.map(n => n.getText(ast)).join('\n') + '\nglobalThis.calculate=calculatePerDiem;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  installAllowanceDependencies(context,{stubConfig:true});
  const event = (id, start, end, report, kind = 'flight', origin = 'BSB') => ({ id, kind, origin, destination: 'BSB', presentation: report, day: { date: '05/10/2032', type: kind === 'flight' ? 'VOO' : 'ASB', dutyReport: report,dutyDebrief:end.slice(11,16),dutyReportSource:'published',dutyDebriefSource:'published' }, canonical: { kind, journeyId: id, startDateTime: start, endDateTime: end,leg:kind==='flight'?{departureTime:start.slice(11,16),arrivalTime:end.slice(11,16)}:undefined } });
  process.env.TZ = process.env.BREAKFAST_DEVICE_TZ || 'America/Sao_Paulo';
  let roster = { year: 2032, month: 10, base: 'BSB' };
  const instant = clock => `2032-10-05T${clock}:00-03:00`;
  const flight = (id, origin, destination, departure, arrival, report='04:05') => ({ ...event(id,instant(departure),instant(arrival),report), origin, destination, day:{type:'VOO',dutyReport:report,dutyReportSource:'published'}, canonical:{kind:'flight',journeyId:'SYN-DUTY',startDateTime:instant(departure),endDateTime:instant(arrival),leg:{departureTime:departure,arrivalTime:arrival}} });
  const run = events => context.calculate(events, roster, new Date('2032-10-06T12:00:00-03:00'));
  const evidence = [];
  const check = (name, events, expected, evidenceId) => {
    const r = run(events), coffee = Array.from(r.rows).filter(x=>x.label==='Café');
    assert.equal(coffee.length,expected?1:0,name);
    if(expected) { assert.equal(coffee[0].value,25); assert.match(coffee[0].source,/Critério operacional informado pelo usuário/); assert.match(coffee[0].source,/sem homologação ACT/); if(evidenceId)assert.equal(coffee[0].eventId,evidenceId); }
    evidence.push({name,coffee:coffee.map(x=>({eventId:x.eventId,iso:x.iso,value:x.value})),synthetic:true});
  };
  check('base presentation in breakfast window',[flight('SYN-APZ','BSB','JPA','08:20','10:35','07:25')],true);
  check('outside base presentation and late base arrival',[flight('SYN-LATE','JPA','BSB','05:00','10:10')],false);
  check('outside base all morning',[flight('SYN-OUTSIDE','JPA','GRU','05:00','07:00')],false);
  check('base departure before breakfast',[flight('SYN-EARLY','BSB','GRU','04:50','06:00','04:05')],false);
  for(const [clock,expected] of [['04:59',false],['05:00',true],['07:05',true],['07:12',true],['08:00',true],['08:01',false],['10:10',false]])check('base arrival '+clock,[flight('SYN-ARRIVAL','JPA','BSB','03:00',clock,'02:05')],expected);
  const intermediate = flight('SYN-INTERMEDIATE','JPA','BSB','05:00','07:20');
  const onward = flight('SYN-ONWARD','BSB','GRU','08:15','10:10');
  check('intermediate arrival at base',[intermediate,onward],true,'SYN-INTERMEDIATE');
  check('duplicate canonical flight identity',[intermediate,{...intermediate,id:'SYN-DUPLICATE'},onward],true,'SYN-INTERMEDIATE');
  const reserve = (id,origin,type) => ({...event(id,instant('04:10'),instant('10:10'),'04:10','duty',origin),day:{type,dutyReport:'04:10',dutyDebrief:'10:10',dutyReportSource:'published',dutyDebriefSource:'published'},origin,destination:origin});
  check('ASB physically at base',[reserve('SYN-ASB','BSB','ASB')],true);
  check('ASB outside base',[reserve('SYN-ASB-OTHER','JPA','ASB')],false);
  check('HSB is not physical base presence',[reserve('SYN-HSB','BSB','HSB')],false);
  check('ASB and flight breakfast dedup',[reserve('SYN-ASB','BSB','ASB'),flight('SYN-FLIGHT','BSB','GRU','06:30','08:30','05:35')],true);
  const hotel = flight('SYN-HOTEL','JPA','BSB','05:00','07:05');hotel.day.breakfastIncluded=true;check('hotel breakfast not paid twice',[hotel],false);
  // Exercise the actual production scope, not a test stub of the decision.
  // Existing unscoped scenarios above preserve the old criterion for other profiles.
  const storage = new Map([['crewcheck_auth_user',JSON.stringify({id:'synthetic-breakfast-owner',role:'user'})],['crewcheck_auth_token','synthetic-breakfast-token']]);
  globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
  globalThis.window=new EventTarget();
  const cabinRoster={...roster,airline:'LATAM',rank:'CC',days:[]};
  const genericRoster=roster;
  const started=(e)=>({...e,canonical:{...e.canonical,showPresentation:true,journeyBoundary:'primeira-etapa'}});
  const continued=(e)=>({...e,canonical:{...e.canonical,showPresentation:false,journeyBoundary:null}});
  const mealAndTransportRows=r=>JSON.parse(JSON.stringify(Array.from(r.rows).filter(x=>x.label!=='Café')));
  const scopedCheck=(name,events,expected,evidenceId)=>{
    roster=genericRoster;const before=run(events);
    roster=cabinRoster;const after=run(events);
    check(name,events,expected,evidenceId);
    assert.deepEqual(mealAndTransportRows(after),mealAndTransportRows(before),name+' preserves other meals and transportation');
    if(expected)assert.match(after.rows.find(x=>x.label==='Café').source,/início da programação na base/);
  };
  assert.equal(context.latamCabinBreakfastStartOnly({roster:cabinRoster,date:'2032-10-05',context:context.readFinancialActApplicability(),classify:context.resolvePerDiemRule}),true,'real LATAM cabin default adopts the criterion');
  for(const zone of ['America/Sao_Paulo','UTC','Asia/Tokyo']) {
    process.env.TZ=zone;
    for(const [report,departure,expected] of [['04:59','05:10',false],['05:00','06:10',true],['07:55','08:40',true],['08:00','08:40',true],['08:01','08:40',false]]) {
      scopedCheck(zone+' base APZ '+report,[started(flight('SYN-BASE','BSB','GRU',departure,'12:30',report))],expected,'SYN-BASE');
    }
    scopedCheck(zone+' base arrival within window',[started(flight('SYN-RET','JPA','BSB','04:20','07:10','03:30'))],false);
    scopedCheck(zone+' base connection, no second APZ',[started(flight('SYN-RET','JPA','BSB','04:20','07:10','03:30')),continued(flight('SYN-CONN','BSB','GRU','07:50','12:10','03:30'))],false);
    scopedCheck(zone+' isolated continuation, not a programming start',[continued(flight('SYN-CONT','BSB','GRU','07:50','12:10','07:10'))],false);
    scopedCheck(zone+' outside base, no hotel flag needed',[started(flight('SYN-AWAY','JPA','BSB','06:40','07:55','05:50'))],false);
    scopedCheck(zone+' outside base and another airport',[started(flight('SYN-AWAY2','JPA','GRU','06:10','09:20','05:15'))],false);
    scopedCheck(zone+' original APZ, attributed to first leg despite later base return',[started(flight('SYN-FIRST','BSB','GRU','06:30','07:45','05:40')),continued(flight('SYN-BACK','GRU','BSB','08:30','11:30','05:40'))],true,'SYN-FIRST');
    const early=reserve('SYN-EARLYRES','BSB','ASB');
    const inWindow={...early,id:'SYN-RES',day:{...early.day,dutyReport:'05:10'},canonical:{...early.canonical,journeyId:'SYN-RES',startDateTime:instant('05:10')}};
    scopedCheck(zone+' reserve starts before window',[early],false);
    scopedCheck(zone+' airport reserve starts at base in window',[inWindow],true,'SYN-RES');
    const activation=started(flight('SYN-ACTIVATE','BSB','GRU','06:30','08:30','05:35'));
    scopedCheck(zone+' reserve activation is not another key',[early,activation],false);
    scopedCheck(zone+' reserve and activation deduplicate',[inWindow,activation],true,'SYN-RES');
    scopedCheck(zone+' explicit provided breakfast still not double counted',[{...started(flight('SYN-FREE','BSB','GRU','06:10','10:00','05:10')),breakfastIncluded:true}],false);
    const negative=started(flight('SYN-LEGACY','JPA','BSB','05:05','07:10','04:10'));
    roster={...cabinRoster,airline:'G3'};check(zone+' other airline retains legacy base arrival',[negative],true);
    storage.set('crewcheck_profile_rank','Copiloto');roster=cabinRoster;check(zone+' pilot retains legacy base arrival',[negative],true);storage.delete('crewcheck_profile_rank');
    assert.equal(storage.size,2,'tests do not write an ACT declaration or financial setting');
  }

  // Canonical producer proves journey identity rather than the first leg merely
  // carrying a manually manufactured flag. Source clocks and APZ are literal.
  const canonical=modules.load('canonicalRoster');
  const raw=(report,legs)=>({date:'05/10/2032',year:2032,month:10,dayNumber:5,type:'VOO',pairingCode:'SYN-PAIR',base:'BSB',clockBasis:'brasilia',dutyReport:report,dutyDebrief:'14:00',dutyReportSource:'published',dutyDebriefSource:'published',legs:legs.map(([flightNumber,origin,destination,departureTime,arrivalTime])=>({flightNumber,origin,destination,departureTime,arrivalTime,workType:'OP'})),rawText:'SYNTHETIC'});
  const fromCanonical=day=>canonical.buildCanonicalRosterEvents({...cabinRoster,days:[day]}).filter(e=>e.kind==='flight').map(e=>({...e,day:e.publishedDay,canonical:e}));
  const returns=fromCanonical(raw('03:30',[['LA9901','SSA','BSB','04:20','07:10'],['LA9902','BSB','CNF','07:55','12:20']]));
  assert.equal(returns.length,2);assert.equal(returns[0].canonical.showPresentation,true);assert.equal(returns[1].canonical.showPresentation,false);assert.equal(returns[0].canonical.journeyId,returns[1].canonical.journeyId);
  scopedCheck('canonical producer: return/connection at base not a new APZ',returns,false);
  const starts=fromCanonical(raw('05:40',[['LA9903','BSB','CNF','06:30','07:45'],['LA9904','CNF','BSB','08:40','12:00']]));
  assert.equal(starts.length,2);assert.equal(starts[0].canonical.showPresentation,true);assert.equal(starts[1].canonical.journeyBoundary,null);
  scopedCheck('canonical producer: base APZ attaches to first flight only',starts,true,starts[0].id);
  roster=genericRoster;
  fs.mkdirSync('artifacts/breakfast-base-presence',{recursive:true});fs.writeFileSync('artifacts/breakfast-base-presence/report.json',JSON.stringify({synthetic:true,evidence},null,2));
  console.log('PASS actual Home breakfast caller: legacy profiles unchanged; LATAM cabin start-only criterion across 3 device timezones, reserve activation, inclusive boundaries, base connections and other meals/taxi unchanged');
} finally { modules.cleanup(); }
