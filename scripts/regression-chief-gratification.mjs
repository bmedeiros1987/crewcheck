import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {loadClientModules} from './lib/ts-module-harness.mjs';
// Invented base and legs: 40% of the base per duty (month of 30) + 10% of the KM pay flown as chief.
const modules=loadClientModules({files:['client/src/lib/chiefGratification.ts'],prefix:'chief-gratification-'});
const {estimateChiefGratification:estimate,parseChiefChoices:parse,withChiefChoice:choose,chiefLegKey,chiefKeyMonth,parseChiefMonths:months,withChiefMonth:month,resolveChiefLeg,estimateInstruction:teach}=modules.load('chiefGratification');
const leg=(duty,chief,production)=>({duty,chief,production}),near=(a,b)=>assert.ok(a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<1e-9),JSON.stringify(a));
near(estimate([leg('a',true,100),leg('a',true,50),leg('b',true,200)],3000),[50,5,60]);
near(estimate([leg('a',false,100),leg('a',true,50),leg('b',false,200)],3000),[0,45,0]);
near(estimate([leg('a',true,NaN),leg('a',true,50)],3000),[40,5]);
near(estimate([leg('a',false,100)],3000),[0]);
for(const base of [null,0,-1,NaN])assert.equal(estimate([leg('a',true,100)],base),null,'no base salary, no invented amount');
const key=chiefLegKey({iso:'2032-02-03',flight:'LA9001',route:'BSB \u2192 GRU'});
let raw=choose('',key,true);assert.deepEqual({...parse(raw)},{[key]:true});raw=choose(raw,key,false);assert.deepEqual({...parse(raw)},{[key]:false},'unmarking is remembered over the automatic answer');
for(const bad of ['','0','[]','{','null','{"a":"yes"}'])assert.deepEqual({...parse(bad)},{});
for(let i=0;i<1502;i++)raw=choose(raw,'2033-'+String(i).padStart(5,'0'),true);assert.equal(Object.keys(parse(raw)).length,1500);assert.equal(parse(raw)[key],undefined,'the oldest answers leave first');
// Chief profile: pre-marks regular flights only, and an explicit answer always wins.
const resolve=(choice,profile,markable,listedFirst=false)=>resolveChiefLeg({choice,profile,markable,listedFirst});
assert.equal(resolve(undefined,true,true),true);assert.equal(resolve(undefined,true,false),false,'extra or cancelled is never pre-marked');assert.equal(resolve(undefined,false,true),false,'the profile is never inferred');
assert.equal(resolve(false,true,true),false,'an exception survives the profile');assert.equal(resolve(true,false,true),true,'turning the profile off keeps the marked flights');assert.equal(resolve(undefined,false,true,true),true);
// The profile is said month by month; damaged or unknown values mean no month.
assert.equal(chiefKeyMonth(key),'2032-02');
let chosen=month('','2032-02',true);assert.deepEqual([...months(chosen)],['2032-02']);chosen=month(month(chosen,'2032-01',true),'2032-01',true);assert.deepEqual([...months(chosen)],['2032-01','2032-02']);
assert.deepEqual([...months(month(chosen,'2032-02',false))],['2032-01'],'turning one month off keeps the others');
for(const bad of ['','1','{}','[','null','[1,"2032-13","2032-2"]'])assert.deepEqual([...months(bad)],[]);
assert.deepEqual({...parse(choose('{"a":false,"z":true}',['a','b'],true))},{a:true,b:true,z:true},'mark all answers only for the given flights');
// Instruction (invented base): 20% of one day of a 30-day month, once per duty, only on marked legs.
const taught=(duty,marked)=>({duty,marked});
near(teach([taught('a',true),taught('a',true),taught('b',false),taught('c',true)],3000),[20,0,0,20]);
near(teach([taught('a',false),taught('a',true)],3000),[0,20]);
for(const base of [null,0,-1,NaN])assert.equal(teach([taught('a',true)],base),null,'unknown base stays unknown');
modules.cleanup();
// The salary the user types is read as money or refused, never guessed.
const {outputFiles}=await build({entryPoints:['client/src/lib/personalFixedPay.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {parseReais,actSalaryRole:role,actBasePay:actBase}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
for(const [text,value] of [['3.500,50',3500.5],['3500,5',3500.5],['3500.50',3500.5],['R$ 3.500',3500],['0',0]])assert.equal(parseReais(text),value,text);
for(const text of ['','abc','-1','1,2,3','3,500.50','1e5','99999999'])assert.equal(parseReais(text),null,text);
// ACT 2.3.2 by function: printed amount, then 2.09% and, from December 2026, 4.89%.
const roster={airline:'LA',rank:'CC'};
assert.equal(role(roster),'cabin');assert.equal(role(roster,'Comandante Embraer'),'captain');assert.equal(role(roster,'Copiloto'),'copilot');
for(const args of [[{...roster,airline:'QA'}],[{airline:'LA'}],[{...roster,rank:'?'}],[roster,'Piloto(a) - função pendente']])assert.equal(role(...args),null);
assert.equal(actBase('cabin','2026-11'),3076.64);assert.equal(actBase('cabin','2027-01'),3227.09);assert.equal(actBase('copilot','2026-11'),9732.85);assert.equal(actBase('captain','2026-11'),16727.07);
for(const args of [[null,'2026-12'],['cabin','2025-11'],['cabin','2027-12']])assert.equal(actBase(...args),null);
console.log('PASS chief gratification estimate: one share per duty, KM only as chief, reversible per leg, unknown base stays unknown');
