import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {build} from 'esbuild';import {pathToFileURL} from 'node:url';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'regulation-automatic-'));
try{
 const entry=`export * from ${JSON.stringify(path.resolve('client/src/lib/regulationAutomaticScenario.ts'))};export * from ${JSON.stringify(path.resolve('client/src/lib/regulationAircraftEvidence.ts'))};export {buildCanonicalRosterEvents} from ${JSON.stringify(path.resolve('client/src/lib/canonicalRoster.ts'))};export {getScheduledDutyLimitReference} from ${JSON.stringify(path.resolve('client/src/lib/complianceEngine.ts'))};export {regulationProgramDay} from ${JSON.stringify(path.resolve('shared/regulationScenarioPrefill.mjs'))};`;
 await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',outfile:path.join(dir,'fixture.mjs'),logLevel:'silent'});
 const m=await import(pathToFileURL(path.join(dir,'fixture.mjs')));
 const leg={flightNumber:'QA1234',origin:'BSB',destination:'GRU',departureTime:'07:00',arrivalTime:'09:00',workType:'OP',aircraftType:'A320',presentationTime:'06:00'};
 const day={date:'21/10/2026',year:2026,month:10,type:'VOO',base:'BSB',dutyReport:'06:00',dutyReportSource:'published',dutyDebrief:'14:30',dutyDebriefSource:'published',legs:[leg]};
 function context(raw){const events=m.buildCanonicalRosterEvents({days:[raw],year:2026,month:10,base:'BSB'}).filter(e=>e.kind==='flight');const ui=events.map(c=>({id:c.id,kind:c.kind,canonical:c,day:c.publishedDay}));const source=m.regulationProgramDay(ui,ui[0]);return m.regulationAutomaticContext(source,events[0]);}
 function simulate(c, overrides={}) {
  const workTypes=c.form.workTypes.map(type=>type==='PS'?'EXTRA':type);
  return m.regulationAutomaticAssessment(c,{...c.form,composition:'simple',acclimatization:'acclimatized',
   comparison:workTypes.includes('EXTRA')?'including-extra':'operating',workTypes,...overrides});
 }
 function pending(result){
  for(const field of ['reference','normalDutyEnd','referenceDutyEnd','engineStopLimit','marginMinutes'])assert.equal(result[field],null,field);
  assert.equal(result.authorization,'not_assessed');
 }
 for(const zone of ['UTC','America/Sao_Paulo','Asia/Tokyo']){
  process.env.TZ=zone;
  const c=context(day),r=simulate(c);
  pending(m.regulationAutomaticAssessment(c,c.form));
  for(const composition of ['','augmented','relief'])pending(simulate(c,{composition}));
  for(const offset of ['', 'Z','+15:00','-03:70'])pending(simulate(c,{offset}));
  pending(simulate(c,{comparison:''}));
  pending(simulate(c,{comparison:'including-extra'}));
  assert.equal(r.reference.maxDutyMinutes,m.getScheduledDutyLimitReference(day).maxDutyMinutes,'one existing numeric producer');
  assert.equal(r.normalDutyEnd,'2026-10-21T20:00:00.000Z');assert.equal(r.engineStopLimit,'2026-10-21T19:30:00.000Z');assert.equal(r.projectedDutyEnd,'2026-10-21T17:30:00.000Z');
  assert.equal(c.form.composition,'');assert.equal(r.evidence.composition,'user_scenario');assert.equal(r.authorization,'not_assessed');assert.equal(r.operationalCompliance,'not_assessed');assert.equal(r.state,'conditional');assert.equal('reviewed' in c.form,false);
  const delay=simulate(c,{delay:'60'});assert.equal(delay.normalDutyEnd,r.normalDutyEnd);assert.equal(delay.engineStopLimit,r.engineStopLimit);assert.equal(delay.marginMinutes,r.marginMinutes-60);
  const post0=simulate(c,{postFlight:'0'});assert.equal(post0.normalDutyEnd,r.normalDutyEnd);assert.equal(post0.engineStopLimit,null,'existing postflight guard preserved');
  assert.equal(simulate(c,{tasks:''}).marginMinutes,null);
  for(const acclimatization of ['unknown','not_acclimatized'])assert.equal(simulate(c,{acclimatization}).normalDutyEnd,null);
  assert.equal(simulate(c,{timingChange:'reprogramming'}).normalDutyEnd,null);
  const wide=context({...day,legs:[{...leg,aircraftType:'B789'}]});assert.equal(wide.form.composition,'');const wr=m.regulationAutomaticAssessment(wide,wide.form);assert.equal(wr.aircraft.group,'WB');pending(wr);assert.equal(wr.evidence.composition,'missing');assert.equal(wr.authorization,'not_assessed');
  for(const aircraftType of ['',undefined,'UNKNOWN','32S','BSB-GRU']){const unknown=context({...day,legs:[{...leg,aircraftType}]});const ur=m.regulationAutomaticAssessment(unknown,unknown.form);assert.equal(ur.aircraft.group,'unknown');assert.equal(unknown.form.composition,'');pending(ur);assert.ok(simulate(unknown).referenceDutyEnd,'unknown equipment does not erase a daily hypothetical cell');}
  const intl=context({...day,legs:[{...leg,destination:'EZE'}]});assert.equal(intl.form.operation,'international');assert.equal(intl.form.postFlight,'45');assert.equal(simulate(intl,{postFlight:'30'}).engineStopLimit,null);
  const noArrival=context({...day,legs:[{...leg,arrivalTime:''}]});assert.ok(simulate(noArrival).normalDutyEnd,'missing arrival does not erase independent normal reference');
  const noApz=context({...day,dutyReport:null,dutyReportSource:'absent',legs:[{...leg,presentationTime:undefined}]});assert.equal(noApz.form.presentation,'');assert.equal(m.regulationAutomaticAssessment(noApz,noApz.form).normalDutyEnd,null);
  pending(simulate(noApz));
  assert.equal(simulate(noApz).projectedDutyEnd,r.projectedDutyEnd,'missing APZ does not erase the published forecast');
  for(const workType of ['OP','PS']){
   const placeholder={...leg,workType,presentationTime:leg.departureTime};
   const missingReport=context({...day,dutyReport:leg.departureTime,dutyReportSource:'unknown',legs:[placeholder]});
   assert.equal(missingReport.form.presentation,'','departure copied into the leg is not a published report');
   pending(simulate(missingReport));
   assert.equal(simulate(missingReport).projectedDutyEnd,r.projectedDutyEnd);
   const dayReport=context({...day,legs:[placeholder]});
   assert.equal(dayReport.form.presentation,c.form.presentation,'a distinct published day report survives a leg placeholder');
   const night=context({...day,dutyReport:'23:30',dutyDebrief:'02:25',legs:[{...leg,workType,
    presentationTime:'23:30',departureTime:'00:25',arrivalTime:'01:50'}]});
   const nightResult=simulate(night);
   assert.equal(night.form.presentation,'2026-10-21T23:30');
   assert.equal(night.form.plannedEnd,'2026-10-22T02:25');
   assert.equal(nightResult.normalDutyEnd,'2026-10-22T11:30:00.000Z');
   assert.equal(nightResult.engineStopLimit,workType==='OP'?'2026-10-22T11:00:00.000Z':null);
  }
  for(const workType of ['','DH','PL','PAX','EXTRA','PASSE']){
   const other=context({...day,legs:[{...leg,workType}]});
   const unknown=simulate(other);
   pending(unknown);pending(simulate(other,{workTypes:['OP']}));
   assert.equal(unknown.hasExtra,false,'raw codes cannot impersonate a service declaration');
   assert.equal(unknown.hasPass,false,'raw codes cannot impersonate a personal declaration');
   assert.equal(unknown.lastActivity,'unknown');
  }
  const psLeg={...leg,workType:'PS',workTypeSource:'ticket-published-extra-v1',aircraftType:''};
  const ps=context({...day,legs:[psLeg]});
  const before=JSON.stringify(ps);
  assert.equal(ps.form.postFlight,'');
  const unconfirmed=m.regulationAutomaticAssessment(ps,ps.form);
  pending(unconfirmed);
  assert.equal(unconfirmed.projectedDutyEnd,r.projectedDutyEnd);
  assert.equal(unconfirmed.plannedEndSource,'published_release');
  pending(m.regulationAutomaticAssessment(ps,{...ps.form,composition:'simple'}));
  for(const workTypes of [['PS'],['PASSE'],['OP'],[''],[],['EXTRA','OP']])pending(simulate(ps,{workTypes}));
  pending(simulate(ps,{comparison:'operating'})); // zero OP is not the 1–2 bucket
  pending(simulate(ps,{comparison:''}));
  const psExplicit=simulate(ps);
  assert.equal(psExplicit.normalDutyEnd,'2026-10-21T20:00:00.000Z');
  assert.equal(psExplicit.reference.source,'RBAC 117 B.1');
  assert.equal(psExplicit.engineStopLimit,null,'PS-only has no operated engine-stop deadline');
  const revised=simulate(ps,{plannedEnd:'2026-10-21T12:30',delay:'30',postFlight:'30'});
  assert.equal(revised.normalDutyEnd,psExplicit.normalDutyEnd);
  assert.equal(revised.projectedDutyEnd,'2026-10-21T16:00:00.000Z');
  assert.equal(revised.plannedEndSource,'manual');
  assert.equal(revised.engineStopLimit,null);
  assert.equal(JSON.stringify(ps),before);
  const psNoEnd=context({...day,legs:[psLeg],dutyDebrief:null,dutyDebriefSource:'absent'});
  assert.equal(simulate(psNoEnd).projectedDutyEnd,null,'never add OP postflight to a PS arrival');
  for(const types of [['PS'],['PS','OP'],['OP','PS'],['OP','PS','OP']]){
   const mixed=context({...day,legs:types.map((workType,i)=>({...leg,flightNumber:'QA'+(2000+i),origin:i%2?'GRU':'BSB',destination:i%2?'BSB':'GRU',presentationTime:i===0?'06:00':undefined,departureTime:String(7+i*2).padStart(2,'0')+':00',arrivalTime:String(8+i*2).padStart(2,'0')+':00',workType}))});
   assert.equal(mixed.form.composition,'');
   assert.equal(m.regulationAutomaticAssessment(mixed,mixed.form).normalDutyEnd,null,'PS never infers simple crew');
   const compared=simulate(mixed);
   assert.equal(compared.reference.sectors,types.length,'all physical PS/OP legs count for this comparison');
   assert.equal(compared.normalDutyEnd,'2026-10-21T20:00:00.000Z');
   assert.equal(compared.engineStopLimit!==null,types.at(-1)==='OP');
   assert.equal(compared.evidence.positioningSectors,'included_by_user_hypothesis');
   assert.equal(compared.evidence.regulatoryApplicability,'not_assessed');
   for(const acclimatization of ['unknown','not_acclimatized'])assert.equal(simulate(mixed,{acclimatization}).normalDutyEnd,null);
  }
  for(const [count,hours] of [[2,13],[3,13],[4,13],[5,12],[6,11],[7,10]]){
   const band=context({...day,dutyReport:'08:00',legs:Array.from({length:count},(_,i)=>({...leg,flightNumber:'QA'+(3000+i),origin:i%2?'GRU':'BSB',destination:i%2?'BSB':'GRU',presentationTime:i===0?'08:00':undefined,departureTime:String(9+i).padStart(2,'0')+':00',arrivalTime:String(10+i).padStart(2,'0')+':00',workType:i===0?'PS':'OP'}))});
   const result=simulate(band);
   const opOnly=simulate(band,{comparison:'operating'});
   assert.equal(opOnly.reference.sectors,count-1);
   assert.equal(opOnly.evidence.positioningSectors,'excluded_by_user_hypothesis');
   if(count===5)assert.equal(opOnly.reference.maxDutyMinutes,13*60,'only OP uses a distinct band');
   assert.equal(result.reference.sectors,count);assert.equal(result.reference.maxDutyMinutes,hours*60,'independent B.1 08:00 band including PS');
  }
  const missingRelease=context({...day,dutyDebrief:null,dutyDebriefSource:'absent'});const er=m.regulationAutomaticAssessment(missingRelease,{...missingRelease.form,tasks:'15'});assert.equal(er.projectedDutyEnd,'2026-10-21T12:45:00.000Z','scenario postflight/tasks recompute from last scheduled arrival');
  assert.equal(simulate(missingRelease,{offset:'+05:30'}).projectedDutyEnd,'2026-10-21T04:00:00.000Z');
  const changed=simulate(c,{presentation:'2026-10-21T07:00'});assert.notEqual(changed.normalDutyEnd,r.normalDutyEnd);assert.equal(changed.evidence.presentation,'user_scenario');
 }
 assert.equal(m.regulationAircraftEvidence([{aircraftType:'A320'},{aircraftType:'B789'}]).group,'mixed');
 console.log('PASS automatic conditional scenario: one existing engine, explicit hypothesis/provenance, NB/WB/unknown, no monthly contamination, OP/PS, missing APZ/arrival, domestic/international postflight, delay and immutable limits, 3 zones; no legal authorization');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
