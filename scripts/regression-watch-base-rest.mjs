// Synthetic-only Watch base-rest projection. Run raw and after canonical preparation.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {build} from 'esbuild';
const root=process.cwd(),out=fs.mkdtempSync(path.join(os.tmpdir(),'watch-base-rest-'));
globalThis.fetch=()=>{throw new Error('No external calls in synthetic Watch test');};
const now=Date.parse('2032-10-25T17:46:00Z');let checks=0;
try {
 await build({stdin:{contents:`export * from ${JSON.stringify(root+'/client/src/lib/watchContext.ts')};export * from ${JSON.stringify(root+'/client/src/lib/canonicalRoster.ts')};export * from ${JSON.stringify(root+'/client/src/lib/scheduleActivityClassification.ts')};export {isAbsenceDay} from ${JSON.stringify(root+'/client/src/lib/absenceImpact.ts')};export {selectNextFlight,resolveNextFlightGate} from ${JSON.stringify(root+'/client/src/lib/nextFlightGate.ts')};export {applyNextFlightToWatchSnapshot} from ${JSON.stringify(root+'/client/src/lib/nextFlightWatch.ts')};`,resolveDir:root},bundle:true,format:'esm',platform:'node',outfile:out+'/source.mjs',alias:{'@':root+'/client/src'},logLevel:'silent'});
 const lib=await import(pathToFileURL(out+'/source.mjs').href);
 const {buildCrewCheckWatchSnapshot:watch}=lib;
 const rest=(patch={})=>({id:'synthetic-base-rest',kind:'stay',origin:'BSB',destination:'BSB',day:{type:'DESCANSO_BASE_CONTINUIDADE',pairingCode:'DESCANSO BASE'},canonical:{kind:'stay',startDateTime:'2032-10-25T13:00:00Z',endDateTime:'2032-10-26T13:00:00Z',publishedDay:{type:'DESCANSO_BASE_CONTINUIDADE',pairingCode:'DESCANSO BASE'}},...patch});
 const next={id:'future-flight',kind:'flight',flightNumber:'QA200',origin:'BSB',destination:'GRU',canonical:{kind:'flight',leg:{departureTime:'11:00',presentationTime:'10:00'},startDateTime:'2032-10-26T14:00:00Z',endDateTime:'2032-10-26T16:00:00Z'}};
 const clean=s=>{assert.equal(s.state,'UNKNOWN');assert.equal(s.headline,'DESCANSO NA BASE');for(const field of ['overnight','hotelPickup','presentationTime','presentationPlace','leaveTime','trafficDetail','currentFlight','currentRoute','boardingTime','eta','connection'])assert.equal(s[field],'',field);assert(!s.schedule.some(x=>x.title==='Pernoite'));assert(!s.detail.includes('hotel'));assert(s.detail.includes('não é folga publicada'));checks+=15;};
 const event=rest();const original=JSON.stringify(event);const withNext=watch([event,next],next,null,now);assert.equal(withNext.nextFlight,'QA200');assert.equal(withNext.nextDetail,'BSB → GRU');checks+=2;clean(watch([event,next],next,null,now));clean(watch([event],event,null,now));assert.equal(JSON.stringify(event),original);checks++;
 const signature=[event.id,event.canonical.startDateTime,event.canonical.endDateTime,event.origin,event.destination].join('|');
 const record={eventId:event.id,signature,apzConfirmed:true,apzSource:'manual',apzDate:'2032-10-26',timeZone:'America/Sao_Paulo',draft:{presentationTime:'09:30'}};
 const hotelRest=rest({hotel:'Manually saved synthetic hotel'});const before=JSON.stringify(record);clean(watch([hotelRest,next],next,null,now,record));assert.equal(JSON.stringify(record),before);checks++;
 const away=rest({id:'away',origin:'REC',destination:'REC',hotel:'Synthetic hotel',day:{type:'PERNOITE_CONTINUIDADE'},canonical:{...event.canonical,publishedDay:{type:'PERNOITE_CONTINUIDADE'}}});
 const a=watch([away,next],next,null,now);assert.equal(a.state,'OVERNIGHT');assert.equal(a.headline,'PERNOITE');assert.equal(a.overnight,'Synthetic hotel');assert.equal(a.hotelPickup,'APZ hotel não informada');checks+=4;
 const explicit=rest({id:'explicit-base-hotel',day:{type:'HOTEL'},canonical:{...event.canonical,publishedDay:{type:'HOTEL'}}});assert.equal(watch([explicit],explicit,null,now).state,'OVERNIGHT');checks++;
 for(const at of [Date.parse(event.canonical.startDateTime)-1,Date.parse(event.canonical.endDateTime)]){const s=watch([event],event,null,at);assert.equal(s.state,'UNKNOWN');assert.notEqual(s.headline,'DESCANSO NA BASE');assert.equal(s.hotelPickup,'');assert.equal(s.overnight,'');checks+=4;}
 const invalid=rest({canonical:{...event.canonical,startDateTime:'2032-10-25T10:00:00'}});assert.notEqual(watch([invalid,next],next,null,now).headline,'DESCANSO NA BASE');checks++;
 const overlap=rest({id:'other'});assert.notEqual(watch([event,overlap,next],next,null,now).headline,'DESCANSO NA BASE');checks++;
 const flight={...next,id:'active-flight',canonical:{...next.canonical,startDateTime:'2032-10-25T17:00:00Z',endDateTime:'2032-10-25T19:00:00Z'}};assert.equal(watch([event,flight],flight,null,now).contextId,'active-flight');checks++;
 const off={id:'day-off',kind:'duty',day:{type:'DO'},canonical:{kind:'rest',startDateTime:event.canonical.startDateTime,endDateTime:event.canonical.endDateTime,publishedDay:{type:'DO'}}};const f=watch([off],off,null,now);assert.equal(f.state,'OFF_DUTY');assert.equal(f.headline,'FOLGA');checks+=2;
 // Conflicting stale projections must not let inferred recovery override published DO.
 // A normal canonical roster already suppresses the inferred marker on a DO day.
 for(const selected of [next,{id:'placeholder',kind:'empty',placeholder:true},off,event]) {
  const conflict=watch([event,off,next],selected,null,now);
  assert.equal(conflict.contextId,'day-off');assert.equal(conflict.state,'OFF_DUTY');assert.equal(conflict.headline,'FOLGA');assert.equal(conflict.hotelPickup,'');checks+=4;
 }
 assert.equal(watch([event,off,flight],flight,null,now).contextId,'active-flight');checks++;
 const duty={id:'active-duty',kind:'duty',presentation:'14:00',presentationSource:'published',day:{type:'MCK'},canonical:{kind:'duty',date:'25/10/2032',startDateTime:'2032-10-25T17:00:00Z',endDateTime:'2032-10-25T19:00:00Z',publishedDay:{type:'MCK',date:'25/10/2032',dutyReport:'14:00',dutyReportSource:'published'}}};
 assert.equal(watch([event,off,duty],duty,null,now).contextId,'active-duty');checks++;

 // Keep the newer source-clock proof guard on boarding even when recovery exists.
 const provenFlight=watch([event,flight,next],flight,null,now);
 assert.equal(provenFlight.boardingTime,'13:20');assert.equal(provenFlight.nextFlight,'QA200');checks+=2;
 for(const canonical of [
  {...flight.canonical,clockUnproven:['start']},
  {...flight.canonical,localReading:{startDateTime:'2032-10-25T16:00:00Z',endDateTime:flight.canonical.endDateTime}},
 ]) {
  const uncertain={...flight,canonical};const guarded=watch([event,uncertain,next],uncertain,null,now);
  assert.equal(guarded.contextId,'active-flight');assert.equal(guarded.boardingTime,'');assert.equal(guarded.nextFlight,'QA200');checks+=3;
 }

 const genericRecovery={...off,id:'generic-recovery',day:{type:'REST'},canonical:{...off.canonical,publishedDay:{type:'REST'}}};
 assert.equal(lib.classifyScheduleActivity(genericRecovery),'REPOUSO');
 const recoveryConflict=watch([event,genericRecovery,next],next,null,now);
 assert.equal(recoveryConflict.headline,'DESCANSO NA BASE');assert.equal(recoveryConflict.state,'UNKNOWN');checks+=3;
 const nextBase=rest({id:'future-base',canonical:{...event.canonical,startDateTime:'2032-10-27T13:00:00Z',endDateTime:'2032-10-28T13:00:00Z'}});assert.equal(watch([flight,nextBase],flight,null,now).overnight,'');checks++;

 // Execute actual Home projection/selection, including its presentation management.
 const source=fs.readFileSync('client/src/pages/Home.tsx','utf8');
 const ast=ts.createSourceFile('Home.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const names=['buildLegs','applyPresentationManagement','managedPresentationForEvent','parseTimeStrict','presentationLearningKey','presentationOverrideKey','projectedFlightQuality','durationHours','dedupeProjectedLegs','eventStartDateTime','eventEndDateTime','isOperationalEvent','eventIsNow','noFutureLeg','nextFlight','chronologicalNextRosterLeg'];
 const functions=names.map(name=>{const node=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert(node,`actual Home ${name}`);return node.getText(ast)}).join('\n');
 class FixtureDate extends Date {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
 const ctx=vm.createContext({...lib,Date:FixtureDate,safe:(v,f='')=>v==null||v===''?f:String(v),city:v=>v,normalizedAirlineCode:()=> 'QA',airlineNameFor:()=> 'Synthetic',addMinutesToTime:()=>'',parseDate:()=>new FixtureDate(),pad2:n=>String(n).padStart(2,'0'),loadPresentationOverrides:()=>({}),loadPresentationRules:()=>({}),dateChip:d=>d.toISOString().slice(0,10),placeholderLeg:()=>({id:'empty',placeholder:true})});
 vm.runInContext(ts.transpileModule(functions+'\nglobalThis.project=buildLegs;globalThis.choose=nextFlight;',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText,ctx);
 const day=(n,origin,destination)=>({date:`${n}/10/2032`,dayNumber:n,month:10,year:2032,dayOfWeek:'',type:'VOO',pairingCode:'QA',dutyReport:'07:00',dutyReportSource:'published',dutyDebrief:'10:30',dutyDebriefSource:'published',legs:[{flightNumber:'QA'+n,origin,destination,departureTime:'08:00',arrivalTime:'10:00',presentationTime:'07:00',workType:'OP'}],base:origin,hotel:null,rawText:''});
 for(const base of ['BSB',' bsb ']){
  const roster={base,month:10,year:2032,days:[day(24,'GRU','BSB'),day(26,'BSB','GRU')]};
  const before=JSON.stringify(roster),events=ctx.project(roster),marker=events.find(e=>e.day.continuityInferred);
  assert(marker);assert.equal(marker.day.type,'DESCANSO_BASE_CONTINUIDADE');assert.equal(lib.classifyScheduleActivity(marker),'REPOUSO');
  clean(watch(events,ctx.choose(events),null,now));assert.equal(JSON.stringify(roster),before);checks+=4;
 }
 const awayEvents=ctx.project({base:'BSB',month:10,year:2032,days:[day(24,'GRU','REC'),day(26,'REC','GRU')]});
 assert.equal(watch(awayEvents,ctx.choose(awayEvents),null,now).state,'OVERNIGHT');checks++;

 const uncertainClean=(snapshot,label='DESCANSO A CONFIRMAR')=>{
  assert.equal(snapshot.state,'UNKNOWN');assert.equal(snapshot.headline,label);
  assert.match(snapshot.detail,/Intervalo a confirmar/);assert.match(snapshot.detail,/não é folga publicada/i);
  for(const field of ['primaryTime','overnight','hotelPickup','presentationTime','presentationPlace','leaveTime','trafficDetail','currentFlight','currentRoute','boardingTime','eta','connection'])assert.equal(snapshot[field],'',field);
  checks+=16;
 };
 for(const canonical of [
  {...event.canonical,clockUnproven:['start']},
  {...event.canonical,clockUnproven:['end']},
  {...event.canonical,localReading:{startDateTime:event.canonical.startDateTime,endDateTime:'2032-10-26T14:00:00Z'}},
  {...event.canonical,publishedDay:{...event.canonical.publishedDay,continuityInferred:true,continuityHours:null}},
 ]){const uncertain=rest({canonical});uncertainClean(watch([uncertain,next],uncertain,null,now));}
 const uncertainGeneric=rest({day:{type:'REST',continuityInferred:true,continuityHours:null},canonical:{...event.canonical,publishedDay:{type:'REST'}}});
 uncertainClean(watch([uncertainGeneric],uncertainGeneric,null,now),'REPOUSO A CONFIRMAR');
 const unprovenOff={...off,canonical:{...off.canonical,clockUnproven:['end']}};
 clean(watch([event,unprovenOff,next],event,null,now));
 const futureUncertain=rest({canonical:{...event.canonical,clockUnproven:['start']},flightNumber:'DESCANSO BASE'});
 const beforeRecovery=watch([futureUncertain,next],futureUncertain,null,Date.parse(event.canonical.startDateTime)-1);
 uncertainClean(beforeRecovery);assert.equal(beforeRecovery.nextFlight,'');assert.equal(beforeRecovery.nextDetail,'');checks+=2;
 for(const [expected,roster] of [
  ['DESCANSO NA BASE',{base:'BSB',month:10,year:2032,days:[day(24,'GRU','BSB'),day(26,'BSB','GRU')]}],
  ['DESCANSO A CONFIRMAR',{base:'MAO',month:10,year:2032,days:[{...day(24,'GRU','MAO'),clockBasis:'unknown',clockDocument:'synthetic-a'},{...day(26,'MAO','GRU'),clockBasis:'unknown',clockDocument:'synthetic-b'}]}],
 ]){
  const before=JSON.stringify(roster),events=ctx.project(roster),selected=ctx.choose(events),marker=events.find(e=>e.day.continuityInferred);
  assert(marker);const base=watch(events,selected,null,now);assert.equal(base.headline,expected);assert.equal(base.nextFlight,'');
  if(expected==='DESCANSO A CONFIRMAR'){assert.equal(marker.day.continuityHours,null);assert.match(marker.day.rawText,/Intervalo a confirmar/);uncertainClean(base);}
  const nextEvent=lib.selectNextFlight(events,now);assert.equal(nextEvent.flightNumber,'QA26');
  const info=lib.resolveNextFlightGate({event:nextEvent,now});
  const options={primaryEventId:selected.id,nextFlightScheduleId:nextEvent.canonical.id};
  const enriched=lib.applyNextFlightToWatchSnapshot(base,info,options);
  assert.equal(enriched.headline,expected);assert.equal(enriched.detail,base.detail);
  assert.equal(enriched.nextFlight,'QA26');assert.equal(enriched.gate,'');assert.equal(enriched.gateSource,'');assert.match(enriched.nextDetail,/Portão não informado/);
  assert.equal(enriched.hotelPickup,'');assert.equal(enriched.overnight,'');assert.equal(JSON.stringify(roster),before);checks+=13;
  const wrong=lib.resolveNextFlightGate({event:nextEvent,now,radar:{ok:true,flight:nextEvent.flightNumber,sourceOrigin:nextEvent.origin,sourceDestination:nextEvent.destination,scheduledDepartureUtc:'2032-10-27T11:00:00Z',gate:'X99',updatedAt:now}});
  assert.equal(wrong.radarRejected,'other-day');const rejected=lib.applyNextFlightToWatchSnapshot(base,wrong,options);
  assert(!rejected.nextDetail.includes('X99'));assert.equal(rejected.gateSource,'');checks+=3;
  if(expected==='DESCANSO NA BASE'){
   const manual={gate:'24',terminal:'1',flight:info.flight,date:info.operationalDate,origin:info.origin,destination:info.destination,scheduledDepartureUtc:nextEvent.canonical.startDateTime,setAtEpochMs:now-1000,author:'Synthetic'};
   const admitted=lib.resolveNextFlightGate({event:nextEvent,manual,now});
   const scoped=lib.applyNextFlightToWatchSnapshot(base,admitted,options);
   assert.equal(admitted.gateSource,'manual');assert.equal(scoped.gateSource,'manual');assert.match(scoped.gateNote,/Informado por você/);
   assert.match(scoped.nextDetail,/24/);assert.equal(scoped.gate,'');assert.equal(scoped.schedule.find(row=>row.id===options.nextFlightScheduleId).gate,'24');
   assert.equal(scoped.detail,base.detail);assert.equal(scoped.validUntilEpochMs,base.validUntilEpochMs);checks+=8;
  }

 }
 console.log('PASS Watch base-rest actual source pipeline',process.env.TZ||'default',checks,'assertions');
} finally {fs.rmSync(out,{recursive:true,force:true});}
