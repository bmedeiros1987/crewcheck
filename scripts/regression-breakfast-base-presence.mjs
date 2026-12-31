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
  const started=(e)=>({...e,flightNumber:'LA9900',day:{...e.day,pairingCode:'LA9900/051032/SYN-P'},canonical:{...e.canonical,legIndex:0,showPresentation:true,journeyBoundary:'primeira-etapa'}});
  const continued=(e)=>({...e,canonical:{...e.canonical,showPresentation:false,journeyBoundary:null}});
  const mealAndTransportRows=r=>JSON.parse(JSON.stringify(Array.from(r.rows).filter(x=>x.label!=='Café')));
  const scopedCheck=(name,events,expected,evidenceId)=>{
    roster=genericRoster;const before=run(events);
    roster=cabinRoster;const after=run(events);
    check(name,events,expected,evidenceId);
    assert.deepEqual(mealAndTransportRows(after),mealAndTransportRows(before),name+' preserves other meals and transportation');
    if(expected)assert.match(after.rows.find(x=>x.label==='Café').source,/início da chave de programação na base/);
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
    assert.equal(run([continued(flight('SYN-CONT','BSB','GRU','07:50','12:10','07:10'))]).unclassifiedItems.some(x=>x.reason?.includes('Café pendente')),false,'proved connection is not missing evidence');
    scopedCheck(zone+' outside base, no hotel flag needed',[started(flight('SYN-AWAY','JPA','BSB','06:40','07:55','05:50'))],false);
    scopedCheck(zone+' outside base and another airport',[started(flight('SYN-AWAY2','JPA','GRU','06:10','09:20','05:15'))],false);
    scopedCheck(zone+' original APZ, attributed to first leg despite later base return',[started(flight('SYN-FIRST','BSB','GRU','06:30','07:45','05:40')),continued(flight('SYN-BACK','GRU','BSB','08:30','11:30','05:40'))],true,'SYN-FIRST');
    const early=reserve('SYN-EARLYRES','BSB','ASB');
    const inWindow={...early,id:'SYN-RES',day:{...early.day,dutyReport:'05:10',pairingCode:'ASB/051032/SYN-P'},canonical:{...early.canonical,journeyId:'SYN-RES',startDateTime:instant('05:10'),showPresentation:true,journeyBoundary:'primeira-etapa'}};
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
  const raw=(report,legs,dayNumber=5,pairingCode=legs[0][0]+'/'+String(dayNumber).padStart(2,'0')+'1032/SYN-P')=>({date:String(dayNumber).padStart(2,'0')+'/10/2032',year:2032,month:10,dayNumber,type:'VOO',pairingCode,base:'BSB',clockBasis:'brasilia',dutyReport:report,dutyDebrief:'14:00',dutyReportSource:'published',dutyDebriefSource:'published',legs:legs.map(([flightNumber,origin,destination,departureTime,arrivalTime])=>({flightNumber,origin,destination,departureTime,arrivalTime,workType:'OP'})),rawText:'SYNTHETIC'});
  const fromCanonical=(...days)=>canonical.buildCanonicalRosterEvents({...cabinRoster,days}).filter(e=>e.kind==='flight').map(e=>({...e,day:e.publishedDay,canonical:e}));
  const returns=fromCanonical(raw('03:30',[['LA9901','SSA','BSB','04:20','07:10'],['LA9902','BSB','CNF','07:55','12:20']]));
  assert.equal(returns.length,2);assert.equal(returns[0].canonical.showPresentation,true);assert.equal(returns[1].canonical.showPresentation,false);assert.equal(returns[0].canonical.journeyId,returns[1].canonical.journeyId);
  scopedCheck('canonical producer: return/connection at base not a new APZ',returns,false);
  const starts=fromCanonical(raw('05:40',[['LA9903','BSB','CNF','06:30','07:45'],['LA9904','CNF','BSB','08:40','12:00']]));
  assert.equal(starts.length,2);assert.equal(starts[0].canonical.showPresentation,true);assert.equal(starts[1].canonical.journeyBoundary,null);
  scopedCheck('canonical producer: base APZ attaches to first flight only',starts,true,starts[0].id);
  // Prepared official Report producer must carry the SAME dated key from the
  // initial raw block into +1 day rows, unlike the AIMS fallback flight number.
  const serverSource=fs.readFileSync('server/rosterParser.mjs','utf8');
  if (serverSource.includes('function rebuildServerCrewRosterOffsetDays(')) {
    const syntheticReport=[
      'Roster Report 01-Oct-2032 to 31-Oct-2032 SYNTHETIC TEST | 00000000 | SYN BSB CCM DH : 00:00 | FH : 00:00',
      '05-Oct-2032 Tue LA9905/051032/ SYN-P 04:00 LA9905 OP BSB 04:45 CNF 06:00 00:00 00:00 320',
      'LA9907 OP CNF 08:40 BSB 12:00 12:30 00:00 320',
      '06:00(+1) LA9906 OP BSB 06:45(+1) GRU 12:00(+1) 12:30(+1) 00:00 320',
      'LEGEND',
    ].join('\n');
    const report=await import('data:text/javascript;base64,'+Buffer.from(serverSource+'\nexport {rebuildServerCrewRosterOffsetDays};').toString('base64'));
    const actual=report.rebuildServerCrewRosterOffsetDays([],syntheticReport,10,2032,'BSB').filter(day=>day.legs.length);
    assert.deepEqual(actual.map(day=>day.date),['05/10/2032','06/10/2032']);
    assert.equal(actual[0].pairingCode,'LA9905/051032/ SYN-P');assert.equal(actual[1].pairingCode,actual[0].pairingCode);
    assert.equal(actual[1].legs[0].flightNumber,'LA9906','new published duty retains prior pairing key from source');
  }
  const firstKey=raw('04:00',[['LA9905','BSB','CNF','04:45','06:00'],['LA9907','CNF','BSB','08:40','12:00']]);
  const sameKey=raw('06:00',[['LA9906','BSB','GRU','06:45','12:00']],6,firstKey.pairingCode);
  const same=fromCanonical(firstKey,sameKey);
  assert.equal(same.length,3);assert.notEqual(same[0].canonical.journeyId,same[2].canonical.journeyId);assert.equal(same[2].canonical.showPresentation,true);
  scopedCheck('two duties, same dated programming key: no second breakfast',same,false);
  assert.equal(run(same).unclassifiedItems.some(x=>x.reason?.includes('Café pendente')),false,'proved continuation is not an uncertainty');
  const sameDayLater={...firstKey,legs:[...firstKey.legs.slice(0,1),{...firstKey.legs[1],departureTime:'06:15',arrivalTime:'06:50'}, {flightNumber:'LA9908',origin:'BSB',destination:'GRU',departureTime:'07:45',arrivalTime:'12:00',presentationTime:'07:05',workType:'OP'}]};
  const later=fromCanonical(sameDayLater);assert.equal(later.length,3);assert.equal(later[2].canonical.showPresentation,true);assert.notEqual(later[0].canonical.journeyId,later[2].canonical.journeyId);
  scopedCheck('same dated key: later published APZ within the same day',later,false);assert.equal(run(later).unclassifiedItems.some(x=>x.reason?.includes('Café pendente')),false);
  const newKey={...sameKey,pairingCode:'LA9906/061032/SYN-P'};
  scopedCheck('distinct dated programming key starts at base 06:00',fromCanonical(firstKey,newKey),true);
  for(const code of ['LA9906','LA9906/061032/','LA9906/321032/SYN-P','LA9905/061032/SYN-P','LA9906/071032/SYN-P']) {
    const unknown=fromCanonical(firstKey,{...sameKey,pairingCode:code});
    scopedCheck('unproven program key: '+code,unknown,false);
    assert.ok(run(unknown).unclassifiedItems.some(x=>x.reason?.includes('Café pendente')&&x.pendingKind==='source_coverage'&&x.iso==='2032-10-06'),'uncertainty is visible, not zero');
    assert.equal(run(unknown).monthly,null,'incomplete breakfast does not imply exact total');
  }
  const legacyApz=fromCanonical({...newKey,dutyReportSource:'unknown'});
  scopedCheck('dated key with unproven APZ source is not positive',[...legacyApz],false);assert.ok(run(legacyApz).unclassifiedItems.some(x=>x.pendingKind==='source_coverage'),'incomplete APZ remains a source gap before key evaluation');
  const standalone=fromCanonical({...newKey,rawText:'<== SYNTHETIC'});
  scopedCheck('carry-in marker is not proof of a fresh key',standalone,false);
  assert.ok(run(standalone).unclassifiedItems.some(x=>x.reason?.includes('Café pendente')));
  const pendingReserve={...reserve('SYN-RES-UNKNOWN','BSB','ASB'),day:{type:'ASB',dutyReport:'06:10',dutyDebrief:'10:10',dutyReportSource:'published',dutyDebriefSource:'published'},canonical:{kind:'duty',journeyId:'SYN-RES-UNKNOWN',startDateTime:instant('06:10'),endDateTime:instant('10:10'),showPresentation:true,journeyBoundary:'primeira-etapa'}};
  scopedCheck('reserve without dated key remains explicitly pending',[pendingReserve],false);
  assert.ok(run([pendingReserve]).unclassifiedItems.some(x=>x.reason?.includes('Café pendente')));
  const returnOnly=started(flight('SYN-RETURN-OWNED','JPA','BSB','05:00','07:10','04:10'));
  const actKey=context.financialActStorageKey('synthetic-breakfast-owner');
  for (const actRecord of ['invalid-json',JSON.stringify({schema:1,ownerId:'synthetic-breakfast-owner',revision:1,events:[{revision:1,from:'2026-10-01',through:'2027-01-01',active:false,confirmed:true,source:'owner_financial_confirmation'}]})]) {
    storage.set(actKey,actRecord);roster=cabinRoster;
    check('owned rate does not resurrect arrival coffee with invalid/revoked ACT',[returnOnly],false);
    assert.ok(context.latamCabinBreakfastStartOnly({roster:cabinRoster,date:'2032-10-05',context:context.readFinancialActApplicability(),classify:context.resolvePerDiemRule}));
  }
  storage.delete(actKey);
  roster=genericRoster;
  fs.mkdirSync('artifacts/breakfast-base-presence',{recursive:true});fs.writeFileSync('artifacts/breakfast-base-presence/report.json',JSON.stringify({synthetic:true,evidence},null,2));
  console.log('PASS actual Home breakfast caller: legacy profiles unchanged; LATAM cabin dated key start-only criterion across 3 device timezones, reserve activation, inclusive boundaries, base connections and other meals/taxi unchanged');
} finally { modules.cleanup(); }
