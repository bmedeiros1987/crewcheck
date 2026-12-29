import assert from 'node:assert/strict';
import http from 'node:http';
import {createRequire}from'node:module';
import{build}from'esbuild';
const require=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url),{chromium}=require('playwright');
const bundled=await build({stdin:{contents:"import React from'react';import{createRoot}from'react-dom/client';import{CrewCheckPushDevice}from'./client/src/components/notifications/CrewCheckPushDevice';createRoot(document.getElementById('root')).render(<CrewCheckPushDevice/>);",resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,jsx:'automatic',format:'iife',plugins:[{name:'synthetic-runtime-only',setup(b){b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'style'}));b.onLoad({filter:/.*/,namespace:'style'},()=>({contents:'',loader:'js'}));b.onResolve({filter:/crewcheckPushRuntime$/},()=>({path:'runtime',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:`export async function readCrewCheckPushDevice(){return window.fixtureRead();}export async function activateCrewCheckPushDevice(){return window.fixtureActivate();}export async function cancelCrewCheckPushDevice(){return window.fixtureCancel();}`}));}}]});
const server=http.createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript':'text/html');res.end(req.url==='/fixture.js'?bundled.outputFiles[0].text:'<div id="root"></div><script src="/fixture.js"></script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
try{browser=await chromium.launch({args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const context=await browser.newContext({serviceWorkers:'block'});await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await context.addInitScript(()=>{window.permissionState='default';window.permissionPrompts=0;Object.defineProperty(Notification,'permission',{configurable:true,get:()=>window.permissionState});Notification.requestPermission=()=>{window.permissionPrompts++;throw Error('Real permission forbidden in this fixture');};localStorage.setItem('crewcheck_auth_token','fixture-A');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'A'}));window.owner='A';window.calls=0;window.ready=false;window.hold=false;window.reports=[];window.fixtureRead=async()=>({enabled:window.ready,registered:window.fixtureRegistered===true,revision:0,publicKey:null,ownerId:window.owner,events:window.reports});window.fixtureActivate=async()=>{window.calls++;const who=window.owner;if(window.hold)await new Promise(resolve=>window.release=resolve);if(window.owner===who)window.fixtureRegistered=true;return{status:'registered',received:null};};window.fixtureCancel=async()=>({status:'inactive',serverRevocationConfirmed:false});});const page=await context.newPage();await page.goto(origin);await page.getByText('Avisos com app fechado indisponíveis.').waitFor();assert.equal(await page.getByRole('button').count(),0);assert.equal(await page.evaluate(()=>window.calls),0);
await page.evaluate(()=>{window.ready=true;window.dispatchEvent(new Event('crewcheck:auth-changed'));});await page.getByRole('button',{name:'Autorizar no navegador'}).waitFor();assert.equal(await page.evaluate(()=>window.calls),0);await page.getByRole('button',{name:'Autorizar no navegador'}).click();await page.getByText('Aparelho cadastrado. Isso não confirma entrega ou leitura.').waitFor();assert.equal(await page.evaluate(()=>window.calls),1);
await page.evaluate(()=>{window.fixtureRegistered=false;window.hold=true;window.dispatchEvent(new Event('crewcheck:auth-changed'));});await page.getByRole('button',{name:'Autorizar no navegador'}).click();await page.evaluate(()=>{window.owner='B';window.fixtureRegistered=false;window.ready=false;window.dispatchEvent(new Event('crewcheck:auth-changed'));window.release();});await page.getByText('Avisos com app fechado indisponíveis.').waitFor();assert.equal(await page.getByRole('button').count(),0);assert.equal(await page.getByText('Aparelho cadastrado.',{exact:false}).count(),0,'late A activation cannot repopulate B');
await page.evaluate(()=>{window.ready=true;window.reports=[{status:'accepted_unconfirmed',deviceReport:null,received:null}];window.dispatchEvent(new Event('crewcheck:auth-changed'));});await page.getByText('Envio aceito · entrega não confirmada.').waitFor();await page.evaluate(()=>{window.reports=[{status:'accepted_unconfirmed',deviceReport:'display_api_resolved',received:null}];window.dispatchEvent(new Event('crewcheck:auth-changed'));});await page.getByText('Processamento informado · entrega não confirmada.').waitFor();
await page.evaluate(()=>{window.reports=[{status:'accepted_unconfirmed',deviceReport:'clicked',received:null}];window.dispatchEvent(new Event('crewcheck:auth-changed'));});
await page.getByText('Toque informado · abertura e leitura não confirmadas.').waitFor({timeout:4000});
await page.evaluate(()=>{window.permissionState='denied';window.dispatchEvent(new Event('focus'));});await page.getByText('Bloqueado no navegador.',{exact:false}).waitFor();assert.equal(await page.getByRole('button').count(),0,'blocked browser cannot repeat permission prompt');
await page.evaluate(()=>{window.permissionState='granted';window.dispatchEvent(new Event('focus'));});await page.getByRole('button',{name:'Ativar neste aparelho'}).waitFor();await page.getByText('Permissão do navegador concedida.',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>window.permissionPrompts),0,'render/focus/state refresh never asks permission');
await page.evaluate(()=>{window.renewal=true;window.registered=true;window.fixtureRead=async()=>({enabled:true,registered:window.registered,needsRenewal:window.renewal,revision:2,publicKey:null,ownerId:window.owner,events:[]});window.fixtureActivate=async()=>({status:'activation_unconfirmed',received:null});window.dispatchEvent(new Event('crewcheck:auth-changed'));});
await page.getByRole('button',{name:'Renovar cadastro',exact:true}).waitFor();await page.getByText('A renovação pode exigir o app aberto',{exact:false}).waitFor();await page.getByRole('button',{name:'Renovar cadastro',exact:true}).click();await page.getByText('Ativação não confirmada.',{exact:false}).waitFor();assert.equal(await page.getByText('Aparelho cadastrado.',{exact:false}).count(),0,'failed renewal cannot show registered success');
await page.evaluate(()=>{window.fixtureActivate=async()=>{window.renewal=false;return{status:'registered',received:null};};});await page.getByRole('button',{name:'Renovar cadastro',exact:true}).click();await page.getByText('Aparelho cadastrado. Isso não confirma entrega ou leitura.').waitFor();assert.equal(await page.getByRole('button',{name:'Renovar cadastro',exact:true}).count(),0);await page.getByRole('button',{name:'Desativar neste aparelho',exact:true}).waitFor();
await page.evaluate(()=>{window.fixtureCancel=async()=>{window.registered=false;return{status:'inactive',serverRevocationConfirmed:true};};});await page.getByRole('button',{name:'Desativar neste aparelho',exact:true}).click();await page.getByText('Avisos desativados para este aparelho.').waitFor();
for(const pending of ['server-registration','renewal-required']){
 const before=await page.evaluate(()=>window.calls);
 await page.evaluate(pending=>{
  window.permissionState='granted';window.retryCalls=0;window.retryPending=true;
  window.fixtureRead=async()=>({enabled:true,registered:false,needsRenewal:false,revision:3,publicKey:null,ownerId:window.owner,
    serverRegistered:window.retryPending&&pending==='server-registration',renewalRequired:window.retryPending&&pending==='renewal-required',
    subscriptionStatus:window.retryPending?'locally_cancelled':'not_registered',events:[]});
  window.fixtureActivate=async()=>{window.calls++;throw Error('cancel retry must never activate');};
  window.fixtureCancel=async()=>{
   if(++window.retryCalls===1)return{status:'local_cancellation_unconfirmed',serverRevocationConfirmed:false};
   window.retryPending=false;return{status:'inactive',serverRevocationConfirmed:true};
  };
  window.dispatchEvent(new Event('focus'));
 },pending);
 const retry=page.getByRole('button',{name:'Concluir desativação',exact:true});
 await retry.waitFor({timeout:5000});
 assert.equal(await page.getByRole('button',{name:/Ativar neste aparelho|Renovar cadastro|Autorizar no navegador/}).count(),0);
 await page.evaluate(()=>{window.permissionState='denied';window.dispatchEvent(new Event('focus'));});
 await page.getByText('Bloqueado no navegador.',{exact:false}).waitFor();
 await retry.click();
 await page.getByText('Não foi possível concluir a desativação. Tente novamente.',{exact:true}).waitFor();
 assert.equal(await page.getByText('Avisos desativados para este aparelho.',{exact:true}).count(),0);
 await retry.click();
 await page.getByText('Avisos desativados para este aparelho.',{exact:true}).waitFor();
 assert.equal(await retry.count(),0);
 assert.equal(await page.evaluate(()=>window.retryCalls),2);
 assert.equal(await page.evaluate(()=>window.calls),before);
 assert.equal(await page.evaluate(()=>window.permissionPrompts),0);
}
await page.evaluate(()=>{
 window.cancelStarted=false;window.cancelFinished=false;window.ownerCReads=0;
 window.fixtureRead=async()=>{
  if(window.owner==='C')window.ownerCReads++;
  return{enabled:true,registered:false,needsRenewal:false,revision:3,publicKey:null,ownerId:window.owner,
    serverRegistered:window.owner==='B',subscriptionStatus:window.owner==='B'?'locally_cancelled':'not_registered',events:[]};
 };
 window.fixtureCancel=async()=>{
  await new Promise(resolve=>{window.releaseCancel=resolve;window.cancelStarted=true;});
  window.cancelFinished=true;
  return{status:'inactive',serverRevocationConfirmed:true};
 };
 window.dispatchEvent(new Event('crewcheck:auth-changed'));
});
await page.getByRole('button',{name:'Concluir desativação',exact:true}).click();
await page.waitForFunction(()=>window.cancelStarted);
await page.evaluate(()=>{window.owner='C';localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'C'}));window.dispatchEvent(new Event('crewcheck:auth-changed'));window.releaseCancel();});
await page.waitForFunction(()=>window.cancelFinished&&window.ownerCReads>=1);
assert.equal(await page.evaluate(()=>window.ownerCReads),1,'only the account-change refresh may read the new account');
await page.getByText('Disponibilidade neste aparelho ainda não verificada.').waitFor();
assert.equal(await page.getByRole('button',{name:'Concluir desativação',exact:true}).count(),0,'old account retry is not restored');
assert.equal(await page.getByText('Avisos desativados para este aparelho.',{exact:true}).count(),0,'old account confirmation is discarded');
await page.evaluate(()=>{delete window.PushManager;window.dispatchEvent(new Event('focus'));});await page.getByText('Push não suportado neste navegador.').waitFor();assert.equal(await page.getByRole('button').count(),0,'unsupported browser never offers activation');
await context.close();console.log('PASS actual CrewCheck device UI: authorization, renewal, explicit pending deactivation with denied permission, retry and current-account confirmation, late activation/cancellation ignored, provider/device reports never received/read; mocked runtime, no grant or notification.');}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
