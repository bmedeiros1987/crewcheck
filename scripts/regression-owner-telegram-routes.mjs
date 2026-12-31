import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import ts from 'typescript';
const ast=ts.createSourceFile('server.mjs',fs.readFileSync('server.mjs','utf8'),99,true,ts.ScriptKind.JS);
const names=['handleTelegramLinkStart','handleTelegramLinkStatus','handleTelegramWebhook','telegramTryBindFromWebhook','handleTelegramSend','handleAlarmTest','dispatchOwnerTelegramMessage'];
const code=names.map(name=>{const f=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert(f,name);return f.getText(ast);}).join('\n');
const forbidden=()=>{throw Error('LEGACY_IO_FORBIDDEN');};
function fixture(options={}){
 const calls=[],owner={current:async()=>options.current!==false,loadLink:async()=>options.link||null,loadSnapshot:async()=>options.snapshot?{snapshot:options.snapshot}:null};
 const status={};const scope=vm.createContext({crypto,Buffer,URL,crewcheckAlarmTestRateLimit:new Map(),crewcheckRateLimit:()=>0,cleanVoiceCallText:x=>x,telegramConfigured:()=>true,telegramBotUsername:()=> 'fixture_bot',envAny:()=>options.noSecret?'':'synthetic-secret',
  telegramRequestUser:()=>({authenticated:options.auth!==false,email:'fixture@example.invalid'}),readJsonBody:async req=>{calls.push('read');return req.body||{};},
  createRadarConciergeFence:()=>owner,createOwnerGenerationFence:()=>({}),createTelegramOwnerBinding:()=>({createPending:async()=>{calls.push('create');if(options.pendingConflict)throw Object.assign(Error('private'),{status:409});return {code:'cc_generation_synthetic'};},bindPending:async(...args)=>calls.push(['bind',...args])}),
  createOwnerTelegramMessageSender:()=>async(_req,text,opts)=>{calls.push(['send',text,opts?.expectedChatId]);return {ok:true,accepted:true,received:null,deliveryUnknown:false};},
  fetch:forbidden,consumePlatformUsage:forbidden,refundPlatformUsage:forbidden,sendTelegramVoiceCall:forbidden,sendAdminPhoneCall:forbidden,
  crewcheckTelegramUpdateClaim:()=>true,crewcheckMenu:{interrupt:async()=>{}},handleV139Telegram:async()=>false,
  sendJson:(_res,s,b)=>{status.s=s;status.b=b;return status;},setImmediate:fn=>{fn();},processTelegramUpdate:async()=>{calls.push('dispatch');},console,
  telegramLinksRead:forbidden,telegramLinksWrite:forbidden,conciergeDbGet:forbidden,conciergeDbPut:forbidden,conciergeMergeChatSnapshot:forbidden,sendTelegramMessage:forbidden});
 vm.runInContext(code,scope);return {scope,calls,status};
}
test('link start requires auth and webhook configured, emits code only on current session',async()=>{
 for(const [options,expected,created] of [[{},200,true],[{auth:false},401,false],[{noSecret:true},503,false],[{pendingConflict:true},409,true],[{current:false},401,true]]){
  const f=fixture(options),r=await f.scope.handleTelegramLinkStart({method:'POST'},null);
  assert.equal(r.s,expected);assert.equal(f.calls.includes('create'),created);assert.equal(Boolean(r.b.code),expected===200);assert.doesNotMatch(JSON.stringify(r.b),/private|fixture@example.invalid/);
 }
});
test('status never returns another code binding or replaced generation, no username provider fallback',async()=>{
 const link={email:'fixture@example.invalid',chatId:'42',code:'cc_current',username:'fixture_user'};
 for(const [options,code,expected,linked] of [[{link},'cc_current',200,true],[{link},'cc_old',200,false],[{link,current:false},'',401,false],[{auth:false,link},'',401,false]]){
  const f=fixture(options),r=await f.scope.handleTelegramLinkStatus({},null,new URL('https://fixture.invalid/?code='+code));
  assert.equal(r.s,expected);assert.equal(r.b.linked,linked);assert.equal(Boolean(r.b.chatId),linked);assert.equal(Boolean(r.b.callMeBotReady),false);
 }
});
test('webhook rejects missing/invalid secret before reading body or queueing',async()=>{
 for(const [options,header,expected] of [[{noSecret:true},'synthetic-secret',403],[{},'wrong',403],[{},'',403],[{},'synthetic-secret',200]]){
  const f=fixture(options);
  await f.scope.handleTelegramWebhook({method:'POST',headers:{'x-telegram-bot-api-secret-token':header},body:{synthetic:true}},null);
  assert.equal(f.status.s,expected);assert.equal(f.calls.includes('read'),expected===200);assert.equal(f.calls.includes('dispatch'),expected===200);
 }
});
test('private origin binds only exact start code; old code denial never invokes legacy store',async()=>{
 const f=fixture();
 assert.equal(await f.scope.telegramTryBindFromWebhook({chat:{id:'42',type:'group'},from:{id:'42'}},'/start cc_generation_synthetic'),true);
 assert.equal(await f.scope.telegramTryBindFromWebhook({chat:{id:'42',type:'private'},from:{id:'42'}},'/start cc_generation_synthetic extra'),false);
 assert.equal(await f.scope.telegramTryBindFromWebhook({chat:{id:'42',type:'private'},from:{id:'42'}},'/start cc_generation_synthetic'),true);
 assert.deepEqual(f.calls,[['bind','cc_generation_synthetic','42','']]);
});

test('direct app send never honors supplied destination or access-key-only identity',async()=>{
 for(const [opts,body,expected,sends] of [[{}, {text:'test'},200,1],[{}, {text:'test',chatId:'42'},400,0],[{auth:false},{text:'test'},401,0]]){
  const f=fixture(opts);await f.scope.handleTelegramSend({method:'POST',body},null);
  assert.equal(f.status.s,expected);assert.equal(f.calls.filter(c=>Array.isArray(c)&&c[0]==='send').length,sends);
 }
});
test('alarm permits only fenced message: paid and mixed channels fail closed; old chat id assertion only',async()=>{
 for(const [opts,body,expected,sends] of [[{}, {testType:'telegram-message',chatId:'42',phone:'',message:'test'},200,1],[{}, {testType:'selected',channel:'ambos'},503,0],[{}, {testType:'telegram-call'},503,0],[{}, {testType:'phone-call'},503,0],[{current:false},{testType:'telegram-message'},401,0],[{auth:false},{testType:'telegram-message'},401,0]]){
  const f=fixture(opts);await f.scope.handleAlarmTest({method:'POST',body},null);
  assert.equal(f.status.s,expected);const c=f.calls.filter(c=>Array.isArray(c)&&c[0]==='send');assert.equal(c.length,sends);
  if(sends){assert.equal(c[0][2],'42');assert.equal(f.status.b.received,null);}
 }
});

test('accepted authenticated /start binds before any legacy menu, callback or auxiliary dispatch',async()=>{
 const f=fixture();await f.scope.handleTelegramWebhook({method:'POST',headers:{'x-telegram-bot-api-secret-token':'synthetic-secret'},body:{message:{chat:{id:'42',type:'private'},from:{id:'42'},text:'/start cc_generation_synthetic'}}},null);
 assert.equal(f.status.s,200);assert.deepEqual(f.calls,['read',['bind','cc_generation_synthetic','42','']]);
});
