import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { createTelegramDeparture } from '../../server/concierge/telegram-departure.mjs';
import { createTelegramMenu } from '../../server/concierge/telegram-menu.mjs';
import { calculateDepartureWindow, matchesDepartureIntent } from '../../server/v1404/telegram-language.mjs';

const now = Date.parse('2026-12-25T15:30:00Z');
const point = { BSB:{lat:-15.8711,lon:-47.9186,city:'Brasília'}, JPA:{lat:-7.1484,lon:-34.9507,city:'João Pessoa'}, GRU:{lat:-23.4356,lon:-46.4731,city:'Guarulhos'} };
const profile = {channel:'telegram',chatType:'private',linked:true,chatId:'123',email:'fixture@example.test',accessKeyHash:'fixture-binding'};
const location = (airport='BSB', age=60_000) => ({latitude:point[airport].lat+0.04,longitude:point[airport].lon+0.03,source:'telegram',updatedAt:new Date(now-age).toISOString(),label:point[airport].city,nearestAirport:airport});
function fixture({loc=location(), origin='BSB', base='BSB', flight='LA1234', code='VOO', confirmed=true, apz=Date.parse('2026-12-25T16:50:00Z'), previous=null, canceled=false}={}) {
 let currentProfile={...profile}, t=now, calls=[], answer={minutes:30,distanceKm:12,trafficAware:true}, hook=null;
 const record={code,day:{base:origin},legs:flight?[{origin,destination:'GRU',flightNumber:flight}]:[],start:new Date(apz),end:new Date(apz+3_600_000),display:{publishedStart:apz,presentationConfirmed:confirmed,endConfirmed:true,cancelled:canceled}};
 let currentSnapshot={email:profile.email,key:profile.email,chatId:profile.chatId,accessKeyHash:profile.accessKeyHash,roster:{base,days:[{}]},preferences:{location:loc}};
 const programList=previous?[previous,record]:[record];
 const deps={getProfile:async()=>({...currentProfile}),loadSnapshot:async()=>structuredClone(currentSnapshot),
  accessMatches:(p,s)=>p.accessKeyHash===s.accessKeyHash,programs:()=>programList,airportPoints:point,
  travel:async(l,a)=>{calls.push({l,a});await hook?.();return answer;},calculateWindow:calculateDepartureWindow,now:()=>t};
 const controller=createTelegramDeparture(deps);
 const query=async(text='/saida',s=currentSnapshot,p=currentProfile)=>controller.reply(structuredClone(s),{...p},text);
 const msg=r=>controller.message(r);
 const body=r=>msg(r)?.text || r;
 const token=r=>msg(r)?.buttons.flat().find(b=>b.callback_data?.includes('saida_confirmar_'))?.callback_data.split(':').at(-1);
 const confirm=r=>query('/'+token(r));
 return {controller,query,msg,body,token,confirm,calls,record,
  setLocation:loc=>{currentSnapshot.preferences.location=loc;},setProfile:p=>{currentProfile=p;},
  setSnapshot:s=>currentSnapshot=s,getSnapshot:()=>currentSnapshot,getProfile:()=>currentProfile,
  advance:ms=>{t+=ms;},setAnswer:a=>answer=a,setHook:f=>hook=f,deps};
}
function noRoute(r,f,regex) {assert.match(f.body(r),regex);assert.equal(f.calls.length,0);assert.doesNotMatch(f.body(r),/^Saia às /m);}
for (const [name, loc, expected] of [
 ['missing',null,/Localização atual não confirmada/],['expired',location('BSB',6*60*60_000),/Localização atual não confirmada/],
 ['exactly 10 min',location('BSB',10*60_000),/Localização atual não confirmada/],['11 min',location('BSB',11*60_000),/Localização atual não confirmada/],['incompatible JPA',location('JPA'),/não é compatível/],
 ['future', location('BSB',-1000),/Localização atual não confirmada/],
 ['invalid coord',{...location(),latitude:null},/Localização atual não confirmada/],
]) test(name, async()=>{const f=fixture({loc});const r=await f.query();noRoute(r,f,expected);assert.match(f.body(r),/Brasília.*estimativa, não confirma sua posição física/);assert.equal(f.token(r),undefined);assert(f.msg(r).buttons.flat().some(b=>b.text.includes('Atualizar localização')));});
test('previous scheduled destination is estimate, not physical position',async()=>{
 const previous={day:{base:'BSB'},legs:[{origin:'BSB',destination:'JPA',flightNumber:'LA9999'}],end:new Date(now-3_600_000),display:{endConfirmed:true}};
 const f=fixture({loc:null,previous});const r=await f.query();noRoute(r,f,/Último destino previsto na escala: João Pessoa \(JPA\).*estimativa/);assert.doesNotMatch(f.body(r),/Você está|você está/);
});
test('recent point requires explicit one-time matching confirmation, route and safe Uber', async()=>{
 const f=fixture(); const prompt=await f.query(); noRoute(prompt,f,/Último ponto compartilhado.*Brasília/);assert(f.token(prompt));
 const token=f.token(prompt);assert(Buffer.byteLength('cc_nav:v1:'+'0'.repeat(24)+':'+token)<=64);
 const r=await f.confirm(prompt);assert.equal(f.calls.length,1);assert.equal(f.calls[0].a,'BSB');
 assert.match(f.body(r),/^🚗 Saída Inteligente\nSaia às 12:55 \(25\/12\/2026\)\nApresentação 13:50 \(25\/12\/2026, BSB\) · trajeto 30 min · margem 25 min\nVoo LA1234 · BSB → GRU/);
 assert.doesNotMatch(f.body(r),/Você está|Radar|portão|Saia de casa/);
 const uber=f.msg(r).buttons.flat().find(b=>b.url);assert(uber);const url=new URL(uber.url);
 assert.equal(url.origin,'https://m.uber.com');assert.equal(url.pathname,'/ul/');assert.equal(url.searchParams.get('pickup'),'my_location');
 assert.deepEqual([...url.searchParams.keys()],['action','pickup','dropoff[formatted_address]']);
 assert.match(url.searchParams.get('dropoff[formatted_address]'),/BSB.*Brasília/);assert.doesNotMatch(uber.url,/latitude|longitude|fixture|accessKey|price/);
 assert.match(f.body(r),/confira destino, origem e preço antes de confirmar/);
 assert.equal(await f.controller.canSend(profile.chatId,f.msg(r)),true);
 assert.match(f.body(await f.query('/'+token)),/Confirmação expirada/);assert.equal(f.calls.length,1);
});
for(const [name,change] of [
 ['expired',f=>f.advance(5*60_000+1)],
 ['changed GPS',f=>f.setLocation(location('JPA'))],
 ['changed roster',f=>{const s=f.getSnapshot();s.roster.base='GRU';f.setSnapshot(s);}],
 ['new query',async f=>{await f.query();}],
 ['refresh location',async f=>{await f.query('/saida_localizacao');}],
])test(name+' cannot authorize old point',async()=>{const f=fixture();const p=await f.query();await change(f);const r=await f.confirm(p);assert.equal(f.calls.length,0);assert.doesNotMatch(f.body(r),/^Saia às /m);});
test('A → B cannot use A confirmation or read A route',async()=>{
 const f=fixture(),p=await f.query();const original=f.getSnapshot();const b={...profile,email:'other@example.test',accessKeyHash:'other-binding'};
 f.setProfile(b);f.setSnapshot({...original,email:b.email,key:b.email,accessKeyHash:b.accessKeyHash});
 assert.match(f.body(await f.confirm(p)),/Confirmação expirada/);assert.equal(f.calls.length,0);
 assert.equal(await f.controller.canSend(profile.chatId,f.msg(p)),false);
});
test('foreign snapshot and group both denied',async()=>{
 const f=fixture();
 assert.match(f.body(await f.query('/saida',{...f.getSnapshot(),email:'other@example.test'})),/Não consegui confirmar/);
 assert.match(f.body(await f.query('/saida',f.getSnapshot(),{...profile,chatType:'group'})),/Não consegui confirmar/);
 assert.equal(f.calls.length,0);
});
for (const [name, fixtureOptions, expected] of [
 ['HSB',{code:'HSB',flight:null},/Sobreaviso em casa/],
 ['outside base',{origin:'JPA'},/fora da base.*hotel.*pickup.*não estão confirmados/],
 ['missing APZ',{confirmed:false},/Apresentação.*não confirmados/],
 ['cancelled',{canceled:true},/cancelada/],
 ['past APZ',{apz:now-20*60_000},/já passou/],
]) test(name,async()=>{const f=fixture(fixtureOptions);noRoute(await f.query(),f,expected);});
test('route fails or is incompatible, never fake time',async()=>{for (const route of [null,{minutes:30,distanceKm:300},{minutes:NaN,distanceKm:12}] ){const f=fixture(),p=await f.query();f.setAnswer(route);const r=await f.confirm(p);assert.equal(f.calls.length,1);assert.match(f.body(r),/Rota não confirmada/);assert.doesNotMatch(f.body(r),/^Saia às /m);}});
test('relinked or changed point during in-flight route never sends stale output',async()=>{for(const change of [f=>f.setLocation(location('JPA')),f=>f.setProfile({...profile,email:'other@example.test'}),async f=>{await f.query('/saida_localizacao');}] ){
 const f=fixture(), p=await f.query();f.setHook(()=>change(f));const r=await f.confirm(p);assert.equal(f.calls.length,1);assert.match(f.body(r),/mudou/);assert.doesNotMatch(f.body(r),/^Saia às /m);
}});
test('concurrent confirmation only calls route once',async()=>{const f=fixture(),p=await f.query();await Promise.all([f.confirm(p),f.confirm(p)]);assert.equal(f.calls.length,1);});
test('past departure advice is not an order to leave in the past',async()=>{const f=fixture({apz:now+5*60_000}),p=await f.query();const r=await f.confirm(p);assert.match(f.body(r),/Saída recomendada já passou/);});
test('short vs tomorrow and cross-day date explicitly displayed',async()=>{const f=fixture({apz:Date.parse('2026-12-26T03:10:00Z')});const p=await f.query();const r=await f.confirm(p);assert.match(f.body(r),/Saia às 23:15 \(25\/12\/2026\)/);assert.match(f.body(r),/Apresentação 00:10 \(26\/12\/2026/);});

if (process.argv.includes('--materialized')) test('actual wrapper, sender and menu button paths; no real transport',async()=>{
 const f=fixture(), source=fs.readFileSync('server.mjs','utf8');
 const extract=name=>{const a=source.indexOf('async function '+name+'('),b=source.indexOf('\n}',a);assert.ok(a>=0&&b>a,name);return source.slice(a,b+2);};
 let payloads=[], menu, id=10;
 const context=vm.createContext({stayMenuReply:async()=>({handled:false}),matchesDepartureIntent,crewcheckDeparture:f.controller,telegramApiUrl:()=> 'https://fixture.invalid/sendMessage',
   fetch:async(url,init)=>{assert.equal(url,'https://fixture.invalid/sendMessage');const body=JSON.parse(init.body);payloads.push({...body,message_id:++id});return {ok:true,status:200,json:async()=>({ok:true,result:{message_id:id,date:now/1000}})}; }});
 // The independent POI rich-link patch may be composed on the same base.
 if (source.includes('const placeRich = telegramPlaceMessage(text);')) context.telegramPlaceMessage=(await import('../../server/concierge/telegram-place-links.mjs')).telegramPlaceMessage;
 vm.runInContext([extract('buildTelegramConciergeReply'),extract('sendTelegramMessage'),'this.run=buildTelegramConciergeReply;this.send=sendTelegramMessage;'].join('\n'),context);
 menu=createTelegramMenu({profile:f.deps.getProfile,snapshot:f.deps.loadSnapshot,reply:context.run,send:context.send,answer:async()=>{}},()=>now);
 context.crewcheckMenu=menu;
 const p=await context.run('Que horas devo sair?',profile,f.getSnapshot());assert(f.token(p));assert.equal(f.calls.length,0);await context.send(profile.chatId,p,{reply_markup:{inline_keyboard:[[{text:'🏠 Início',callback_data:'cc_nav:entry:home'}]]}});
 const rendered=payloads.at(-1);assert.match(rendered.text,/Último ponto compartilhado/);const button=rendered.reply_markup.inline_keyboard.flat().find(b=>b.text.includes('Confirmar'));
 assert.match(button.callback_data,/^cc_nav:v1:[a-f0-9]{24}:saida_confirmar_[a-f0-9]{10}$/);assert(Buffer.byteLength(button.callback_data)<=64);
 const query={callback_query:{id:'fixture',from:{id:123},message:{message_id:rendered.message_id,chat:{id:123,type:'private'},text:rendered.text},data:button.callback_data}};
 await menu.callback(query);assert.equal(f.calls.length,1);assert.match(payloads.at(-1).text,/^🚗 Saída Inteligente\nSaia às /);
 assert(payloads.at(-1).reply_markup.inline_keyboard.flat().some(b=>b.url?.startsWith('https://m.uber.com/ul/')));
 await menu.callback(query);assert.equal(f.calls.length,1,'consumed button must not recover as ordinary query');
 const update=payloads.at(-1).reply_markup.inline_keyboard.flat().find(b=>b.text.includes('Atualizar localização'));
 await menu.callback({callback_query:{...query.callback_query,message:{...query.callback_query.message,message_id:payloads.at(-1).message_id},data:update.callback_data}});
 assert.match(payloads.at(-1).text,/clipe/);assert.equal(f.calls.length,1);
 // Current binding checked again at send time: old result must never leak.
 f.setProfile({...profile,email:'other@example.test'});
 const before=payloads.length;await context.send(profile.chatId,p,{});assert.equal(payloads.length,before);
});

if (process.argv.includes('--materialized')) test('canonical published APZ, never fallback to first leg',async()=>{
 const {conciergeJourneyProgramRecords} = await import('../../server/concierge/journey-programs.mjs');
 const f=fixture(), raw={date:'25/12/2026',dayNumber:25,month:12,year:2026,type:'VOO',pairingCode:'LA1234',dutyReport:'13:50',dutyDebrief:'17:00',
  dutyReportSource:'published',dutyDebriefSource:'published',base:'BSB',legs:[{flightNumber:'LA1234',origin:'BSB',destination:'GRU',departureTime:'14:50',arrivalTime:'16:30',workType:'OP'}]};
 const roster={month:12,year:2026,base:'BSB',days:[raw]};f.setSnapshot({...f.getSnapshot(),roster});
 const legacy=r=>r.days.map(d=>({day:d,legs:d.legs,code:d.pairingCode,startTime:d.dutyReport || d.legs[0].departureTime,endTime:d.dutyDebrief,start:new Date('2026-12-25T'+(d.dutyReport || d.legs[0].departureTime)+':00-03:00'),end:new Date('2026-12-25T17:00:00-03:00')}));
 const c=createTelegramDeparture({...f.deps,programs:r=>conciergeJourneyProgramRecords(r,legacy(r))});
 const before=await c.reply(f.getSnapshot(),profile,'/saida');
 assert.match(c.message(before).text,/13:50/);assert.doesNotMatch(c.message(before).text,/14:50/);
 // A leg departure has no authority to invent an APZ.
 delete raw.dutyReport;delete raw.dutyReportSource;
 const missing=await c.reply(f.getSnapshot(),profile,'/saida');assert.match(c.message(missing).text,/Apresentação.*não confirmados/);assert.equal(f.calls.length,0);
});
