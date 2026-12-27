import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import {createRequire} from 'node:module';
// Synthetic flights only. The delay comes from a declared, recent status; silence is never a delay.
const dir=fs.mkdtempSync(path.join(process.cwd(),'.duty-delay-'));
try{
 const out=path.join(dir,'fixture.cjs');
 await build({stdin:{contents:`export * from './client/src/lib/dutyDelay';export {delayFromDeparture} from './client/src/lib/dutyChoices';export {marginBand,marginNotice,currentMarginNotice,marginNoticeIdentity,readMarginLedger,saveMarginLedger} from './client/src/lib/useDutyMarginPulse';export {rosterDutySummary,delayReason} from './client/src/lib/rosterDutySummary';export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster';`,resolveDir:process.cwd(),loader:'tsx'},outfile:out,bundle:true,platform:'node',format:'cjs',jsx:'automatic',alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},define:{'import.meta.env':'{}'},logLevel:'error'});
 const m=createRequire(import.meta.url)(out);
 // Departure 07:00 in Brasília.
 const leg={startDateTime:'2026-10-21T10:00:00.000Z',origin:'BSB'},at=t=>Date.parse(`2026-10-21T${t}:00Z`);
 const read=(status,updated,departure,extra={})=>({provider:'cirium-flex',...(status.length===1?{statusCode:status}:{status}),updatedAt:at(updated),operationalDeparture:departure,...extra});
 const pick=d=>d&&[d.minutes,d.kind];
 for(const zone of ['UTC','America/Sao_Paulo','Asia/Tokyo']){
  process.env.TZ=zone;
  for(const label of ['S','Programado','Embarcando','Scheduled / Delayed'])assert.deepEqual(pick(m.legDelay(leg,0,read(label,'10:40','2026-10-21T07:00:00.000'),at('10:42'))),[40,'waiting'],label);
  // The origin's own clock and an absolute instant give the same answer.
  for(const departure of ['2026-10-21T07:50:00.000','2026-10-21T10:50:00Z','2026-10-21T07:50:00-03:00']){
   assert.deepEqual(pick(m.legDelay(leg,0,read('Programado','10:10',departure),at('10:12'))),[50,'estimated'],departure);
   for(const label of ['A','L','Em voo','Pousou','En Route / On Time'])assert.deepEqual(pick(m.legDelay(leg,0,read(label,'10:55',departure),at('10:56'))),[50,'departed'],label);
  }
  const manaus={startDateTime:'2026-10-21T10:00:00.000Z',origin:'MAO'};
  assert.equal(m.legDelay(manaus,0,read('Programado','09:50','2026-10-21T06:30:00.000'),at('09:51')).minutes,30,'origin time zone');
 }
 // Not evidence: nothing read, unknown, cancelled, diverted, stale, future, or departed without a time.
 for(const snapshot of [null,{},read('U','10:40'),read('C','10:40'),read('D','10:40'),read('Desconhecido','10:40'),read('Monitorando','10:40'),read('Programado','10:40',undefined,{cancelled:true}),read('Programado','10:05'),read('Programado','10:50'),read('Em voo','10:40'),read('Em voo','10:40','2026-10-21T08:30:00.000')])
  assert.equal(m.legDelay(leg,0,snapshot,at('10:42')),null,JSON.stringify(snapshot));
 // A status kept from another source counts from its own receipt.
 assert.equal(m.legDelay(leg,0,read('Programado','10:40',undefined,{provenance:{fields:{status:{receivedAt:'2026-10-21T10:20:00Z'}}}}),at('10:42')).minutes,20);
 // Journey: a later flight inherits, a real departure replaces, a missing reading keeps, an echoed schedule does not erase.
 const legs=[leg,{startDateTime:'2026-10-21T14:00:00.000Z',origin:'GRU'}],only=(i,s)=>j=>j===i?s:null;
 const waiting=m.journeyDelay(legs,only(0,read('S','10:40')),at('10:41'));assert.equal(waiting.minutes,40);
 assert.deepEqual(m.journeyDelay(legs,()=>null,at('13:00'),waiting),waiting);
 assert.equal(m.journeyDelay(legs,only(0,read('Em voo','11:00','2026-10-21T07:00:00.000')),at('11:01'),waiting).minutes,40);
 const gone=m.journeyDelay(legs,only(0,read('Em voo','11:00','2026-10-21T07:55:00.000')),at('11:01'),waiting);assert.deepEqual(pick(gone),[55,'departed']);
 assert.equal(m.journeyDelay(legs,only(1,read('S','13:00')),at('13:01'),gone).minutes,55);
 // Next flight: an effective time takes over even when smaller; without it the known delay stays.
 const actual=(status,updated,departure,utc)=>read(status,updated,departure,{actualDepartureUtc:utc});
 const second=m.journeyDelay(legs,only(1,actual('A','14:20','2026-10-21T14:10:00Z','2026-10-21T14:10:00Z')),at('14:21'),gone);assert.deepEqual([second.leg,second.minutes,second.proven],[1,10,true]);
 assert.deepEqual(m.journeyDelay(legs,only(1,read('A','14:20','2026-10-21T14:00:00Z')),at('14:21'),gone),gone);
 assert.deepEqual([1,70],(d=>[d.leg,d.minutes])(m.journeyDelay(legs,only(1,read('A','15:12','2026-10-21T15:10:00Z')),at('15:13'),gone)));
 // Conflict on one flight: 10:55 read at 10:58, then the schedule echoed at 11:01. The delay stays.
 const first=m.journeyDelay(legs,only(0,read('A','10:58','2026-10-21T10:55:00Z')),at('10:58'));assert.equal(first.minutes,55);
 for(const label of ['A','L','Em voo','Pousou'])for(const echo of ['2026-10-21T10:00:00Z','2026-10-21T07:00:00.000','2026-10-21T10:30:00Z',undefined])assert.deepEqual(m.journeyDelay(legs,only(0,read(label,'11:01',echo)),at('11:01'),first),first,`${label} ${echo}`);
 assert.deepEqual(m.journeyDelay(legs,()=>null,at('11:01'),first),first);
 // A worse reading still raises it; an effective time corrects it both ways and is then final without another one.
 assert.equal(m.journeyDelay(legs,only(0,read('A','11:01','2026-10-21T10:58:00Z')),at('11:01'),first).minutes,58);
 const fixed=m.journeyDelay(legs,only(0,actual('Em voo','11:05','2026-10-21T07:30:00.000','2026-10-21T10:30:00Z')),at('11:06'),first);assert.deepEqual([fixed.minutes,fixed.proven],[30,true]);
 for(const echo of ['2026-10-21T10:00:00Z','2026-10-21T10:55:00Z'])assert.deepEqual(m.journeyDelay(legs,only(0,read('A','11:10',echo)),at('11:10'),fixed),fixed);
 assert.equal(m.journeyDelay(legs,only(0,actual('A','11:12','2026-10-21T10:35:00Z','2026-10-21T10:35:00Z')),at('11:12'),fixed).minutes,35);
 // Not proof: a future, zoneless or absurd time, or one older than what is known.
 for(const utc of ['2026-10-21T12:00:00Z','2026-10-21T10:30:00','2026-10-19T10:30:00Z','x'])assert.deepEqual(m.journeyDelay(legs,only(0,actual('A','11:01','2026-10-21T10:00:00Z',utc)),at('11:01'),first),first,utc);
 assert.deepEqual(m.journeyDelay(legs,only(0,actual('A','10:57','2026-10-21T10:00:00Z','2026-10-21T10:00:00Z')),at('11:01'),first),first);
 // On the ground, a shorter estimate is not an effective time either.
 const later=m.journeyDelay(legs,only(0,read('S','09:40','2026-10-21T10:50:00Z')),at('09:41'));assert.deepEqual(m.journeyDelay(legs,only(0,read('S','09:45','2026-10-21T10:20:00Z')),at('09:46'),later),later);
 // New departure clock, including midnight.
 assert.equal(m.delayFromDeparture('2026-10-21T07:00','07:47'),'47');assert.equal(m.delayFromDeparture('2026-10-21T23:30','00:20'),'50');
 assert.equal(m.delayFromDeparture('2026-10-21T07:00','06:50'),'0');assert.equal(m.delayFromDeparture('2026-10-21T07:00','7:4'),'0');
 // Same engine, same limit; the larger of stated and deduced delay leads.
 const day={date:'21/10/2026',year:2026,month:10,type:'VOO',base:'BSB',dutyReport:'06:00',dutyReportSource:'published',dutyDebrief:'16:15',dutyDebriefSource:'published',legs:[{flightNumber:'QA1234',origin:'BSB',destination:'GRU',departureTime:'07:00',arrivalTime:'09:00',workType:'OP',aircraftType:'A320',presentationTime:'06:00'}]};
 const events=m.buildCanonicalRosterEvents({days:[day],year:2026,month:10,base:'BSB'}).filter(e=>e.kind==='flight').map(c=>({id:c.id,kind:c.kind,flightNumber:c.flightNumber,origin:c.origin,destination:c.destination,presentation:c.presentation,departure:c.departure,arrival:c.arrival,day,canonical:c}));
 const base=m.rosterDutySummary(events,events[0]),key=base.choiceKey,duty=(delay,choice={})=>m.rosterDutySummary(events,events[0],null,{[key]:choice},delay?{[key]:delay}:{});
 assert.equal(base.marginMinutes,45);assert.equal(m.delayReason(base),'');
 const tight=duty(waiting);assert.deepEqual([tight.marginMinutes,tight.limitEnd,tight.engineStopLimit],[5,base.limitEnd,base.engineStopLimit]);
 assert.equal(m.delayReason(tight,at('10:41')),'Às 07:40, QA1234 ainda constava como não decolado: atraso deduzido de 40 min.');
 assert.equal(duty(waiting,{delay:'20'}).delayMinutes,40);const stated=duty(waiting,{delay:'50'});assert.equal(stated.marginMinutes,-5);assert.equal(stated.delayEvidence,null);assert.match(m.delayReason(stated),/informado por você/);
 // An unreadable instant never breaks the home card.
 const broken=events.map(e=>({...e,canonical:{...e.canonical,startDateTime:'unknown'}}));assert.deepEqual(m.rosterDutySummary(broken,broken[0])?.legs??[],[]);
 // The notice: only with a calculated margin, provisional until confirmed, one per band.
 assert.deepEqual([null,60,59,29,14,-1].map(m.marginBand),['','','60','30','15','over']);
 const notice=m.marginNotice(tight,at('10:41'));assert.equal(notice.title,'Margem de 5 min até o limite (provisória)');assert.match(notice.detail,/Corte dos motores até 16:30, horário de Brasília\. Às 07:40, QA1234.*não autorização/);
 const loose=m.marginNotice({...stated,presentationUnverified:true});assert.match(loose.title,/\(provisório\)$/);assert.match(loose.detail,/Confira a apresentação \d\d:\d\d, lida na importação/);assert.doesNotMatch(m.marginNotice(stated).detail,/lida na importação/);
 assert.equal(m.marginNotice(duty(waiting,{composition:'relief'})),null);assert.match(m.marginNotice(stated).title,/passa 5 min do limite/);
 // Source: only an allowed one moves the forecast. OAG, an unnamed source or a status taken from either is refused.
 for(const extra of [{provider:'oag'},{provider:undefined},{provider:'unknown'},{provenance:{fields:{status:{provider:'oag'}}}},{provider:'oag',provenance:{fields:{status:{provider:'cirium-flex'}}}}])
  for(const s of [read('Programado','10:40',undefined,extra),read('Em voo','10:55','2026-10-21T10:50:00Z',{actualDepartureUtc:'2026-10-21T10:50:00Z',...extra})]){assert.equal(m.legDelay(leg,0,s,s.updatedAt),null,JSON.stringify(extra));assert.deepEqual(m.journeyDelay(legs,only(0,s),s.updatedAt,waiting),waiting);}
 assert.equal(waiting.source,'cirium-flex');assert.equal(m.legDelay(leg,0,read('Programado','10:40',undefined,{provider:'flightaware',provenance:{fields:{status:{provider:'cirium-flex'}}}}),at('10:42')).source,'cirium-flex');
 // Freshness: 30 min, except an effective departure. An unnamed saved reading is expired. Expiry never gives margin back.
 assert.deepEqual([m.delayExpired(waiting,at('11:10')),m.delayExpired(waiting,at('11:11')),m.delayExpired(fixed,at('15:00')),m.delayExpired({...waiting,source:undefined},at('10:41')),m.delayExpired(null)],[false,true,false,true,false]);
 assert.equal(duty(waiting).marginMinutes,5);assert.match(m.delayReason(tight,at('11:11')),/^Leitura vencida: às 07:40, QA1234 indicava 40 min de atraso\. A previsão mantém/);
 const confirmed=duty(waiting,{composition:'simple',acclimatization:'acclimatized'});assert.doesNotMatch(m.marginNotice(confirmed,at('10:41')).title,/provis/);assert.match(m.marginNotice(confirmed,at('11:11')).title,/provisória/);
 // Notices: an expired reading keeps one already raised and never starts another; the published margin still warns.
 const id=band=>m.marginNoticeIdentity(key,band).id,current=(d,ledger,clock,planned=base)=>m.currentMarginNotice(d,()=>planned,ledger,at(clock));
 assert.equal(current(tight,{},'10:41').band,'15');
 const old=current(tight,{},'12:00');assert.deepEqual([old.band,old.id],['60',id('60')]);assert.match(old.title,/Margem de 45 min/);assert.match(old.detail,/Leitura vencida/);
 assert.deepEqual([current(tight,{[id('15')]:1},'12:00').band,current(tight,{},'12:00',{...base,marginMinutes:90}),current({...base,marginMinutes:90},{},'12:00')],['15',null,null]);
 assert.equal(current(duty(fixed),{},'15:00').band,'30');
 const book=new Map(),shelf={getItem:k=>book.get(k)??null,setItem:(k,v)=>void book.set(k,v)};
 m.saveMarginLedger(shelf,'a','x',2);m.saveMarginLedger(shelf,'a','x',1);assert.deepEqual([m.readMarginLedger(shelf,'a'),m.readMarginLedger(shelf,'b')],[{x:2},{}]);
 book.set('crewcheck_duty_margin_notices_v1:a','{bad');assert.deepEqual(m.readMarginLedger(shelf,'a'),{});
 // Saved per account; damaged data is ignored.
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>void store.set(k,v)};
 assert.equal(m.saveDutyDelay(storage,'a',key,waiting),true);assert.deepEqual(m.readDutyDelays(storage,'a'),{[key]:waiting});m.saveDutyDelay(storage,'a',key,fixed);assert.deepEqual(m.readDutyDelays(storage,'a'),{[key]:fixed});assert.deepEqual(m.readDutyDelays(storage,'b'),{});assert.equal(m.saveDutyDelay(storage,null,key,waiting),false);
 store.set('crewcheck_duty_delays_v1:a','{"x":{"leg":0,"minutes":-4,"kind":"waiting","at":1},"y":null}');assert.deepEqual(m.readDutyDelays(storage,'a'),{});
 store.set('crewcheck_duty_delays_v1:a',JSON.stringify({x:{...waiting,source:'oag'}}));assert.deepEqual(m.readDutyDelays(storage,'a'),{},'a saved OAG reading is dropped');
 console.log('PASS duty delay: source, freshness, status, clocks, inheritance, margin and one notice per band');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
