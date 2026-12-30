import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createTelegramMenu, telegramStatusFromRoster } from '../server/concierge/telegram-menu.mjs';
import { createTelegramMenuTransport } from '../server/concierge/telegram-menu-transport.mjs';

// Execute the repository's dispatch, sender and status producers. Before
// preparation, reproduce the exact menu entry/markup and profile-provenance
// anchors from the existing materializers. No production endpoint is contacted.
const raw = fs.readFileSync('server.mjs','utf8');
const materializer = fs.readFileSync('scripts/telegram-concierge-menu/apply.mjs','utf8');
const provenance = fs.readFileSync('scripts/p1-concierge-stay-menu/apply.mjs','utf8');
const extract = (name) => {
  const match=raw.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}`));
  assert(match,name);return match[0];
};
let entry=extract('processTelegramUpdate'),sender=extract('sendTelegramMessage'),profileReader=extract('telegramProfileForChatAsync');
const prepared = entry.includes('await crewcheckMenu.text(');
const runtime = prepared ? raw.match(/const crewcheckMenu = createTelegramMenu\([\s\S]*?\n}\);/)[0] :
  materializer.match(/const runtime = `([\s\S]*?)`;/)[1].replaceAll('\\n','\n').trim();
assert(runtime.includes('telegramStatusFromRoster'));
if (!prepared) {
  const anchor='async function processTelegramUpdate(update = {}) {';
  const changed=anchor+'\n  if (await crewcheckMenu.callback(update)) return true;\n  if (await crewcheckMenu.text(update.message || {})) return true;';
  assert(materializer.includes("if (await crewcheckMenu.callback(update)) return true;\\n  if (await crewcheckMenu.text(update.message || {})) return true;"));
  entry=entry.replace(anchor,changed);
}
if (!sender.includes('crewcheckMenu.markup')) {
  assert(materializer.includes('extra = await crewcheckMenu.markup(chatId, extra);'));
  sender=sender.replace('async function sendTelegramMessage(chatId, text, extra = {}) {',
    "async function sendTelegramMessage(chatId, text, extra = {}) {\n  extra = await crewcheckMenu.markup(chatId, extra);\n  if (extra === null) return { ok: false, message: 'Contexto alterado.' };");
}
if (!profileReader.includes("channel: 'telegram'")) {
  assert(provenance.includes("channel: 'telegram', chatType: String(message?.chat?.type || '')"));
  profileReader=profileReader.replace('  const cached = telegramProfileForChat(message);',
    "  const cached = { ...telegramProfileForChat(message), channel: 'telegram', chatType: String(message?.chat?.type || '') };");
  profileReader=profileReader.replace("return { email: conciergeSafeKey(persisted.email)", "return { ...cached, email: conciergeSafeKey(persisted.email)");
}
assert(entry.includes('if (await crewcheckMenu.text(update.message || {})) return true;'));
assert(sender.includes('crewcheckMenu.markup'));
const clock=Date.parse('2026-12-25T12:00:00Z');
const account='synthetic@example.invalid', chatId='101', binding='synthetic-binding';
const day=(flight='LA1234')=>({date:'2026-12-25',year:2026,month:12,type:'VOO',pairingCode:'VOO',
  dutyReport:'13:50',dutyReportSource:'published',dutyDebrief:'18:00',dutyDebriefSource:'published',
  legs:[{flightNumber:flight,origin:'BSB',destination:'JPA',departureTime:'14:40',arrivalTime:'16:00',gate:'44'}]});
const body=(flight='LA1234')=>({email:account,chatId,accessKeyHash:binding,updatedAt:'2026-12-25T11:59:00Z',roster:{days:[day(flight)]}});
function harness(opts={}) {
 let count=0,reads=0,profiles=0,id=100,snapshot=Object.hasOwn(opts,'snapshot')?opts.snapshot:body(),who=account,secret=binding,linked=true;
 const calls=[],downstream=[],messages=new Map();
 const profile=(message)=>{
   profiles++;
   if(opts.ownerAt===profiles)who='other@example.invalid';
   if(opts.bindingAt===profiles)secret='other-binding';
   return {linked:opts.linked!==false&&linked,email:who,accessKeyHash:secret,chatId:String(message.chat.id)};
 };
 const fake=async(url,options)=>{
   assert(url.startsWith('https://fixture.invalid/'),'no real Telegram call');
   const method=url.split('/').at(-1),payload=JSON.parse(options.body);calls.push({method,payload});
   let result;
   if(method==='sendMessage') {result={message_id:++id,date:Math.floor(clock/1000),chat:{id:101,type:'private'},text:payload.text,reply_markup:payload.reply_markup};messages.set(result.message_id,result);}
   else {result=messages.get(payload.message_id);assert(result);if(method==='editMessageText')result.text=payload.text;result.reply_markup=payload.reply_markup;}
   return {ok:true,status:200,json:async()=>({ok:true,result:structuredClone(result)})};
 };
 const reject=()=>{throw Error('Unexpected provider, snapshot write or transport');};
 const env=vm.createContext({Date,crypto,Buffer,createTelegramMenu:deps=>createTelegramMenu(deps,()=>clock),createTelegramMenuTransport,telegramStatusFromRoster,
   telegramApiUrl:method=>'https://fixture.invalid/'+method,fetch:fake,telegramProfileForChat:profile,
   conciergeDbConfigured:()=>false,telegramLinkForChat:reject,telegramLinksRead:reject,telegramLinksWrite:reject,conciergeSafeKey:v=>String(v).trim().toLowerCase(),
   conciergeLoadSnapshot:async()=>{reads++;if(opts.throwRead)throw Error('unavailable');if(opts.revisionAt===reads)snapshot=body('LA9999');return structuredClone(snapshot);},
   conciergeInactiveCodes:new Set(['DO','DR','VC','OFF']),buildTelegramConciergeReply:reject,answerTelegramCallback:async()=>{},
   conciergeWeatherKeyboard:reject,conciergeSettingsKeyboard:{},sendHumanTelegramVoiceReply:reject,openEmergencyTelegramMenu:reject,buildDutyFacts:reject,
   handleTelegramWeatherCallback:async()=>false,handleTelegramCallCallback:async()=>false,handleV139Telegram:reject,
   handlePlatformVisitorTelegram:async(message)=>{downstream.push(message.text);return true;}});
 const statusFunctions=[...(raw.includes('function conciergeCareState(')?['conciergeCareCode','conciergeCareState']:[]),'conciergeAccessMatches','conciergeRosterDayParts','conciergeTime','conciergeProgramDate','conciergeProgramRecords','conciergeNextProgram'].map(extract);
 vm.runInContext([profileReader,...statusFunctions,sender,runtime,entry].join('\n'),env);
 const send=(text,type='private',from=101)=>env.processTelegramUpdate({message:{text,chat:{id:101,type},from:{id:from},message_id:++count,date:Math.floor(clock/1000)}});
 const latest=()=>[...messages.values()].at(-1);
 const press=async(label)=>{const m=latest(),button=m.reply_markup.inline_keyboard.flat().find(b=>b.text===label);assert(button,label);return env.processTelegramUpdate({callback_query:{id:'synthetic',from:{id:101},data:button.callback_data,message:structuredClone(m)}});};
 return {send,press,latest,calls,downstream,reads:()=>reads,setSnapshot:x=>{snapshot=x},revoke:()=>{linked=false},statusMessages:()=>calls.filter(x=>x.payload.text?.includes('CrewCierge · Status'))};
}
let cases=0,h;
for(const command of ['/menu','Menu','/inicio','início','/menu@CrewCiergeBot','voltar ao menu','🏠 Início']) {
 h=harness();await h.send(command);const status=h.latest();assert(status,'private /menu must deliver status before downstream routing');assert.match(status.text,/^📊 CrewCierge · Status/);assert.match(status.text,/LA1234 · BSB → JPA/);
 assert.match(status.text,/Apresentação: 13:50/);assert.match(status.text,/Portão na escala: 44 · Pode mudar/);assert.match(status.text,/Fonte: escala disponível no Concierge/);
 assert(status.reply_markup.inline_keyboard.flat().some(b=>b.text==='📅 Programação'));assert.equal(h.reads(),2);assert.deepEqual(h.downstream,[]);cases++;
}
h=harness();await h.send('/menu');await h.press('📅 Programação');h.setSnapshot(body('LA9999'));await h.press('🏠 Início');assert.match(h.latest().text,/LA9999/);assert.doesNotMatch(h.latest().text,/LA1234/);cases++;
h=harness();await h.send('/menu');await h.press('➕ Mais');await h.press('🔄 Atualizar');assert.match(h.latest().text,/Menu atualizado[\s\S]*LA1234/);cases++;
for(const opts of [{snapshot:null},{throwRead:true},{snapshot:{...body(),email:'other@example.invalid'}},{snapshot:{...body(),chatId:'202'}},{snapshot:{roster:body().roster}}]) {
 h=harness(opts);await h.send('/menu');assert.match(h.latest().text,/Escala indisponível/);assert.doesNotMatch(h.latest().text,/LA1234/);assert(h.latest().reply_markup.inline_keyboard.length>0);cases++;
}
for(const n of [2,3,4,5]) {h=harness({ownerAt:n});await h.send('/menu');assert.equal(h.statusMessages().length,0);cases++;}
h=harness({bindingAt:5});await h.send('/menu');assert.equal(h.statusMessages().length,0);cases++;
h=harness({revisionAt:2});await h.send('/menu');assert.equal(h.statusMessages().length,0);cases++;
for(const [text,type,from,opts] of [['/menu','group',101,{}],['/menu','private',202,{}],['/menu','private',101,{linked:false}],['/start cc_FAKE','private',101,{}],['/emergencia','private',101,{}],['/ajuda','private',101,{}]]) {
 h=harness(opts);await h.send(text,type,from);assert.deepEqual(h.downstream,[text]);assert.equal(h.reads(),0);assert.equal(h.statusMessages().length,0);cases++;
}
h=harness();let noReport=body();noReport.roster.days[0].dutyReportSource='estimated';h.setSnapshot(noReport);await h.send('/menu');assert.doesNotMatch(h.latest().text,/Apresentação:/);cases++;
console.log(`PASS home status through ${prepared?'prepared':'raw + exact materializer entry'} dispatch: ${cases} synthetic cases`);
