import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {build,transform} from 'esbuild';
import {handleCrewCheckPush} from '../server/web-push/api.mjs';
import {gateConsentKey} from '../server/web-push/gateHost.mjs';
import {installationBindingKey} from '../server/web-push/installationRegistry.mjs';
import {outboxKey} from '../server/web-push/outbox.mjs';
const origin='https://fixture.invalid', url=new URL(origin+'/api/platform/notifications/crewcheck-installation');
const now=Date.parse('2032-10-14T12:00:00Z'), ownerId='synthetic_owner_a', installationId='synthetic_installation', email='synthetic@example.invalid';
const sessionId='watch1_'+'a'.repeat(64),authorityEpoch='b'.repeat(64),eventKey='gate-change-v1:'+'a'.repeat(64);
const endpointKey='crewcheck-push-installation:'+'c'.repeat(64);
const occurrence={flight:'LA100',origin:'GRU',destination:'REC',departureDate:'2032-10-14',scheduledDepartureUtc:'2032-10-14T15:00:00.000Z'};
const base={email,ownerId,active:true,installationId};
const binding={ownerId,installationId,consentRevision:2,topicRevision:3,authorityEpoch,active:true};
const envelope={schema:'crewcheck-notice-v1',ownerId,installationId,consentRevision:2,topicRevision:3,authorityEpoch,eventKey,expiresAt:new Date(now+60_000).toISOString(),route:'/app'};
const job={email,ownerId,installationKey:endpointKey,status:'accepted_unconfirmed',envelope,sourceContext:{rosterRevision:'synthetic_roster_1',identity:occurrence,gate:'42'}};
const makeDb=(changes={})=>{
 let transactions=0;
 const consent={...base,topic:'departure-gate-change',sessionId,revision:3,installationRevision:2,authorityEpoch,...changes.consent};
 const states=new Map([[installationBindingKey(ownerId,installationId),{...base,revision:2,endpointKey}], [endpointKey,{...base,revision:2,sealed:'unused'}],[gateConsentKey(ownerId,installationId),consent],[outboxKey(envelope),{...job,...changes.job}]]);
 const conn={beginTransaction:async()=>{transactions++;},commit:async()=>{},rollback:async()=>{},release(){},query:async(sql,params)=>{
  assert.match(sql,/^(SELECT |SET TRANSACTION )/, 'gate-target must not write to the outbox');
  if(sql.includes('crewcheck_platform_profiles'))return [[{public_id:changes.profile||ownerId}]];
  if(sql.includes('crewcheck_platform_accounts'))return [[{must_change_password:0}]];
  if(sql.includes('crewcheck_telegram_state'))return [[...(states.has(params[0])?[{payload:states.get(params[0])}]:[])]];
  assert.match(sql,/^SET TRANSACTION/);return [[]];
 },execute:async(_sql,params)=>params[0]===ownerId&&params[1]===sessionId?[[{owner_id:ownerId,session_id:sessionId,epoch:authorityEpoch,revoked:changes.revoked?1:0,expires_at:now+300_000,version:1}]]:[[]]};
 return {getConnection:async()=>conn,transactions:()=>transactions};
};
const call=async(db=makeDb(),changes={},request={})=>{
 let status,payload;
 const sub=changes.ownerId||ownerId,who={profile:{public_id:sub},email,payload:{sub,email,jti:sessionId,iss:'crewcheck',aud:'crewcheck-web',exp:Math.floor(now/1000)+600,iat:Math.floor(now/1000)-60},db};
 await handleCrewCheckPush({method:'POST',headers:{origin:request.origin||origin}}, {setHeader(){},writeHead(code){status=code;},end(raw){payload=JSON.parse(raw);}},url,{
  identify:async()=>who,configuration:()=>({origin}),gateHostEnabled:()=>changes.enabled??true,
  read:async()=>({action:'gate-target',installationId,eventKey,...request.body}),clock:()=>now,
 });
 return {status,payload};
};
const context={URL,Date};vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL('../client/public/crewcheck-push-offline.js',import.meta.url),'utf8'),context);
let link='';
const notification={close(){},data:{route:'/app',envelope,binding}};
const click=async (when=now,topic=binding)=>context.CrewCheckPushOffline.processClick({notification,store:{binding:async()=>binding,gateBinding:async()=>topic},clients:{matchAll:async()=>[],openWindow:async value=>{link=value;}},origin,now:when});
assert.equal((await click()).opened,true);
assert.equal(link,origin+'/app#cc-gate='+'a'.repeat(64));
assert.equal(link.includes(ownerId)||link.includes(occurrence.flight)||link.includes(installationId),false);
const compiled=await build({stdin:{contents:"export {gateNoticeEventKey,gateNoticeRosterEvent} from './client/src/lib/gateNoticeTarget.ts'; export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster.ts';",resolveDir:fileURLToPath(new URL('../',import.meta.url))},write:false,bundle:true,platform:'node',format:'esm'});
const lib=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const read=await call(makeDb(),{}, {body:{eventKey:lib.gateNoticeEventKey(new URL(link).hash)}});
assert.equal(read.status,200);assert.deepEqual(read.payload,{ok:true,target:{...occurrence,expiresAt:envelope.expiresAt}});
const roster={month:10,year:2032,base:'GRU',days:[{date:'14/10/2032',type:'VOO',legs:[{flightNumber:'LA100',origin:'GRU',destination:'REC',departureTime:'12:00',arrivalTime:'14:30'}]}]};
const events=lib.buildCanonicalRosterEvents(roster).filter(e=>e.kind==='flight').map(e=>({id:e.id,canonical:e}));
assert.equal(lib.gateNoticeRosterEvent(roster,events,read.payload.target,now)?.id,events[0].id);
assert.equal(lib.gateNoticeRosterEvent(roster,[...events,...events],read.payload.target,now),null);
assert.equal(lib.gateNoticeRosterEvent(roster,events,{...read.payload.target,scheduledDepartureUtc:'2032-10-14T16:00:00.000Z'},now),null);
assert.equal(lib.gateNoticeRosterEvent(roster,events,{...read.payload.target,destination:'BSB'},now),null);
assert.equal(lib.gateNoticeRosterEvent(roster,events,read.payload.target,now+60_000),null);

const publishedRoster = flightNumbers => ({
  ...roster,
  days: [{ ...roster.days[0], legs: flightNumbers.map(flightNumber => ({ ...roster.days[0].legs[0], flightNumber })) }],
});
const flightEvents = source => lib.buildCanonicalRosterEvents(source).filter(event => event.kind === 'flight')
  .map(event => ({id: event.id, canonical: event}));
for (const [publishedFlight, targetFlight] of [['LAN100', 'LA100'], ['TAM100', 'JJ100']]) {
  const aliasRoster = publishedRoster([publishedFlight]);
  const aliasEvents = flightEvents(aliasRoster);
  const stored = {...job.sourceContext, identity: {...occurrence, flight: publishedFlight}};
  const response = await call(makeDb({job: {sourceContext: stored}}));
  assert.equal(response.status, 200);
  assert.equal(response.payload.target.flight, targetFlight);
  assert.equal(lib.gateNoticeRosterEvent(aliasRoster, aliasEvents, response.payload.target, now)?.id, aliasEvents[0].id,
    'provider code must open the same published alias');
  const ambiguous = publishedRoster([publishedFlight, targetFlight]);
  // Project each independently so both candidates have the same exact UTC; consecutive duplicate clocks would roll over.
  const sameInstantEvents = [...aliasEvents, ...flightEvents(publishedRoster([targetFlight]))];
  assert.equal(lib.gateNoticeRosterEvent(ambiguous, sameInstantEvents, response.payload.target, now), null);
  assert.equal(lib.gateNoticeRosterEvent(aliasRoster, aliasEvents, {...response.payload.target, flight: targetFlight + 'A'}, now), null);
}
const tamRoster = publishedRoster(['TAM100']);
assert.equal(lib.gateNoticeRosterEvent(tamRoster, flightEvents(tamRoster), read.payload.target, now), null,
  'TAM/JJ and LAN/LA remain separate identities');

for (const status of ['dispatching', 'uncertain']) {
  const uncertainDelivery = { ...job, status };
  const response = await call(makeDb({job: uncertainDelivery}));
  assert.equal(response.status, 200, 'valid click after a potentially delivered push must resolve');
  assert.deepEqual(response.payload, read.payload, 'resolve only navigation identity, without asserting delivery');
  assert.equal((await call(makeDb({job: uncertainDelivery, revoked:true}))).status, 404);
  const expiredEnvelope = {...envelope, expiresAt: new Date(now).toISOString()};
  assert.equal((await call(makeDb({job: {...uncertainDelivery, envelope:expiredEnvelope}}))).status, 404);
}
for (const status of ['expired', 'expired_subscription', 'cancelled', 'disabled', 'queued']) {
  assert.equal((await call(makeDb({job: {status}}))).status, 404);
}
for(const changes of [{revoked:true},{consent:{active:false}},{consent:{revision:4}},{profile:'new-owner'},{job:{status:'queued'}},{job:{envelope:{...envelope,expiresAt:new Date(now).toISOString()}}},{job:{envelope:{...envelope,authorityEpoch:'d'.repeat(64)}}},{job:{installationKey:'unrelated'}}]) {
 const response=await call(makeDb(changes));assert.equal(response.status,404);assert.equal(response.payload.target,undefined);
}
assert.equal((await call(makeDb(),{ownerId:'different_owner_b'})).status,404);
assert.equal((await call(makeDb(),{}, {origin:'https://other.invalid'})).status,403);
assert.equal((await call(makeDb(),{}, {body:{eventKey:'gate-change-v1:'+'f'.repeat(64)}})).status,404);
const disabled=makeDb();assert.equal((await call(disabled,{enabled:false})).status,503);assert.equal(disabled.transactions(),0);
assert.equal((await click(now,{...binding,active:false})).opened,false);
assert.equal((await click(now+60_000)).opened,true);assert.equal(link,origin+'/app','expired click stays generic');
console.log('PASS PWA worker click → existing authenticated outbox target → exact roster flight; account, consent, expiry and duplicate refusal; simulated transport/storage only.');

// Execute Home's literal gate-entry hooks with deterministic React/browser doubles.
// Canonical event matching is the real module above; no duplicate entry algorithm.
const home=fs.readFileSync(new URL('../client/src/pages/Home.tsx',import.meta.url),'utf8');
const entryStart=home.indexOf('  const [gateNoticeTarget,'),entryEnd=home.indexOf('  const event = nextFlight(events);',entryStart);
assert(entryStart>0&&entryEnd>entryStart);
const host=await transform('function renderEntry(){\n'+home.slice(entryStart,entryEnd)+'\nreturn {selected:gateNoticeEvent,hasNotice:gateNoticeTarget!==null};}\nglobalThis.renderEntry=renderEntry;',{loader:'ts',format:'cjs'});
function entryFixture({loaded=false,response=read.payload.target,initialHash='#cc-gate='+'a'.repeat(64),initialView='cockpit'}={}){
 let currentTime=now,currentSession=true,authGeneration=0,dirty=false,stateIndex=0,effectIndex=0,fetches=0,nextTimer=0;
 const values=[],effects=[],queued=[],responses=[],timers=new Map();
 const window=new EventTarget();window.location=new URL('https://fixture.invalid/app?view='+initialView+initialHash);window.setTimeout=(run,delay)=>{const id=++nextTimer;timers.set(id,{run,at:currentTime+delay});return id;};window.clearTimeout=id=>timers.delete(id);
 const history={state:null,replaceState(state,_title,url){this.state=state;window.location=new URL(String(url),window.location);}};
 const ownedRosters=new Set([roster]);
 const ctx={window,history,URL,bundle:{roster:loaded?roster:{days:[]}},events:loaded?events:[],rosterOwned:true,view:initialView,activeViewRef:{current:initialView},gateNoticeNavigation:{current:0},
  Date:class extends Date{static now(){return currentTime;}},
  captureAuthSession:()=>{const generation=authGeneration;return{isCurrent:()=>currentSession&&generation===authGeneration};},alertRosterOwned:value=>ownedRosters.has(value)&&ctx.rosterOwned,
  gateNoticeRosterEvent:(r,e,target)=>lib.gateNoticeRosterEvent(r,e,target,currentTime),
  readGateNoticeFromLocation:()=>{if(!window.location.hash.startsWith('#cc-gate='))return Promise.resolve(null);window.location.hash='';fetches++;return new Promise(resolve=>responses.push(resolve));},
  setView:view=>{ctx.gateNoticeNavigation.current++;const url=new URL(window.location.href);url.searchParams.set('view',view);history.replaceState(history.state,'',url);ctx.setViewState(view);},
  setViewState:view=>{ctx.view=view;ctx.activeViewRef.current=view;dirty=true;},
  useState:initial=>{const index=stateIndex++;if(!(index in values))values[index]=initial;return[values[index],next=>{const value=typeof next==='function'?next(values[index]):next;if(!Object.is(values[index],value)){values[index]=value;dirty=true;}}];},
  useRef:initial=>ctx.useState({current:initial})[0],
  useEffect:(run,deps)=>{const index=effectIndex++,old=effects[index];if(!old||deps.some((value,n)=>!Object.is(value,old.deps[n]))){effects[index]={deps,cleanup:old?.cleanup};queued.push(()=>{effects[index].cleanup?.();effects[index].cleanup=run();});}},
 };
 vm.runInNewContext(host.code,ctx);
 let rendered={selected:null,hasNotice:false};
 function flush(){let renders=0;do{dirty=false;stateIndex=0;effectIndex=0;rendered=ctx.renderEntry();while(queued.length)queued.shift()();assert(++renders<20,'effects must settle without polling');}while(dirty);}
 flush();
 return{get view(){return ctx.view;},get selected(){return rendered.selected;},get hasNotice(){return rendered.hasNotice;},get fetches(){return fetches;},
  async reply(index=responses.length-1,answer=response){assert(responses[index],'expected one admitted marker request');responses[index](answer);await Promise.resolve();await Promise.resolve();flush();},
  load({owned=true,duplicate=false}={}){ctx.bundle={roster};ctx.events=duplicate?[...events,...events]:events;ctx.rosterOwned=owned;flush();},
  replaceRoster(next){ownedRosters.add(next);ctx.bundle={roster:next};ctx.events=flightEvents(next);ctx.rosterOwned=true;flush();},
  navigate(view){ctx.setView(view);flush();},
  expire(){currentTime=Date.parse(read.payload.target.expiresAt)+1;for(const[id,timer]of[...timers])if(timer.at<=currentTime){timers.delete(id);timer.run();}flush();},
  invalidate(name='crewcheck:auth-changed'){currentSession=false;authGeneration++;window.dispatchEvent(Object.assign(new Event(name),name==='storage'?{key:'crewcheck_auth_user'}:{}));flush();},
  authenticate(){currentSession=true;authGeneration++;window.dispatchEvent(new Event('crewcheck:auth-changed'));flush();},
  warmClick(hash='#cc-gate='+'b'.repeat(64),popstateFirst=false){window.location.hash=hash;if(popstateFirst)window.dispatchEvent(new Event('popstate'));window.dispatchEvent(new Event('hashchange'));flush();},
  duplicateHashEvent(){window.dispatchEvent(new Event('hashchange'));flush();},
  get hash(){return window.location.hash;},
  get reloadView(){return window.location.searchParams.get('view');},
  get href(){return window.location.href;},
  popstate(){window.dispatchEvent(new Event('popstate'));flush();},
 };
}
let entry=entryFixture();await entry.reply();assert.equal(entry.view,'cockpit','do not open Radar before exact roster match');
entry.load();assert.equal(entry.view,'radar','authenticated gate target must survive delayed active-roster bootstrap');
assert.equal(entry.selected?.id,events[0].id);assert.equal(entry.fetches,1,'bootstrap must not refetch the notice');
entry.expire();assert.equal(entry.selected,null,'opened exact-flight presentation expires without switching flights');assert.equal(entry.fetches,1);
entry=entryFixture({loaded:true});await entry.reply();assert.equal(entry.view,'radar');assert.equal(entry.selected?.id,events[0].id);
entry=entryFixture();await entry.reply();entry.load({owned:false});assert.equal(entry.view,'cockpit','another account roster cannot admit navigation');entry.load({duplicate:true});assert.equal(entry.view,'cockpit','ambiguous occurrence cannot admit navigation');entry.load();assert.equal(entry.view,'radar');
entry=entryFixture();await entry.reply();entry.expire();entry.load();assert.equal(entry.view,'cockpit','expired pending target cannot navigate after bootstrap');
entry=entryFixture({loaded:true,response:{...read.payload.target,expiresAt:new Date(now).toISOString()}});await entry.reply();assert.equal(entry.view,'cockpit','expired response refused');
entry=entryFixture({loaded:true,response:null});await entry.reply();assert.equal(entry.view,'cockpit');
for(const phase of ['before-reply','pending'])for(const cancellation of ['navigation','navigation-ABA','popstate','auth','storage']){
 entry=entryFixture();if(phase==='pending')await entry.reply();
 if(cancellation==='navigation'||cancellation==='navigation-ABA'){entry.navigate('weather');if(cancellation==='navigation-ABA')entry.navigate('cockpit');}
 else if(cancellation==='popstate')entry.popstate();
 else if(cancellation==='storage')entry.invalidate('storage');
 else entry.invalidate();
 if(phase==='before-reply')await entry.reply();entry.load();
 assert.notEqual(entry.view,'radar',phase+'/'+cancellation);assert.equal(entry.selected,null);assert.equal(entry.fetches,1);
}
const navigationBody=home.slice(home.indexOf('  function setView(nextView: ZeroView)'),home.indexOf('  const currencyReturnView='));
assert(navigationBody.includes('gateNoticeNavigation.current += 1;'),'real raw/prepared navigation path must advance the notice fence');
for(const invalidation of ['crewcheck:auth-changed','storage']){
 entry=entryFixture({loaded:true});await entry.reply();assert.equal(entry.selected?.id,events[0].id);
 entry.invalidate(invalidation);
 assert.equal(entry.view,'radar','same-owner refresh or cross-tab storage need not change the view');
 assert.equal(entry.selected,null,'invalidated notice cannot show its previous flight');
 assert.equal(entry.hasNotice,true,'retain unavailable notice context instead of substituting generic next-flight Radar');
 entry.navigate('cockpit');assert.equal(entry.hasNotice,false,'explicit navigation away clears unavailable context');
}
console.log('PASS literal Home entry hooks: delayed roster, exact-owned match, TTL before/after navigation, missing/ambiguous/foreign roster, user navigation/ABA/popstate/session cancellation; one target fetch, no polling.');
entry=entryFixture({loaded:true,initialHash:''});assert.equal(entry.fetches,0);
entry.warmClick();assert.equal(entry.fetches,1,'same-document worker navigation must consume a warm gate marker');
assert.equal(entry.hash,'');entry.duplicateHashEvent();assert.equal(entry.fetches,1,'duplicate consumed event cannot refetch');
await entry.reply();assert.equal(entry.view,'radar');assert.equal(entry.selected?.id,events[0].id);
entry.warmClick('#unrelated');assert.equal(entry.fetches,1,'unrelated hashes are ignored');assert.equal(entry.selected?.id,events[0].id);
for(const cancellation of ['popstate','navigation','auth']){
 entry=entryFixture({loaded:true,initialHash:''});entry.warmClick();
 if(cancellation==='popstate')entry.popstate();else if(cancellation==='navigation')entry.navigate('weather');else entry.invalidate();
 await entry.reply();assert.equal(entry.selected,null,'cancelled warm response cannot admit a flight');
 if(cancellation==='auth')entry.authenticate();
 entry.warmClick('#cc-gate='+'c'.repeat(64),true);assert.equal(entry.fetches,2,'a later legitimate click remains admissible after cancellation');
 await entry.reply();assert.equal(entry.selected?.id,events[0].id);assert.equal(entry.view,'radar');
}
entry=entryFixture({initialHash:''});entry.warmClick();entry.warmClick('#cc-gate='+'c'.repeat(64));
await entry.reply(1,{...read.payload.target,destination:'BSB'});entry.load();assert.equal(entry.view,'cockpit');
await entry.reply(0);assert.equal(entry.view,'cockpit','older response cannot replace the latest unmatched notice');
entry.warmClick('#cc-gate='+'d'.repeat(64));await entry.reply();assert.equal(entry.view,'radar');assert.equal(entry.fetches,3);
console.log('PASS literal warm entry: hashchange/popstate, consumed duplicate events, unrelated hashes, independent request sequences and new valid clicks after navigation/session cancellation; no repeated fetch or provider calls.');
entry=entryFixture({loaded:true});await entry.reply();assert.equal(entry.view,'radar');
assert.equal(entry.reloadView,'cockpit','transient notice must not persist generic Radar across Protected remount');
for(const prior of ['cockpit','weather','radar']){
 entry=entryFixture({initialView:prior});await entry.reply();
 assert.equal(entry.reloadView,prior,'unresolved marker must not rewrite the existing view');
 entry.load();assert.equal(entry.selected?.id,events[0].id);assert.equal(entry.view,'radar');
 const safe=prior==='radar'?'cockpit':prior;
 assert.equal(entry.reloadView,safe);assert(!entry.href.includes('cc-gate')&&!entry.href.includes(occurrence.flight),'URL contains neither notice digest nor flight');
 entry.invalidate();assert.equal(entry.selected,null);assert.equal(entry.hasNotice,true);
 const remounted=entryFixture({loaded:true,initialView:entry.reloadView,initialHash:''});
 assert.equal(remounted.view,safe);assert.equal(remounted.selected,null);assert.equal(remounted.fetches,0,'remount must not reconstruct or refetch a transient notice');
}
entry=entryFixture({loaded:true,initialView:'radar',response:null});await entry.reply();assert.equal(entry.reloadView,'radar','invalid marker preserves ordinary manual Radar navigation');
entry=entryFixture({loaded:true,initialHash:''});entry.navigate('radar');assert.equal(entry.view,'radar');assert.equal(entry.reloadView,'radar','manual Radar remains an ordinary persistent navigation');
console.log('PASS transient notice presentation: URL keeps safe prior view after exact match, prior Radar falls back to cockpit on remount, no persisted digest/flight, invalid markers and manual Radar remain unchanged.');

// Reimport a different operation without changing the authenticated owner.
// A late tap must not open the replacement, even if one identifier is reused.
for(const replacement of [{flightNumber:'LA101'}, {destination:'BSB'}]){
 const revised={...roster,days:[{...roster.days[0],legs:[{...roster.days[0].legs[0],...replacement}]}]};
 assert.equal(flightEvents(revised).length,1,'replacement must produce a real canonical flight');
 entry=entryFixture({loaded:true});
 entry.replaceRoster(revised);
 await entry.reply();
 assert.equal(entry.view,'cockpit','old in-flight tap may not switch to replacement flight');
 assert.equal(entry.selected,null);
 assert.equal(entry.fetches,1,'replacement must not cause a retry');
 entry=entryFixture({loaded:true});
 await entry.reply();
 assert.equal(entry.selected?.id,events[0].id);
 entry.replaceRoster(revised);
 assert.equal(entry.selected,null,'previous selection becomes unavailable after reimport');
 assert.equal(entry.hasNotice,true,'never substitute the replacement as notice context');
 assert.equal(entry.fetches,1);
}
console.log('PASS same-session roster replacement before and after exact gate notice opens.');
