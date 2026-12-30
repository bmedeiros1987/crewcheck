import assert from 'node:assert/strict';
import { createOagQuotaLedger, createOagRadarSource, oagFlightQuery, oagStatusPolicy, normalizeOagStatus } from '../server/oag-radar.mjs';
import { createRadarAttemptDiagnostics } from '../server/radar-attempt-diagnostics.mjs';
import { verifiedRadarFields } from '../shared/radar-field-evidence.mjs';

let now = Date.parse('2032-10-14T20:00:00Z');
const identity = { flight:'LA100', origin:'JPA', destination:'CGH', departureDate:'2032-10-14', scheduledDepartureUtc:'2032-10-14T20:35:00.000Z' };
const env = { OAG_RADAR_STATUS_ENABLED:'true', OAG_RADAR_DAILY_LIMIT:'2', OAG_RADAR_MONTHLY_LIMIT:'20',
  OAG_FLIGHT_INFO_PRIMARY_KEY:'SYNTHETIC_PRIMARY', OAG_FLIGHT_INFO_SECONDARY_KEY:'SYNTHETIC_RESERVE' };
const row = { carrier:{iata:'LA'}, flightNumber:100, serviceSuffix:'',
  departure:{airport:{iata:'JPA'},date:{local:'2032-10-14',utc:'2032-10-14'},time:{local:'17:35',utc:'20:35'}},
  arrival:{airport:{iata:'CGH'},time:{local:'19:45'}}, aircraftType:{iata:'320'},
  statusDetails:[{state:'Scheduled',updatedAt:'2032-10-14T19:55:00Z',departure:{gate:'7',actualTerminal:'1'},arrival:{gate:'33'},equipment:{aircraftRegistrationNumber:'PR-XYZ'}}] };
const data = { data:[row], paging:{totalPages:1} };
const q = oagFlightQuery(identity, now);
assert.equal(q.url.hostname,'api.oag.com'); assert.equal(q.url.searchParams.get('Content'),'Status'); assert.equal(q.url.searchParams.get('Limit'),'10');
assert.equal(q.url.searchParams.get('DepartureDateTime'),identity.departureDate);
assert.equal(q.url.searchParams.get('CarrierCode'),'LA'); assert.equal(q.url.searchParams.get('FlightNumber'),'100');
assert.equal(q.url.searchParams.get('DepartureAirport'),'JPA'); assert.equal(q.url.searchParams.get('ArrivalAirport'),'CGH');
assert.equal(oagFlightQuery(identity, now-3*3600000),null);
assert.equal(oagStatusPolicy({...env,OAG_RADAR_STATUS_ENABLED:'false'}),null);
assert.equal(oagStatusPolicy({...env,OAG_RADAR_DAILY_LIMIT:undefined}),null);
assert.equal(oagStatusPolicy({...env,OAG_RADAR_DAILY_LIMIT:'31',OAG_RADAR_MONTHLY_LIMIT:'950'}),null);
assert.equal(oagStatusPolicy({...env,OAG_RADAR_DAILY_LIMIT:'30',OAG_RADAR_MONTHLY_LIMIT:'951'}),null);
assert.equal(oagStatusPolicy({...env,OAG_FLIGHT_INFO_SECONDARY_KEY:env.OAG_FLIGHT_INFO_PRIMARY_KEY}).keys.length,1);
let result=normalizeOagStatus(data,identity,now);
assert.equal(result.gate,'7'); assert.equal(result.departure,'17:35'); assert.equal(result.arrival,'19:45'); assert.equal(result.sourceStatusUpdatedAt,'2032-10-14T19:55:00.000Z');
assert.equal(result.gateUpdate,undefined); assert.equal(verifiedRadarFields(result,identity,now).gate,'');
for(const bad of [
  {...data,data:[row,row]}, {...data,data:Array.from({length:11},(_,i)=>({...row,flightNumber:100+i}))}, {...data,paging:{next:'https://example.invalid'}},
  {...data,data:[{...row,flightNumber:4546}]},
  {...data,data:[{...row,departure:{...row.departure,time:{local:'17:35'}}}]},
  {...data,data:[{...row,statusDetails:[{...row.statusDetails[0],updatedAt:'2032-10-14T19:00:00Z'}]}]},
  {...data,data:[{...row,statusDetails:[{...row.statusDetails[0],updatedAt:'2032-10-14T20:10:00Z'}]}]},
]) assert.equal(normalizeOagStatus(bad,identity,now).ok,false);
assert.equal(normalizeOagStatus({data:[{...row,statusDetails:[{...row.statusDetails[0],departure:{}}]}]},identity,now).gate,'');
const malformedClock=normalizeOagStatus({data:[{...row,departure:{...row.departure,time:{...row.departure.time,local:'25:99'}},arrival:{...row.arrival,time:{local:'19:45:00'}}}]},identity,now);
assert.equal(malformedClock.departure,'');assert.equal(malformedClock.arrival,'19:45');
const diversion=normalizeOagStatus({data:[{...row,statusDetails:[{...row.statusDetails[0],irregularOperationType:'Diversion'}]}]},identity,now);assert.equal(diversion.irregular,true);assert.equal(diversion.gate,'');

const allow = async () => true;
const mockResponse = (status, body=data) => ({status,ok:status===200,json:async()=>structuredClone(body)});
function setup(sequence, opts={}) {
  const keys=[]; let reservations=0; const diagnostics=createRadarAttemptDiagnostics({now:()=>now});
  const source = createOagRadarSource({env:opts.env??env,now:()=>now,diagnostics,
    ledger:{reserve:async()=>{reservations++;return opts.budget!==false;}},
    fetchImpl:async(url,options)=>{assert.equal(url.hostname,'api.oag.com');keys.push(options.headers['Subscription-Key']);let next=sequence.shift();
      if (next==='offline') throw new Error('synthetic'); if(next==='late'){now+=3000;return mockResponse(401);} return next; }
  });
  return { source,keys,reservations:()=>reservations,diagnostics };
}
let s=setup([mockResponse(200)]);
let live=await s.source.run(identity,{admit:allow}); assert.equal(live.gate,'7'); assert.equal(live.networkAttempted,true); assert.equal(live.cached,false);
let cached=await s.source.run(identity,{admit:allow}); assert.equal(cached.gate,'7'); assert.equal(cached.networkAttempted,false); assert.equal(cached.cached,true); assert.equal(cached.sourceReceivedAt,live.sourceReceivedAt);
assert.equal(s.keys.length,1); assert.equal(s.reservations(),1);
let observation=s.diagnostics.snapshot().providers.find(x=>x.provider==='oag');
assert.equal(observation.counts.networkAttempts,1);assert.equal(observation.counts.cacheHits,1);
assert.equal(observation.counts.matchedWithGateResults,1);assert.equal(observation.confirmedBilledUsage.units,null);
assert.equal((await s.source.adminUsage()).oagUsage.state,'unknown');assert.equal(s.keys.length,1);
s=setup([mockResponse(401),mockResponse(200)]);
assert.equal((await s.source.run(identity,{admit:allow})).gate,'7');
assert.deepEqual(s.keys,['SYNTHETIC_PRIMARY','SYNTHETIC_RESERVE']); assert.equal(s.reservations(),2);
assert.equal((await s.source.run(identity,{admit:allow})).gate,'7'); assert.equal(s.keys.length,2);
for(const status of [400,403,404,429]){
  s=setup([mockResponse(status),mockResponse(200)]);
  assert.equal((await s.source.run(identity,{admit:allow})).ok,false); assert.equal(s.keys.length,1);
}
s=setup([mockResponse(200,{data:[]}),mockResponse(200)]); assert.equal((await s.source.run(identity,{admit:allow})).ok,false); assert.equal(s.keys.length,1);
s=setup(['offline',mockResponse(200)]); assert.equal((await s.source.run(identity,{admit:allow})).gate,'7');assert.equal(s.keys.length,2);
s=setup([mockResponse(200)],{budget:false});assert.equal((await s.source.run(identity,{admit:allow})).ok,false);assert.equal(s.keys.length,0);
s=setup([mockResponse(200)],{env:{...env,OAG_RADAR_STATUS_ENABLED:'false'}});assert.equal(await s.source.run(identity,{admit:allow}),null);assert.equal(s.keys.length,0);
s=setup([mockResponse(200)]);assert.equal(await s.source.run(identity,{admit:async()=>false}),null);assert.equal(s.keys.length,0);
s=setup(['late',mockResponse(200)]);assert.equal(await s.source.run(identity,{admit:allow}),null);assert.equal(s.keys.length,1);
now -= 3000;
s=setup([mockResponse(200)]); const concurrent=await Promise.all(Array.from({length:15},()=>s.source.run(identity,{admit:allow})));
assert.equal(concurrent.filter(x=>x?.gate==='7').length,15);assert.equal(s.keys.length,1);
assert.equal(concurrent.filter(x=>x.networkAttempted===true).length,1);
assert.equal(concurrent.filter(x=>x.cached===true).length,14);
assert.equal(JSON.stringify(concurrent).includes('SYNTHETIC_'),false);
assert.equal(s.diagnostics.snapshot().providers.find(x=>x.provider==='oag').counts.coalescedReads,14);
assert.equal(await createOagQuotaLedger({pool:()=>{throw Error('offline')}}).reserve({daily:2,monthly:20}),false);
let saved;
const pool = {getConnection:async()=>({query:async(sql,params)=>{
  if(sql.startsWith('INSERT'))saved??=params[1];
  if(sql.startsWith('SELECT'))return [[{payload:saved}]];
  if(sql.startsWith('UPDATE'))saved=params[0]; return [[]];
},beginTransaction:async()=>{},rollback:async()=>{},commit:async()=>{},release:()=>{}})};
assert.equal(await createOagQuotaLedger({pool,now:()=>now}).reserve({daily:2,monthly:20}),true);
assert.equal(await createOagQuotaLedger({pool,now:()=>now}).reserve({daily:2,monthly:20}),true);
assert.equal(await createOagQuotaLedger({pool,now:()=>now}).reserve({daily:2,monthly:20}),false,'recreated ledger shares stored count');
assert.deepEqual(await createOagQuotaLedger({pool,now:()=>now}).usage(),{today:2,last33Days:2});
const adminSource=createOagRadarSource({env,now:()=>now,pool,fetchImpl:()=>{throw Error('Admin must never query source');}});
const usage=await adminSource.adminUsage();assert.equal(usage.oagUsage.today,2);assert.equal(usage.oagUsage.providerUsage,'unknown');assert(!JSON.stringify(usage).includes('SYNTHETIC'));
assert.equal(await createOagQuotaLedger({pool:()=>{throw Error('offline')}}).usage(),null);
// A blocked ledger or admission may resolve long after the user-visible deadline.
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const realStart=Date.now(), movingNow=()=>now+Date.now()-realStart;
let lateCalls=0, lateReserved=0;
const stalled=createOagRadarSource({env,now:movingNow,ledger:{reserve:async()=>{await sleep(650);lateReserved++;return true;}},
  fetchImpl:async()=>{lateCalls++;return mockResponse(200);}});
const started=Date.now();
assert.equal(await stalled.run(identity,{admit:allow,deadline:movingNow()+250}),null);
assert(Date.now()-started < 550,'quota lock must not extend response beyond deadline');
await sleep(550);
assert.equal(lateReserved,1);assert.equal(lateCalls,0,'late reservation must never initiate a request');
const blocked=createOagRadarSource({env,now:movingNow,ledger:{reserve:async()=>{throw Error('must not reserve');}},fetchImpl:async()=>{lateCalls++;}});
assert.equal(await blocked.run(identity,{admit:async()=>{await sleep(650);return true;},deadline:movingNow()+250}),null);
assert.equal(lateCalls,0);

// Reservation accounting against a synthetic database with a real row lock and slow steps.
function slowDb(delays = {}, start = null) {
  const db = { payload: start, commits: 0, delays, fail: {} }; let lock = Promise.resolve();
  const step = async name => { if (db.delays[name]) await sleep(db.delays[name]); if (db.fail[name]) throw Error('synthetic ' + name); };
  db.pool = { async getConnection() {
    await step('connect'); let free = () => {}, draft;
    return { async beginTransaction() {}, release() { free(); }, async rollback() { draft = undefined; free(); },
      async commit() { await step('commit'); if (draft !== undefined) { db.payload = draft; db.commits++; } draft = undefined; if (db.fail.answer) throw Error('synthetic lost answer'); free(); },
      async query(sql, params) {
        if (sql.startsWith('INSERT')) db.payload ??= params[1];
        if (sql.startsWith('SELECT')) {
          if (sql.includes('FOR UPDATE')) { const before = lock; lock = new Promise(resolve => { free = resolve; }); await before; await step('lock'); }
          return [db.payload ? [{ payload: db.payload }] : []];
        }
        if (sql.startsWith('UPDATE')) { await step('update'); draft = params[0]; }
        return [[]];
      } };
  } };
  db.today = () => Object.values(JSON.parse(db.payload ?? '{"days":{}}').days).reduce((a, b) => a + b, 0);
  return db;
}
const slow = (db, answer = () => mockResponse(200), more = {}) => {
  const sent = [], source = createOagRadarSource({ env: { ...env, OAG_RADAR_DAILY_LIMIT: '5', ...more }, now: movingNow, pool: db.pool,
    fetchImpl: async (url, options) => { sent.push(options.headers['Subscription-Key']); return answer(sent.length); } });
  return { sent, read: (options = {}) => source.run(options.identity ?? identity, { admit: allow, deadline: movingNow() + 300, ...options }) };
};
// Slow connection, lock, update or commit: no request, and no unit spent once the database settles.
await Promise.all(['connect', 'lock', 'update', 'commit'].map(async name => {
  const db = slowDb({ [name]: 450 }), route = slow(db), begun = Date.now();
  assert.equal(await route.read(), null, name); assert(Date.now() - begun < 430, `${name} must not extend the response`);
  db.delays = {}; await sleep(400);
  assert.equal(route.sent.length, 0, name); assert.equal(db.today(), 0, `${name}: no request left, no unit spent`);
  if (name !== 'commit') assert.equal(db.commits, 0, `${name}: refused before it was counted`);
  assert.equal((await route.read()).gate, '7', `${name}: the next read still works`); assert.equal(db.today(), 1);
}));
// The reservation timer fires while the clock is still short of the deadline: this read is over, one with more time goes on.
{
  let at = now, checks = 0, reserved = 0, settle; const returned = [], sent = [];
  const source = createOagRadarSource({ env, now: () => at, fetchImpl: async () => { sent.push(1); return mockResponse(200); },
    ledger: { reserve: () => ++reserved === 1 ? new Promise(resolve => { settle = resolve; }) : Promise.resolve(true), release: async ticket => { returned.push(ticket); } } });
  const short = source.run(identity, { admit: async () => { if (++checks === 2) at += 40; return true; }, deadline: at + 200 }); // 40 ms pass, so the inner timer is the first.
  const long = source.run(identity, { admit: allow, deadline: at + 5000 });
  assert.equal(await short, null, 'an expired read is always null'); assert(at < now + 200, 'the clock had not reached the deadline');
  assert.equal((await long).gate, '7', 'a read with more time is not refused with it'); assert.equal(sent.length, 1);
  assert.equal(returned.length, 0); settle(true); await sleep(5); assert.equal(returned.length, 1, 'the late reservation is given back');
}
// Authority lost while reserving: given back. Another account and another occurrence keep their own admission and count.
{
  const db = slowDb(), route = slow(db); let checks = 0;
  assert.equal(await route.read({ admit: async () => ++checks <= 2 }), null); await sleep(30);
  assert.equal(checks >= 3, true); assert.equal(route.sent.length, 0); assert.equal(db.today(), 0);
  assert.equal(await route.read({ admit: async () => false }), null); assert.equal(db.commits, 2, 'a refused account never reaches the count');
  assert.equal((await route.read()).gate, '7'); assert.equal(db.today(), 1);
  await route.read({ identity: { ...identity, flight: 'LA200' } }); assert.equal(route.sent.length, 2); assert.equal(db.today(), 2, 'each occurrence is counted');
}
// The last admission may use up the time: under the minimum, nothing leaves and the unit returns.
{
  const db = slowDb(), route = slow(db); let checks = 0;
  const outcome = await route.read({ admit: async () => { if (++checks === 3) await sleep(230); return true; } }); await sleep(30);
  assert.notEqual(outcome?.ok, true);
  assert.equal(checks >= 3, true); assert.equal(route.sent.length, 0, 'no request with less than the minimum time'); assert.equal(db.today(), 0);
}
// A request that may have left is never given back: timeout, network error, refusal, late authority loss.
for (const [name, answer, spent] of [
  ['timeout', async () => { await sleep(350); return mockResponse(200); }, 1], ['network', () => { throw Error('synthetic'); }, 2],
  ['refused', () => mockResponse(429), 1], ['both keys', () => mockResponse(503), 2] ]) {
  const db = slowDb(), route = slow(db, answer); await route.read(); await sleep(name === 'timeout' ? 120 : 30);
  assert.equal(route.sent.length, spent, name); assert.equal(db.today(), spent, `${name}: the unit stays spent`);
}
{
  const db = slowDb(); let sent = false; const route = slow(db, () => { sent = true; return mockResponse(200); });
  assert.equal(await route.read({ admit: async () => !sent }), null); await sleep(30); assert.equal(db.today(), 1);
}
// Parallel reads: one occurrence costs one unit; many occurrences never pass the limit.
{
  const db = slowDb({ lock: 5 }), route = slow(db);
  await Promise.all(Array.from({ length: 15 }, () => route.read())); assert.equal(route.sent.length, 1); assert.equal(db.today(), 1);
  const many = slowDb({ lock: 5 }), other = slow(many);
  await Promise.all(Array.from({ length: 12 }, (_, i) => other.read({ identity: { ...identity, flight: `LA${300 + i}` } })));
  assert.equal(other.sent.length, 5); assert.equal(many.today(), 5);
}
// Giving back is single, exact by day, and errs upwards when the database fails or the answer to the commit is lost.
{
  const db = slowDb(), ledger = createOagQuotaLedger({ pool: db.pool, now: () => now }), policy = { daily: 5, monthly: 20 }, first = {}, second = {};
  await ledger.reserve(policy, first); await ledger.reserve(policy, second);
  assert.equal(await ledger.release(first), true); assert.equal(await ledger.release(first), false); assert.equal(await ledger.release({}), false); assert.equal(db.today(), 1);
  now += 24 * 3600000; assert.equal(await ledger.release(second), true, 'returned to the day it was taken from'); now -= 24 * 3600000; assert.equal(db.today(), 0);
  const third = {}; await ledger.reserve(policy, third); db.fail = { update: true }; assert.equal(await ledger.release(third), false); assert.equal(db.today(), 1);
  const unsure = {}; db.fail = { answer: true }; assert.equal(await ledger.reserve(policy, unsure), false); db.fail = {};
  assert.equal(await ledger.release(unsure), false); assert.equal(db.today(), 2, 'an unconfirmed save stays counted');
}
console.log('PASS OAG synthetic: exact occurrence; no gate proof; fallback; no retry on not-found, 403 or 429; shared cache, deadline, quota, fail-closed and restart');
