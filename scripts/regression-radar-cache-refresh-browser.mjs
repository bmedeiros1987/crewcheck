// Real RadarView hooks, cache reader/saver and field decisions; synthetic local transport only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
import {build} from 'esbuild';

const root=process.cwd(), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'radar-cache-refresh-'));
const baseline=process.env.RADAR_COUNTERPROOF_REF;
const source=baseline?execFileSync('git',['show',baseline+':client/src/pages/Home.tsx'],{encoding:'utf8'}):fs.readFileSync('client/src/pages/Home.tsx','utf8');
const ast=ts.createSourceFile('Home.tsx',source,99,true,ts.ScriptKind.TSX);
const names=['RadarView','useRadarSnapshot','validatedRadarForEvent','radarGateInfo','radarFlightDateLabel','radarSnapshotKey','radarEventOperationalDate','radarSnapshotMatchesEvent','readRadarSnapshot','saveRadarSnapshot','browserRadarContextIsCurrent','fetchRadarSnapshot','setBrowserRadarContext','browserRadarGeneration','invalidateBrowserRadarResponse','browserRadarSignature','readBrowserRadarSnapshot','browserRadarDisplayDeadline','invalidateBrowserRadarWindow','syncBrowserRadarWindow','acceptBrowserRadarWindow','buildLegs','dedupeProjectedLegs','durationHours','eventEndDateTime','projectedFlightQuality','addMinutesToTime'];
const functions=names.map(name=>{const n=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);if(!n&&baseline)return '';assert(n,name);return n.getText(ast)}).join('\n');
// Exercise the actual materialized effect. Raw sources use the materializer's
// own before-template in a memory filesystem; no production checkout is prepared.
let windowSource=source;
if(!source.includes('P0_673_RADAR_PRESENTATION_WINDOW')) {
 const script=process.env.RADAR_WINDOW_COUNTERPROOF?execFileSync('git',['show','2d2b1bee:scripts/p0-673-order-independent-window/apply.mjs'],{encoding:'utf8'}):fs.readFileSync('scripts/p0-673-order-independent-window/apply.mjs','utf8');
 const scriptAst=ts.createSourceFile('apply.mjs',script,99,true,ts.ScriptKind.JS);let before;
 function find(n){if(ts.isVariableDeclaration(n)&&n.name.getText(scriptAst)==='before')before=n.initializer;ts.forEachChild(n,find)}find(scriptAst);assert(before);
 const effectTemplate=Function('historyEvent','return '+before.getText(scriptAst))('crewcheck:roster-history-updated');
 windowSource=source+'\n'+effectTemplate+"\n// saveRosterAnalysis({ roster, compliance: newCompliance, gym: newGym, sourceFileName: file.name } as any),";
 const memoryFs={existsSync:()=>true,readFileSync:()=>windowSource,writeFileSync:(_p,value)=>{windowSource=value}};
 vm.runInNewContext(script.replace("import fs from 'node:fs';",''),{fs:memoryFs,console:{log(){}}});
}
const windowStart=windowSource.indexOf('  const [rosterWindow, setRosterWindow]');
const windowEnd=windowSource.indexOf('  }, [bundle.roster]);',windowStart);assert(windowStart>=0&&windowEnd>windowStart);
const windowBlock=windowSource.slice(windowStart,windowEnd+'  }, [bundle.roster]);'.length);
if(!process.env.RADAR_WINDOW_COUNTERPROOF){assert(windowBlock.indexOf('invalidateBrowserRadarWindow(primary')>=0&&windowBlock.indexOf('invalidateBrowserRadarWindow(primary')<windowBlock.indexOf('void openRosterDisplayWindow(primary)'));assert(windowBlock.includes('requestId === rosterWindowRequestRef.current) acceptBrowserRadarWindow'))}
const followCandidate=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='followCandidate')?.getText(ast)||'';
const globals=['browserRadarContext','browserRadarResponses','browserRadarInvalidations','radarQuerySerial'].map(name=>{
 const n=ast.statements.find(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)===name));if(!n&&baseline)return '';assert(n,name);return n.getText(ast);
}).join('\n');
const recordType=ast.statements.find(n=>ts.isTypeAliasDeclaration(n)&&n.name.text==='BrowserRadarRecord');
assert(recordType||baseline);
if(!baseline){const issuers=[];function visit(n,owner=''){if(ts.isFunctionDeclaration(n))owner=n.name?.text||'';if(ts.isCallExpression(n)&&n.expression.getText(ast)==='browserRadarResponses.set')issuers.push(owner);ts.forEachChild(n,c=>visit(c,owner))}visit(ast);assert.deepEqual(issuers,['fetchRadarSnapshot'],'only the accepted authenticated fetch may mint presentation ownership')}

const code=`import React,{useState,useEffect,useRef} from 'react';import {createRoot} from 'react-dom/client';import {Plane,ShieldCheck,Radar,Globe2,CloudSun} from 'lucide-react';
import {followedFlight} from './shared/followedFlights.mjs';
import {buildCanonicalRosterEvents,normalizeRosterDays} from '@/lib/canonicalRoster';
import {sortRosterDisplayEvents} from '@/lib/rosterDisplayDate';
import {alertRosterOwned} from '@/lib/alertRosterOwnership';
import {startupKey,startupOwner} from '@/lib/rosterStartup';
import {getStoredUser,getToken,getMe,captureAuthSession,authFetch} from '@/lib/authClient';import * as gate from '@/lib/nextFlightGate';
import {beginOperationalRadarRead,retainOperationalRadarResponse,originalOperationalRadarSnapshot,readOperationalRadarAdmission,setOperationalRadarContext} from '@/lib/operationalRadarAdmission';
import {gateQueryDay,originFlightDate,publishedGateDate,radarResultDecision,radarSourceEpoch,gateQuerySuppressed} from './shared/gate-query-day.mjs';
import {radarFailurePayload,radarAvailabilityLabel,radarFailureKeepsReading} from '@/lib/radarAvailability';
const {canonicalFlightId,retainLatestGateEvidence,nextGateUpdateWatermark,RADAR_GATE_STALE_MS,manualGateAccountKey,manualGateIdentity,readManualGate,resolveNextFlightGate,radarSnapshotStorageKey,flightOperationalDate,gateChangeAlertAllowed}=gate;
const pad2=n=>String(n).padStart(2,'0'),applyPresentationManagement=e=>e,city=x=>x,dateChip=d=>d.toISOString().slice(0,10),parseDate=day=>new Date(day.date.split('/').reverse().join('-')+'T12:00:00Z');
const safe=(x,f='')=>x||f,normalizedAirlineCode=()=> 'LA',airlineNameFor=()=> 'Synthetic airline',Brand=()=>null,FlightDeckNavigationContext=()=>null,AirlineLogo=()=>null,ManualGateEditor=()=>null,FollowFlightPanel=()=>null;
const storage={get:(k,d)=>localStorage.getItem(k)||d,set:(k,v)=>localStorage.setItem(k,v)},RADAR_CARD_CACHE_TTL_MS=21600000,RADAR_CARD_REFRESH_MS=300000;
const publishCrewCheckNotice=()=>{},publishCrewCheckPulse=()=>{},reconcileCrewCheckPulse=()=>window.saverSideEffect?.(),manualGateNoticeIdentity=()=>'',manualGateNoticeScope=()=>'',claimManualGateNotice=()=>false,eventStartDateTime=e=>new Date(e.canonical.startDateTime);
const telegramConciergeIdentity=()=>({email:'synthetic@example.invalid',name:'Synthetic',conciergeKey:'synthetic'});
window.requests=[];const nativeFetch=window.fetch.bind(window);window.fetch=(url,init)=>String(url).startsWith('/api/radar-flight?')?new Promise(resolve=>window.requests.push({url,init,resolve})):nativeFetch(url,init);
${recordType?.getText(ast)||''}
${baseline?'const setBrowserRadarContext=()=>{};':''}
${globals}
${followCandidate}
${functions}
// Test-only receipt: observe the real read through JSON, fences, saver and event.
// Fulfilment can be a rejection payload; it never means the response was admitted.
const actualFetchRadarSnapshot=fetchRadarSnapshot;
fetchRadarSnapshot=(...args)=>{
 const before=window.requests.length,completion=actualFetchRadarSnapshot(...args);
 if(window.requests.length===before+1){const request=window.requests[before];request.completion=completion;request.complete=false;void completion.then(()=>{request.complete=true},()=>{request.complete=true});}
 return completion;
};
const events={one:{id:'SYNTHETIC-ONE',kind:'flight',flightNumber:'LA9001',origin:'BSB',destination:'CGH',day:{date:'20/10/2032'},canonical:{date:'20/10/2032',startDateTime:'2032-10-20T12:00:00.000Z'}},two:{id:'SYNTHETIC-TWO',kind:'flight',flightNumber:'LA9002',origin:'CGH',destination:'BSB',day:{date:'21/10/2032'},canonical:{date:'21/10/2032',startDateTime:'2032-10-21T12:00:00.000Z'}}};
let selected=events.one;let windowCleanup=null;window.windowReads=[];const openRosterDisplayWindow=primary=>new Promise((resolve,reject)=>window.windowReads.push({primary,resolve,reject}));
function mountPublication(primary){const bundle={roster:primary};const useState=()=>[primary,()=>{}],useRef=x=>({current:x}),useEffect=fn=>{windowCleanup=fn()};${windowBlock}}
const app=createRoot(document.getElementById('root'));
window.renderRadar=name=>{selected=events[name];app.render(<RadarView event={selected}/>)};
// The roster card reads through the same hook as the app's FlightCard.
function Card({event}){const radar=validatedRadarForEvent(event,useRadarSnapshot(event));return <output data-card-gate>{radarGateInfo(event,radar).gate||'Não confirmado'}</output>}
window.renderCard=()=>app.render(<Card event={selected}/>);
window.fail=(index,extra={},status=200)=>{const request=window.requests[index];request.resolve(new Response(JSON.stringify({ok:false,configured:true,...extra}),{status,headers:{'content-type':'application/json'}}));return request.completion.then(()=>true)};
window.unmountRadar=()=>app.render(<p>Unmounted</p>);
window.key=()=>radarSnapshotKey(selected);
window.readings=()=>[readRadarSnapshot(selected)?.gate||null,gate.readCachedRadarForFlight(localStorage,selected)?.gate||null];
window.inspectCache=()=>{const cached=readRadarSnapshot(selected);return {cacheGate:cached?.gate,ownedAdmissionCurrent:Boolean(cached&&readOperationalRadarAdmission(cached,radarSnapshotKey(selected),JSON.stringify(selected.canonical))),owner:manualGateAccountKey(getStoredUser())}};
window.signal=(key=radarSnapshotKey(selected),snapshot={gate:'FORGED'})=>window.dispatchEvent(new CustomEvent('crewcheck:radar-updated',{detail:{key,snapshot}}));
window.payload=(index,value,extra={})=>{const u=new URL(window.requests[index].url,location.origin);return {ok:true,configured:true,provider:'aerodatabox',flight:u.searchParams.get('flight'),origin:u.searchParams.get('origin'),destination:u.searchParams.get('destination'),scheduledDepartureUtc:u.searchParams.get('scheduledDepartureUtc'),sourceReceivedAt:Date.now(),gate:value,...extra}};
window.reply=(index,value,extra={})=>{
 const request=window.requests[index];if(!request?.completion)throw Error('Missing synthetic read completion receipt');
 const response=new Response(JSON.stringify(window.payload(index,value,extra)),{status:200,headers:{'content-type':'application/json'}});
 if(window.holdNextResponseJson){window.holdNextResponseJson=false;const json=response.json.bind(response);response.json=()=>new Promise((resolve,reject)=>{window.heldResponseIndex=index;window.releaseResponseJson=()=>json().then(resolve,reject)});}
 request.resolve(response);return request.completion.then(result=>({ok:result?.ok===true,gate:result?.gate||null,querySuppressed:result?.querySuppressed===true,message:result?.message||null}));
};
window.cache=(value,extra={})=>saveRadarSnapshot(selected,{ok:true,configured:true,provider:'aerodatabox',flight:selected.flightNumber,origin:selected.origin,destination:selected.destination,scheduledDepartureUtc:selected.canonical.startDateTime,sourceReceivedAt:Date.now(),gate:value,...extra});
window.removeCache=()=>{localStorage.removeItem(radarSnapshotKey(selected));window.signal()};
window.fetchRadar=()=>{void fetchRadarSnapshot(selected,true).then(x=>window.lastAccepted=x)};
window.repeatSavedDuringSaver=()=>{window.saverSideEffect=()=>{window.saverSideEffect=null;const before=localStorage.getItem(window.key());saveRadarSnapshot(selected,JSON.parse(before));localStorage.setItem(window.key(),before);window.repeatedSameBytes=before===localStorage.getItem(window.key())}};
window.makePublication=which=>{const primary={crewId:'SYNTHETIC',crewName:'Synthetic',year:2032,month:11,base:'BSB',rank:'CC',airline:'LA',days:[{date:'01/11/2032',type:'VOO',dutyReport:'08:00',dutyReportSource:'published',dutyDebrief:'12:00',dutyDebriefSource:'published',legs:[{flightNumber:'LA9010',origin:'BSB',destination:'CGH',departureTime:'09:00',arrivalTime:'11:00',presentationTime:'08:00',workType:'OP'}]}]};
 const past={...primary.days[0],date:'20/10/2032',legs:[{...primary.days[0].legs[0],flightNumber:which==='B'?'LA9002':'LA9001'}]};return {primary,publication:{...primary,revision:which,days:[past,...primary.days]}}};
window.beginWindow=()=>{if(!window.windowFixture){window.windowFixture=window.makePublication('A');localStorage.setItem(startupKey(),JSON.stringify({owner:startupOwner(),roster:window.windowFixture.primary}));}mountPublication(window.windowFixture.primary)};
window.refreshWindow=()=>window.dispatchEvent(new Event('crewcheck:roster-history-updated'));
window.publicationContextReady=()=>Boolean(browserRadarContext.revision);
window.beginInvalidIdentity=()=>{window.cancelWindow();window.windowFixture=window.makePublication('A');window.windowFixture.primary.crewId='';localStorage.setItem(startupKey(),JSON.stringify({owner:startupOwner(),roster:window.windowFixture.primary}));mountPublication(window.windowFixture.primary)};
window.resolveWindow=(index,which='A',extra={})=>{const publication={...window.makePublication(which).publication,...extra};window.acceptedPublicationFixture=publication;window.windowReads[index].resolve(publication)};
window.rejectWindow=index=>window.windowReads[index].reject(new Error('SYNTHETIC read failure'));
window.cancelWindow=()=>windowCleanup?.();
window.selectPublished=which=>{selected=buildLegs(window.makePublication(which).publication).find(e=>e.flightNumber===(which==='B'?'LA9002':'LA9001'));app.render(<RadarView event={selected}/>)};
window.selectCurrent=()=>{selected=buildLegs(window.windowFixture.primary).find(e=>e.kind==='flight');app.render(<RadarView event={selected}/>)};
window.revise=version=>{setBrowserRadarContext(version);window.renderRadar('one')};
window.manual=()=>{gate.writeManualGate(localStorage,manualGateAccountKey(getStoredUser()),selected,{gate:'M1'},Date.now());window.signal()};
window.switchAccount=async (name,preserveSelection=false)=>{window.dispatchEvent(new Event('crewcheck:auth-will-change'));if(name){localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:name,name:'Synthetic',email:name+'@example.invalid'}));localStorage.setItem('crewcheck_auth_token','synthetic-'+name)}else{localStorage.removeItem('crewcheck_auth_user');localStorage.removeItem('crewcheck_auth_token')}window.dispatchEvent(new Event(name?'crewcheck:auth-changed':'crewcheck:auth-expired'));if(name){await getMe();setOperationalRadarContext(name.toLowerCase(),'synthetic-publication-v1');setBrowserRadarContext('synthetic-publication-v1')}if(preserveSelection)app.render(<RadarView event={selected}/>);else window.renderRadar('one')};
window.rotateToken=async()=>{window.dispatchEvent(new Event('crewcheck:auth-will-change'));localStorage.setItem('crewcheck_auth_token',getToken()+'-rotated');window.dispatchEvent(new Event('crewcheck:auth-changed'));await getMe();setBrowserRadarContext('synthetic-publication-v1');window.renderRadar('one')};
(async()=>{await getMe();setOperationalRadarContext('synthetic-a','synthetic-publication-v1');setBrowserRadarContext('synthetic-publication-v1');window.renderRadar('one')})().catch(e=>{throw e});`;
let server,browser;
try {
 await build({stdin:{contents:code,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:path.join(tmp,'app.js'),define:{'import.meta.env':'{}'}});
 server=http.createServer((req,res)=>{res.setHeader('content-type',req.url==='/app.js'?'text/javascript':'text/html');res.end(req.url==='/app.js'?fs.readFileSync(path.join(tmp,'app.js')):'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/app.js"></script>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const require=createRequire(process.env.RADAR_PLAYWRIGHT_PACKAGE||import.meta.url);
 browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined});
 const results=[];
 for(const timezoneId of ['UTC','America/Sao_Paulo','America/Los_Angeles']) {
  const ctx=await browser.newContext({timezoneId,viewport:{width:390,height:844},serviceWorkers:'block'});
  const errors=[];let providerRequests=0;
  await ctx.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();if(url.pathname==='/api/auth/me'){const token=route.request().headers().authorization||'';const owner=token.includes('SYNTHETIC-B')?'SYNTHETIC-B':'SYNTHETIC-A';return route.fulfill({json:{ok:true,authenticated:true,user:{id:owner,name:'Synthetic',email:owner+'@example.invalid'},stayAlarmLease:{serverNow:0,sessionExpiresAt:300000}}})}if(url.pathname.startsWith('/api/')){providerRequests++;return route.abort()}return route.continue()});
  await ctx.addInitScript(()=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'SYNTHETIC-A',name:'Synthetic'}));localStorage.setItem('crewcheck_auth_token','synthetic-SYNTHETIC-A');const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window);window.radarListeners=new Set();window.addEventListener=(name,fn,...args)=>{if(name==='crewcheck:radar-updated')window.radarListeners.add(fn);return add(name,fn,...args)};window.removeEventListener=(name,fn,...args)=>{if(name==='crewcheck:radar-updated')window.radarListeners.delete(fn);return remove(name,fn,...args)}});
  const page=await ctx.newPage();page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2032-10-20T10:00:00Z')});await page.goto(origin);
  const gateLine=page.locator('[data-radar-gate-value]');
  const gateInfo=page.getByRole('button',{name:'Informações sobre o portão',exact:true});
  const gateReport=page.getByText(/O portão pode mudar\. Confira no painel do aeroporto\./);
  const gateIs=async value=>{
   assert.equal(await gateLine.innerText(),value);
   assert.equal(await gateInfo.count(),value==='Não confirmado'?0:1);
   assert.equal(await gateReport.count(),0,'the guidance must be collapsed by default');
  };
  const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const completeReply=async(index,gate,extra={})=>{let timer;try{return await Promise.race([page.evaluate(({index,gate,extra})=>window.reply(index,gate,extra),{index,gate,extra}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Synthetic Radar read did not complete within 5000ms')),5000)})])}finally{clearTimeout(timer)}};
  const reply=async(index,gate,extra={})=>{await completeReply(index,gate,extra);await settle()};
  const count=()=>page.evaluate(()=>window.requests.length);
  const start=async()=>{const n=await count();await page.evaluate(()=>window.fetchRadar());await page.waitForFunction(n=>window.requests.length===n+1,n);return n};
  const queryGate=async(gate,extra={})=>{const n=await start();await reply(n,gate,extra);return n};
  await page.waitForFunction(()=>window.requests?.length===1).catch(async error=>{console.error(JSON.stringify({errors,body:await page.locator('body').innerText()}));throw error});await gateIs('Não confirmado');
  await reply(0,'12');await gateIs('12');assert.equal(await page.getByText(/Fonte operacional · /).count(),0);
  const beforeInfo=await count();
  await gateInfo.focus();await gateInfo.press('Enter');
  assert.equal(await gateInfo.getAttribute('aria-expanded'),'true');
  assert.match(await gateReport.innerText(),/sem confirmação operacional/);
  await gateInfo.click();
  assert.equal(await gateInfo.getAttribute('aria-expanded'),'false');
  await gateIs('12');
  assert.equal(await count(),beforeInfo,'the notice never triggers a provider request');
  await queryGate('14');await gateIs('14');assert.equal(await page.evaluate(()=>window.radarListeners.size),1);
  const beforeSignals=await count();
  await page.evaluate(()=>window.signal('other-occurrence',{gate:'FORGED'}));await settle();await gateIs('14');
  await page.evaluate(()=>{const detail={key:window.key()};Object.defineProperty(detail,'snapshot',{get(){throw new Error('forged snapshot accessed')}});window.dispatchEvent(new CustomEvent('crewcheck:radar-updated',{detail}))});await settle();await gateIs('14');
  assert.equal(await count(),beforeSignals,'cache signals cannot query');
  await page.evaluate(()=>window.repeatSavedDuringSaver());await queryGate('15');assert.equal(await page.evaluate(()=>window.repeatedSameBytes),true,'generic nested save must preserve bytes in this counterproof');await gateIs('Não confirmado');
  // Existing operational grant expires after five minutes. The SAME accepted
  // response remains visible at six minutes, without another response or query.
  await queryGate('26');const beforeSix=await count();
  await page.clock.fastForward(6*60*1000);await page.evaluate(()=>window.signal());await settle();
  const six=await page.evaluate(()=>window.inspectCache());assert.equal(six.cacheGate,'26');assert.equal(six.ownedAdmissionCurrent,false);await gateIs('26');assert.equal(await count(),beforeSix);
  console.log('SYNTHETIC six-minute accepted response '+JSON.stringify(six));
  await page.clock.fastForward(24*60*1000+10);await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeSix,'source expiry only clears UI');
  // A refresh that brings no answer keeps the reading still in force and says so. A refusal
  // about the flight or the session does not. The original receipt still ends it.
  const press=async(extra={},status=200)=>{const n=await count();await page.getByRole('button',{name:'Atualizar Radar',exact:true}).click();await page.waitForFunction(n=>window.requests.length===n+1,n);await page.evaluate(([n,e,s])=>window.fail(n,e,s),[n,extra,status]);await settle()};
  const kept=page.getByText(/^Não foi possível atualizar agora\. Portão recebido às \d{2}:\d{2} \(Brasília\)\.$/);
  await queryGate('27');const receipt=await page.evaluate(()=>new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(Date.now()));
  await page.clock.fastForward(10*60*1000);
  for(const [extra,status] of [[{message:'Limite diário de consultas do radar atingido.'},200],[{querySuppressed:true,queryReason:'source-unavailable'},200],[{},503]]){
   await press(extra,status);await gateIs('27');assert.equal(await kept.count(),1);assert.match(await kept.innerText(),new RegExp(receipt));
  }
  await press();assert.match(await page.locator('details').first().textContent(),/Nenhuma fonte confirmou esta ocorrência de voo/);
  await queryGate('29');await gateIs('29');assert.equal(await kept.count(),0,'a new answer clears the note');
  await press();await gateIs('29');await page.clock.fastForward(30*60*1000+10);await settle();await gateIs('Não confirmado');assert.equal(await kept.count(),0,'the original receipt still expires');
  for(const [extra,status] of [[{querySuppressed:true,queryReason:'source-other-occurrence'},200],[{querySuppressed:true,queryReason:'occurrence-unverified'},200],[{},403]]){
   await queryGate('31');await gateIs('31');await press(extra,status);await gateIs('Não confirmado');assert.equal(await kept.count(),0);
   // A later failure cannot bring back what was refused; only a new accepted answer can.
   await press({},503);await gateIs('Não confirmado');assert.equal(await kept.count(),0);
  }
  // The roster card: a reading older than five minutes is refreshed, and a failure does not erase it.
  const cardIs=async value=>{await settle();assert.equal(await page.locator('[data-card-gate]').innerText(),value)};
  for(const [extra,status,left] of [[{},200,'33'],[{},503,'33'],[{querySuppressed:true,queryReason:'source-other-occurrence'},200,'Não confirmado']]){
   await queryGate('33');await page.evaluate(()=>window.unmountRadar());await settle();await page.clock.fastForward(6*60*1000);
   const n=await count();await page.evaluate(()=>window.renderCard());await page.waitForFunction(n=>window.requests.length===n+1,n);await cardIs('33');
   await page.evaluate(([n,e,s])=>window.fail(n,e,s),[n,extra,status]);await cardIs(left);
   if(left!=='33'){await page.evaluate(()=>window.unmountRadar());await settle();const again=await count();await page.evaluate(()=>window.renderCard());await page.waitForFunction(n=>window.requests.length===n+1,again);await cardIs(left);await page.evaluate(n=>window.fail(n,{},503),again);await cardIs(left);}
   const back=await count();await page.evaluate(()=>window.renderRadar('one'));await page.waitForFunction(n=>window.requests.length===n+1,back);await reply(back,'34');
  }
  // A refused reading stays refused on every path: a new mount inside the five-minute window,
  // before any answer, after another refusal and after a failure. Nothing here calls a source.
  const readings=()=>page.evaluate(()=>window.readings());
  for(const [extra,status] of [[{querySuppressed:true,queryReason:'source-other-occurrence'},200],[{},403]]){
   await queryGate('35');await gateIs('35');assert.deepEqual(await readings(),['35','35']);
   await press(extra,status);await gateIs('Não confirmado');assert.deepEqual(await readings(),[null,null]);
   for(const [again,code] of [[extra,status],[{},503]]){
    await page.evaluate(()=>window.unmountRadar());await settle();await page.clock.fastForward(60*1000);
    const n=await count();await page.evaluate(()=>window.renderCard());await cardIs('Não confirmado');
    await page.waitForFunction(n=>window.requests.length===n+1,n);await cardIs('Não confirmado');
    await page.evaluate(([n,e,s])=>window.fail(n,e,s),[n,again,code]);await cardIs('Não confirmado');assert.deepEqual(await readings(),[null,null]);
   }
   const radar=await count();await page.evaluate(()=>window.renderRadar('one'));await page.waitForFunction(n=>window.requests.length===n+1,radar);await gateIs('Não confirmado');
   await reply(radar,'36');await gateIs('36');assert.deepEqual(await readings(),['36','36'],'a new accepted answer ends the refusal');
  }
  // A card already on screen drops the gate as soon as another read is refused.
  await page.evaluate(()=>window.unmountRadar());await settle();await page.evaluate(()=>window.renderCard());await cardIs('36');
  const elsewhere=await start();await page.evaluate(n=>window.fail(n,{querySuppressed:true,queryReason:'source-other-occurrence'}),elsewhere);await cardIs('Não confirmado');
  const reopened=await count();await page.evaluate(()=>window.renderRadar('one'));await page.waitForFunction(n=>window.requests.length===n+1,reopened);await reply(reopened,'34');
  // The refused reading keeps its update watermark and receipt, for the next answer only.
  await page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem(window.key()));localStorage.setItem(window.key(),JSON.stringify({...saved,refusedAt:Date.now(),gateUpdateWatermark:{sourceUpdatedAtEpochMs:Date.now()-60000,gate:'34',conflicted:false}}))});
  const marked=await page.evaluate(()=>JSON.parse(localStorage.getItem(window.key())));assert.deepEqual(await readings(),[null,null]);
  await queryGate('34');assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem(window.key())).gateUpdateWatermark),marked.gateUpdateWatermark);assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem(window.key())).refusedAt),undefined);
  await page.evaluate(()=>window.removeCache());await settle(); // The synthetic watermark must not judge the cases below.
  // A delayed JSON body refutes the old two-RAF-only barrier without changing
  // the production read, timestamps, session/grant or cache. No text-until-pass.
  const delayed=await start();await page.evaluate(()=>{window.holdNextResponseJson=true});
  const [completedReceipt]=await Promise.all([completeReply(delayed,'16'),(async()=>{
   await page.waitForFunction(index=>window.heldResponseIndex===index,delayed);await settle();
   assert.equal(await page.evaluate(index=>window.requests[index].complete,delayed),false);
   await assert.rejects(()=>gateIs('16'),error=>error.code==='ERR_ASSERTION','two frames cannot complete a held JSON body');
   await page.evaluate(()=>window.releaseResponseJson());
  })()]);
  await settle();console.log('SYNTHETIC completed Radar read '+JSON.stringify({timezoneId,index:delayed,receipt:completedReceipt}));await gateIs('16');assert.equal(await count(),delayed+1,'completion waits never requery');
  assert.equal(await page.evaluate(()=>window.inspectCache().ownedAdmissionCurrent),false,'completion cannot renew the operational grant');
  const removedPending=await start();await page.evaluate(()=>window.removeCache());await settle();await gateIs('Não confirmado');await reply(removedPending,'OLD');await gateIs('Não confirmado');
  await page.evaluate(()=>window.cache('DISK'));await settle();await gateIs('Não confirmado');
  await page.evaluate(()=>window.signal());await settle();await gateIs('Não confirmado');
  for(const extra of [{flight:'LA9999'},{origin:'GRU'},{destination:'CNF'},{scheduledDepartureUtc:'2032-10-21T12:00:00.000Z'},{sourceReceivedAt:Date.parse('2032-10-20T08:00:00Z')},{operationalConflicts:['gate']},{gate:''}]) {
   await page.evaluate(()=>window.removeCache());await queryGate('INVALID',extra);await gateIs('Não confirmado');
  }
  await queryGate('18');await gateIs('18');await page.evaluate(()=>{window.lastAccepted.gate='MUTATED';window.signal()});await settle();await gateIs('Não confirmado');
  const stale=await start(),newer=await start();await reply(newer,'20');await gateIs('20');await reply(stale,'OLD');await gateIs('20');
  await page.evaluate(()=>window.manual());await settle();await gateIs('M1');assert.equal(await page.getByText(/Informado por você · /).count(),1);
  await page.evaluate(()=>{for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k.includes('manual'))localStorage.removeItem(k)}window.signal()});await settle();await gateIs('20');
  const pendingAccount=await start();await page.evaluate(()=>window.switchAccount('SYNTHETIC-B'));await settle();await gateIs('Não confirmado');assert.equal(await count(),pendingAccount+1,'account change never queries');await reply(pendingAccount,'A-LATE');await gateIs('Não confirmado');
  await page.evaluate(()=>window.switchAccount('SYNTHETIC-A'));await settle();await gateIs('Não confirmado');await page.evaluate(()=>window.signal());await gateIs('Não confirmado');
  await queryGate('22');await gateIs('22');
  const pendingToken=await start();await page.evaluate(()=>window.rotateToken());await settle();await gateIs('Não confirmado');await reply(pendingToken,'TOKEN-LATE');await gateIs('Não confirmado');
  await queryGate('24');await gateIs('24');
  const pendingUnmount=await start();await page.evaluate(()=>window.unmountRadar());await settle();await reply(pendingUnmount,'UNMOUNT-LATE');assert.equal(await page.evaluate(()=>window.inspectCache().cacheGate),'24');assert.equal(await page.evaluate(()=>window.radarListeners.size),0);
  const remountBefore=await count();await page.evaluate(()=>window.renderRadar('one'));await page.waitForFunction(n=>window.requests.length===n+1,remountBefore);await gateIs('24');assert.equal(await page.evaluate(()=>window.radarListeners.size),1);
  await reply(remountBefore,'24');
  const pendingRevision=await start();await page.evaluate(()=>window.revise('synthetic-publication-v2'));await settle();await gateIs('Não confirmado');await reply(pendingRevision,'REVISION-LATE');await gateIs('Não confirmado');
  // Revised context does not itself mint a response from the old disk cache.
  await page.evaluate(()=>window.signal());await settle();await gateIs('Não confirmado');
  const revisionRequests=await count();if(revisionRequests>pendingRevision+1){await reply(revisionRequests-1,'SIGNAL-REVOKED');await gateIs('Não confirmado')}await queryGate('NEW-REVISION');await gateIs('NEW-REVISION');
  const beforeOtherDay=await count();await page.evaluate(()=>window.renderRadar('two'));await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeOtherDay,'no query on flight eve');
  await page.evaluate(()=>window.renderRadar('one'));await page.waitForFunction(n=>window.requests.length===n+1,beforeOtherDay);await reply(beforeOtherDay,'28');await gateIs('28');
  await page.evaluate(()=>window.switchAccount(null));await settle();await gateIs('Não confirmado');const logoutCount=await count();await page.evaluate(()=>window.signal());await settle();await gateIs('Não confirmado');assert.equal(await count(),logoutCount);
  // Reload keeps legacy disk, but loses the private registry. No gate until a
  // newly accepted authenticated response; disk bytes alone cannot reconstruct it.
  await page.reload();await page.waitForFunction(()=>window.requests?.length===1);await gateIs('Não confirmado');await reply(0,'30');await gateIs('30');
  // Actual p0-673 effect + real auth/startup ownership + canonical constructor.
  const beforeWindow=await count();await page.evaluate(()=>window.beginWindow());await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeWindow,'pending publication signal never queries');
  await page.evaluate(()=>{window.unmountRadar();window.selectPublished('A')});await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeWindow,'initial Radar while window pending cannot query');await page.evaluate(()=>window.resolveWindow(0,'A'));await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeWindow,'accepted window does not itself query');await queryGate('40');await gateIs('40');
  const sameEventPending=await start();await page.evaluate(()=>window.refreshWindow());await settle();await gateIs('Não confirmado');await reply(sameEventPending,'OLD-PUBLICATION');await gateIs('Não confirmado');
  await page.evaluate(()=>window.resolveWindow(1,'A-republished'));await settle();await gateIs('Não confirmado');await queryGate('42');await gateIs('42');
  const beforeCurrent=await count();await page.evaluate(()=>window.selectCurrent());await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeCurrent,'current publication on another origin day cannot query');await page.evaluate(()=>window.selectPublished('A'));await page.waitForFunction(n=>window.requests.length===n+1,beforeCurrent);await reply(beforeCurrent,'42');await gateIs('42');
  // A→B selected publication: the former occurrence must be outside the new scope.
  await page.evaluate(()=>window.refreshWindow());await page.evaluate(()=>window.resolveWindow(2,'B'));await settle();const beforeWrongScope=await count();await page.evaluate(()=>window.fetchRadar());await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeWrongScope,'old occurrence cannot query under another publication');
  await page.evaluate(()=>window.selectPublished('B'));await page.waitForFunction(n=>window.requests.length===n+1,beforeWrongScope);await reply(beforeWrongScope,'44');await gateIs('44');
  await page.evaluate(()=>{window.refreshWindow();window.refreshWindow()});await page.evaluate(()=>window.resolveWindow(3,'A'));await settle();await gateIs('Não confirmado');const beforeOutOfOrder=await count();await page.evaluate(()=>window.fetchRadar());await settle();assert.equal(await count(),beforeOutOfOrder,'out-of-order window must not reactivate scope');await page.evaluate(()=>window.resolveWindow(4,'B'));await settle();await queryGate('46');await gateIs('46');
  await page.evaluate(()=>{window.acceptedPublicationFixture.revision='MUTATED-AFTER-ACCEPT';window.signal()});await settle();await gateIs('Não confirmado');
  await page.evaluate(()=>window.refreshWindow());await page.evaluate(()=>window.rejectWindow(5));await settle();await gateIs('Não confirmado');const beforeFailure=await count();await page.evaluate(()=>window.fetchRadar());await settle();assert.equal(await count(),beforeFailure,'failed reconstruction cannot reuse old publication');
  await page.evaluate(()=>window.refreshWindow());await page.evaluate(()=>window.cancelWindow());await page.evaluate(()=>window.resolveWindow(6,'B'));await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeFailure,'cancelled reconstruction cannot reactivate');
  await page.evaluate(()=>window.beginWindow());const beforeAccountWindow=await count();await page.evaluate(()=>window.switchAccount('SYNTHETIC-B',true));await page.evaluate(()=>window.resolveWindow(7,'B'));await settle();await gateIs('Não confirmado');assert.equal(await count(),beforeAccountWindow,'account switch + late publication cannot query');
  const missingIdentityIndex=await page.evaluate(()=>window.windowReads.length);await page.evaluate(()=>window.beginInvalidIdentity());await page.evaluate(i=>window.resolveWindow(i,'A',{crewId:''}),missingIdentityIndex);await settle();assert.equal(await page.evaluate(()=>window.publicationContextReady()),false,'missing crew identity is not publication proof');
  assert.deepEqual(errors,[]);assert.equal(providerRequests,0);results.push({timezoneId,bodyCompletion:true,cache12to14:true,historicalPublicationProvenance:true,sixMinuteContinuity:true,sourceExpiry:true,accountIsolation:true,staleFences:true,realProviderRequests:0});await ctx.close();
 }
 console.log('PASS actual RadarView cache refresh '+JSON.stringify(results));
} finally {await browser?.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(tmp,{recursive:true,force:true})}
