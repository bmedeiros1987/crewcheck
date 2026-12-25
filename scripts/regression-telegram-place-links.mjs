import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { pharmacyPlaceResults } from '../server/concierge/place-results.mjs';
import { telegramPlaceReply, telegramPlaceMessage, validatedPlaceRoute } from '../server/concierge/telegram-place-links.mjs';
import { conciergeHumanizeReplyV14408 } from '../server/v14408/concierge-human.mjs';
import { createTelegramMenu } from '../server/concierge/telegram-menu.mjs';
import { wellhubTelegramMessage } from '../shared/wellhub-unit-actions.mjs';

const mockedPlaces = Array.from({ length: 6 }, (_, index) => ({
  name: 'Local 😀 ' + index + ' é', address: 'Rua 🏥 中文',
  location: { latitude: -23 + index, longitude: -46 }, distanceKm: index, openNow: true,
}));
const richText = result => telegramPlaceMessage(result) || { text: result, entities: [] };
function verify(payload) {
  assert.equal(typeof payload.text, 'string');
  assert.ok(payload.text.length <= 3900);
  assert.doesNotMatch(payload.text, /[\uD800-\uDBFF]$/);
  assert.doesNotMatch(payload.text, /CC_ROUTE_/);
  assert.doesNotMatch(payload.text, /https:/);
  for (const item of payload.entities) {
    assert.equal(item.type, 'text_link');
    assert.equal(payload.text.slice(item.offset, item.offset + item.length), 'Ver rota');
    assert.equal(validatedPlaceRoute(item.url), item.url);
    const url = new URL(item.url);
    assert.deepEqual([...url.searchParams.keys()], ['api', 'destination']);
  }
  assert.equal((payload.text.match(/↗ Ver rota/g) || []).length, payload.entities.length);
}
for (const searchType of ['pharmacy', 'hospital']) {
  for (const expanded of [false, true]) {
    const results = pharmacyPlaceResults(mockedPlaces, { searchType, expanded, reference: 'Hotel 🧑🏽‍✈️ é' });
    const payload = richText(telegramPlaceReply(results, text => conciergeHumanizeReplyV14408(text, searchType)));
    assert.equal(payload.entities.length, expanded ? 6 : 3);
    assert.match(payload.text, /Horários informados pelo Google Maps/);
    if (searchType === 'hospital') assert.match(payload.text, /Em emergência, acione o serviço de emergência local/);
    verify(payload);
  }
}
for (const url of [
  'javascript:alert(1)', 'http://www.google.com/maps/dir/?api=1&destination=1,2',
  'https://evil.test/maps/dir/?api=1&destination=1,2', 'https://www.google.com.evil.test/maps/dir/?api=1&destination=1,2',
  'https://name@www.google.com/maps/dir/?api=1&destination=1,2', 'https://www.google.com/maps/dir/?api=1&destination=91,2',
  'https://www.google.com/maps/dir/?api=1&destination=1,181','https://www.google.com/maps/dir/?api=1&destination=,2',
  'https://www.google.com/maps/dir/?api=1&destination=1,2&origin=3,4', 'https://www.google.com/maps/dir/?api=1&destination=1,2&key=x',
  'https://www.google.com/maps/dir/?api=1&destination=1,2&account=x', 'https://www.google.com/maps/dir/?api=1&destination=1,2&utm_source=x',
  'https://www.google.com/maps/dir/?api=1&destination=1,2#tracking', 'https://www.google.com/maps/dir/?api=1&api=1',
]) assert.equal(validatedPlaceRoute(url), '');
const full = pharmacyPlaceResults(mockedPlaces, { expanded: true });
const ordinary = telegramPlaceReply({ ...full, places: [{ ...full.places[0], routeUrl: 'https://evil.test' }] });
assert.equal(typeof ordinary, 'string');
assert.doesNotMatch(ordinary, /Ver rota|evil/);
assert.equal(telegramPlaceMessage({reply:'Ver rota', entities:[{type:'text_link',offset:0,length:8,url:'https://evil.test'}]}), null);
const reordered = richText(telegramPlaceReply(full, text => text.split('\n\n').reverse().join('\n\n')));
verify(reordered); assert.equal(reordered.entities.length, 6);
const rewritten = richText(telegramPlaceReply(full, text => text.replace('↗ Rota:', 'Link:')));
verify(rewritten); assert.equal(rewritten.entities.length, 6);
for (let prefix = 3400; prefix <= 3910; prefix++) {
  verify(richText(telegramPlaceReply(full, text => 'x'.repeat(prefix) + text)));
}
const surrogate = richText(telegramPlaceReply(full, text => 'x'.repeat(3899) + '😀' + text));
assert.equal(surrogate.text.length, 3899); verify(surrogate);
console.log('PASS: pharmacy/hospital 3/6, actual humanizer, strict destinations, reordered/rewritten text and 511 UTF-16 boundary cases');

// Execute the actual materialized sender with fixture transport and menu guard.
const source = fs.readFileSync('server.mjs', 'utf8');
const extract = name => {
  const start = source.indexOf('async function ' + name + '(');
  assert.ok(start >= 0, name);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, name);
  return source.slice(start, end + 2);
};
const linked = telegramPlaceReply(full);
const keyboard = { keyboard: [[{ text: 'Menu' }]] };
let payload, sends = 0;
const menu = createTelegramMenu({});
const partner = { id:'synthetic-unit', name:'Unidade 🏋️ Teste', city:'Cidade Sintética', state:'CE', address:'Rua Exemplo 123', sourceUrl:'https://wellhub.com/pt-br/search/partners/synthetic-unit/', verifiedAt:'2026-10-10' };
const context = vm.createContext({
  crewcheckMenu: menu, telegramPlaceMessage, wellhubTelegramMessage, loadVerifiedWellhubPartners:()=>[partner],
  telegramApiUrl:()=> 'https://mock.invalid/sendMessage',
  fetch:async (url, options) => {
    assert.equal(url,'https://mock.invalid/sendMessage'); sends++; payload=JSON.parse(options.body);
    return {ok:true,status:200,json:async()=>({ok:true})};
  },
});
vm.runInContext(extract('sendTelegramMessage')+'\nthis.send=sendTelegramMessage;',context);
await context.send('mock-chat', linked, { reply_markup:keyboard, parse_mode:'HTML', entities:[{type:'bold',offset:0,length:1}] });
const native = telegramPlaceMessage(linked);
assert.equal(payload.text,native.text);assert.deepEqual(payload.entities,native.entities);
assert.deepEqual(payload.reply_markup,keyboard);assert.equal(payload.parse_mode,undefined);
assert.equal(payload.allow_paid_broadcast,undefined);verify(payload);
await context.send('mock-chat','Mensagem comum https://example.invalid',{parse_mode:'HTML'});
assert.equal(payload.text,'Mensagem comum https://example.invalid');assert.equal(payload.parse_mode,'HTML');assert.equal(payload.entities,undefined);
await context.send('mock-chat',{reply:'Ver rota',entities:[{type:'text_link',offset:0,length:8,url:'https://evil.test'}]});
assert.equal(payload.entities,undefined);
const gym = 'Academias · Cidade Sintética/CE · Silver+\n\n1. '+partner.name+'\nCondição: Agendamento obrigatório.\nFonte oficial: '+partner.sourceUrl+'\n\nCatálogo parcial; confirme acesso e condições.';
await context.send('mock-chat',gym,{reply_markup:keyboard});
assert.ok(payload.entities?.length===1);assert.equal(payload.text.slice(payload.entities[0].offset,payload.entities[0].offset+payload.entities[0].length),'Ficha e ações');
context.crewcheckMenu={markup:()=>null}; const before=sends;
assert.equal((await context.send('mock-chat',linked,{reply_markup:keyboard})).ok,false);assert.equal(sends,before);
console.log('PASS: materialized Telegram sender, rich links and existing Wellhub, keyboard and account guard; synthetic transport only');

// Execute the actual voice dispatch. Linked answers must be delivered as text
// once, without unnecessary audio/TTS; ordinary answers still use voice.
let answer=linked, audioCalls=0, voiceSends=[];
const voice=vm.createContext({
  telegramVoiceFileId:()=> 'mock-file',crewcheckSttConfigured:()=>true,telegramVoiceDuration:()=>1,
  showHumanRecordingAction:async()=>{},telegramGetFileInfo:async()=>({ok:true,filePath:'mock'}),
  telegramDownloadFile:async()=>({ok:true,buffer:Buffer.alloc(0)}),telegramVoiceFileName:()=> 'mock.ogg',telegramVoiceMime:()=> 'audio/ogg',
  transcribeTelegramAudio:async()=>({ok:true,text:'farmácias'}),
  telegramProfileForChatAsync:async()=>({chatId:'mock-chat',channel:'telegram'}),conciergeLoadSnapshot:async()=>({}),
  buildTelegramConciergeReply:async()=>answer,telegramPlaceMessage,
  sendHumanTelegramVoiceReply:async()=>{audioCalls++;return true;},
  conciergeReplyKeyboard:()=>keyboard,normalizeConciergeButtonText:s=>s,
  sendTelegramMessage:async (id,text,extra)=>voiceSends.push({id,text,extra}),
});
vm.runInContext(extract('handleTelegramVoiceMessage')+'\nthis.run=handleTelegramVoiceMessage;',voice);
assert.equal(await voice.run({chat:{id:'mock-chat'}}),true);
assert.equal(audioCalls,0);assert.equal(voiceSends.length,1);assert.equal(voiceSends[0].text,linked);assert.deepEqual(voiceSends[0].extra.reply_markup,keyboard);
answer='Resposta comum';assert.equal(await voice.run({chat:{id:'mock-chat'}}),true);assert.equal(audioCalls,1);assert.equal(voiceSends.length,1);
answer=ordinary;assert.equal(await voice.run({chat:{id:'mock-chat'}}),true);assert.equal(audioCalls,2);assert.equal(voiceSends.length,1);
console.log('PASS: actual voice handler keeps normal audio; linked POIs send once as text');
