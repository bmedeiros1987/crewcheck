import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {createRequire}from'node:module';
import{build}from'esbuild';
import{stampServiceWorkerBuild}from'./ci/stamp-service-worker-build.mjs';
const require=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url),{chromium}=require('playwright');
const raw=fs.readFileSync('client/public/sw.js','utf8'),push=fs.readFileSync('client/public/crewcheck-push-offline.js','utf8');
const bundled=await build({stdin:{contents:"import React from'react';import{createRoot}from'react-dom/client';import Notice from'./client/src/components/PwaUpdateNotice';import{installPwaUpdateCoordinator,pwaUpdateSnapshot}from'./client/src/lib/pwaUpdateCoordinator';window.snapshot=pwaUpdateSnapshot;window.fixtureStop=installPwaUpdateCoordinator();createRoot(document.getElementById('notice')).render(<Notice/>);navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'});",resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outfile:'fixture.js',jsx:'automatic'});
const js=bundled.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundled.outputFiles.find(f=>f.path.endsWith('.css')).text;
const html=version=>`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><main><label>Rascunho<input id="draft"></label><p id="operation">Importação sintética em curso</p><div id="notice"></div></main><script src="/assets/app-${version}.js"></script>`;
assert.notEqual(stampServiceWorkerBuild(raw,html('a')).buildId,stampServiceWorkerBuild(raw,html('b')).buildId,'same public version + new bundle must change worker bytes');
assert.throws(()=>stampServiceWorkerBuild(raw,'<p>announcement only</p>'),'announcement without served entry is not downloadable');
let workerSuffix='',stage='a',missing=false,servedMismatch=false,htmlTamper=false,rootMode='ok';
const probes=[];
const server=http.createServer((req,res)=>{res.setHeader('cache-control','no-store');if(req.url==='/sw.js'){res.setHeader('content-type','text/javascript');res.end(stampServiceWorkerBuild(raw,html(stage),['/assets/pdf-dynamic.js','/assets/pdf.worker.mjs']).source+workerSuffix);}
 else if(req.url==='/crewcheck-gate-receiver-offline.js'){res.setHeader('content-type','text/javascript');res.end(fs.readFileSync('client/public/crewcheck-gate-receiver-offline.js','utf8'));}
 else if(req.url==='/crewcheck-push-offline.js'){res.setHeader('content-type','text/javascript');res.end(push);}
 else if(req.url==='/assets/pdf-dynamic.js'||req.url==='/assets/pdf.worker.mjs'){res.setHeader('content-type','text/javascript');if(req.url===missing){res.statusCode=404;res.end('');}else res.end('// synthetic lazy PDF dependency');}
 else if(req.url?.startsWith('/assets/')){res.setHeader('content-type','text/javascript');res.end(js+`;window.fixtureVersion=${JSON.stringify(req.url.match(/app-(\w+)\.js/)?.[1])};`);}
 else if(req.url==='/manifest.json'){res.setHeader('content-type','application/json');res.end('{"name":"fixture","display":"standalone"}');}
 else if(req.url?.startsWith('/icons/')){res.setHeader('content-type','image/png');res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3WQAAAAASUVORK5CYII=','base64'));}
 else{
   if(req.url==='/'){
     probes.push({cookie:req.headers.cookie,cache:req.headers['cache-control']});
     if(rootMode==='redirect'){res.writeHead(302,{location:'/elsewhere'});res.end();return;}
     if(rootMode==='private')res.setHeader('cache-control','private, no-store');
     if(rootMode==='error')res.statusCode=503;
   }
   res.setHeader('content-type',rootMode==='text'?'text/plain':'text/html');res.end(html(servedMismatch?'a':stage)+(htmlTamper?'<!-- replaced HTML with same entry -->':''));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
let checks=2;const check=(value,label)=>{checks++;assert(value,label);};
try{
 browser=await chromium.launch({args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await context.addInitScript(()=>{window.permissionCalls=0;Notification.requestPermission=()=>{window.permissionCalls++;throw Error('No permissions');};});
 const first=await context.newPage();await first.goto(origin);await first.waitForFunction(()=>navigator.serviceWorker.controller);await first.reload();await first.waitForFunction(()=>window.fixtureVersion==='a');
 check(await first.getByRole('complementary').count()===0,'initial installation is not an update');
 const second=await context.newPage();await second.goto(origin);await second.waitForFunction(()=>window.fixtureVersion==='a');await first.locator('#draft').fill('unsaved A');await second.locator('#draft').fill('unsaved B');
 const update=()=>first.evaluate(async()=>{const registration=await navigator.serviceWorker.ready;await registration.update();});
 for(const [version,url]of [['b','/assets/pdf-dynamic.js'],['bb','/assets/pdf.worker.mjs']]){stage=version;missing=url;await update();await first.waitForTimeout(300);check(await first.getByRole('complementary').count()===0,'missing lazy dependency '+url+' creates no offer');}
 stage='c';missing=false;servedMismatch=true;await update();await first.waitForTimeout(300);check(await first.getByRole('complementary').count()===0,'worker build mismatching served index creates no offer');
 stage='cc';servedMismatch=false;htmlTamper=true;await update();await first.waitForTimeout(300);check(await first.getByRole('complementary').count()===0,'same entry but different HTML blocks readiness');
 stage='d';htmlTamper=false;await update();const notice=first.getByRole('complementary',{name:'Atualização do CrewCheck'});await notice.waitFor();await second.getByRole('complementary').waitFor();
 // Publication can change after install, without a replacement worker being available yet.
 const publication=()=>first.evaluate(async()=>{
   const waiting=(await navigator.serviceWorker.ready).waiting;
   return new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=e=>resolve(e.data);
     waiting.postMessage({type:'CREWCHECK_UPDATE_INFO'},[channel.port2]);});
 });
 htmlTamper=true;check((await publication()).ready===false,'served HTML changed after download blocks the old cached offer');
 htmlTamper=false;
 for(const mode of ['redirect','private','error','text']){
   rootMode=mode;check((await publication()).ready===false,mode+' cannot prove live publication');
 }
 rootMode='ok';
 await context.addCookies([{name:'synthetic',value:'fixture',url:origin}]);probes.length=0;
 const live=await publication();check(live.ready&&live.served,'verified public HTML plus complete download required');
 check(probes.length>0,'publication proof reaches the network');
 check(probes.every(v=>!v.cookie),'publication proof omits cookies');
 check(probes.every(v=>/no-cache|no-store/.test(v.cache)),'publication proof forbids cached responses');
 await context.clearCookies();
 // Roll back the served HTML between offering and the explicit tap.
 servedMismatch=true;await notice.getByRole('button',{name:'Atualizar agora'}).click();
 await first.waitForFunction(()=>!document.querySelector('.cc-pwa-update-notice')||document.querySelector('.cc-pwa-update-notice').textContent.includes('não foi confirmada'),null,{timeout:5000});
 check(await first.evaluate(async()=>Boolean((await navigator.serviceWorker.ready).waiting)),'rolled back worker must stay waiting');
 check(await first.locator('#draft').inputValue()==='unsaved A','refused activation keeps draft');
 servedMismatch=false;await first.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await notice.getByRole('button',{name:'Atualizar agora'}).waitFor({timeout:5000});
 check(await notice.count()===1,'one offer on return, no duplicate card');
 const probe=await context.newPage();await probe.goto(origin);await probe.close();
 const oldCacheName=stampServiceWorkerBuild(raw,html('a'),['/assets/pdf-dynamic.js','/assets/pdf.worker.mjs']).source.match(/const CACHE_NAME = '([^']+)'/)[1];
 const oldHtml=await first.evaluate(async name=>{const cache=await caches.open(name);return(await cache.match('/index.html')).text();},oldCacheName);check(oldHtml.includes('/assets/app-a.js'),'old controller never replaces its cached HTML with another build');
 const waitingCache=stampServiceWorkerBuild(raw,html('d'),['/assets/pdf-dynamic.js','/assets/pdf.worker.mjs']).source.match(/const CACHE_NAME = '([^']+)'/)[1];
 const cacheTamper=await first.evaluate(async name=>{const cache=await caches.open(name),saved=await cache.match('/index.html');await cache.put('/index.html',new Response((await saved.clone().text())+'<!-- tamper -->'));const channel=new MessageChannel(),answer=new Promise(resolve=>channel.port1.onmessage=event=>resolve(event.data.ready));(await navigator.serviceWorker.ready).waiting.postMessage({type:'CREWCHECK_UPDATE_INFO'},[channel.port2]);const ready=await answer;await cache.put('/index.html',saved);return ready;},waitingCache);check(cacheTamper===false,'cached HTML modification invalidates readiness even with same entry');
 check(await first.evaluate(()=>window.fixtureVersion==='a'),'downloaded update did not reload current page');check(await first.locator('#draft').inputValue()==='unsaved A','download retains form');
 for(const width of [320,390,820])for(const font of [14,28]){await first.setViewportSize({width,height:844});await notice.evaluate((node,size)=>node.style.fontSize=size+'px',font);const box=await notice.boundingBox();check(box.x>=0&&box.x+box.width<=width&&box.y>=80&&box.y+box.height<=748,'accessible notice clears navigation at font2x');check(await first.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow');}await first.setViewportSize({width:390,height:844});await notice.evaluate(node=>node.style.fontSize='14px');if(process.env.PWA_UPDATE_SCREENSHOT)await first.screenshot({path:process.env.PWA_UPDATE_SCREENSHOT});
 await first.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await first.waitForTimeout(50);check(await notice.getByRole('button',{name:'Atualizar agora'}).isVisible(),'visibility never auto-activates');
 await notice.getByRole('button',{name:'Depois',exact:true}).click();await notice.waitFor({state:'hidden'});await second.getByRole('complementary').waitFor({state:'hidden'});check(await first.evaluate(async()=>Boolean((await navigator.serviceWorker.ready).waiting)),'defer leaves waiting worker intact');
 stage='e';await update();await notice.waitFor();await second.getByRole('complementary').waitFor();
 await context.setOffline(true);await notice.getByText('Sem conexão.',{exact:false}).waitFor();check(await notice.getByRole('button',{name:'Atualizar agora'}).isDisabled(),'offline cannot request activation');check(await first.locator('#draft').inputValue()==='unsaved A','offline retains form');await context.setOffline(false);await notice.getByRole('button',{name:'Atualizar agora'}).waitFor();
 // The worker script alone changes. The HTML, asset list and buildId are identical.
 const button=notice.getByRole('button',{name:'Atualizar agora'});
 await button.hover();
 await first.waitForFunction(()=>window.snapshot().online&&window.snapshot().phase==='available');
 await first.evaluate(async()=>{
   const registration=await navigator.serviceWorker.ready;
   const trace=window.gesture={registration,sends:[],proofRequests:[]};
   document.addEventListener('pointerdown',event=>{
     trace.down={worker:registration.waiting,button:event.target.closest('button'),offer:window.snapshot()};
   },{capture:true,once:true});
   const post=ServiceWorker.prototype.postMessage;
   ServiceWorker.prototype.postMessage=function(value,...args){
     if(value?.type==='CREWCHECK_UPDATE_INFO')trace.proofRequests.push(this);
     if(value?.type==='CREWCHECK_ACTIVATE_UPDATE')trace.sends.push(this);
     return post.call(this,value,...args);
   };
 });
 const verifySends=async(expected,label)=>{
   const actual=await first.evaluate(()=>{
     const {sends,down,replacement}=window.gesture;
     return sends.map(worker=>worker===down.worker?'previous':worker===replacement?'replacement':'unverified');
   });
   checks++;assert.deepEqual(actual,expected,label);
 };
 await first.mouse.down();
 check(await first.evaluate(()=>{
   const down=window.gesture.down;
   return down?.worker?.state==='installed'&&down.offer.phase==='available'&&down.offer.online
     &&down.button?.textContent==='Atualizar agora'&&!down.button.disabled;
 }),'gesture starts on an enabled, verified waiting worker');
 workerSuffix='\n// replacement worker';await update();
 // Resuming online can publish another snapshot of the SAME worker. Only
 // release when this gesture actually spans two independently verified offers.
 await first.waitForFunction(()=>{
   const {registration,down,proofRequests}=window.gesture;
   const next=registration.waiting,offer=window.snapshot();
   return next&&next!==down.worker&&next.state==='installed'&&proofRequests.includes(next)
     &&offer.phase==='available'&&offer.offerId>down.offer.offerId;
 });
 check(await first.evaluate(()=>window.snapshot().buildId===window.gesture.down.offer.buildId),'worker-only replacement keeps the build id');
 check(await first.evaluate(()=>{
   const trace=window.gesture;
   trace.replacement=trace.registration.waiting;
   return !trace.down.button.isConnected&&trace.replacement!==trace.down.worker;
 }),'stale button was retired before releasing');
 await verifySends([],'discovering the replacement never activates it');
 await first.mouse.up();
 await verifySends([],'a press begun on the former offer cannot activate the replacement');
 // Some engines retarget a click to the node now under the pointer.
 // Exercise that path even when mouse.up() cancelled the click in this browser.
 await button.dispatchEvent('click',{detail:1,bubbles:true});
 await verifySends([],'a retargeted pointer click needs a press on this offer');
 await notice.getByRole('button',{name:'Atualizar agora'}).click();await notice.getByRole('link',{name:'Abrir versão nova'}).waitFor();await second.getByRole('link',{name:'Abrir versão nova'}).waitFor();
 await verifySends(['replacement'],'one new click activates the verified replacement');
 check(await first.locator('#draft').inputValue()==='unsaved A','explicit activation preserves first form');check(await second.locator('#draft').inputValue()==='unsaved B','another tab activation preserves second form');check(await first.evaluate(()=>window.fixtureVersion==='a'),'controllerchange never reloads first tab');check(await second.evaluate(()=>window.fixtureVersion==='a'),'controllerchange never reloads other tab');check((await first.locator('#operation').innerText()).includes('em curso'),'in-progress action remains intact');
 await context.setOffline(true);const oldAsset=await first.evaluate(async()=>{const response=await fetch('/assets/app-a.js');return{status:response.status,text:await response.text()};});check(oldAsset.status===200&&oldAsset.text.includes('fixtureVersion="a"'),'old tab assets remain available offline');await context.setOffline(false);
 const popupPromise=context.waitForEvent('page');await notice.getByRole('link',{name:'Abrir versão nova'}).click();const fresh=await popupPromise;await fresh.waitForFunction(()=>window.fixtureVersion==='e');check(await first.locator('#draft').inputValue()==='unsaved A','opening new version does not discard old form');check(await fresh.evaluate(()=>window.permissionCalls===0),'no permission request');
 check(await fresh.getByRole('complementary').count()===0,'no controllerchange/update reload loop in new build');
 // Simulate a lost publication check only in the observer, after a real
 // two-tab takeover. The successful recovery must come from the real worker.
 const previous=await first.evaluate(()=>window.snapshot().buildId);
 stage='f';await update();
 await first.waitForFunction(()=>window.snapshot().phase==='available');
 await second.waitForFunction(()=>window.snapshot().phase==='available');
 const target=await first.evaluate(()=>window.snapshot().buildId);
 await second.evaluate(()=>{
   const post=ServiceWorker.prototype.postMessage;
   const trace=window.peer={blocked:0,sends:0,fail:true};
   ServiceWorker.prototype.postMessage=function(value,ports){
     if(value?.type==='CREWCHECK_ACTIVATE_UPDATE')trace.sends++;
     if(value?.type==='CREWCHECK_UPDATE_INFO'&&this===navigator.serviceWorker.controller&&trace.fail){
       trace.blocked++;ports[0].postMessage({ready:false,served:false});return;
     }
     return post.call(this,value,ports);
   };
 });
 await notice.getByRole('button',{name:'Atualizar agora'}).click();
 await first.waitForFunction(id=>window.snapshot().phase==='ready'&&window.snapshot().buildId===id,target);
 await second.waitForFunction(()=>window.peer.blocked>0&&window.snapshot().phase==='error',null,{timeout:8000});
 check(await second.evaluate(async()=>!(await navigator.serviceWorker.ready).waiting),'the observer has no waiting worker to activate');
 await second.evaluate(()=>{window.peer.fail=false;window.dispatchEvent(new Event('online'));});
 await second.waitForFunction(id=>window.snapshot().phase==='ready'&&window.snapshot().buildId===id,target);
 check(await second.evaluate(()=>window.peer.sends===0),'the observer only verifies, never reactivates');
 check(await first.locator('#draft').inputValue()==='unsaved A'&&await second.locator('#draft').inputValue()==='unsaved B','reconnection preserves both unsaved drafts');
 // Serve the actual preceding worker again after F activated. Even a
 // previously accepted build must wait for a new, explicit click.
 stage='e';await update();
 for(const page of [first,second])await page.waitForFunction(id=>window.snapshot().phase==='available'&&window.snapshot().buildId===id,previous);
 check(previous!==target&&await first.evaluate(async()=>Boolean((await navigator.serviceWorker.ready).waiting)),'rollback waits for fresh consent');
 await notice.getByRole('button',{name:'Atualizar agora'}).click();
 for(const page of [first,second])await page.waitForFunction(id=>window.snapshot().phase==='ready'&&window.snapshot().buildId===id,previous);
 check(await second.evaluate(()=>window.peer.sends===0),'the observer verifies the restored build without sending activation');
 check(await first.locator('#draft').inputValue()==='unsaved A'&&await second.locator('#draft').inputValue()==='unsaved B','rollback preserves both drafts');
 console.log(`PASS ${checks} actual worker/update UI assertions: complete served bundle only, failed/mismatched downloads, consent, defer across tabs, offline, no hidden/idle activation, controllerchange without reload, old form/action/cache preservation and explicit new tab; no real permissions or production requests.`);await context.close();
}finally{await browser?.close();await new Promise(r=>server.close(r));}
