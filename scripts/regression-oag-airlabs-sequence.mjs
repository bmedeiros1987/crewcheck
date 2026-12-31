import assert from 'node:assert/strict';
import {runOagAirLabsSequence,oagSequencePublicProjection} from '../server/oag-airlabs-sequence.mjs';
import {verifiedRadarFields} from '../shared/radar-field-evidence.mjs';
let now=Date.parse('2032-10-14T12:30:00Z');
const identity={flight:'LA100', origin:'JPA',destination:'CGH',departureDate:'2032-10-14',scheduledDepartureUtc:'2032-10-14T13:00:00.000Z'};
const oag={ok:true,provider:'oag',...identity,sourceReceivedAt:now-120000,sourceStatusUpdatedAt:new Date(now-180000).toISOString(),gate:'7',status:'Programado'};
const air={ok:true,provider:'airlabs',...identity,sourceReceivedAt:now-60000,gate:'8',status:'Programado'};
let calls=[],allowed=true;
const run=(a,b,opts={})=>runOagAirLabsSequence({identity,now:()=>now,deadline:now+4000,admit:async()=>allowed,
primary:async params=>{calls.push('oag');assert(params.deadline<=now+4000);return typeof a==='function'?a(params):a;},
fallback:async params=>{calls.push('airlabs');return typeof b==='function'?b(params):b;},...opts});
let r=await run({...oag,cached:true},air);
assert.deepEqual(calls,['oag']);assert.equal(r.provider,'oag');assert.equal(r.gate,'7');assert.equal(r.cached,true);assert.equal(r.sourceReceivedAt,oag.sourceReceivedAt);
assert.equal(r.sourceStatusUpdatedAt,oag.sourceStatusUpdatedAt);assert.equal(r.sourceTrail[0].cached,true);assert.equal(verifiedRadarFields(r,identity,now).gate,'');
calls=[];r=await run({...oag,gate:''},air);assert.deepEqual(calls,['oag','airlabs']);assert.equal(r.provider,'airlabs');assert.equal(r.gate,'8');assert.equal(r.sourceStatusUpdatedAt,undefined);
assert.equal(r.sourceTrail[0].outcome,'no-gate');assert.equal(r.sourceTrail[1].provider,'airlabs');assert.equal(r.sourceReceivedAt,air.sourceReceivedAt);assert.equal(r.gateUpdate,null);
calls=[];r=await run({...oag,cancelled:true,status:'Cancelado'},air);assert.deepEqual(calls,['oag']);assert.equal(r.gate,'');assert.equal(r.cancelled,true);
calls=[];r=await run({...oag,irregular:true,status:'Operação irregular informada'},air);assert.deepEqual(calls,['oag']);assert.equal(r.gate,'');
calls=[];r=await run({...oag,gate:'REMOTA'},air);assert.deepEqual(calls,['oag','airlabs']);assert.equal(r.gate,'8');
calls=[];r=await run({...oag,flight:'LA200'},air);assert.deepEqual(calls,['oag','airlabs']);assert.equal(r.provider,'airlabs');
calls=[];r=await run({...oag,sourceStatusUpdatedAt:new Date(now-3600000).toISOString()},air);assert.equal(r.provider,'airlabs');
calls=[];r=await run({...oag,gate:''},{...air,destination:'BSB'});assert.equal(r.provider,'oag');assert.equal(r.gate,'');
calls=[];r=await run(null,null);assert.equal(r.ok,false);assert.deepEqual(calls,['oag','airlabs']);
calls=[];r=await run(null,air,{fallback:null});assert.deepEqual(calls,['oag']);assert.equal(r.ok,false);
calls=[];r=await run(()=>{allowed=false;return oag;},air);assert.equal(r.ok,false);assert.deepEqual(calls,['oag']);allowed=true;
calls=[];r=await run(()=>{now+=5000;return null;},air);assert.equal(r.ok,false);assert.deepEqual(calls,['oag']);now-=5000;
calls=[];r=await run(null,()=>{now+=5000;return air;});assert.equal(r.ok,false);assert.deepEqual(calls,['oag','airlabs']);now-=5000;
assert(!JSON.stringify(r).includes('SYNTHETIC'));
const pub=oagSequencePublicProjection({radarRouting:'oag-airlabs-v1',provider:'oag',cached:true,sourceStatusUpdatedAt:oag.sourceStatusUpdatedAt,sourceTrail:[
  {provider:'oag',outcome:'reported-gate',receivedAt:oag.sourceReceivedAt,cached:true,networkAttempted:false,token:'SYNTHETIC'},
  {provider:'SYNTHETIC',outcome:'reported-gate'}],secret:'SYNTHETIC'},now);
assert.equal(pub.sourceTrail.length,1);assert.equal(pub.sourceTrail[0].cached,true);assert.equal(pub.sourceTrail[0].networkAttempted,false);
assert.equal(pub.sourceStatusUpdatedAt,oag.sourceStatusUpdatedAt);assert.equal(pub.canonicalReadOnly,true);assert(!JSON.stringify(pub).includes('SYNTHETIC'));
assert.deepEqual(oagSequencePublicProjection({radarRouting:'cirium-flightaware-v1'},now),{});

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const started=Date.now(), movingNow=()=>now+Date.now()-started;
let fallbackCalls=0, latePermission;
let slowStart=Date.now();
const slow=await runOagAirLabsSequence({identity,now:movingNow,deadline:movingNow()+250,minFallbackMs:50,
  admit:async()=>true,primary:async({admit})=>{await sleep(650);latePermission=await admit();return oag;},
  fallback:async()=>{fallbackCalls++;return air;}});
assert.equal(slow.ok,false);assert(Date.now()-slowStart<550);
assert.equal(fallbackCalls,0,'must not race an adapter still unwinding');
await sleep(550);assert.equal(latePermission,false);
slowStart=Date.now();
const slowFallback=await runOagAirLabsSequence({identity,now:movingNow,deadline:movingNow()+250,minFallbackMs:50,
  admit:async()=>true,primary:async()=>null,fallback:async({admit})=>{await sleep(650);latePermission=await admit();return air;}});
assert.equal(slowFallback.ok,false);assert(Date.now()-slowStart<550);
await sleep(550);assert.equal(latePermission,false);
console.log('PASS OAG first / AirLabs fallback: ordered, no duplicate, exact occurrence, source/cache and receipt, cancel and deadline');
