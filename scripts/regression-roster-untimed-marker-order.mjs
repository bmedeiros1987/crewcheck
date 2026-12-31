import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {build} from 'esbuild';
const PreviousDate=Date,previousTZ=process.env.TZ;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'roster-untimed-'));
try{const out=path.join(dir,'fixture.cjs');await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {buildCanonicalRosterEvents,normalizeRosterDays} from './client/src/lib/canonicalRoster';import {rosterDisplayCompare} from './client/src/lib/rosterDisplayDate';import {HomeRosterPreview} from './client/src/components/v1391/HomeRosterPreview';import Full from './client/src/components/v1391/RosterLaunchView';import {AimsRosterTable} from './client/src/components/v1391/AimsRosterTable';import {addPublishedRestContinuations} from './client/src/lib/rosterPresentation';export const continuation=events=>addPublishedRestContinuations(events);export const aims=events=>renderToStaticMarkup(<AimsRosterTable events={events} showHistory={false}/>);export {normalizeRosterDays};export {rosterDayAllowanceSummary} from './client/src/lib/rosterDayAllowanceSummary';export function events(roster){return buildCanonicalRosterEvents(roster).map(c=>({...c,canonical:c,day:c.publishedDay}));}export const sort=events=>events.slice().sort(rosterDisplayCompare);export function markup(events,full,finance){return renderToStaticMarkup(full?<Full events={events} finance={finance} financeMonth="2032-10" setView={()=>{}}/>:<HomeRosterPreview events={events} onNavigate={()=>{}}/>);}`,resolveDir:process.cwd(),loader:'tsx'},outfile:out,bundle:true,platform:'node',format:'cjs',jsx:'automatic',alias:{'@':path.resolve('client/src')},loader:{'.css':'empty'},logLevel:'silent'});const m=createRequire(import.meta.url)(out);const RealDate=Date;
for(const zone of ['UTC','America/Sao_Paulo','America/Los_Angeles']){process.env.TZ=zone;const now=RealDate.parse('2032-10-15T12:00:00-03:00');globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
const day={date:'15/10/2032',year:2032,month:10,base:'BSB',legs:[]};const marker={...day,type:'DO',pairingCode:'DO',dutyReport:null,dutyDebrief:null};const flight={...day,type:'VOO',pairingCode:'SYNTHETIC',dutyReport:'11:00',dutyDebrief:'14:00',legs:[{flightNumber:'QA123',origin:'CGH',destination:'BSB',departureTime:'12:00',arrivalTime:'13:30',workType:'PS'}]};const roster={year:2032,month:10,base:'BSB',rank:'CC',airline:'SYNTHETIC',days:[marker,flight]};const before=JSON.stringify(roster);
for(const source of [roster,m.normalizeRosterDays(roster),JSON.parse(JSON.stringify(m.normalizeRosterDays(roster)))]){const events=m.events(source),ordered=m.sort(events);assert.equal(ordered.filter(e=>e.kind==='flight').length,1);assert.equal(ordered.filter(e=>e.kind==='rest').length,1);assert.equal(ordered[0].kind,'flight','UNTIMED: artificial midnight must not place a clockless day marker before a timed PS flight');assert.equal(ordered[0].origin,'CGH');assert.equal(ordered[0].destination,'BSB');assert.equal(ordered[0].leg.workType,'PS');
for(const full of [false,true]){const html=m.markup(events,full);assert.ok(html.indexOf('data-roster-mode="extra"')<html.indexOf('data-roster-mode="rest"'),'real daily/full composition retains both and lists timed flight first');if(full){assert.doesNotMatch(html,/Data publicada, horário a confirmar/,'dated day-off belongs to its civil day, not the unresolved-activity section');assert.match(html,/Data publicada; ordem no dia não confirmada/);}else assert.match(html,/ordem na lista não define sequência/);}}
for(const [code,clock,provenance] of [['OFF',null,'absent'],['DR',null,'absent'],['VC',null,'absent'],['FERIAS',null,'absent'],['OFF','19:45','published'],['DR','00:00','published']]){
 const input={...roster,days:[{...marker,type:code==='VC'||code==='FERIAS'?'DO':code,pairingCode:code,dutyReport:clock,dutyDebrief:clock?'23:15':null,dutyReportSource:provenance,dutyDebriefSource:provenance,rawText:'SYNTHETIC ONLY'},flight]};
 const snapshot=JSON.stringify(input);
 for(const published of [input,m.normalizeRosterDays(input),JSON.parse(JSON.stringify(m.normalizeRosterDays(input)))]){
  const events=m.events(published),html=m.markup(events,true);
  assert.equal(events.filter(e=>e.kind==='rest').length,1,'formal published rest/vacation retained');
  assert.doesNotMatch(html,/Programações sem instante confirmado/,'known civil rest belongs to its published day');
  assert.match(html,/data-roster-iso="2032-10-15"/);
  if(code==='VC'||code==='FERIAS')assert.match(html,/Férias/,'existing vacation label preserved');
  if(clock&&provenance==='published')assert.ok(html.includes(clock),'source-published clock remains visible');
  if(!clock)assert.match(html,/Data publicada; ordem no dia não confirmada/);
 }
 assert.equal(JSON.stringify(input),snapshot,'presentation never writes source');
}
// Repeated published civil dates must not reorder timed journeys or multiply totals.
const seed=m.events({...roster,days:[flight]}).find(e=>e.kind==='flight');
const makeTimed=(id,civil,instant)=>({...seed,id,date:new RealDate(instant),day:{...seed.day,date:civil},canonical:{...seed.canonical,id,date:civil,publishedDay:{...seed.canonical.publishedDay,date:civil},startDateTime:instant}});
const repeated=[makeTimed('recur-a','2032-10-14','2032-10-14T22:00:00-03:00'),makeTimed('recur-b','2032-10-15','2032-10-15T00:00:00-03:00'),makeTimed('recur-c','2032-10-14','2032-10-15T02:00:00-03:00')];
const civilRest=m.events({...roster,days:[{...marker,date:'14/10/2032'}]}).find(e=>e.kind==='rest');
assert(civilRest);civilRest.id='recur-rest';
const finance={perdiem:{rows:[{eventId:'recur-a',iso:'2032-10-14',label:'SYNTHETIC meal',value:37,currency:'BRL',convertedBRL:37}],unclassifiedItems:[],nativeSummary:{complete:true}},salary:{rows:[],configured:false}};
const signature=JSON.stringify({repeated,civilRest,finance});
for(const pending of [false,true]){
 const f=JSON.parse(JSON.stringify(finance));if(pending)f.perdiem.unclassifiedItems=[{iso:'2032-10-14',airport:'ZZZ'}];
 const baseline=m.markup(repeated,true,f),html=m.markup([...repeated,civilRest],true,f);
 assert(baseline.includes('Totais do dia, sem filtro de categoria'),'financial counterproof has actual visible subtotal groups');
 const summary=m.rosterDayAllowanceSummary('2032-10-14',f.perdiem.rows,f.perdiem.unclassifiedItems,true);
 assert.equal(summary.convertedTotalBRL,pending?null:37,'actual subtotal function preserves known amount vs pending');
 assert(!baseline.includes('37,00'),'SSR keeps financial amounts concealed');
 assert(html.indexOf('data-roster-event-id="recur-a"')<html.indexOf('data-roster-event-id="recur-b"')&&html.indexOf('data-roster-event-id="recur-b"')<html.indexOf('data-roster-event-id="recur-c"'),'timed journeys retain canonical order across recurring dates');
 assert.equal((html.match(/data-roster-event-id="recur-rest"/g)||[]).length,1,'civil rest is rendered exactly once');
 assert(html.indexOf('data-roster-event-id="recur-rest"')>html.lastIndexOf('data-roster-iso="2032-10-14"'),'civil rest attaches to the last existing group of its published date');
 assert.equal((html.match(/Totais do dia, sem filtro de categoria/g)||[]).length,(baseline.match(/Totais do dia, sem filtro de categoria/g)||[]).length,'no additional financial subtotal group');
 for(const value of ['37,00','Não calculável'])assert.equal((html.split(value).length-1),(baseline.split(value).length-1),'rest does not change known or pending subtotal presentation: '+value);
}
assert.equal(JSON.stringify({repeated,civilRest,finance}),signature,'grouping never writes financial/source inputs');
for(const [clock,source,firstKind] of [['00:00','published','rest'],['12:00','published','flight'],['13:00','published','flight'],['00:00','estimated','flight'],['00:00','unknown','flight']]){const cases=m.events({...roster,days:[{...marker,dutyReport:clock,dutyReportSource:source},flight]});assert.equal(m.sort(cases)[0].kind,firstKind,'known midnight/equal source order retained; estimated clock is not proof: '+clock+'/'+source);assert.deepEqual(m.sort(m.sort(cases)).map(e=>e.id),m.sort(cases).map(e=>e.id),'stable repeated presentation');}
for(const [date,month,origin,destination] of [['31/10/2032',10,'BSB','CGH'],['01/11/2032',11,'CGH','BSB']]){const scoped={...roster,month,days:[{...marker,date,month},{...flight,date,month,legs:[{...flight.legs[0],origin,destination}]}]};const events=m.events(scoped);assert.equal(m.sort(events)[0].kind,'flight');assert.equal(m.sort(events)[0].origin,origin);assert.equal(m.sort(events)[0].destination,destination);assert.deepEqual(m.events(JSON.parse(JSON.stringify(scoped))).map(e=>e.id),events.map(e=>e.id),'reimport preserves identities and month boundary');}
// A published next-day endpoint is visible in the real Escala component but
// does not mint another occurrence or persist another RosterDay.
const carryRoster={...roster,days:[{...marker,date:'14/10/2032',pairingCode:'DH',publishedRestWindow:{start:'11:48',end:'11:47(+1)'}}]};
const carryEvents=m.events(carryRoster),carryHTML=m.markup(carryEvents,true);
assert.match(carryHTML,/data-roster-iso="2032-10-15"/,'continuation visible on its civil date');
assert.match(carryHTML,/Continuação · Folga Final de Ano/);
assert.match(carryHTML,/11:47/);
assert.equal(carryEvents.length,1,'underlying canonical data still contains one rest');
const markerDay=m.continuation(carryEvents).find(e=>e.restContinuation);
assert(markerDay);
const aimsMarkerHTML=m.aims([markerDay]);
assert.match(aimsMarkerHTML,/>0 atividades</,'AIMS day view does not mint a new activity');
assert.match(aimsMarkerHTML,/Continuação · Folga Final de Ano/);
const markerFinance={perdiem:{rows:[{iso:'2032-10-15',label:'SYNTHETIC meal',value:37,currency:'BRL',convertedBRL:37}],unclassifiedItems:[],nativeSummary:{complete:true}},salary:{rows:[{id:markerDay.id,km:100,dayKm:100,nightKm:0,total:50}],configured:true}};
const markerFinanceHTML=m.markup(carryEvents,true,markerFinance);
assert.doesNotMatch(markerFinanceHTML,/Diárias desta programação|Ganho por KM/,'visual continuation cannot own a financial row');
assert.match(markerFinanceHTML,/Totais do dia, sem filtro de categoria/,'actual civil-day allowance remains visible as a day total');

const newDayHTML=m.markup(m.events({...carryRoster,days:[...carryRoster.days,flight]}),true);
assert.doesNotMatch(newDayHTML,/Continuação · Folga Final de Ano/,'next published program replaces a visual continuation');
assert.equal(JSON.stringify(roster),before);console.log('PASS raw/normalized/serialized real canonical -> daily/full presentation: clockless marker vs PS; source unchanged',zone);}
globalThis.Date=RealDate;
}finally{globalThis.Date=PreviousDate;if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ;fs.rmSync(dir,{recursive:true,force:true});}
