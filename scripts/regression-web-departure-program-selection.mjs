import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {loadClientModules,TYPE_ONLY_PDF_PARSER_STUB} from './lib/ts-module-harness.mjs';
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const classification={};vm.runInNewContext(compile(fs.readFileSync('client/src/lib/scheduleActivityClassification.ts','utf8')),{exports:classification});
const policy={};vm.runInNewContext(compile(fs.readFileSync('client/src/lib/airportDeparturePolicy.ts','utf8')),{exports:policy,require:()=>classification});
const home=fs.readFileSync(process.env.DEPARTURE_HOME_SOURCE||'client/src/pages/Home.tsx','utf8');
const ast=ts.createSourceFile('Home.tsx',home,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const names=['validDepartureClock','hasPublishedPresentationForDeparture','departurePresentationDateTime','departureEventCode','isDepartureRestEvent','isDepartureEligibleEvent','nextDepartureEvent','departureEventForContext','departureCivilDateLabel','eventStartDateTime','eventClockDate','smartDepartureEstimate','routeDurationMinutes','departurePositioningPlan'];
const functions=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&names.includes(node.name?.text)).map(node=>'export '+node.getText(ast)).join('\n');
const clockBasis=loadClientModules({prefix:'web-departure-clock-',stubs:TYPE_ONLY_PDF_PARSER_STUB,files:['client/src/lib/rosterClockBasis.ts']});
const selection={};let saved=0;
vm.runInNewContext(compile(functions),{exports:selection,Date,startInBrasiliaClock:clockBasis.load('rosterClockBasis').startInBrasiliaClock,isAirportDepartureEligible:policy.isAirportDepartureEligible,noFutureLeg:()=>({id:'none',placeholder:true}),transitDeparturePresentation:()=>null,departureRouteMismatch:()=>false,saveDepartureTravelMinutes:()=>saved++,readDepartureTravelMinutes:()=>22,defaultDepartureTravelMinutes:()=>35,eventRouteOrigin:()=> 'Synthetic origin',SMART_DEPARTURE_FLIGHT_THRESHOLD_KM:250,departureConfirmedSameDayPositioning:()=>false,nearestDepartureAirport:()=>null});
const harness=loadClientModules({prefix:'web-departure-selection-',stubs:TYPE_ONLY_PDF_PARSER_STUB,files:['client/src/lib/rosterContinuity.ts','client/src/lib/canonicalRoster.ts']});
try{
 const flightDay={date:'20/10/2026',type:'VOO',dayOfWeek:'ter',pairingCode:'TEST',dutyReport:'04:10',dutyReportSource:'published',dutyDebrief:'07:00',dutyDebriefSource:'published',rawText:'Voo publicado BSB GRU HOTEL TESTE',legs:[{flightNumber:'TEST0001',origin:'BSB',destination:'GRU',departureTime:'05:10',arrivalTime:'06:30',presentationTime:'04:10',workType:'OP'}]};
 const reserveDay={date:'25/10/2026',type:'ASB',dayOfWeek:'dom',pairingCode:'ASB',dutyReport:'06:30',dutyReportSource:'published',dutyDebrief:'12:30',dutyDebriefSource:'published',legs:[],base:'BSB'};
 const build=days=>harness.load('canonicalRoster').buildCanonicalRosterEvents({crewId:'synthetic',base:'BSB',month:10,year:2026,days}).map(canonical=>({id:canonical.id,kind:canonical.kind,day:canonical.publishedDay,canonical,leg:canonical.leg,origin:canonical.origin,destination:canonical.destination,flightNumber:canonical.flightNumber,presentation:canonical.presentation,departure:canonical.departure,arrival:canonical.arrival}));
 const events=build([flightDay,reserveDay]),flight=events.find(e=>e.kind==='flight'),reserve=events.find(e=>e.kind==='duty');assert(flight);assert(reserve);
 const before=JSON.stringify(events),now=new Date('2026-10-20T00:00:00-03:00');
 assert.equal(policy.isAirportDepartureEligible(flight),true);
 assert.equal(selection.nextDepartureEvent(events,now).id,flight.id,'published20Oct04:10 must precede25OctASB despite HOTEL free text');
 assert.equal(selection.departurePresentationDateTime(flight).toISOString(),'2026-10-20T07:10:00.000Z','canonical BRT clock must not use device timezone');
 const route={ok:true,durationSeconds:22*60,clientRouteState:'valid',clientTravelMode:'driving',clientOrigin:'Synthetic origin'};
 const estimate=selection.smartDepartureEstimate(flight,route,15,'driving');assert.equal(estimate.presentationLabel,'04:10');assert.equal(estimate.leaveLabel,'03:33');assert.equal(estimate.leaveDate.toISOString(),'2026-10-20T06:33:00.000Z');assert.equal(saved,1);
 assert.equal(selection.departureEventForContext(events,{programId:flight.id},now).id,flight.id);
 assert.equal(selection.departureEventForContext(events,{programId:'removed'},now).placeholder,true,'removed selected program must not substitute the next ASB');
 assert.equal(selection.departureEventForContext([reserve],{programId:flight.id},now).placeholder,true,'stale or other-owner scope is closed');
 assert.equal(selection.departureEventForContext(events,null,now).id,flight.id);
 assert.equal(selection.departureEventForContext(events,{programId:flight.id},new Date('2026-10-20T06:00:00-03:00')).placeholder,true,'already departed selection cannot recommend leaving');
 const stay={...flight,id:'stay',kind:'stay',day:{type:'LAYOVER',pairingCode:'HOTEL'},canonical:{...flight.canonical,kind:'stay'}};
 const homeStandby={...reserve,id:'home-standby',flightNumber:'HSB',day:{...reserve.day,type:'HSB',pairingCode:'HSB'},canonical:{...reserve.canonical,kind:'duty',code:'HSB'}};
 assert.equal(selection.isDepartureEligibleEvent(stay),false);assert.equal(selection.isDepartureEligibleEvent(homeStandby),false);
 assert.equal(selection.isDepartureEligibleEvent({...homeStandby,activated:true,airportAssignment:true}),true,'explicit airport activation keeps existing policy');
 const unassignedReserve={...homeStandby,flightNumber:'RES',day:{...homeStandby.day,type:'RES',pairingCode:'RES'},canonical:{...homeStandby.canonical,code:'RES'}};
 assert.equal(selection.isDepartureEligibleEvent(unassignedReserve),false);assert.equal(selection.isDepartureEligibleEvent(reserve),true);
 assert.equal(selection.isDepartureEligibleEvent({...flight,canonical:{...flight.canonical,showPresentation:false}}),false,'connection is not a second commute');
 const midnight={...flight,id:'midnight',presentation:'23:40',departure:'00:40',canonical:{...flight.canonical,startDateTime:'2026-10-21T03:40:00.000Z'}};
 assert.equal(selection.departurePresentationDateTime(midnight).toISOString(),'2026-10-21T02:40:00.000Z','presentation precedes next-day departure');
 const early={...flight,id:'early',presentation:'00:10',departure:'01:10',canonical:{...flight.canonical,startDateTime:'2026-10-20T04:10:00.000Z'}};
 const earlyEstimate=selection.smartDepartureEstimate(early,route,15,'driving');assert.equal(earlyEstimate.leaveLabel,'23:33');assert.match(selection.departureCivilDateLabel(early,earlyEstimate.leaveDate),/19 de outubro/,'leave calendar date may precede presentation date');
 for(const clock of ['24:00','12:99','unconfirmed'])assert.equal(selection.validDepartureClock(clock),false);
 const initializers=[];function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='departureEvent'&&node.initializer?.getText(ast).includes('departureEventForContext'))initializers.push(node.initializer.getText(ast));ts.forEachChild(node,visit);}visit(ast);assert.equal(initializers.length,1,'actual Home root resolves scoped departure once');
 const selectedFromWindow=new Function('events','rosterEvents','departureContext','departureEventForContext',`return (${initializers[0]});`)([reserve],events,{programId:flight.id},(items,context)=>selection.departureEventForContext(items,context,now));assert.equal(selectedFromWindow.id,flight.id,'explicit selection uses the displayed owner-fenced collection');
 // Actual canonical builder + plan + actual UI initializer, not a copied date formula.
 let leaveDayInitializer;function findLeaveDay(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='leaveDayLabel'&&node.initializer?.getText(ast).includes('positioningPlan.travelDate'))leaveDayInitializer=node.initializer.getText(ast);ts.forEachChild(node,findLeaveDay);}findLeaveDay(ast);assert(leaveDayInitializer);
 for(const [date,presentationAt,travelAt,label] of [
  ['08/03/2026','2026-03-09T02:30:00.000Z','2026-03-08T02:30:00.000Z','07 de março de 2026'],
  ['14/03/2027','2027-03-15T02:30:00.000Z','2027-03-14T02:30:00.000Z','13 de março de 2027'],
 ]){
  const dstDay={...flightDay,date,dutyReport:'23:30',dutyDebrief:'02:00',isNextDay:true,legs:[{...flightDay.legs[0],departureTime:'00:30(+1)',arrivalTime:'01:30(+1)',presentationTime:'23:30',isNextDay:true}]};
  const dst=build([dstDay]).find(e=>e.kind==='flight');assert(dst);
  assert.equal(selection.departurePresentationDateTime(dst).toISOString(),presentationAt);
  const plan=selection.departurePositioningPlan(dst,{...route,distanceMeters:300000},'Synthetic origin');
  assert.equal(plan.requiresFlight,true);assert.equal(plan.sameDayConfirmed,false);
  assert.equal(plan.travelDate.toISOString(),travelAt,'previous BRT civil day must not use a device-local DST setter: '+date);
  const leaveDay=new Function('positioningPlan','positioningUnresolved','event','estimate','departureCivilDateLabel',`return (${leaveDayInitializer});`)(plan,false,dst,selection.smartDepartureEstimate(dst,route,15),selection.departureCivilDateLabel);
  assert.ok(leaveDay.includes(label),'actual previous-day UI expression must show '+label+' in every device zone');
 }
 assert.equal(JSON.stringify(events),before,'selection and estimate cannot mutate the roster');
 console.log('PASS real web departure helpers/builder:20Oct04:10 before25OctASB, HOTEL annotation, explicit BRT instants/labels, midnight, real rest, reserve/home standby, removed/past context closed, displayed window,300km positioning previous BRT civil day across DST, immutable fixtures; TZ='+process.env.TZ);
}finally{harness.cleanup();}
