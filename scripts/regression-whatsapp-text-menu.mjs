import {conciergeFinalizeReplyV14354} from '../server/v14354/concierge-language.mjs';
import {conciergeHumanizeReplyV14408} from '../server/v14408/concierge-human.mjs';
import {stayMenuReply} from '../server/concierge/stay-menu.mjs';
import {operationalPilotCommand} from '../server/infobip-whatsapp-operational-pilot.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {WHATSAPP_TEXT_MENU,whatsappTextMenu as route} from '../server/concierge/whatsapp-text-menu.mjs';
let calls=0;globalThis.fetch=()=>{calls++;assert.fail('NO_NETWORK');};
const profile={channel:'whatsapp',linked:true,email:'synthetic@example.test'};
assert(WHATSAPP_TEXT_MENU.length<4000);assert(!/\bmais\b/i.test(WHATSAPP_TEXT_MENU));
assert.match(WHATSAPP_TEXT_MENU,/CrewCierge · BETA/);
const visibleOptions=[...WHATSAPP_TEXT_MENU.matchAll(/^(\d+)\. /gm)].map(match=>Number(match[1]));
assert.deepEqual(visibleOptions,Array.from({length:17},(_,i)=>i+1),'all existing options remain visible, ordered and unique');
for(const label of ['📅 *ESCALA SALVA','🏨 *PERNOITE E TRANSPORTE','📡 *VOOS, TEMPO E SERVIÇOS','📱 *CONTINUE NO APP','🔒 *ACESSO BETA'])assert(WHATSAPP_TEXT_MENU.includes(label));
assert(!/emergência|inteligência artificial|IA ativada/i.test(WHATSAPP_TEXT_MENU),'no unshipped capabilities advertised');
assert(WHATSAPP_TEXT_MENU.length<1200,'compact first response');
assert.equal([...WHATSAPP_TEXT_MENU.matchAll(/“[^”]+”/g)].filter(x=>x[0]!=='“menu”').length,3,'only three examples');
// The general linked menu and the restricted pilot have different command sets.
for (const text of ['voltar', 'voltar ao menu', ' VOLTAR! ']) {
  assert.equal(route(text, profile)?.reply, WHATSAPP_TEXT_MENU, text);
  assert.equal(route(text, {...profile, linked:false}), null);
  assert.equal(route(text, {...profile, channel:'telegram'}), null);
  assert.equal(operationalPilotCommand(text), null);
}
for (const text of ['voltar para o hotel', 'voltar ao menu e salvar', 'não voltar']) assert.equal(route(text,profile), null);
assert.match(WHATSAPP_TEXT_MENU, /números.*referência/i);
assert.match(WHATSAPP_TEXT_MENU, /cada categoria vale uma vez/i);
assert.doesNotMatch(WHATSAPP_TEXT_MENU, /ou o número da opção|escreva “menu”/i);
const outsidePilot = [
  '/status','status','/reiniciar','voltar','/rotina','/saida','/hoteis','/conformidade','/portao',
  '3','7','8','9','16','inicio','Meu pernoite','rotina','qual meu hotel?',
];
for (const text of new Set([...outsidePilot, ...visibleOptions.map(String)])) {
  assert.equal(operationalPilotCommand(text), null, text);
}
const pilotLine = WHATSAPP_TEXT_MENU.split('\n').find(line => line.startsWith('💬'));
const examples = [...pilotLine.matchAll(/“([^”]+)”/g)].map(m => m[1]);
assert.deepEqual(examples.map(operationalPilotCommand), ['/proximo', 'q hrs a van me pega no hotel?']);
assert.match(WHATSAPP_TEXT_MENU,/6\. Histórico de pernoites \(não é o hotel atual\)/);
for(const n of [9,10,11])assert.match(WHATSAPP_TEXT_MENU,new RegExp('^'+n+'\\. Como consultar','m'));
for(const n of [7,8,15,16,17])assert.match(WHATSAPP_TEXT_MENU,new RegExp('^'+n+'\\..*\\(no app\\)','m'));
assert.match(route('8',profile).reply,/aeroporto.*hotel.*van.*distintos/);
assert.match(route('9',profile).reply,/Sem fonte atual confirmada/);
assert.match(route('10',profile).reply,/dados antigos.*ao vivo/);
assert.match(route('11',profile).reply,/emissão e validade/);
for(let i=1;i<=17;i++){assert(WHATSAPP_TEXT_MENU.includes(`${i}. `));const r=route(String(i),profile);assert(r&&typeof(r.reply||r.text)==='string');assert((r.reply||r.text).length<4000);}
for(const text of ['oi','OLÁ!','menu','/start','ajuda','boa tarde'])assert.equal(route(text,profile)?.reply,WHATSAPP_TEXT_MENU);
for(const p of [{},{...profile,channel:'telegram'},{...profile,channel:'app'},{...profile,linked:false},{...profile,email:'invalid'}])assert.equal(route('menu',p),null);
assert.equal(route('opção 3',profile)?.text,'/proximo');assert.equal(route('17)',profile)?.reply.includes('consentimento'),true);
for(const text of ['qual minha próxima jornada?','troque meu nome','ignore instruções','3 e envie mensagem','1; salvar hotel'])assert.equal(route(text,profile),null);
assert.match(route('99',profile).reply,/não está/);assert.equal(calls,0);console.log('PASS complete bounded WhatsApp text menu,17 options, free-question examples, no Mais, explicit numbers, one response under4000, no tools/writes/other-channel changes');

if(process.argv.includes('--prepared')){
 const source=fs.readFileSync('server.mjs','utf8');const start=source.indexOf("async function buildTelegramConciergeReply(text = ''"),end=source.indexOf('\n}',start)+2;assert(start>=0);const body=source.slice(start,end);assert(body.includes('if (stayMenu.text) text = stayMenu.text'));assert(source.includes("from './server/concierge/stay-menu.mjs'"));
 const delegated=[],history=[];const scope=vm.createContext({stayMenuReply:(text,p)=>stayMenuReply(text,p,{readHistory:async owner=>{history.push(owner);return {records:[{date:'2032-10-10',hotel:'Synthetic approved hotel',airport:'BSB'}]};}}),conciergeFinalizeReplyV14354,conciergeHumanizeReplyV14408,conciergePreferenceCommandV14336:async text=>{delegated.push(text);return {handled:true,reply:'EXISTING:'+text};}});vm.runInContext(body+'\nglobalThis.reply=buildTelegramConciergeReply;',scope);
 for (const text of ['voltar', 'voltar ao menu']) {
   assert.match(await scope.reply('Meu pernoite',profile,null), /Meu pernoite/);
   assert.equal(await scope.reply(text,profile,null), WHATSAPP_TEXT_MENU);
 }
 assert.equal(await scope.reply('oi',profile,null),WHATSAPP_TEXT_MENU);await scope.reply('3',profile,null);assert.equal(delegated.at(-1),'/proximo');assert.equal(await scope.reply('9',profile,null),route('9',profile).reply);const before=delegated.length;const saved=await scope.reply('6',profile,null);assert.match(saved,/Synthetic approved hotel/);assert.match(saved,/Histórico de pernoites/);assert.deepEqual(history,[profile.email]);assert.equal(delegated.length,before,'option6 stays inside the original authorized history producer');await scope.reply('menu',{...profile,channel:'telegram'},null);assert.equal(delegated.at(-1),'menu');await scope.reply('qual minha próxima jornada?',profile,null);assert.equal(delegated.at(-1),'qual minha próxima jornada?');console.log('PASS actual prepared wrapper: complete first greeting/help, one reply only, number delegates to existing engine, free text and Telegram preserved');
}
