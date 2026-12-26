import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelegramMenu, menuTemplate, telegramGateChoices, publicFlightSearchUrl} from '../../server/concierge/telegram-menu.mjs';
import {conciergeFlightChoices} from '../../shared/concierge-flight-query.mjs';

const now = Date.parse('2032-12-20T12:00:00Z'), owner = 'crew@example.invalid';
const leg=(flightNumber,origin,destination,departureTime,arrivalTime,gate)=>({flightNumber,origin,destination,departureTime,arrivalTime,gate});
const today=[leg('LA1234','BSB','JPA','13:00','15:00','8'),leg('LA2345','JPA','BSB','16:00','18:00','<private>')];
const tomorrow=leg('LA3456','BSB','GRU','10:00','12:00','32');
const roster={days:[{date:'2032-12-20',legs:today},{date:'2032-12-21',legs:[tomorrow]}]};
const makeEvent=(id,date,l,utc)=>({id,date,kind:'flight',flightNumber:l.flightNumber,origin:l.origin,destination:l.destination,startDateTime:utc,leg:l});
const events=[makeEvent('a','2032-12-20',today[0],'2032-12-20T16:00:00.000Z'),makeEvent('b','2032-12-20',today[1],'2032-12-20T19:00:00.000Z'),makeEvent('c','2032-12-21',tomorrow,'2032-12-21T13:00:00.000Z')];
const choices=(r=roster,e=events)=>conciergeFlightChoices(r,e,now);

test('picker uses exact date, route and published instant; never promotes hint',()=>{
 const result=choices();
 assert.deepEqual(result.map(x=>x.flight),['LA1234','LA2345']);
 assert.equal(result[0].gate,'8'); assert.equal(result[1].gate,'');
 assert.equal(choices(roster,[{...events[0],startDateTime:'2032-12-21T16:00:00.000Z'}]).length,0);
 assert.equal(choices(roster,[{...events[0],leg:{...today[0],departureTime:'12:00'}}]).length,0);
 const duplicate=leg('LA1234','JPA','BSB','18:30','20:00','7');
 const ambiguous=choices({days:[{date:'2032-12-20',legs:[...today,duplicate]}]},[...events,makeEvent('d','2032-12-20',duplicate,'2032-12-20T21:30:00.000Z')]);
 assert.equal(ambiguous.filter(x=>x.flight==='LA1234').length,2);
 assert(ambiguous.filter(x=>x.flight==='LA1234').every(x=>!x.unique));
 assert.deepEqual(telegramGateChoices({}, {roster}, new Date(now),{accessMatches:()=>false,canonicalEvents:()=>assert.fail('private')}),[]);
});

test('public handoff encodes only a valid user-selected flight',()=>{
 assert.equal(publicFlightSearchUrl('G3 1234'),'https://www.google.com/search?q=G31234%20status%20do%20voo%20port%C3%A3o');
 for(const x of ['123456','LA1234&cookie=secret','https://evil.invalid','LA1234 JPA','LA']) assert.equal(publicFlightSearchUrl(x),'');
});

function fixture() {
 let email=owner, key='binding', snapshot={email:owner,chatId:'101',updatedAt:'2032-12-20T11:00:00Z',roster}, id=100;
 const sent=[],calls=[],answers=[]; let menu;
 const profile=()=>({linked:true,channel:'telegram',chatType:'private',chatId:'101',email,accessKeyHash:key});
 menu=createTelegramMenu({
  profile:async()=>profile(),snapshot:async()=>structuredClone(snapshot),
  gateChoices:(profile,snap,at)=>telegramGateChoices(profile,snap,at,{accessMatches:()=>profile.email===snap.email,canonicalEvents:()=>events}),
  answer:async(id,text)=>answers.push(text),
  reply:async(command,profile,snap)=>{assert.equal(profile.email,snap.email);calls.push(command);return 'Fonte sintética: portão 8';},
  send:async(chat,text,extra)=>{const decorated=await menu.markup(chat,extra);if(!decorated)return {ok:false};const m={message_id:++id,date:Math.floor(now/1000),chat:{id:101,type:'private'},text,reply_markup:decorated.reply_markup};sent.push(m);return{ok:true,data:{result:m}};}
 },()=>now);
 const message=text=>({chat:{id:101,type:'private'},from:{id:101},text,message_id:++id,date:Math.floor(now/1000)});
 const press=(m,label,from=101)=>{const data=m.reply_markup.inline_keyboard.flat().find(b=>b.text===label).callback_data;return menu.callback({callback_query:{id:'fixture',data,from:{id:from},message:m}});};
 return {menu,sent,calls,answers,message,press,latest:()=>sent.at(-1),change:()=>{snapshot={...snapshot,updatedAt:'2032-12-20T11:30:00Z'}},relink:()=>{email='other@example.invalid';key='new'}};
}
test('today picker is private; opening and public manual search never dispatch providers',async()=>{
 const h=fixture();assert.equal(await h.menu.text(h.message('/portao')),true);
 const root=h.latest();assert.match(root.text,/LA1234.*Portão na escala 8/);assert.doesNotMatch(root.text,/LA3456|private/);
 assert.equal(h.calls.length,0);
 await h.press(root,'✈️ LA1234 · BSB→JPA');assert.deepEqual(h.calls,['/portao LA1234']);
 // Once consumed, a dynamic ticket cannot recover, even for the same owner.
 await h.press(root,'✈️ LA1234 · BSB→JPA');assert.equal(h.calls.length,1);
 await h.menu.text(h.message('/portao'));await h.press(h.latest(),'🔎 Digitar outro voo');
 await h.menu.text(h.message('AA1234'));
 assert.match(h.latest().text,/Consulta pública/);assert.match(h.latest().reply_markup.inline_keyboard[0][0].url,/AA1234/);
 assert.equal(h.calls.length,1);
});
test('changed roster and relink invalidate previously selected flight buttons',async()=>{
 const h=fixture();await h.menu.text(h.message('/portao'));let root=h.latest();h.change();
 await h.press(root,'✈️ LA1234 · BSB→JPA');assert.equal(h.calls.length,0);
 root=h.latest();h.relink();await h.press(root,'✈️ LA1234 · BSB→JPA');assert.equal(h.calls.length,0);
 assert.equal(await h.menu.text({...h.message('/portao'),chat:{id:-1,type:'group'}}),false);
});

test('same roster at origin midnight rejects old same-number occurrence and selects only new leg',async()=>{
 const {matchDisplayedConciergeFlight}=await import('../../shared/concierge-flight-query.mjs');
 const late=leg('LA1234','BSB','JPA','23:55','00:30','8');
 const next=leg('LA1234','BSB','GRU','00:20','01:45','12');
 const r={days:[{date:'2032-12-20',legs:[late]},{date:'2032-12-21',legs:[next]}]};
 const e=[makeEvent('late','2032-12-20',late,'2032-12-21T02:55:00.000Z'),makeEvent('next','2032-12-21',next,'2032-12-21T03:20:00.000Z')];
 const today=conciergeFlightChoices(r,e,Date.parse('2032-12-21T02:50:00.000Z'));
 const tomorrow=conciergeFlightChoices(r,e,Date.parse('2032-12-21T03:05:00.000Z'));
 assert.equal(today.length,1);assert.equal(tomorrow.length,1);
 assert.equal(today[0].destination,'JPA');assert.equal(tomorrow[0].destination,'GRU');
 assert.equal(matchDisplayedConciergeFlight(today[0],tomorrow),null);
 assert.deepEqual(matchDisplayedConciergeFlight(tomorrow[0],tomorrow),tomorrow[0]);
 assert.equal(matchDisplayedConciergeFlight({...tomorrow[0],scheduledDepartureUtc:'2032-12-21T03:30:00.000Z'},tomorrow),null);
 assert.equal(matchDisplayedConciergeFlight({...tomorrow[0],unique:false},tomorrow),null);
});

test('manual context is strict and never silently aliases an occurrence',async()=>{
 const {parseManualFlightQuery,matchManualFlightQuery}=await import('../../shared/concierge-flight-query.mjs');
 const q=parseManualFlightQuery('LA 1234 JPA 27/12');
 assert.deepEqual(parseManualFlightQuery('do voo LA 1234 JPA 27/12'),q);
 assert.equal(q.flight,'LA1234');assert.equal(q.origin,'JPA');assert.equal(q.dateText,'27/12');
 assert.match(decodeURIComponent(q.url),/LA1234 JPA 27\/12/);
 assert.equal(matchManualFlightQuery(q,choices()),null);
 assert.equal(matchManualFlightQuery(parseManualFlightQuery('LA1234 JPA 2032-12-20'),choices()),null);
 assert.equal(matchManualFlightQuery(parseManualFlightQuery('LA1234 BSB 2032-12-21'),choices()),null);
 assert.equal(matchManualFlightQuery(parseManualFlightQuery('LA1234 BSB 20/12'),choices()),null);
 assert.equal(matchManualFlightQuery(parseManualFlightQuery('LA1234 BSB 20/12/2032'),choices())?.eventId,'a');
 assert.equal(matchManualFlightQuery(parseManualFlightQuery('LA1234'),choices())?.eventId,'a');
 for(const x of ['LA1234 JPA 31/02','LA1234 BSB 2026-02-29','LA1234 JPA amanhã','LA1234 BSB 20/12/2032 abc','LA1234 JPA &x=1','123456','LA1234\nJPA']) assert.equal(parseManualFlightQuery(x),null,x);
});
test('Telegram contextual flow preserves date and origin in fallback, rejects other occurrence and forwards exact context',async()=>{
 const h=fixture();
 await h.menu.text(h.message('/portao'));await h.press(h.latest(),'🔎 Digitar outro voo');
 await h.menu.text(h.message('LA1234 JPA 27/12'));
 assert.match(h.latest().text,/LA1234 · JPA · 27\/12/);
 assert.match(h.latest().text,/Portão não confirmado aqui/);assert.match(h.latest().text,/Informe o ano/);
 assert.match(decodeURIComponent(h.latest().reply_markup.inline_keyboard[0][0].url),/LA1234 JPA 27\/12/);
 assert.deepEqual(h.calls,[]);
 for(const request of ['/portao LA1234 JPA 20/12/2032','/portao LA1234 BSB 21/12/2032','/portao LA1234 BSB 20/12','/portao LA1234 BSB 31/02/2032']){
   assert.equal(await h.menu.text(h.message(request)),true);assert.deepEqual(h.calls,[]);
 }
 await h.menu.text(h.message('/portao LA1234 BSB 20/12/2032'));
 assert.deepEqual(h.calls,['/portao LA1234 BSB 20/12/2032']);
 await h.menu.text(h.message('portão do voo LA1234 BSB 20/12/2032'));
 assert.deepEqual(h.calls,['/portao LA1234 BSB 20/12/2032','/portao LA1234 BSB 20/12/2032']);
});
