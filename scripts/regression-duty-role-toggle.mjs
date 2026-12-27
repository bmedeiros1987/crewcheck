import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {build} from 'esbuild';
// Synthetic legs only. The duty card and the salary forecast must read the same answer for a flight.
const dir=fs.mkdtempSync(path.join(process.cwd(),'.duty-role-'));
try{
 const out=path.join(dir,'fixture.cjs');
 await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {DutyRoleToggle} from './client/src/components/roster/DutyRoleToggle';export * from './client/src/lib/chiefGratification';export {searchMenuTargets} from './client/src/lib/menuNestedSearch';export const render=(legs,roleOf)=>renderToStaticMarkup(React.createElement(DutyRoleToggle,{legs,roleOf}));`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile:out,jsx:'automatic',alias:{'@':path.resolve('client/src')},loader:{'.css':'empty'},logLevel:'silent'});
 const m=createRequire(import.meta.url)(out);
 const leg=(flightNumber,extra={})=>({id:flightNumber,flightNumber,origin:'BSB',destination:'GRU',...extra});
 const role=(event,choices={},months=[],facts={})=>({...m.flightRole(event,{iso:'2032-02-03',extra:false,listedFirst:false,...facts},choices,months),instructing:false});
 const key='2032-02-03|QA1|BSB→GRU';
 assert.deepEqual(role(leg('QA1')),{legKey:key,chiefMarkable:true,chiefEligible:false,instructing:false});
 assert.equal(role(leg('QA1')).legKey,m.chiefLegKey({iso:'2032-02-03',flight:'QA1',route:'BSB → GRU'}),'answers already saved in Extrato keep their key');
 assert.equal(role(leg('QA1'),{[key]:true}).chiefEligible,true);assert.equal(role(leg('QA1'),{[key]:false},['2032-02']).chiefEligible,false,'an exception wins over the month');
 assert.equal(role(leg('QA1'),{},['2032-02']).chiefEligible,true);assert.equal(role(leg('QA1'),null,['2032-02']).chiefEligible,false,'no cabin profile, no month answer');
 assert.equal(role(leg('QA1'),{},['2032-02'],{extra:true}).chiefMarkable,false);assert.equal(role(leg('QA1',{status:'Cancelado'})).chiefMarkable,false);
 const two=[leg('QA1'),leg('QA2')],show=(choices,facts)=>m.render(two,event=>role(event,choices,[],facts));
 const off=show({});assert.match(off,/aria-pressed="false"[^>]*>.*Chefe nesta jornada/);assert.doesNotMatch(off,/Chefe no voo|Instrução/,'one button until it is used');
 const some=show({[key]:true});assert.match(some,/aria-pressed="mixed"/);assert.match(some,/1 de 2 voos/);assert.match(some,/aria-label="Chefe no voo QA2" aria-pressed="false"/);
 assert.match(show({[key]:true,'2032-02-03|QA2|BSB→GRU':true}),/cc-duty-role-main" aria-pressed="true"/);
 assert.equal(show({},{extra:true}),'','nothing to mark on extra flights');
 assert.doesNotMatch(some,/Chefia/);
 assert.equal(m.searchMenuTargets('voei de chefe',['cockpit'])[0].id,'chief-duty');
 // One rule, two readers.
 const home=fs.readFileSync('client/src/pages/Home.tsx','utf8');
 assert.equal((home.match(/= flightRole\(event, /g)||[]).length,2);assert.doesNotMatch(home,/resolveChiefLeg/);
 assert.match(fs.readFileSync('scripts/roster-startup/home-continuity.mjs','utf8'),/flightRoleOf=\{homeFlightRole\}/);
 console.log('PASS duty role: one tap per duty, exceptions per flight, same answer as the salary forecast');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
