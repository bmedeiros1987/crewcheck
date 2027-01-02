import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {createRequire} from 'node:module';import {build} from 'esbuild';
// Synthetic flights, no network. The real monitor feeds the real card, notice and Regulamentação screen.
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'duty-delay-browser-')),abs=file=>JSON.stringify(path.resolve(file));
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {HomeRosterPreview} from ${abs('client/src/components/v1391/HomeRosterPreview.tsx')};import View from ${abs('client/src/components/regulation/RegulationAutomaticView.tsx')};
import {useDutyMarginPulse} from ${abs('client/src/lib/useDutyMarginPulse.ts')};import {currentCrewCheckPulseState} from ${abs('client/src/components/pulse/pulseRuntime.ts')};
import {buildCanonicalRosterEvents} from ${abs('client/src/lib/canonicalRoster.ts')};import {regulationProgramDay} from ${abs('shared/regulationScenarioPrefill.mjs')};import {saveDutyChoice} from ${abs('client/src/lib/dutyChoices.ts')};import {rosterDutySummary} from ${abs('client/src/lib/rosterDutySummary.ts')};
const leg={flightNumber:'QA1234',origin:'BSB',destination:'GRU',departureTime:'07:00',arrivalTime:'09:00',workType:'OP',aircraftType:'A320',presentationTime:'06:00'},second={...leg,flightNumber:'QA1235',origin:'GRU',destination:'BSB',departureTime:'11:00',arrivalTime:'13:00',presentationTime:undefined};
const make=(legs,debrief='16:15')=>{const day={date:'21/10/2032',year:2032,month:10,type:'VOO',base:'BSB',clockBasis:'brasilia',dutyReport:'06:00',dutyReportSource:'published',dutyDebrief:debrief,dutyDebriefSource:debrief?'published':'absent',legs};return buildCanonicalRosterEvents({days:[day],year:2032,month:10,base:'BSB'}).filter(e=>e.kind==='flight').map(c=>({id:c.id,kind:c.kind,flightNumber:c.flightNumber,origin:c.origin,destination:c.destination,presentation:c.presentation,departure:c.departure,arrival:c.arrival,leg:c.leg,canonical:c,day:c.publishedDay}));};
const status={};const read=event=>status[event.flightNumber]||null;
function App({events}){useDutyMarginPulse(events,null,read);return <><div id="home"><HomeRosterPreview events={events} onNavigate={()=>{}}/></div><div id="rules"><View scheduleDay={regulationProgramDay(events,events[0])} program={events[0].canonical} onManual={()=>{}}/></div></>;}
let root,events;window.mount=(patches,choice,keep,debrief)=>{root?.unmount();if(!keep)for(const key of Object.keys(localStorage))if(/^crewcheck(?:_duty_|:alert-review)/.test(key))localStorage.removeItem(key);for(const key of Object.keys(status))delete status[key];
 events=make(patches.map((patch,i)=>({...(i?second:leg),...patch})),debrief);if(choice)saveDutyChoice(localStorage,'synthetic',rosterDutySummary(events,events[0]).choiceKey,choice);root=createRoot(document.getElementById('root'));flushSync(()=>root.render(<App events={events}/>));};
window.mountWithoutEnd=()=>window.mount([{arrivalTime:''}],null,false,null);window.reading=(flight,clock,snapshot)=>{window.fixtureNow=Date.parse('2032-10-21T'+clock+':00Z');const provider=snapshot.provider||'synthetic-a',scheduledDepartureUtc=events.find(e=>e.flightNumber===flight).canonical.startDateTime,proof=value=>value?{provider,value,receivedAt:new Date(window.fixtureNow).toISOString(),scheduledDepartureUtc}:undefined;
 status[flight]={...snapshot,updatedAt:window.fixtureNow,departureEvidence:{status:proof(snapshot.statusCode||snapshot.status),departure:proof(snapshot.operationalDeparture),actualDeparture:proof(snapshot.actualDepartureUtc)}};flushSync(()=>window.dispatchEvent(new Event('crewcheck:radar-updated')));};
window.notice=()=>currentCrewCheckPulseState().message?.title||'';window.at=clock=>{window.fixtureNow=Date.parse('2032-10-21T'+clock+':00Z');flushSync(()=>window.dispatchEvent(new Event('crewcheck:radar-updated')));};`;
// No source is admitted in the app yet; a synthetic one exercises the rules.
const admit={name:'synthetic-sources',setup(b){b.onLoad({filter:/dutyDelaySources\.ts$/},()=>({contents:"export const DUTY_DELAY_SOURCES=new Map([['synthetic-a',{authorization:'test'}]]);",loader:'ts'}));}};
await build({plugins:[admit],stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',format:'iife',outfile:path.join(dir,'app.js'),alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')},loader:{'.png':'dataurl','.svg':'dataurl'},define:{'import.meta.env':'{}'},logLevel:'error'});
const server=http.createServer((req,res)=>{const file=req.url==='/app.js'?'app.js':req.url==='/app.css'?'app.css':null;res.setHeader('Content-Type',file?.endsWith('.js')?'text/javascript':file?'text/css':'text/html');res.end(file?fs.readFileSync(path.join(dir,file)):'<link rel="stylesheet" href="/app.css"><main class="cz-app" data-version="synthetic"><div id="root"></div></main><script src="/app.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
 for(const timezoneId of ['UTC','America/Sao_Paulo','Asia/Tokyo']){
  const context=await browser.newContext({timezoneId,viewport:{width:390,height:844},serviceWorkers:'block'}),errors=[];let external=0;
  await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():(external++,route.abort()));
  await context.addInitScript(()=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic',role:'user'}));localStorage.setItem('crewcheck_auth_token','synthetic-offline-token');localStorage.setItem('crewcheck:notification-preferences:v1:synthetic',JSON.stringify({ownerId:'synthetic',revision:1,preferences:{settings:{crewcheck_pulse_enabled:true}}}));
   window.fixtureNow=Date.parse('2032-10-21T09:30:00Z');const Real=Date;window.Date=class extends Real{constructor(...a){super(...(a.length?a:[window.fixtureNow]));}static now(){return window.fixtureNow;}};});
  const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
  const mount=(legs,choice,keep=false)=>page.evaluate(([l,c,k])=>window.mount(l,c,k),[legs,choice||null,keep]);
  // Both screens in minutes, or null when the number is withheld.
  const both=async()=>{const home=await page.locator('#home .cc-home-roster-margin').first().innerText(),rules=page.locator('#rules .cc-reg-margin b');
   const over=home.match(/Passa (?:(\d+)h)?(\d+)(?: min)?/),left=home.match(/Margem (?:provisória )?de (?:(\d+)h)?(\d+)/),value=m=>Number(m[1]||0)*60+Number(m[2]);
   return [over?-value(over):left?value(left):null,await rules.count()?Number((await rules.innerText()).replace(' min','')):null];};
  const expectBoth=async(value,label)=>{for(let i=0;i<40;i++){const now=await both();if(now[0]===value&&now[1]===value)return;await page.waitForTimeout(25);}assert.deepEqual(await both(),[value,value],label);};
  const reading=(clock,snapshot,flight='QA1234')=>page.evaluate(([f,c,s])=>window.reading(f,c,s),[flight,clock,snapshot]),notice=()=>page.evaluate(()=>window.notice());
  await mount([{},{}]);await expectBoth(45,'published journey');
  await reading('10:58',{statusCode:'A',operationalDeparture:'2032-10-21T10:55:00Z'});await expectBoth(-10,'departed 55 min late');assert.match(await notice(),/passa 10 min do limite/);
  assert.match(await page.locator('#rules').innerText(),/QA1234 saiu com 55 min de atraso/);assert.match(await page.locator('#home').innerText(),/QA1234 saiu com 55 min de atraso/);
  // The reported regression: the schedule echoed by a later reading must not restore the margin or clear the notice.
  await reading('11:01',{statusCode:'A',operationalDeparture:'2032-10-21T10:00:00Z'});await expectBoth(-10,'echoed schedule');assert.match(await notice(),/passa 10 min do limite/);
  await mount([{},{}],null,true);await expectBoth(-10,'after reopening');
  // An effective time corrects it; the next flight then takes over, or keeps the delay without evidence.
  await reading('11:05',{status:'Em voo',operationalDeparture:'2032-10-21T07:30:00.000',actualDepartureUtc:'2032-10-21T10:30:00.000Z'});await expectBoth(15,'effective correction');assert.match(await notice(),/Margem de 15 min/);
  await reading('14:20',{status:'Em voo',operationalDeparture:'2032-10-21T11:00:00.000'},'QA1235');await expectBoth(15,'next flight without evidence');
  await reading('14:25',{status:'Em voo',operationalDeparture:'2032-10-21T11:10:00.000',actualDepartureUtc:'2032-10-21T14:10:00Z'},'QA1235');await expectBoth(35,'next flight, effective time');assert.match(await page.locator('#home').innerText(),/QA1235 saiu com 10 min de atraso/);
  // OAG never moves the forecast. An expired reading keeps the number, says so and sends nothing new; each band reaches the device once.
  const sent=()=>page.evaluate(()=>window.sent),at=clock=>page.evaluate(value=>window.at(value),clock);
  await page.evaluate(()=>{window.sent=[];localStorage.setItem('crewcheck_device_notifications','1');window.CrewCheckNative={permissionStatus:()=>'{"notifications":true,"notificationAppEnabled":true,"notificationChannelEnabled":true}',notify:title=>{window.sent.push(title);return true;}};Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});});
  await at('09:30');await mount([{},{}]);await reading('10:40',{provider:'oag',status:'Programado'});await expectBoth(45,'OAG refused');
  const first=(await sent()).length;await reading('10:41',{status:'Programado'});await expectBoth(4,'waiting 41 min');assert.equal((await sent()).length,first+1);
  await at('12:30');await expectBoth(4,'expired reading keeps the number');assert.match(await notice(),/Margem de 4 min/);for(const id of ['#home','#rules'])assert.match(await page.locator(id).innerText(),/Leitura vencida: às 07:41/);
  await mount([{},{}],null,true);await at('14:00');await expectBoth(4,'expired after reopening');assert.equal((await sent()).length,first+1,'one device notice per band');
  // Saved reading seen for the first time already expired: only the published margin warns.
  await mount([{},{}]);await reading('10:41',{status:'Programado'});await page.evaluate(()=>localStorage.removeItem('crewcheck_duty_margin_notices_v1:synthetic'));await at('12:30');await expectBoth(4,'old saved reading');assert.match(await notice(),/Margem de 45 min/);
  // Conditions confirmed: firm while the reading is current, provisional on both screens once it expires, firm again with a manual delay.
  const marks=async()=>[/provisória/.test(await page.locator('#home .cc-home-roster-margin').first().innerText()),/provisório/i.test(await page.locator('#rules .cc-reg-margin').innerText())];
  await at('10:41');await mount([{},{}],{composition:'simple',acclimatization:'acclimatized'});await reading('10:41',{status:'Programado'});await expectBoth(4,'confirmed crew');assert.deepEqual(await marks(),[false,false]);
  await at('12:30');await page.locator('#rules .cc-reg-margin em').waitFor();assert.deepEqual(await marks(),[true,true]);
  await page.locator('#rules').getByRole('button',{name:'+15 min',exact:true}).click();assert.deepEqual(await marks(),[true,false]);
  // A delay saved without its source leaves the numbers, says so on both screens and warns only about the published margin.
  await at('10:41');await mount([{},{}]);await reading('10:41',{status:'Programado'});await page.evaluate(()=>{const key='crewcheck_duty_delays_v1:synthetic',saved=JSON.parse(localStorage.getItem(key));for(const item of Object.values(saved))delete item.source;localStorage.setItem(key,JSON.stringify(saved));localStorage.removeItem('crewcheck_duty_margin_notices_v1:synthetic');});
  await mount([{},{}],null,true);await expectBoth(45,'saved without source');assert.match(await notice(),/Margem de 45 min/);for(const id of ['#home','#rules'])assert.match(await page.locator(id).innerText(),/Leitura sem origem confirmada: às 07:41/);
  // Published margin 70, old delay of 90 min that needs checking: the roster number stays, never as comfortable. A stated delay settles it.
  const level=()=>page.locator('#home .cc-home-roster-limit').first().evaluate(el=>[el.dataset.margin,el.querySelector('.cc-home-roster-level').innerText.trim()]);
  const roomy=(choice,keep)=>page.evaluate(([c,k])=>window.mount([{},{}],c,k,'15:50'),[choice,keep]),crew={composition:'simple',acclimatization:'acclimatized'};
  const old=source=>page.evaluate(value=>{const key='crewcheck_duty_delays_v1:synthetic',saved=JSON.parse(localStorage.getItem(key));for(const item of Object.values(saved)){item.minutes=90;if(value)item.source=value;else delete item.source;}localStorage.setItem(key,JSON.stringify(saved));},source);
  await at('10:05');await roomy(crew,false);await expectBoth(70,'published margin of 70');assert.deepEqual(await level(),['ok','Lastro confortável']);
  for(const source of [null,'oag','custom']){
   await at('10:05');await roomy(crew,false);await reading('10:05',{status:'Programado'});await old(source);await roomy(crew,true);await expectBoth(70,'old 90 min delay from '+source);
   assert.deepEqual(await level(),['check','Conferir atraso']);assert.deepEqual(await marks(),[true,true]);assert.match(await page.locator('#home').innerText(),/QA1234 indicava 90 min de atraso/);assert.match(await page.locator('#rules .cc-reg-margin').innerText(),/conferir atraso/i);
  }
  await roomy({...crew,delay:'100'},true);await expectBoth(-30,'stated delay above the old one');assert.deepEqual(await level(),['over','Acima do limite']);
  // An expired reading from an admitted source: 65 min left, still to be checked.
  await at('10:05');await roomy(crew,false);await reading('10:05',{status:'Programado'});await expectBoth(65,'waiting 5 min');assert.deepEqual(await level(),['ok','Lastro confortável']);
  await at('10:40');await page.locator('#home [data-margin="check"]').waitFor();await expectBoth(65,'expired with room');assert.deepEqual(await level(),['check','Conferir atraso']);
  await page.evaluate(()=>{delete window.CrewCheckNative;delete document.visibilityState;});await at('09:30');
  // Same inputs and hypotheses on both screens.
  for(const [legs,choice,value,label] of [[[{aircraftType:'320'}],null,45,'fleet code from the PDF'],[[{aircraftType:'39R'}],null,45,'A320 family code'],[[{aircraftType:'B789'}],null,null,'crew unknown'],[[{aircraftType:'B789'}],{composition:'simple'},45,'crew stated'],
   [[{workType:'PS'}],null,null,'passenger leg'],[[{destination:'MIA'}],null,null,'acclimatization unknown'],[[{destination:'MIA'}],{acclimatization:'acclimatized'},45,'acclimatization stated'],[[{destination:'EZE'}],null,45,'South America'],[[{destination:'ZZZ'}],null,null,'flight type unknown'],
   [[{}],{composition:'relief'},null,'relief'],[[{}],{composition:'augmented'},null,'augmented'],[[{}],{acclimatization:'not_acclimatized'},null,'not acclimatized'],[[{}],{delay:'37'},8,'stated delay']]){
   await mount(legs,choice);await expectBoth(value,label);
   if(value===null){const limits=await page.locator('#rules .cc-reg-deadlines strong').allInnerTexts();assert.deepEqual(limits,[label==='passenger leg'?'Não se aplica':'-','-'],label);assert.doesNotMatch(await page.locator('#home .cc-home-roster-limit').first().innerText(),/Corte dos motores até\s+\d/,label);}
  }
  // The limit does not depend on the forecast: without a readable end only the margin waits, on both screens.
  await page.evaluate(()=>window.mountWithoutEnd());await expectBoth(null,'no forecast end');assert.match(await page.locator('#home .cc-home-roster-limit').first().innerText(),/Corte dos motores até\s+16:30[\s\S]*Falta: fim da jornada/);assert.deepEqual(await page.locator('#rules .cc-reg-deadlines strong').allInnerTexts(),['16:30','17:00']);
  // An edit in Regulamentação stays a local simulation; a choice on the card reaches both.
  await mount([{}]);await page.locator('#rules').getByRole('button',{name:'+15 min',exact:true}).click();assert.deepEqual(await both(),[45,30]);
  await mount([{}]);await page.locator('#home .cc-home-roster-margin').click();await page.locator('#home').getByRole('button',{name:'15 min',exact:true}).click();await expectBoth(30,'card choice');
  assert.equal(external,0);assert.deepEqual(errors,[]);await context.close();
 }
 console.log('PASS duty delay in the card, the notice and Regulamentação: echoed schedule, effective time, next flight, equal inputs, 3 zones, offline');
}finally{if(browser)await browser.close();server.close();fs.rmSync(dir,{recursive:true,force:true});}
