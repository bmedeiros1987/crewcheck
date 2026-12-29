import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

// Actual components/auth client and exact Home Brand callback; only cosmetic dependencies and data are synthetic.
const home=fs.readFileSync('client/src/pages/Home.tsx','utf8');const brandStart=home.indexOf('function Brand('),brandEnd=home.indexOf('\nfunction complianceAlertSignature',brandStart);assert(brandStart>=0&&brandEnd>brandStart);const brandSource=home.slice(brandStart,brandEnd);const markStart=home.indexOf('function CrewCheckMark(');const markSource=markStart>=0?home.slice(markStart,brandStart):'';
const built=await build({stdin:{contents:`import React from 'react';import{Plane,Menu}from'lucide-react';import{BackSymbol}from'./client/src/components/navigation/HeaderSymbols';const alertText=()=>({back:'Voltar',menu:'Menu'});const CrewCheckPulse=()=>null;${markSource}${brandSource}
import{createRoot}from'react-dom/client';import{NotificationCenter}from'./client/src/components/notifications/NotificationCenter';import{NotificationReadiness}from'./client/src/components/notifications/NotificationReadiness';import{openNotificationSettings}from'./client/src/lib/notificationNavigation';
const root=createRoot(document.getElementById('root'));
function render(view){root.render(<><Brand global back={view!=='cockpit'}/>{view==='notifications'?<NotificationCenter deviceSettings={<NotificationReadiness/>}/>:<section><h1>{view==='settings'?'Configurações':'FlightDeck'}</h1><button onClick={()=>render('settings')}>Configurações</button><button onClick={()=>openNotificationSettings()}>Notificações</button></section>}</>);}
window.addEventListener('crewcheck:set-view',e=>render(e.detail));

document.getElementById('fixture-phone').onclick=()=>openNotificationSettings('phone');
render('notifications');`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',format:'iife',plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'',loader:'js'}));
 b.onResolve({filter:/^@\//},({path:p})=>({path:path.resolve('client/src',p.slice(2)+'.ts')}));
 b.onResolve({filter:/^@shared\//},({path:p})=>({path:path.resolve('shared',p.slice(8))}));
}}]});
const styles=['client/src/components/preferences/preference-switch.css','client/src/components/v139/v139.css','client/src/components/v139/bids-alert-preferences.css','client/src/components/notifications/wakeup-selection.css','client/src/components/notifications/notification-settings.css','client/src/components/notifications/notification-help.css'].map(p=>fs.readFileSync(p,'utf8')).join('\n');
function setupFixture(){
 const prefs={enabled:false,mode:'manual',preferredTime:'10:30',quietStart:'22:00',quietEnd:'08:00',timezone:'UTC',channels:{all:false,individual:{mobilePwa:true,watch:false,crewCierge:false}}};
 window.qa={writes:[],permissionRequests:0,scenario:'android-denied',failure:false,account:'fixtureA',revision:0,prefs};
 localStorage.setItem('crewcheck_auth_token','fixtureA');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'fixtureA'}));
 Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{}});Object.defineProperty(navigator,'locks',{configurable:true,value:{request:()=>{throw Error('OFF fixture must not acquire push subscription');}}});
 window.confirm=()=>true;window.scrollTo=()=>{};HTMLElement.prototype.scrollIntoView=function(){};
 let permission='denied';Object.defineProperty(window,'Notification',{configurable:true,value:{get permission(){return permission;},requestPermission:async()=>{window.qa.permissionRequests++;return permission;}}});
 window.setFixtureScenario=function(value){window.qa.scenario=value;permission=value==='web-granted'?'granted':'denied';
  if(value.startsWith('android'))window.CrewCheckNative={permissionStatus:()=>({notifications:value!=='android-denied',notificationAppEnabled:true,notificationChannelEnabled:value!=='android-channel-blocked'}),requestNotifications:()=>{window.qa.permissionRequests++;return false;}};
  else {delete window.CrewCheckNative;Object.defineProperty(window,'PushManager',{configurable:true,value:function(){}});}
  window.dispatchEvent(new Event('crewcheck:permissions-updated'));window.dispatchEvent(new Event('focus'));
 };
 window.setFixtureScenario('android-denied');
 document.getElementById('fixture-scenario').onchange=e=>window.setFixtureScenario(e.target.value);
 document.getElementById('fixture-theme').onchange=e=>{document.documentElement.dataset.crewTheme=e.target.value;};
 window.fetch=async(url,init={})=>{
  if(!String(url).startsWith('/api/'))throw Error('External network prohibited');
  let value;
  if(String(url).startsWith('/api/platform/notifications/crewcheck-installation'))value={ownerId:window.qa.account,enabled:false,registered:window.qa.registered===true,revision:0,publicKey:null};
  else if(url==='/api/notifications/diagnostic')value={ok:true,observational:true,alarms:{scope:'current_account_notification_job_history',status:'absent',counts:Object.fromEntries(['pending','processing','dispatching','sent','failed','expired','uncertain','cancelled','partial','held','other'].map(key=>[key,0])),total:0,pendingPastDispatchWindow:0,received:null,sentMeaning:'provider_accepted_unconfirmed'}};
  else if(url==='/api/platform/bids/default-window')value={ownerId:window.qa.account,revision:0,profile:null};
  else if(url==='/api/platform/notifications/preferences'){
   if(init.method==='POST'){
    const body=JSON.parse(init.body);window.qa.writes.push(body);
    if(window.qa.failure)return{ok:false,status:503,json:async()=>({message:'Falha sintética ao salvar.'})};
    assertFixture(body.ownerId===window.qa.account,'owner mismatch');window.qa.prefs=body.preferences;window.qa.revision++;
   }
   value={ownerId:window.qa.account,revision:window.qa.revision,preferences:window.qa.prefs,pending:['Fonte oficial','Fuso oficial'],plan:{candidateAt:null},campaign:null,canConfirmAlreadyDid:false,alreadyDid:false,message:init.method==='POST'?'Preferências salvas. Nenhum aviso foi agendado ou enviado.':'Preferências consultadas. Nenhum aviso agendado.'};
  }else throw Error('Unexpected endpoint '+url);
  return{ok:true,status:200,json:async()=>JSON.parse(JSON.stringify(value))};
 };
 function assertFixture(ok,message){if(!ok)throw Error(message);}
}
const html=`<!doctype html><html data-crew-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QA sintético · Notificações CrewCheck</title><style>${styles}
*{box-sizing:border-box}body{margin:0;background:#f4f6f9;color:#183348;font:16px system-ui}main{padding:20px 14px}button,select{font:inherit;min-height:44px}button{cursor:pointer}#fixture-controls{max-width:760px;margin:auto;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px}#fixture-controls select{max-width:100%}#fixture-controls button{background:white;border:1px solid #ccd7e1;border-radius:12px;padding:8px 12px}#fixture-footer{position:fixed;inset:auto 0 0;background:#fff;border-top:1px solid #ccd7e1;padding:20px;text-align:center;height:76px}html[data-crew-theme=dark] body{background:#071322;color:#f4f6fa}html[data-crew-theme=dark] #fixture-footer{background:#122238}
</style><header id="fixture-controls"><strong>CrewCheck · QA</strong><label>Cenário <select id="fixture-scenario"><option value="android-denied">Android · negada</option><option value="android-channel-blocked">Android · canal bloqueado</option><option value="android-ready">Android · permissão disponível</option><option value="web-denied">Web · negada</option><option value="web-granted">Web · concedida</option></select></label><label>Tema <select id="fixture-theme"><option value="light">Claro</option><option value="dark">Escuro</option></select></label><button id="fixture-phone">Revisar telefone</button></header><main id="root"></main><nav id="fixture-footer">FlightDeck · Escala · Saída · Alertas · Menu</nav><script>(${setupFixture.toString()})();</script><script src="/fixture.js"></script></html>`;
if(process.argv.includes('--serve')){
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(built.outputFiles[0].text);}else{res.setHeader('content-type','text/html');res.end(html);}});
 server.listen(4179,'127.0.0.1',()=>console.log('Synthetic notification settings QA: http://127.0.0.1:4179; no external network or real identities'));
}else if(process.argv.includes('--browser')){
 const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
 const server=http.createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'application/javascript':'text/html');res.end(req.url==='/fixture.js'?built.outputFiles[0].text:html);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const results=[];const out=path.resolve(process.env.NOTIFICATION_SWITCH_EVIDENCE_DIR||'artifacts/preference-switch');fs.mkdirSync(out,{recursive:true});try{for(const width of [320,390,1440])for(const theme of ['light','dark']){const context=await browser.newContext({viewport:{width,height:950}});let external=0;await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(external++,r.abort()));const p=await context.newPage();await p.goto(origin);await p.getByText('Preferências consultadas. Nenhum aviso agendado.',{exact:true}).waitFor({state:'attached'});await p.locator('#fixture-theme').selectOption(theme);const toggle=p.getByRole('switch',{name:'Quero avisos BIDS quando a janela estiver validada'});await toggle.focus();await p.keyboard.press('Space');assert.equal(await toggle.isChecked(),true);assert.equal(await p.evaluate(()=>window.qa.writes.length),0);const geometry=await toggle.evaluate(el=>{const input=el.getBoundingClientRect(),track=el.nextElementSibling.getBoundingClientRect(),style=getComputedStyle(el.nextElementSibling,'::before'),matrix=new DOMMatrix(style.transform);return {width:input.width,height:input.height,trackWidth:track.width,thumbRight:parseFloat(style.left)+parseFloat(style.width)+matrix.m41,focus:getComputedStyle(el.nextElementSibling).outlineStyle,contrast:(()=>{const lum=c=>c.match(/[0-9.]+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);const a=lum(style.backgroundColor),b=lum(getComputedStyle(el.nextElementSibling).backgroundColor);return(Math.max(a,b)+.05)/(Math.min(a,b)+.05);})()};});assert(geometry.contrast>=3,'thumb contrasts with track');assert(geometry.width>=44&&geometry.height>=44);assert(geometry.thumbRight<=geometry.trackWidth-1,'thumb stays inside track');assert.notEqual(geometry.focus,'none');await p.getByText('Outros avisos e despertador',{exact:true}).click();await p.getByRole('button',{name:'Revisar e importar escolhas deste aparelho para esta conta'}).click();assert.equal(await p.evaluate(()=>window.qa.writes.length),0);assert.equal(await p.locator('input[type=checkbox]:not([role=switch])').count(),0);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await p.screenshot({path:path.join(out,`notifications-${width}-${theme}.png`),fullPage:true});assert.equal(external,0);results.push({width,theme,geometry,stagedOnly:true,external});await context.close();}fs.writeFileSync(path.join(out,'notifications.json'),JSON.stringify(results,null,2));console.log('PASS 6 notification layouts, keyboard, focus, 44px target, enclosed thumb, staged save, zero external');}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
}else{
 const {JSDOM}=createRequire(process.env.NOTIFICATIONS_JSDOM_PACKAGE||import.meta.url)('jsdom');
 const dom=new JSDOM(html.replace('<script src="/fixture.js"></script>',''),{url:'https://fixture.invalid',runScripts:'dangerously',pretendToBeVisual:true});
 const w=dom.window;w.eval(built.outputFiles[0].text);
 const wait=async check=>{for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}throw Error('Fixture timeout');};
 const text=()=>w.document.getElementById('root').textContent;
 const button=name=>[...w.document.querySelectorAll('button')].find(e=>(e.getAttribute('aria-label')||e.textContent)===name);
 const summary=name=>[...w.document.querySelectorAll('summary')].find(e=>e.textContent.startsWith(name));
 const input=w.document.querySelector.bind(w.document);
 const visible=e=>!e.closest('details:not([open])');
 try{
  await wait(()=>text().includes('Preferências consultadas.'));
  assert.equal(w.document.querySelectorAll('.cc139-brand').length,0,'no duplicate brand/back header');
  assert.equal(w.qa.permissionRequests,0);assert.equal(w.qa.writes.length,0);for(const help of w.document.querySelectorAll('.cc-notification-help-icon > summary')){assert.equal(help.textContent,'?');assert(help.getAttribute('aria-label')?.startsWith('Ajuda: '),'icon help must have an accessible name');}
  assert(text().includes('Notificações não autorizadas.'));assert(text().includes('Configurações do Android → CrewCheck → Notificações.'));const pendingHelp=input('summary[aria-label="Ajuda: Validação da janela BIDS"]');pendingHelp.click();assert(pendingHelp.parentElement.open);assert(pendingHelp.parentElement.textContent.includes('Fonte oficial, Fuso oficial'));pendingHelp.click();
  assert(text().includes('Push Android indisponível.'));assert(visible([...w.document.querySelectorAll('[role=status]')].find(e=>e.textContent==='Push Android indisponível.')));
  assert(!text().includes('Este navegador não oferece'),'Android does not receive misleading browser diagnosis');
  assert(visible(button('Autorizar notificações')));
  button('Autorizar notificações').click();await wait(()=>w.qa.permissionRequests===1);
  assert(text().includes('Notificações não autorizadas'),'denial never becomes success');
  for(const name of ['Onde receber','Horário e silêncio','Outros avisos e despertador']){assert(summary(name));assert(!summary(name).parentElement.open);}
  const toggle=input('input[aria-label="Quero avisos BIDS quando a janela estiver validada"]');toggle.click();
  const contextBefore=w.document.querySelector('.cc-notification-center');
  w.setFixtureScenario('android-ready');
  await wait(()=>text().includes('Permissão disponível.'));
  assert.equal(w.document.querySelector('.cc-notification-center'),contextBefore,'external settings return does not remount the current screen');
  assert.equal(toggle.checked,true,'permission refresh preserves unsaved account draft');
  assert.equal(w.qa.writes.length,0,'permission refresh never saves or sends');
  assert.equal(w.qa.writes.length,0,'toggle stages draft only');assert(text().includes('Alterações não salvas'));assert(!text().includes('Ligado na conta'),'draft must not claim saved account state');
  summary('Onde receber').click();const all=[...w.document.querySelectorAll('label')].find(e=>e.textContent.trim()==='Todos').querySelector('input');all.click();
  assert.equal(w.qa.writes.length,0);button('Salvar preferências').click();await wait(()=>w.qa.revision===1);
  assert.equal(w.qa.writes[0].preferences.enabled,true);assert.equal(w.qa.writes[0].preferences.channels.all,true);assert.equal(w.qa.writes[0].preferences.preferredTime,'10:30');
  await wait(()=>text().includes('Nenhum aviso foi agendado ou enviado.'));
  w.setFixtureScenario('android-channel-blocked');await wait(()=>text().includes('Canal Alertas CrewCheck bloqueado'));
  assert(visible([...w.document.querySelectorAll('[role=status]')].find(e=>e.textContent.includes('Canal Alertas'))));
  w.setFixtureScenario('android-ready');await wait(()=>text().includes('Permissão disponível.'));
  w.setFixtureScenario('web-denied');await wait(()=>text().includes('Bloqueado no navegador.'));assert(text().includes('Libere notificações nos ajustes deste site.'));const browserHelp=input('summary[aria-label="Ajuda: Avisos no navegador"]');browserHelp.click();assert(browserHelp.parentElement.open);assert(browserHelp.parentElement.textContent.includes('altere a permissão de notificações nas configurações deste site'));browserHelp.click();
  assert(!text().includes('Novos alertas do servidor no Android'));
  assert(text().includes('Avisos com app fechado indisponíveis.'));
  assert(!button('Ativar neste aparelho'),'OFF cannot activate from UI');
  w.setFixtureScenario('web-granted');await wait(()=>text().includes('Permissão do navegador concedida.'));
  assert(!button('Ativar neste aparelho'));w.CrewCheckNative={permissionStatus:()=>({notifications:true,notificationAppEnabled:true,notificationChannelEnabled:true})};w.dispatchEvent(new w.Event('crewcheck:native-ready'));await wait(()=>text().includes('Push Android indisponível.'));w.qa.registered=true;w.dispatchEvent(new w.Event('crewcheck:auth-changed'));await wait(()=>button('Desativar neste aparelho'));assert(!button('Ativar neste aparelho'),'native registration can be cancelled but never activated');w.qa.registered=false;w.dispatchEvent(new w.Event('crewcheck:auth-changed'));await wait(()=>!button('Desativar neste aparelho'));
  button('Voltar').click();await wait(()=>text().includes('FlightDeck'));button('Configurações').click();await wait(()=>text().includes('Configurações'));
  button('Notificações').click();await wait(()=>text().includes('Preferências consultadas.'));
  assert.equal(input('input[aria-label="Quero avisos BIDS quando a janela estiver validada"]').checked,true,'saved preference survives return');
  button('Revisar telefone').click();await wait(()=>input('#cc-notification-phone')?.open);assert(summary('Outros avisos e despertador').parentElement.open,'deep-link opens grouped ancestor');
  w.qa.failure=true;button('Salvar preferências').click();await wait(()=>w.qa.writes.length===2);await wait(()=>!button('Salvando…'));
  assert.equal(w.qa.revision,1);assert(!text().includes('Preferências salvas.'),'save failure is not old success');
  localStorageFixture('fixtureB');await wait(()=>text().includes('Preferências consultadas.'));assert(!text().includes('Falha sintética'));assert.equal(input('input[aria-label="Quero avisos BIDS quando a janela estiver validada"]').checked,false,'new account cannot inherit saved toggle');
  w.qa.registered=true;w.dispatchEvent(new w.Event('crewcheck:auth-changed'));
  await wait(()=>button('Desativar neste aparelho'));
  const realFetch=w.fetch;let releaseOldRead;
  w.fetch=(url,init)=>url==='/api/platform/notifications/preferences'&&!init?.method?new Promise(resolve=>{releaseOldRead=()=>realFetch(url,init).then(resolve);}):realFetch(url,init);
  w.dispatchEvent(new w.Event('online'));await wait(()=>releaseOldRead);
  w.localStorage.clear();w.dispatchEvent(new w.StorageEvent('storage',{key:null}));
  await wait(()=>w.document.querySelector('form > fieldset').disabled);
  assert(!button('Desativar neste aparelho'),'cross-tab clear removes previous-account device action');
  releaseOldRead();await new Promise(resolve=>setTimeout(resolve,30));
  assert(w.document.querySelector('form > fieldset').disabled,'late previous-account response cannot restore cleared session');
  assert.equal(w.qa.writes.length,2,'account clearing never sends or writes');
  assert.equal(w.qa.permissionRequests,1,'no automatic permission prompts');
  console.log('PASS notification settings: grouped actual React controls, staged save, owner reset, denial/channel/web/native states, OFF gate, actual Home Brand back to cockpit/remount, phone deep-link and failed save; no real provider or account access.');
 }finally{dom.window.close();}
 function localStorageFixture(id){w.qa.account=id;w.qa.failure=false;w.qa.prefs={...w.qa.prefs,enabled:false,channels:{all:false,individual:{mobilePwa:false,watch:false,crewCierge:false}}};w.localStorage.setItem('crewcheck_auth_token',id);w.localStorage.setItem('crewcheck_auth_user',JSON.stringify({id}));w.dispatchEvent(new w.Event('crewcheck:auth-changed'));}
}
