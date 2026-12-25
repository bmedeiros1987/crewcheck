import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{pathToFileURL}from'node:url';import{build}from'esbuild';
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'home-authority-'));
try{
 await build({stdin:{contents:`export*from${JSON.stringify(root+'/client/src/lib/rosterImportOrder.ts')};export{homeOperationalRoster}from${JSON.stringify(root+'/client/src/lib/homeOperationalRoster.ts')};export{buildCanonicalRosterEvents}from${JSON.stringify(root+'/client/src/lib/canonicalRoster.ts')};export{selectNextFlight}from${JSON.stringify(root+'/client/src/lib/nextFlightGate.ts')};`,resolveDir:root},bundle:true,platform:'node',format:'esm',outfile:dir+'/actual.mjs',alias:{'@':root+'/client/src','@shared':root+'/shared'},logLevel:'silent'});
 const m=await import(pathToFileURL(dir+'/actual.mjs'));
 const day=(date,type='DO',legs=[])=>({date,type,pairingCode:type,legs,base:'AAA',rawText:'SYNTHETIC'}),leg=(flight='QA9901')=>({flightNumber:flight,origin:'BBB',destination:'AAA',departureTime:'13:40',arrivalTime:'15:40',workType:'OP'}),roster=days=>({crewId:'SYNTHETIC-OWNER',crewName:'SYNTHETIC OWNER',month:1,year:2033,base:'AAA',rawText:'SYNTHETIC',days});
 const next=r=>m.selectNextFlight(m.buildCanonicalRosterEvents(r).map(e=>({...e,canonical:e})),now),now=Date.parse('2033-01-20T12:00:00Z');
 // HOME reads the calendar's own days: the display window built from the two imports.
 const windowOf=(active,activeAt,saved,savedAt)=>({...active,days:m.resolveRosterDays([{roster:active,importedAt:activeAt},{roster:saved,importedAt:savedAt}]).days});
 const home=(active,activeAt,saved,savedAt)=>{const display=windowOf(active,activeAt,saved,savedAt),projection=m.homeOperationalRoster(active,display);assert.equal(next(projection.roster)?.flightNumber,next(display)?.flightNumber,'HOME and calendar agree');return{...projection,display};};
 const active=roster([day('20/01/2033'),day('01/02/2033','VC'),day('02/02/2033','VC')]),archived={...roster([day('20/01/2033'),day('01/02/2033','VOO',[leg()]),day('02/02/2033')]),month:2},before=JSON.stringify([active,archived]);
 assert.equal(next(archived)?.flightNumber,'QA9901','counterproof: the saved roster can contain a future flight');
 const vacationLast=home(active,2,archived,1);assert.equal(next(vacationLast.roster),null,'vacation published after the archived flight cannot disappear from automatic selection');assert.deepEqual(vacationLast.conflictDates,[]);
 const flightLast=home(active,1,archived,2);assert.equal(next(flightLast.roster)?.flightNumber,'QA9901','the roster imported last wins even over the active one');assert.deepEqual(flightLast.conflictDates,['2033-02-01','2033-02-02'],'the notice lists where it differs from the active roster');
 assert.equal(JSON.stringify([active,archived]),before,'neither source is mutated or saved');
 assert.equal(next(home(roster([day('20/01/2033')]),2,archived,1).roster)?.flightNumber,'QA9901','uncovered adjacent dates keep existing continuity');
 const operating=roster([day('01/02/2033','VOO',[leg('QA9902')])]),oldVacation=roster([day('01/02/2033','VC')]);assert.equal(next(home(operating,2,oldVacation,1).roster)?.flightNumber,'QA9902','authority is not a hardcoded vacation preference');
 const inferred=roster([{...day('01/02/2033'),continuityInferred:true}]);assert.equal(next(home(inferred,2,archived,1).roster)?.flightNumber,'QA9901','inferred rest cannot override a publication');
 const invalid=roster([day('31/02/2033','VC')]);assert.equal(next(home(invalid,2,archived,1).roster)?.flightNumber,'QA9901','invalid dates never roll into a different day');
 const otherYear=roster([day('01/02/2032','VC')]);assert.equal(next(home(otherYear,2,archived,1).roster)?.flightNumber,'QA9901','different years never alias');
 const duplicate=roster([day('01/02/2033','VOO',[leg('QA9902')]),day('01/02/2033','VOO',[leg('QA9903')])]);assert.equal(home(duplicate,2,archived,1).roster.days.filter(d=>d.date==='01/02/2033').length,2,'separate records on a day remain separate');
 const equivalent=roster(active.days.map(d=>({...d,rawText:'OTHER PRIVATE SOURCE TEXT'})));assert.deepEqual(home(active,1,equivalent,2).conflictDates,[],'raw text and unrelated metadata do not create operational conflict');
 // Without two trustworthy import times the month that owns the date decides.
 for(const[a,b]of[[null,1],[2,null],[1,1]])assert.equal(next(home(active,a,archived,b).roster)?.flightNumber,'QA9901','missing or tied import times fall back to the nominal month');
 assert.equal(m.rosterImportInstant('2033-01-20 12:00:00'),now,'zone-less database time is UTC');assert.equal(m.rosterImportInstant(''),null);assert.equal(m.rosterImportInstant('x'),null);
 // An offline open merges neighbouring days into the active roster; they are not its own publication.
 const merged=roster([...active.days,day('03/02/2033','VOO',[leg('QA9904')])]),february={...roster([day('03/02/2033','VC')]),month:2};assert(m.rosterContainsPublication(merged,active));assert(!m.rosterContainsPublication(active,merged));
 assert.equal(m.resolveRosterDays([{roster:merged,importedAt:2,stored:active},{roster:february,importedAt:1}]).days.at(-1).type,'VC','merged-in rows never inherit the active import time');
 assert.equal(m.homeOperationalRoster(active,active).roster,active,'no history keeps source identity');
 console.log('PASS real HOME operational authority: last import wins on HOME and calendar alike, adjacent continuity, inferred/invalid/date-year controls, multiple records, missing import times, merged neighbours and immutable sources',process.env.TZ);
}finally{fs.rmSync(dir,{recursive:true,force:true});}
