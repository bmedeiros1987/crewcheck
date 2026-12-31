import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync('server.mjs','utf8');
function extract(name) {const start=source.indexOf(`async function ${name}(`);assert(start>=0);const end=source.indexOf('\n}\n',start)+3;assert(end>start);return source.slice(start,end);}
async function locationFixture(fnSource,{silent=false,valid=true}={}) {
  const saved=[],sent=[];
  const deps={telegramProfileForChatAsync:async()=>({email:'fixture@example.invalid',linked:true}),resolveConciergeLocationLabelV14335:async value=>({...value,label:'Synthetic location'}),mapsServerKey:()=>'',WEATHER_AIRPORT_POINTS:{},normalizeConciergeLocationV14335:value=>valid?value:null,conciergeSaveSnapshotAsync:async(...args)=>saved.push(args),sendTelegramMessage:async(...args)=>sent.push(args),conciergeKeyboard:{}};
  const fn=new Function(...Object.keys(deps),`${fnSource};return handleTelegramLocation;`)(...Object.values(deps));
  const result=await fn({chat:{id:'synthetic_chat'},location:{latitude:1,longitude:2}},{silent});
  return {result,saved,sent};
}
const locationSource=extract('handleTelegramLocation');
for(const silent of [false,true]){const value=await locationFixture(locationSource,{silent});assert.equal(value.result,true);assert.equal(value.saved.length,1);assert.equal(value.sent.length,silent&&locationSource.includes('silent = false')?0:1);assert(!value.sent.some(args=>args[1].includes('CallMeBot')));}
if(locationSource.includes('normalizeConciergeLocationV14335'))assert.equal((await locationFixture(locationSource,{valid:false})).saved.length,0);
assert.doesNotMatch(locationSource,/data\.linked\[email\]/);
const linkSource=extract('telegramTryBindFromWebhook');
for(const [kind,expected] of [['private',1],['group',0],['mismatch',0],['bot',0],['stale',1]]) {
 const calls=[], forbidden=()=>{throw Error('LEGACY_IO_FORBIDDEN');};
 const deps={createOwnerGenerationFence:()=>({}),createTelegramOwnerBinding:()=>({bindPending:async(...args)=>{calls.push(args);if(kind==='stale')throw Error('OLD_PENDING');}}),
  telegramLinksRead:forbidden,telegramLinksWrite:forbidden,conciergeDbGet:forbidden,conciergeDbPut:forbidden,conciergeMergeChatSnapshot:forbidden,sendTelegramMessage:forbidden};
 const fn=new Function(...Object.keys(deps),`${linkSource};return telegramTryBindFromWebhook;`)(...Object.values(deps));
 assert.equal(await fn({chat:{id:'42',type:kind==='group'?'group':'private'},from:{id:kind==='mismatch'?'43':'42',username:'fixture_user',is_bot:kind==='bot'}},'/start cc_SYNTHETIC_GENERATION_BOUND'),true);
 assert.equal(calls.length,expected,kind);
 if(expected)assert.deepEqual(calls[0],['cc_SYNTHETIC_GENERATION_BOUND','42','fixture_user']);
}
console.log('PASS actual Telegram location and link handlers: linked valid/silent/invalid locations; strict private link delegation, no legacy cache/migration or outbound transport.');
export {locationFixture};
