import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({ stdin: { contents: `
export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster.ts';
export * from './client/src/lib/flightDeckDetailed.ts';
export {DEFAULT_HOME_LAYOUT, readHomeLayout, saveHomeLayout} from './client/src/lib/homeLayoutPreference.ts';`,
resolveDir:process.cwd(), loader:'ts' }, bundle:true, format:'esm', platform:'node', write:false });
const {
 buildCanonicalRosterEvents,detailedDayEvents,detailedDayKey,detailedIdentity,resolveDetailedEvent,
 detailedRest,associatedDetailedRest,detailedNationalHoliday,detailedSeasonalArt,detailedVacationRange,detailedNextAction,detailedClock,detailedPresentation,detailedFlightPlan,
 DEFAULT_HOME_LAYOUT,readHomeLayout,saveHomeLayout,
} = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));

const nextAt='08:10';
const flight=(dep,arr,origin,destination,presentationTime, flightNumber='LA1234')=>({departureTime:dep,arrivalTime:arr,origin,destination,flightNumber,workType:'OP',presentationTime});
const day=(n,legs,debrief=null)=>({date:String(n).padStart(2,'0')+'/12/2026',dayNumber:n,month:12,year:2026,type:'VOO',pairingCode:'PAIR',base:'BSB',legs,dutyReport:null,dutyDebrief:debrief,dutyDebriefSource:debrief?'published':'absent',hotel:null});
function events(debrief='18:50',nextPresentation=nextAt){
 const days=[day(3,[flight('15:40','18:20','BSB','REC','13:50')],debrief),day(4,[flight('09:00','11:40','REC','BSB',nextPresentation),flight('13:00','14:30','BSB','GRU',undefined,'LA4321')])];
 return buildCanonicalRosterEvents({days,month:12,year:2026,base:'BSB'}).map(c=>({...c,canonical:c}));
}
assert.equal(detailedDayKey(new Date('2026-12-04T01:20:00Z')),'2026-12-03','Brasília civil date is not UTC date');
const rows=events(), route=rows.filter(x=>x.flightNumber==='LA1234');
assert.equal(route.length,2);
assert.equal(resolveDetailedEvent(rows,detailedIdentity(route[1])).origin,'REC');
assert.equal(resolveDetailedEvent(rows,detailedIdentity(route[0])).origin,'BSB');
assert.equal(resolveDetailedEvent(rows.filter(x=>x!==route[0]),detailedIdentity(route[0])),null);
assert.equal(resolveDetailedEvent([...rows,route[0]],detailedIdentity(route[0])),null);
const changed={...route[0],canonical:{...route[0].canonical,startDateTime:'2026-12-03T19:00:00Z'}};
assert.equal(resolveDetailedEvent([changed],detailedIdentity(route[0])),null);
const proved=rows.find(x=>x.kind==='stay');
assert.ok(proved, 'long gap includes a canonical continuity stay');
const rest=associatedDetailedRest(proved,rows);
assert.equal(rest.minutes,800);
const secondStay={...proved,id:'another-stay',canonical:{...proved.canonical,id:'another-stay'}};
assert.equal(associatedDetailedRest(proved,[...rows,secondStay]),null,'second stay in the same gap suppresses association');
assert.equal(detailedClock(rest.start),'18h50');
assert.equal(detailedClock(rest.end),'08h10');
assert.ok(detailedDayEvents(rows,'2026-12-03').includes(proved));
assert.ok(detailedDayEvents(rows,'2026-12-04').includes(proved));
assert.equal(detailedDayEvents(rows,'2026-12-04').filter(x=>x.kind==='flight').length,2,'all published legs displayed');
for(const [a,b,missing] of [[null,nextAt,'start'],['18:50',null,'end']]){
 const cases=events(a,b), item=cases.find(x=>x.kind==='stay');
 const result=associatedDetailedRest(item,cases);
 assert.equal(result.minutes,null);assert.equal(result[missing],null);
 assert.ok(item.canonical.startDateTime && item.canonical.endDateTime,'layout fallback is not confirmation');
}
assert.equal(detailedNextAction(rows,'2026-12-03',new Date('2026-12-03T15:00:00Z')).label,'Apresentação');
assert.equal(detailedClock(detailedPresentation(route[0])),'13h50');
assert.equal(detailedFlightPlan(route[0]).minutes,160);
const late=buildCanonicalRosterEvents({days:[day(3,[flight('00:05','02:00','BSB','REC','23:18')])],month:12,year:2026,base:'BSB'}).map(c=>({...c,canonical:c}));
assert.equal(detailedDayEvents(late,'2026-12-03').length,1);
assert.equal(detailedClock(detailedPresentation(late[0])),'23h18');
assert.equal(detailedClock(detailedFlightPlan(late[0]).start),'00h05');

assert.equal(detailedNationalHoliday('2026-12-25'),'Natal');
assert.equal(detailedNationalHoliday('2026-12-31'),null);
assert.equal(detailedNationalHoliday('2027-01-01'),'Confraternização Universal');
assert.equal(detailedNationalHoliday('2026-12-24'),null);
assert.equal(detailedNationalHoliday('2026-11-20'),'Dia Nacional de Zumbi e da Consciência Negra');
assert.equal(detailedNationalHoliday('2023-11-20'),null);
assert.equal(detailedSeasonalArt('2026-12-24')?.image,'natal');
assert.equal(detailedSeasonalArt('2026-12-25')?.image,'natal');
assert.equal(detailedSeasonalArt('2026-12-31')?.image,'reveillon');
assert.equal(detailedSeasonalArt('2027-01-01')?.image,'reveillon');
assert.equal(detailedSeasonalArt('2026-11-20'),null);
const vacationDay=n=>({...day(n,[]),type:'DO',pairingCode:'VC'});
const holidayEvents = buildCanonicalRosterEvents({days:[vacationDay(20),vacationDay(21),vacationDay(23)],month:12,year:2026,base:'BSB'}).map(c=>({...c,canonical:c}));
const range=detailedVacationRange(holidayEvents.find(e=>e.canonical.date==='20/12/2026'),holidayEvents);
assert.equal(detailedDayKey(range.start),'2026-12-20');
assert.equal(detailedDayKey(range.end),'2026-12-21','do not extend vacation across unpublished dates');
assert.equal(detailedVacationRange(route[0],rows),null);
const memory=new Map(), storage={getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)};
assert.equal(DEFAULT_HOME_LAYOUT.mode,'roster-mixed');
assert.equal(saveHomeLayout(storage,'synthetic-A',{...DEFAULT_HOME_LAYOUT,mode:'roster-detailed'}),true);
assert.equal(readHomeLayout(storage,'synthetic-A').mode,'roster-detailed');
assert.equal(readHomeLayout(storage,'synthetic-B').mode,'roster-mixed');
assert.equal(readHomeLayout(storage,null).mode,'roster-mixed');
assert.equal(saveHomeLayout(storage,'synthetic-A',{...DEFAULT_HOME_LAYOUT,mode:'roster-detailed',seasonalArt:false}),true);
assert.equal(readHomeLayout(storage,'synthetic-A').seasonalArt,false);
assert.equal(readHomeLayout(storage,'synthetic-B').seasonalArt,undefined);
assert.equal(readHomeLayout(storage,null).seasonalArt,undefined);
console.log('PASS FlightDeck: ocorrência exata, reimportação, múltiplas etapas, virada em Brasília, repouso sem fallback, APZ provada, preferência por conta');
