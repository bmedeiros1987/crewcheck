import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const home=fs.readFileSync('client/src/pages/Home.tsx','utf8');assert.equal((home.match(/<OperationalBriefing\/>/g)||[]).length,1);assert.match(home,/onOpenConcierge=\{\(\) => setView\('concierge'\)\}/);assert.doesNotMatch(fs.readFileSync('client/src/components/notifications/NotificationCenter.tsx','utf8'),/<OperationalBriefing\/>/);
const bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{OperationalBriefing}from'./client/src/components/notifications/OperationalBriefing';createRoot(document.getElementById('root')).render(<OperationalBriefing/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',write:false,jsx:'automatic',plugins:[{name:'aliases',setup(b){b.onResolve({filter:/^@\//},({path:name})=>({path:path.resolve('client/src',name.slice(2)+'.ts')}));}}]});
const server=http.createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'text/javascript':'text/html');res.end(req.url==='/fixture.js'?bundle.outputFiles[0].text:'<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
let browser,disabled=false,missing=false,diagnostic='verified',holdNextRead=null,action=null,repairFails=false,repairs=0,relinks=0;let reads=0;const writes=[],errors=[];
const saved={enabled:false,recorded:false,revision:0,preferences:null};
try{
 browser=await chromium.launch({args:['--no-sandbox']});const context=await browser.newContext({viewport:{width:360,height:740},timezoneId:'America/Sao_Paulo',serviceWorkers:'block'});
 await context.addInitScript(()=>{Date.now=()=>Date.parse('2099-10-06T00:00:00.000Z');localStorage.setItem('crewcheck_auth_token','synthetic-A');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic-A'}));});
 await context.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();if(url.pathname==='/api/telegram/link/start'){assert.equal(req.method(),'POST');relinks++;return route.fulfill({json:{ok:true,link:'https://t.me/synthetic_bot?start=cc_SYNTHETIC'}});}
 assert.equal(url.pathname,'/api/notifications/operational-briefing');
 if(disabled)return route.fulfill({status:503,json:{ok:false,code:'BRIEFING_DISABLED'}});
 if(req.method()==='POST'){const input=req.postDataJSON();if(input.repairBinding){assert.deepEqual(input,{repairBinding:true});repairs++;if(repairFails)return route.fulfill({status:409,json:{ok:false,code:'BRIEFING_CONTEXT_CHANGED'}});diagnostic='verified';action=null;return route.fulfill({json:{ok:true,status:'binding_repaired'}});}assert.equal(input.expectedRevision,saved.revision);assert(input.enabled===false||input.confirmed===true);writes.push(input);Object.assign(saved,{enabled:input.enabled,recorded:input.enabled,revision:saved.revision+1,preferences:input.enabled?input.preferences:null});return route.fulfill({json:{ok:true,revision:saved.revision,inFlight:false}});}
 reads++;const response={ok:true,previewAvailable:!missing,telegramLinked:!missing&&diagnostic==='verified',telegramBindingStatus:missing?'not_confirmed':diagnostic,telegramBindingAction:action,scheduledAt:null,consent:{...saved,enabled:!missing&&diagnostic==='verified'&&saved.enabled},message:missing?'Importe e ative sua escala.':'Prévia da escala ativa.',...(!missing?{briefing:{validUntil:'2099-10-06T07:00:00Z',sourceLabel:'Escala ativa importada.',duty:{presentationAt:'2099-10-06T08:30:00Z',plannedEndAt:'2099-10-06T13:00:00Z',endKind:'duty-debrief',legs:[{flight:'LA1234',origin:'GRU',destination:'BSB',departureAt:'2099-10-06T09:30:00Z',arrivalAt:'2099-10-06T11:30:00Z'}]}}}:{})};
 if(holdNextRead){const hold=holdNextRead;holdNextRead=null;return hold(route,response);}
 return route.fulfill({json:response});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);await page.getByRole('heading',{name:'Próxima jornada'}).waitFor();assert.equal(writes.length,0);
 // A valid roster preview is not proof of the reciprocal Telegram link. No write or new
 // code generation occurs when the server identifies an unconfirmed/inconsistent link.
 for(const [state,message] of [
  ['not_confirmed','O vínculo do briefing não foi confirmado no servidor.'],
  ['inconsistent','O vínculo existente precisa de conferência para o briefing.'],
  ['unavailable','Não foi possível conferir o vínculo do briefing.'],
 ]){
  diagnostic=state;await page.getByRole('button',{name:'Atualizar briefing e preferência'}).click();
  await page.getByText(message,{exact:false}).waitFor();
  await page.getByLabel('Quando avisar').selectOption('default');await page.getByRole('checkbox').check();
  assert(await page.getByRole('button',{name:'Salvar e autorizar aviso'}).isDisabled());
  assert.equal(writes.length,0);assert.equal(await page.getByRole('heading',{name:'Próxima jornada'}).count(),1);
 }
 const hint=page.locator('#cc-briefing-save-hint'),reload=()=>page.getByRole('button',{name:'Atualizar briefing e preferência'}).click();
 assert.match(await hint.textContent(),/^Ainda não salvo: primeiro resolva o vínculo/);
 // Repair and relink are explicit, never triggered by reading, and never grant consent.
 diagnostic='inconsistent';action='relink';await reload();await page.getByRole('button',{name:'Vincular de novo pelo Telegram'}).click();
 assert.equal(await page.getByRole('link',{name:'Abrir o Telegram e tocar em Iniciar'}).getAttribute('href'),'https://t.me/synthetic_bot?start=cc_SYNTHETIC');assert.equal(relinks,1);
 action='repair';repairFails=true;await reload();const repair=page.getByRole('button',{name:'Corrigir vínculo'});await repair.waitFor();assert.equal(repairs,0);await repair.click();
 await page.getByRole('alert').filter({hasText:'Não foi possível corrigir o vínculo.'}).waitFor();
 repairFails=false;await repair.click();await page.getByRole('status').filter({hasText:'Vínculo corrigido.'}).waitFor();assert.equal(repairs,2);assert.equal(writes.length,0);assert.equal(saved.enabled,false);
 await reload();
 await page.getByText('Telegram confirmado para o briefing desta conta.',{exact:true}).waitFor();
 const save=page.getByRole('button',{name:'Salvar e autorizar aviso'});assert.equal(await page.getByLabel('Quando avisar').inputValue(),'','no lead time is chosen for the user');assert(await save.isDisabled());await page.getByLabel('Quando avisar').selectOption('lead');await page.getByLabel(/Minutos antes/).fill('120');assert.equal(writes.length,0);await page.getByRole('checkbox').check();await save.click();await page.getByRole('status').filter({hasText:'Sua escolha de horário foi salva'}).waitFor();assert.equal(await hint.textContent(),'✓ Aviso autorizado. O horário escolhido está salvo nesta conta.');assert.equal(writes.length,1);assert.equal(writes[0].preferences.leadMinutes,120);
 await page.reload();await page.getByLabel(/Minutos antes/).waitFor();assert.equal(await page.getByLabel(/Minutos antes/).inputValue(),'120');assert(await save.isDisabled());assert.equal(writes.length,1);
 await page.getByLabel('Quando avisar').selectOption('custom');assert.match(await hint.textContent(),/^Ainda não salvo: confira o horário/);await page.getByLabel(/Data e hora com fuso/).fill('2099-10-06T04:00');await page.getByRole('checkbox').check();await save.click();await page.getByRole('status').filter({hasText:'Sua escolha de horário foi salva'}).waitFor();assert.equal(writes[1].preferences.customAt,'2099-10-06T07:00:00.000Z');assert.equal(writes[1].expectedRevision,1);
 missing=true;await page.reload();await page.getByText('Importe e ative sua escala.',{exact:true}).waitFor();await page.getByRole('button',{name:'Desligar aviso pelo Telegram'}).click();await page.getByRole('status').filter({hasText:'Aviso pelo Telegram desligado.'}).waitFor();assert.equal(writes[2].enabled,false);assert.equal(writes[2].expectedRevision,2);
 // A later manual read/revocation must win over save's delayed internal refresh.
 missing=false;await page.reload();await page.getByRole('heading',{name:'Próxima jornada'}).waitFor();
 let releaseRead,readStarted;const started=new Promise(resolve=>{readStarted=resolve;});
 holdNextRead=(route,response)=>new Promise(resolve=>{releaseRead=async()=>{await route.fulfill({json:response});resolve();};readStarted();});
 await page.getByLabel('Quando avisar').selectOption('lead');await page.getByLabel(/Minutos antes/).fill('120');await page.getByRole('checkbox').check();await save.click();await started;
 Object.assign(saved,{enabled:false,recorded:false,revision:saved.revision+1,preferences:null});
 await page.getByRole('button',{name:'Atualizar briefing e preferência'}).click();
 await page.getByRole('status').filter({hasText:'Aviso pelo Telegram desligado.'}).waitFor();
 const oldResponse=page.waitForResponse(response=>response.url().endsWith('/api/notifications/operational-briefing')&&response.request().method()==='GET');
 await releaseRead();await (await oldResponse).finished();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await page.getByRole('status').textContent(),'Aviso pelo Telegram desligado.','SAVE_REFRESH_RACE: stale save continuation must not overwrite newer revoked state');
 // Connectivity changes invalidate an already-started read and never send offline.
 let releaseOfflineRead,offlineStarted;const offlineReady=new Promise(resolve=>{offlineStarted=resolve;});
 holdNextRead=(route,response)=>new Promise(resolve=>{releaseOfflineRead=async()=>{await route.fulfill({json:response});resolve();};offlineStarted();});
 await page.getByRole('button',{name:'Atualizar briefing e preferência'}).click();await offlineReady;
 await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));});
 await page.getByRole('status').filter({hasText:'Sem conexão.'}).waitFor();
 const offlineReads=reads,offlineWrites=writes.length;
 await releaseOfflineRead();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.match(await page.getByRole('status').textContent(),/Sem conexão/);assert.equal(await save.count(),0);
 await page.getByRole('button',{name:'Atualizar briefing e preferência'}).click();assert.equal(reads,offlineReads);assert.equal(writes.length,offlineWrites);
 await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'));});
 await page.getByRole('heading',{name:'Próxima jornada'}).waitFor();
 // No offline POST even before the browser has delivered its offline event.
 await page.getByLabel('Quando avisar').selectOption('lead');await page.getByLabel(/Minutos antes/).fill('120');await page.getByRole('checkbox').check();
 await page.evaluate(()=>Object.defineProperty(navigator,'onLine',{configurable:true,value:false}));
 await save.click();await page.getByRole('status').filter({hasText:'Sem conexão.'}).waitFor();assert.equal(writes.length,offlineWrites);
 await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'));});
 await page.getByRole('heading',{name:'Próxima jornada'}).waitFor();
 disabled=true;await page.reload();await page.getByRole('status').filter({hasText:'Nenhum aviso foi ativado.'}).waitFor();assert.equal(await save.count(),0);assert.equal(writes.length,4);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({status:'PASS',syntheticWrites:writes.length,externalCalls:0,physicalDelivery:false,cases:['briefing link diagnosis and no write','explicit repair and relink','visible save result and reason','explicit choice','lead time','reload revision','custom device timezone','revoke without link/source','newer refresh wins over stale save confirmation','offline GET/POST blocked','connectivity invalidates stale read','OFF']}));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
