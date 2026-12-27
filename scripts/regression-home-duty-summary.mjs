import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {build} from 'esbuild';import {createRequire} from 'node:module';
// Synthetic journeys only. The home block must repeat the Regulamentação engine, never a second table.
const dir=fs.mkdtempSync(path.join(process.cwd(),'.home-duty-'));
try{
 const out=path.join(dir,'fixture.cjs');
 await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {HomeRosterPreview} from './client/src/components/v1391/HomeRosterPreview';export {delayMinutes,readDutyChoices,saveDutyChoice} from './client/src/lib/dutyChoices';export {nightLimitReason,rosterDutySummary,flightScope,defaultsToSimpleCrew} from './client/src/lib/rosterDutySummary';export {marginNotice} from './client/src/lib/useDutyMarginPulse';export {rosterClockLabels} from './client/src/lib/rosterPresentation';export {regulationAutomaticContext,regulationAutomaticAssessment} from './client/src/lib/regulationAutomaticScenario';export {regulationProgramDay} from './shared/regulationScenarioPrefill.mjs';export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster';export const render=events=>renderToStaticMarkup(React.createElement(HomeRosterPreview,{events,onNavigate(){}}));`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',outfile:out,external:['react','react-dom','react-dom/server'],loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'next',setup(b){b.onResolve({filter:/NextFlightGateCard$/},()=>({path:'next',namespace:'f'}));b.onLoad({filter:/.*/,namespace:'f'},()=>({contents:'export const NextFlightGateCard=()=>null;'}));}}],logLevel:'silent'});
 const m=createRequire(import.meta.url)(out);
 const RealDate=Date,now=RealDate.parse('2026-10-21T12:00:00Z');globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
 const leg={flightNumber:'QA1234',origin:'BSB',destination:'GRU',departureTime:'07:00',arrivalTime:'09:00',workType:'OP',aircraftType:'A320',presentationTime:'06:00'};
 const day={date:'21/10/2026',year:2026,month:10,type:'VOO',base:'BSB',dutyReport:'06:00',dutyReportSource:'published',dutyDebrief:'16:15',dutyDebriefSource:'published',legs:[leg]};
 const ui=raw=>m.buildCanonicalRosterEvents({days:[raw],year:2026,month:10,base:'BSB'}).filter(e=>e.kind==='flight').map(c=>({id:c.id,kind:c.kind,flightNumber:c.flightNumber,origin:c.origin,destination:c.destination,presentation:c.presentation,departure:c.departure,arrival:c.arrival,leg:c.leg,canonical:c,day:c.publishedDay}));
 const text=html=>html.replace(/<[^>]+>/g,'|').replace(/\|+/g,'|');
 for(const zone of ['UTC','America/Sao_Paulo','Asia/Tokyo']){
  process.env.TZ=zone;
  const events=ui(day),before=JSON.stringify(events),s=m.rosterDutySummary(events,events[0]);
  assert.deepEqual([s.presentation,s.dutyEnd,s.dutyEndPublished,s.limitEnd,s.marginMinutes,s.toConfirm],['2026-10-21T06:00','2026-10-21T16:15',true,'2026-10-21T17:00',45,[]]);
  const context=m.regulationAutomaticContext(m.regulationProgramDay(events,events[0]),events[0].canonical),engine=m.regulationAutomaticAssessment(context,context.form);
  assert.equal(s.marginMinutes,engine.marginMinutes,'same number as Regulamentação');
  const html=text(m.render(events));
  assert.match(html,/Apresentação\|06:00\|Fim previsto da jornada\|16:15\|Publicado na escala/);
  assert.match(html,/Limite de regulamentação \(calculado\)\|Corte dos motores até\|16:30\|Margem provisória de 45 min\|Lastro baixo\|Confirmar\|Horário de Brasília \(UTC−3\)\|Limite da jornada: 17:00/);assert.match(html,/Voo doméstico · pós-voo de 30 min/);assert.match(html,/Referência, não autorização/);
  assert.match(html,/Decolagem\|07:00\|Pouso previsto\|09:00/);assert.doesNotMatch(html,/\|(?:Início|Fim)\|/);
  assert.equal(JSON.stringify(events),before,'source unchanged');
  // Release absent: an estimate, and labelled as one.
  const est=ui({...day,dutyDebrief:null,dutyDebriefSource:'absent'});assert.match(text(m.render(est)),/Fim previsto da jornada\|09:30\|Estimado: pouso \+ 30 min/);
  // Origin/destination select the 45 min international reference; Mercosul has no rule of its own.
  for(const [destination,label] of [['EZE','Voo internacional · América do Sul e Caribe'],['MIA','Voo internacional']]){
   const abroad=text(m.render(ui({...day,dutyDebrief:null,dutyDebriefSource:'absent',legs:[{...leg,destination}]})));
   assert.ok(abroad.includes(`|${label} · pós-voo de 45 min|`),abroad);assert.match(abroad,/09:45\|Estimado: pouso \+ 45 min/);if(destination==='EZE')assert.match(abroad,/Corte dos motores até\|16:15[\s\S]*Limite da jornada: 17:00/);else assert.match(abroad,/Margem a confirmar\|Confirmar\|Horário de Brasília[^|]*\|(?:; confira o horário local\|)?Falta: aclimatação/);
  }
  assert.equal(m.flightScope(['BSB','EZE','MIA']),'international');assert.equal(m.flightScope(['BSB','ZZZ']),null);
  assert.match(text(m.render(ui({...day,legs:[{...leg,destination:'ZZZ'}]}))),/Tipo de voo não identificado/);
  // Two legs of one journey: a single block, before the first leg.
  const two=ui({...day,legs:[leg,{...leg,flightNumber:'QA1235',origin:'GRU',destination:'BSB',departureTime:'10:00',arrivalTime:'12:00',presentationTime:undefined}]}),twoHtml=text(m.render(two));
  assert.equal(two.length,2);assert.equal(twoHtml.match(/Limite de regulamentação/g).length,1);assert.ok(twoHtml.indexOf('Apresentação')<twoHtml.indexOf('QA1234'));
  // Over the reference stays visible; unknown data never becomes a number.
  assert.match(text(m.render(ui({...day,dutyDebrief:'17:10'}))),/Passa 10 min do limite \(provisório\)\|Acima do limite/);assert.match(text(m.render(ui({...day,dutyDebrief:'16:00'}))),/Margem provisória de 1h00\|Lastro confortável/);
  const ps=ui({...day,legs:[{...leg,workType:'PS'}]});assert.equal(m.rosterDutySummary(ps,ps[0]).marginMinutes,null);assert.match(text(m.render(ps)),/Margem a confirmar\|Confirmar\|Horário de Brasília[^|]*\|(?:; confira o horário local\|)?Falta: composição da tripulação/);
  const wide=ui({...day,legs:[{...leg,aircraftType:'B789'}]});const wideHtml=text(m.render(wide));assert.match(wideHtml,/Margem a confirmar\|Confirmar\|Horário de Brasília[^|]*\|(?:; confira o horário local\|)?Falta: composição da tripulação/);assert.doesNotMatch(wideHtml,/Margem de|Lastro|Limite da jornada: |Corte dos motores/,'no number without proven premises');
  assert.match(text(m.render(ui({...day,legs:[{...leg,aircraftType:''}]}))),/Margem a confirmar/);
  assert.match(text(m.render(ui({...day,dutyReport:null,dutyReportSource:'absent',legs:[{...leg,presentationTime:undefined}]}))),/Falta: apresentação publicada/);
  const ask=(list,choice)=>m.rosterDutySummary(list,list[0],null,{[m.rosterDutySummary(list,list[0]).choiceKey]:choice});
  // Reported case: an imported report with unrecorded origin, two legs crossing midnight. Same number, labelled provisional.
  const night=(source,report='17:10')=>ui({...day,date:'26/10/2026',dutyReport:report,dutyReportSource:source,dutyDebrief:null,dutyDebriefSource:'absent',legs:[{...leg,origin:'JPA',destination:'GRU',departureTime:'17:45',arrivalTime:'21:10',presentationTime:undefined},{...leg,flightNumber:'QA1235',origin:'GRU',destination:'BPS',departureTime:'23:45',arrivalTime:'01:40',isNextDay:true,presentationTime:undefined}]});
  const known=night('published'),expected=m.rosterDutySummary(known,known[0]);assert.equal(expected.presentationUnverified,false);assert.notEqual(expected.marginMinutes,null);
  for(const source of ['unknown','estimated','absent',undefined]){
   const list=night(source),s=m.rosterDutySummary(list,list[0]);
   assert.deepEqual([s.presentation,s.presentationUnverified,s.dutyEnd,s.limitEnd,s.marginMinutes,s.toConfirm],['2026-10-26T17:10',true,expected.dutyEnd,expected.limitEnd,expected.marginMinutes,[]]);
   const both=ask(list,{composition:'simple',acclimatization:'acclimatized'});assert.equal(both.confirmed,true);assert.equal(both.presentationUnverified,true);
  }
  // Copied departure or an implausible lead is still no report.
  for(const bad of ['17:45','12:00','18:30']){const list=night('unknown',bad),s=m.rosterDutySummary(list,list[0]);assert.equal(s.marginMinutes,null,bad);assert.deepEqual(s.toConfirm,['apresentação publicada']);}
  const unverified=text(m.render(ui({...day,dutyReportSource:'unknown',legs:[{...leg,presentationTime:undefined}]})));
  assert.match(unverified,/Margem provisória de 45 min/);assert.match(unverified,/apresentação 06:00 lida na importação\. Confira/);assert.doesNotMatch(unverified,/Falta: apresentação/);assert.doesNotMatch(html,/lida na importação/);
  // Stated conditions: the one table on record calculates; every other combination stays without a number.
  const mia=ui({...day,legs:[{...leg,destination:'MIA'}]});
  assert.equal(ask(ps,{composition:'simple'}).marginMinutes,45);assert.equal(ask(mia,{acclimatization:'acclimatized'}).marginMinutes,45);
  for(const [choice,reason] of [[{composition:'relief'},'revezamento'],[{composition:'augmented'},'tripulação composta'],[{acclimatization:'not_acclimatized'},'tripulante não aclimatado']]){
   const s=ask(events,choice);assert.equal(s.marginMinutes,null);assert.equal(s.limitEnd,'');assert.equal(s.engineStopLimit,'');assert.deepEqual(s.unsupported,[reason]);
  }
  assert.equal(m.rosterDutySummary(events,{kind:'duty',canonical:{kind:'duty',journeyId:'x'}}),null);
  // A320 family and Embraer start from a simple crew; other fleets, unknown codes and extras do not.
  for(const aircraftType of ['320','32S','32N','321','A20N','E195','E295','31R','39R','328','290','295'])assert.equal(ask(ui({...day,legs:[{...leg,aircraftType}]}),{}).marginMinutes,45,aircraftType);
  for(const aircraftType of ['789','77W','330','ZZZ',''])assert.equal(ask(ui({...day,legs:[{...leg,aircraftType}]}),{}).marginMinutes,null,aircraftType);
  assert.equal(m.defaultsToSimpleCrew([{aircraftType:'320',workType:'OP'},{aircraftType:'320',workType:'PS'}]),false);
  // Stating both conditions ends the provisional state; a stated delay moves the forecast, never the limit.
  const sure=ask(events,{composition:'simple',acclimatization:'acclimatized'}),late=ask(events,{composition:'simple',acclimatization:'acclimatized',delay:'60'});
  assert.equal(ask(events,{composition:'simple'}).confirmed,false);assert.equal(sure.confirmed,true);assert.match(sure.ruleSource,/117/);
  assert.deepEqual([late.dutyEnd,late.marginMinutes,late.limitEnd,late.engineStopLimit],['2026-10-21T17:15',-15,sure.limitEnd,sure.engineStopLimit]);
  const moved0=ui({...day,legs:[{...leg,arrivalTime:'09:20'}]});
  // Saved per account and journey: never another account, never a republished journey.
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>void store.set(k,v)},key=m.rosterDutySummary(events,events[0]).choiceKey;
  assert.equal(m.saveDutyChoice(storage,'qa-1',key,{composition:'relief'}),true);assert.equal(m.saveDutyChoice(storage,null,key,{composition:'relief'}),false);
  assert.deepEqual(m.rosterDutySummary(events,events[0],null,m.readDutyChoices(storage,'qa-1')).unsupported,['revezamento']);assert.deepEqual(m.readDutyChoices(storage,'qa-2'),{});
  m.saveDutyChoice(storage,'qa-3',key,{composition:'simple',delay:'60'});assert.deepEqual(m.readDutyChoices(storage,'qa-3')[key],{composition:'simple',delay:'60'},'a stated delay stays with its journey');
  assert.equal(m.rosterDutySummary(moved0,moved0[0],null,m.readDutyChoices(storage,'qa-3')).delayMinutes,0,'a changed journey drops the delay');
  assert.deepEqual(['37','','-5','1.5','9999','abc'].map(m.delayMinutes),['37','0','0','0','1440','0']);assert.equal(ask(events,{delay:'37'}).marginMinutes,8);
  const moved=ui({...day,legs:[{...leg,arrivalTime:'09:10'}]});assert.equal(m.rosterDutySummary(moved,moved[0],null,m.readDutyChoices(storage,'qa-1')).marginMinutes,45);
  store.set('crewcheck_duty_choices_v1:qa-1','{bad');assert.deepEqual(m.readDutyChoices(storage,'qa-1'),{});
 }
 // Night limit: a duty that would enter a third night in a row, or a fifth in 168 h, ends by 23:59 whatever the duty-time limit.
 {
  const flight=(d,report,rows)=>({...day,date:`${String(d).padStart(2,'0')}/10/2026`,dutyReport:report,dutyDebrief:null,dutyDebriefSource:'absent',legs:rows.map(([origin,destination,departureTime,arrivalTime,workType='OP'],i)=>({...leg,flightNumber:`QA${d}${i}`,origin,destination,departureTime,arrivalTime,workType,isNextDay:arrivalTime<departureTime,presentationTime:i?undefined:report}))});
  const late=d=>({...flight(d,'19:00',[['GRU','BPS','19:45','01:40']]),dutyDebrief:'02:10',dutyDebriefSource:'published'}),early=d=>({...flight(d,'02:00',[['GRU','BPS','02:45','05:00']]),dutyDebrief:'05:30',dutyDebriefSource:'published'});
  const evening=(roles=['OP','OP'],arrival='22:45')=>flight(21,'17:05',[['BPS','CGH','17:35','19:45',roles[0]],['CGH','BSB','20:30',arrival,roles[1]]]);
  const list=days=>m.buildCanonicalRosterEvents({days,year:2026,month:10,base:'BSB'}).filter(e=>e.kind==='flight').map(c=>({id:c.id,kind:c.kind,flightNumber:c.flightNumber,origin:c.origin,destination:c.destination,presentation:c.presentation,departure:c.departure,arrival:c.arrival,leg:c.leg,canonical:c,day:c.publishedDay}));
  const of=(days,choices)=>{const events=list(days),target=events.find(e=>e.canonical.publishedDay.date==='21/10/2026');return {events,s:m.rosterDutySummary(events,target,null,choices)};};
  for(const zone of ['UTC','Asia/Tokyo']){
   process.env.TZ=zone;
   // Nights 20 and 21 worked; midnight would open the third in a row.
   const third=of([late(19),late(20),evening()]);
   assert.deepEqual([third.s.engineStopLimit,third.s.limitEnd,third.s.dutyEnd,third.s.marginMinutes],['2026-10-21T23:29','2026-10-21T23:59','2026-10-21T23:15',44]);
   assert.deepEqual(third.s.nightLimit,{streak:3,window:null,operating:true});assert.ok(third.s.dutyTimeLimit>'2026-10-22T00:00');
   const card=text(m.render(third.events));
   assert.match(card,/Limite de madrugadas\|Corte dos motores até\|23:29\|Margem de 44 min\|Lastro baixo\|Ajustar\|Fim da jornada até: 23:59\|Por que 23:59\|Passar da meia-noite seria a 3ª madrugada seguida \(máximo 2\)\./);
   assert.match(card,/extra também não é permitido, porque há etapa como tripulante/);assert.match(card,/Não é o limite de duração da jornada, que iria até \d\d:\d\d\./);
   assert.doesNotMatch(card,/Limite de regulamentação|provisóri|Falta confirmar/);
   assert.match(m.marginNotice(third.s).title,/^Margem de 44 min até o limite de madrugadas$/);
   // Same answer when the duty-time limit cannot be calculated: the night limit does not depend on the crew.
   const relief=of([late(19),late(20),evening()],{[third.s.choiceKey]:{composition:'relief'}}).s;assert.equal(relief.limitEnd,'2026-10-21T23:59');assert.equal(relief.dutyTimeLimit,'');assert.equal(relief.marginMinutes,44);
   // Fifth in 168 h, not third in a row: a daytime duty separates them.
   const fifth=of([early(15),early(16),early(18),late(19),evening()]);
   assert.deepEqual(fifth.s.nightLimit,{streak:null,window:5,operating:true});assert.equal(fifth.s.limitEnd,'2026-10-21T23:59');assert.match(m.nightLimitReason(fifth.s).join(' '),/5ª em 168 h \(máximo 4\).*extra também não é permitido: a exceção vale só para a 3ª seguida/);
   // Forecast already past midnight: over the night limit.
   assert.equal(of([late(19),late(20),evening(['OP','OP'],'23:50')]).s.marginMinutes,-21);
   // Unknown or relief crew has no duty-time limit: a forecast past midnight still counts, however early the report.
   const long=flight(21,'10:30',[['BPS','GRU','11:30','23:50']]);long.legs[0].aircraftType='B789';
   for(const composition of [undefined,'relief']){const first=of([late(19),late(20),long]),s=composition?of([late(19),late(20),long],{[first.s.choiceKey]:{composition}}).s:first.s;assert.equal(s.dutyTimeLimit,'');assert.deepEqual([s.nightLimit?.streak,s.limitEnd,s.marginMinutes],[3,'2026-10-21T23:59',-21],composition||'unknown crew');}
   // A calculated duty-time limit before 23:59 comes first, even with a forecast past midnight.
   const simple=structuredClone(long);simple.legs[0].aircraftType='A320';const earlier=of([late(19),late(20),simple]).s;assert.ok(earlier.dutyTimeLimit&&earlier.dutyTimeLimit<'2026-10-21T23:59');assert.deepEqual([earlier.nightLimit,earlier.limitEnd],[null,earlier.dutyTimeLimit]);
   // Extra only and home: the third in a row is allowed, the fifth in 168 h is not.
   assert.equal(of([late(19),late(20),evening(['PS','PS'])]).s.nightLimit,null);
   const extraFifth=of([early(15),early(16),early(18),late(19),evening(['PS','PS'])]).s;assert.equal(extraFifth.nightLimit.window,5);assert.equal(extraFifth.engineStopLimit,'','no engine cut when the last leg is not operated');
   // Nothing to warn: second night, a night off in between, 48 h free, or a duty that cannot reach midnight.
   for(const days of [[late(20),evening()],[late(17),late(18),evening()],[early(14),early(15),early(17),early(18),evening()]])assert.equal(of(days).s.nightLimit,null);
   const morning=flight(21,'08:00',[['BPS','BSB','09:00','11:00']]);assert.equal(of([late(18),early(20),morning]).s.nightLimit,null);
  }
 }
 for(const [a,b] of Object.values(m.rosterClockLabels))assert.ok(a!=='Início'&&b!=='Fim');
 console.log('PASS home duty block: engine parity, 45 min margin, estimate/over/unknown labels, one block per journey, 3 zones');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
