import assert from 'node:assert/strict';
import fs from 'node:fs';
import {loadClientModules} from './lib/ts-module-harness.mjs';
// Synthetic rosters only. Function and aircraft come from what the roster prints; the person's answer wins; the ACT follows both.
const data=new Map(),old={localStorage:globalThis.localStorage,window:globalThis.window};
globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};globalThis.window=new EventTarget();
const m=loadClientModules({files:['rosterCrewEvidence','crewProfile','cabinFunction','actRules','personalFixedPay'].map(n=>'client/src/lib/'+n+'.ts')});
try{
 const {printedCrewFunction,printedCrewFleet}=m.load('rosterCrewEvidence'),p=m.load('crewProfile'),{isCabinChief,currentCrewFunction}=m.load('cabinFunction'),{getLegalProfile,readStoredProfileFunction}=m.load('actRules'),{actEquipmentPay}=m.load('personalFixedPay');
 const leg=(aircraftType,extra={})=>({flightNumber:'LA9001',origin:'GRU',destination:'BSB',departureTime:'10:00',arrivalTime:'12:00',workType:'OP',aircraftType,...extra});
 const roster=(rawText,legs=[])=>({crewName:'PESSOA TESTE',crewId:'900001',base:'GRU',rank:'CCM',airline:'LATAM',month:12,year:2026,days:legs.map(item=>({date:'01/12/2026',type:'VOO',legs:[item]})),rawText});
 const header=(code,qualification='JJCC320')=>`Roster Report 01-Dec-2026 to 31-Dec-2026 PESSOA TESTE | 900001 | ${qualification} | GRU | ${code} FH : 60:00`;

 // Header of the publication, with and without the separator the import may lose.
 for(const [code,value] of [['CCM','ccm'],['CMS','cms'],['CM','cms'],['CC','cms'],['CP','captain'],['FO','copilot']])assert.equal(printedCrewFunction(roster(header(code))),value,code);
 for(const file of ['crew-roster-august-2026.txt','crew-roster-august-2026-current-p0.txt']){const text=fs.readFileSync('scripts/fixtures/'+file,'utf8');assert.equal(printedCrewFunction(roster(text)),'ccm',file);assert.equal(printedCrewFleet(roster(text)),'a320',file);}
 // rank is CCM in every synthetic roster: without printed evidence nothing is concluded.
 assert.equal(printedCrewFunction(roster('Tripulante: PESSOA TESTE - BP: 900001 - Base: GRU')),null);assert.equal(printedCrewFleet(roster('')),null);

 // Crew list beside each flight.
 const crew=(...members)=>members.map(([role,name,own],order)=>({role,name,order,isCurrentCrew:!!own}));
 const listed=(role,raw=role)=>roster(`Tripulações\n01/12 LA9001 CP OUTRA PESSOA ${raw} PESSOA TESTE`,[leg('320',{crew:crew(['CP','OUTRA PESSOA'],[role,'PESSOA TESTE',true])})]);
 assert.equal(printedCrewFunction(listed('CC')),'cms');assert.equal(printedCrewFunction(listed('FO')),'copilot');assert.equal(printedCrewFunction(listed('CCM')),'ccm');
 assert.equal(printedCrewFunction(listed('CCM','CM')),'cms','the import renames CM to CCM; the text decides');
 assert.equal(printedCrewFunction(roster(header('CCM'),[leg('320',{crew:crew(['CCM','PESSOA TESTE',true],['CCM','OUTRA PESSOA'])})])),null,'several CCM on one flight: not evidence of being the chief');
 assert.equal(printedCrewFunction(roster('',[leg('320',{crew:crew(['CP','PESSOA TESTE',true],['FO','PESSOA TESTE',true])})])),null,'two matches: undecided');

 // Aircraft: most of the operated flights; passenger flights and ties decide nothing.
 assert.equal(printedCrewFleet(roster('',[leg('320'),leg('789'),leg('788')])),'wide');assert.equal(printedCrewFleet(roster('',[leg('320'),leg('789')])),null);
 assert.equal(printedCrewFleet(roster('',[leg('E95'),leg('320',{workType:'PS'})])),'embraer');assert.equal(printedCrewFleet(roster('',[leg('XYZ')])),null);
 assert.equal(printedCrewFleet(roster('LA9002 OP GRU 10:00 BSB 12:00 12:30 295',[leg(undefined,{flightNumber:'LA9002'})])),'embraer','code the import does not keep');
 assert.equal(printedCrewFleet(roster('LA9002 PS GRU 10:00 BSB 12:00 12:30 295')),null);assert.equal(printedCrewFleet(roster(header('CP','JJCP789'))),'wide','qualification when no flight says it');

 // The agreement follows the roster; the person's answer wins and can be undone.
 data.set('crewcheck_auth_user',JSON.stringify({id:'SYN-A',role:'user'}));data.set('crewcheck_auth_token','SYN');data.set('crewcheck_profile_rank','Comissário(a) de voo');
 const captain=roster(header('CP'),[leg('E95')]);p.rememberRosterCrewProfile(captain);
 assert.equal(currentCrewFunction(),'captain');assert.match(getLegalProfile(captain).actName,/Pilotos/);assert.equal(readStoredProfileFunction(),'Comandante Embraer');assert.equal(isCabinChief(),false);assert(actEquipmentPay('captain','2026-12')>0);
 p.writeCrewFunction('cms');p.writeCrewFleet('a320');assert.match(getLegalProfile(captain).actName,/Comissários/);assert.doesNotMatch(readStoredProfileFunction(),/Embraer/);
 p.rememberRosterCrewProfile(captain);assert.equal(currentCrewFunction(),'cms','a new import never replaces the answer');
 p.writeCrewFunction('');p.writeCrewFleet('');assert.equal(currentCrewFunction(),'captain');assert.equal(p.currentCrewFleet(''),'embraer');
 p.rememberRosterCrewProfile(roster('sem função'));assert.equal(currentCrewFunction(),'captain','a roster that prints nothing keeps the last reading');
 p.rememberRosterCrewProfile(roster(header('CCM'),[leg('320')]));assert.equal(isCabinChief(),true);assert.match(getLegalProfile(captain).actName,/Comissários/);
 // Another account starts without this reading.
 data.set('crewcheck_auth_user',JSON.stringify({id:'SYN-B',role:'user'}));assert.equal(p.rosterCrewFunction(),null);assert.equal(currentCrewFunction(),'cms');
 console.log('PASS function and aircraft printed in the roster choose the agreement; the manual answer wins and can be undone');
}finally{m.cleanup();Object.assign(globalThis,old);}
