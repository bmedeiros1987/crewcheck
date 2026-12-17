import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {build} from 'esbuild';
import {mysqlAdapter} from '../server/mysql-platform-adapter.mjs';
import {REGISTRY_SQL} from '../server/watch-authority/mysql-authority-producer.mjs';
import {createNativeRegistryPlatformAdapter,NATIVE_PACKAGE,NATIVE_PROJECT,mutateNativeInstallation} from '../server/native-push/registry.mjs';
import {createNativeDeliveryQueue} from '../server/native-push/outbox.mjs';
import {nativeGateEvent} from '../server/native-push/gate-source.mjs';
import {createNativePushSender} from '../server/native-push/sender.mjs';

const NOW = Date.parse('2032-10-14T12:00:00Z');
const timing = {scheduledAt:NOW,expiresAt:NOW+60_000};
const auth = {sessionId:'watch1_'+'a'.repeat(64),sessionExpiresAt:NOW+120_000};
const epoch = 'b'.repeat(64);
const A = {identity:{ownerId:'synthetic_owner_a',email:'synthetic-a@example.invalid'},installationId:'synthetic_install_a'};
const B = {identity:{ownerId:'synthetic_owner_b',email:'synthetic-b@example.invalid'},installationId:'synthetic_install_b'};
const flight = {flight:'LA100',origin:'GRU',destination:'REC',departureDate:'2032-10-14',scheduledDepartureUtc:'2032-10-14T15:00:00.000Z'};
const expected = {...flight,expiresAt:new Date(timing.expiresAt).toISOString()};
const roster = {month:10,year:2032,base:'GRU',days:['13','14'].map(day => ({
  date:day+'/10/2032',type:'VOO',legs:[{flightNumber:'LA100',origin:'GRU',destination:'REC',departureTime:'12:00',arrivalTime:'14:30'}],
}))};
function observation(gate,offset) {
  return {ok:true,provider:'custom',...flight,gate,sourceReceivedAt:NOW+offset+1000,
    departureGateUpdate:{schema:'crewcheck.departure-gate-update.v1',...flight,gate,updatedAt:new Date(NOW+offset).toISOString()}};
}
const source = {ownerId:A.identity.ownerId,rosterRevision:'synthetic_roster_1',identity:flight,
  previousObservation:observation('24',-60_000),observation:observation('25',-30_000)};
const scope = {...A,...nativeGateEvent(source,A.identity.ownerId,NOW)};
async function client(root,includeTarget) {
  const contents = "export {buildCanonicalRosterEvents} from './client/src/lib/canonicalRoster.ts';"
    + (includeTarget ? "export {gateNoticeRosterEvent} from './client/src/lib/gateNoticeTarget.ts';" : '');
  const compiled=await build({stdin:{contents,resolveDir:root},write:false,bundle:true,platform:'node',format:'esm'});
  return import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
}
const local = await client(fileURLToPath(new URL('../',import.meta.url)),false);
const canonical = lib => lib.buildCanonicalRosterEvents(roster).filter(e=>e.kind==='flight');
const events = canonical(local);
assert.equal(events.length,2);

// In-memory port only. Uses the real binding, queue, validation and sender code.
// There is no driver, external I/O, real key material, provider or FCM receipt.
async function fixture(fact=source) {
  const state = new Map();
  const f = {time:NOW,session:{...auth,epoch,revoked:0},listReads:0,sessionReads:0,writes:0,opens:0,hints:[],candidates:[fact],source:{status:'available',source:fact},
    current:{ownerId:A.identity.ownerId,installationId:A.installationId,revision:source.rosterRevision,
      active:true,sessionId:auth.sessionId,authorityEpoch:epoch,roster,events,
      binding:{active:true,revision:1,consentRevision:1,generation:1,tokenRevision:1}}};
  const pool = {async getConnection(){
    const tx = new Map(state);
    let live=false, jobLocked=false;
    return {release(){},destroy(){},
      async query(sql,[one,two]) {
        if (sql==='BEGIN') {live=true;return [[]];}
        assert.ok(live);
        if (sql==='COMMIT') {
          state.clear();for(const [key,value] of tx) state.set(key,value);
          live=false;f.onCommit?.();return [[]];
        }
        if (sql==='ROLLBACK') {live=false;return [[]];}
        if (sql===REGISTRY_SQL.lock) {
          assert.equal(jobLocked,true,'session lock on the same job transaction');
          f.sessionReads++;
          const s=f.session;
          return [s && one===A.identity.ownerId && two===s.sessionId ? [{owner_id:one,session_id:two,
            epoch:s.epoch,revoked:s.revoked,expires_at:s.sessionExpiresAt,version:1}] : []];
        }
        if (sql.startsWith('SELECT payload') && one.includes(':outbox:')) jobLocked=true;
        if (sql.startsWith('SELECT public_id')) return [[{public_id:[A,B].find(x=>x.identity.email===one)?.identity.ownerId}]];
        if (sql.startsWith('SELECT payload')) return [tx.has(one)?[{payload:tx.get(one)}]:[]];
        f.writes++;
        if (sql.startsWith('INSERT INTO')) { if(!tx.has(one)) tx.set(one,two); }
        else if (sql.startsWith('UPDATE ')) tx.set(two,one);
        else if (sql.startsWith('DELETE FROM')) tx.delete(one);
        else assert.fail('Unexpected statement');
        return [[]];
      }};
  }};
  const {registryDb:db}=createNativeRegistryPlatformAdapter(mysqlAdapter(pool));
  const protection = {seal:()=>({format:'native-token-aes256gcm-v1',iv:Buffer.alloc(12).toString('base64url'),
    tag:Buffer.alloc(16).toString('base64url'),ciphertext:Buffer.alloc(24).toString('base64url')}),
    open:()=>{f.opens++;return 'fixture-token-only-'+A.installationId;}};
  f.change = (account,action) => mutateNativeInstallation(db,{...account,mutationId:'synthetic-'+action,
    project:NATIVE_PROJECT,package:NATIVE_PACKAGE,action,generation:1,tokenRevision:action==='register'?1:2,
    expectedRevision:action==='register'?0:1,expectedConsentRevision:action==='register'?0:1,consent:action==='register',
    token:(action==='rotate'?'rotated-':'')+'fixture-token-only-'+account.installationId},{protection,now:f.time});
  await f.change(A,'register');
  await f.change(B,'register');
  // Use the airline code actually published on the roster during admission too.
  if (fact.identity.flight!=='LA100') {
    f.current.roster={...roster,days:roster.days.map(day=>({...day,legs:[{...day.legs[0],flightNumber:fact.identity.flight}]}))};
    f.current.events=local.buildCanonicalRosterEvents(f.current.roster).filter(e=>e.kind==='flight');
  }
  const where={...A,...nativeGateEvent(fact,A.identity.ownerId,NOW)};
  const clock=()=>f.time;
  f.openQueue = (gateTargetsEnabled=true)=>createNativeDeliveryQueue({db,protection,clock,enabled:true,gateTargetsEnabled,
    listGateSources:async()=>{f.listReads++;return f.candidates;},
    lockGateSource:async(_read,request)=>request.gateSourceKey===where.gateSourceKey?f.source:null,
    lockAuthorizedRoster:async()=>{ f.onLock?.();return f.current; }});
  f.queue=f.openQueue();
  const job = await f.queue.enqueue(where,timing);
  f.savedJob = () => [...state].find(([key])=>key.includes(':outbox:'))[1];
  assert.equal(job.state,'queued');
  f.id=job.id;
  f.hint={kind:'crewcheck-update-v1',eventId:job.id,expiresAt:String(timing.expiresAt)};
  f.sender=(queue,key)=>createNativePushSender({enabled:true,clock,withAuthorizedDelivery:queue.authorityFor(key),
    getAccessToken:async()=>'synthetic-only',request:async(_url,options)=>{
      const {data,android}=JSON.parse(options.body).message;
      f.hints.push(data);f.pkg=android.restricted_package_name;
      return {status:f.status??200,json:async()=>({name:'projects/'+NATIVE_PROJECT+'/messages/synthetic'})};
    }});
  f.send=()=>f.sender(f.queue,where)(job.id);
  f.read=(account=A,hint=f.hints[0])=>f.queue.readGateTarget({...auth,...account},hint);
  return f;
}

test('OFF and missing host dependencies never read a request or touch storage', async()=>{
  const poison=new Proxy({},{get(){throw Error('forbidden');}});
  for (const opts of [{},{enabled:true},{enabled:true,gateTargetsEnabled:true}])
    assert.equal(await createNativeDeliveryQueue(opts).readGateTarget(poison,poison),null);
});
test('real opaque hint maps to the authorized leg, never writes or opens a token on read',async()=>{
  const f=await fixture();
  assert.equal(await f.read(A,f.hint),null,'queued is not sent');
  const ack=await f.send();
  assert.equal(ack.state,'accepted_unconfirmed');assert.equal(ack.received,null);
  assert.equal((await f.queue.enqueue(scope,timing)).id,f.id);
  await f.send();
  assert.deepEqual(f.hints,[f.hint]);assert.equal(f.pkg,NATIVE_PACKAGE);
  const writes=f.writes, reads=f.sessionReads;
  assert.deepEqual(await f.read(),expected);
  assert.deepEqual(await f.read(),expected);
  assert.equal(f.writes,writes);assert.equal(f.opens,1);assert.equal(f.sessionReads,reads+2);
});
test('withdrawal before dispatch suppresses the only attempt and target',async()=>{
  const f=await fixture();
  f.source={status:'removed',ownerId:A.identity.ownerId,gateSourceKey:scope.gateSourceKey};
  await f.send();f.source={status:'available',source};await f.send();
  assert.deepEqual(f.hints,[]);assert.equal(f.opens,0);assert.equal(await f.read(A,f.hint),null);
});
test('bounded source lookup rejects unavailable data and overflow, never trusts the device to select the source',async()=>{
  const f=await fixture();await f.send();
  for (const list of [null,[],Array(9).fill(source)]) {
    f.candidates=list;
    assert.equal(await f.read(),null);
  }
  f.candidates=[{...source,ownerId:B.identity.ownerId},source,source];
  assert.deepEqual(await f.read(),expected);
});
test('declined attempt cannot be opened',async()=>{
  const f=await fixture();f.status=403;
  assert.equal((await f.send()).state,'rejected');assert.equal(await f.read(),null);
});
test('another active account or installation cannot resolve a valid hint',async()=>{
  const f=await fixture();await f.send();
  const other={...A,installationId:'other_installation'};
  await f.change(other,'register');
  assert.equal(await f.read(other),null);assert.equal(await f.read(B),null);
  f.candidates=[{...source,ownerId:B.identity.ownerId}];
  assert.equal(await f.read(B),null);
});
test('missing authority cannot read the source list',async()=>{
  const f=await fixture();await f.send();
  for(const request of [{},{identity:A.identity},{...A,sessionId:null},{...A,sessionExpiresAt:NOW}])
    assert.equal(await f.queue.readGateTarget(request,f.hint),null);
  assert.equal(f.listReads,0);
});
test('session lock rejects stale requests, including a new login on the same account',async()=>{
  const f=await fixture();await f.send();assert.deepEqual(await f.read(),expected);
  f.session.revoked=1;assert.equal(await f.read(),null);
  f.session={...auth,epoch,revoked:0,sessionExpiresAt:NOW-1};assert.equal(await f.read(),null);
  const replacement={sessionId:'watch1_'+'c'.repeat(64),epoch:'d'.repeat(64)};
  f.session={...auth,...replacement,revoked:0};
  assert.equal(await f.read(),null);
  assert.equal(await f.read({...A,sessionId:replacement.sessionId}),null,'unbound new session');
  f.current={...f.current,sessionId:replacement.sessionId,authorityEpoch:replacement.epoch};
  assert.equal(await f.read({...A,sessionId:replacement.sessionId}),null,'a new session cannot inherit an earlier notice even when the installation stays unchanged');
  f.current={...f.current,sessionId:replacement.sessionId,authorityEpoch:replacement.epoch,
    binding:{...f.current.binding,revision:2,tokenRevision:2}};
  assert.equal(await f.read({...A,sessionId:replacement.sessionId}),null,'consent proof cannot be from a different binding');
  await f.change(A,'rotate');
  assert.equal(await f.read({...A,sessionId:replacement.sessionId}),null,'re-registration cannot reuse the prior job');
  f.current.binding.revision=1;
  f.current.binding.tokenRevision=1;
  assert.equal(await f.read({...A,sessionId:replacement.sessionId}),null,'a stale cached binding cannot override a rotation');
});
test('relogin before dispatch never gives the prior job to a new session on the same device',async()=>{
  const f=await fixture();
  f.session={...auth,sessionId:'watch1_'+'c'.repeat(64),epoch:'d'.repeat(64),revoked:0};
  f.current={...f.current,sessionId:f.session.sessionId,authorityEpoch:f.session.epoch};
  await f.send();
  assert.deepEqual(f.hints,[]);assert.equal(f.opens,0);
});
test('session change between claim and handoff stays silent while the next legitimate change works',async()=>{
  const f=await fixture();
  const replacement={sessionId:'watch1_'+'c'.repeat(64),epoch:'d'.repeat(64)};
  f.onCommit=()=>{
    f.onCommit=null;
    f.session={...auth,...replacement,revoked:0};
    f.current={...f.current,sessionId:replacement.sessionId,authorityEpoch:replacement.epoch};
  };
  await f.send();assert.deepEqual(f.hints,[]);assert.equal(f.opens,0);
  const later={...source,previousObservation:source.observation,observation:observation('26',-10_000)};
  f.source={status:'available',source:later};f.candidates=[later];
  const nextScope={...A,...nativeGateEvent(later,A.identity.ownerId,NOW)};
  const next=await f.queue.enqueue(nextScope,timing);
  assert.notEqual(next.id,f.id);
  const newSender=f.sender(f.queue,nextScope);
  await newSender(next.id);await newSender(next.id);await f.send();
  assert.equal(f.hints.length,1);assert.equal(f.hints[0].eventId,next.id);
  assert.equal(await f.read(),null);
  assert.deepEqual(await f.read({...A,sessionId:replacement.sessionId}),expected);
});
test('restart preserves the audience proof without storing the session or a flight, no legacy downgrade',async()=>{
  const f=await fixture();
  const saved=f.savedJob();
  assert.match(JSON.parse(saved).gateSource.audience,/^[a-f0-9]{64}$/);
  for(const privateValue of [auth.sessionId,epoch,flight.flight,A.identity.email]) assert.ok(!saved.includes(privateValue));
  await f.sender(f.openQueue(false),scope)(f.id);
  assert.equal(f.hints.length,0);
  const reopened=f.openQueue();
  await f.sender(reopened,scope)(f.id);
  assert.equal(f.hints.length,1);
  assert.deepEqual(await reopened.readGateTarget({...A,...auth},f.hints[0]),expected);
  assert.equal(await f.openQueue(false).readGateTarget({...A,...auth},f.hints[0]),null);
});
test('ordinary queue still uses its original gate checks without the optional resolver',async()=>{
  const f=await fixture();
  const later={...source,previousObservation:source.observation,observation:observation('26',-10_000)};
  f.source={status:'available',source:later};f.candidates=[later];
  const nextScope={...A,...nativeGateEvent(later,A.identity.ownerId,NOW)};
  const legacy=f.openQueue(false),sessionReads=f.sessionReads;
  const next=await legacy.enqueue(nextScope,timing);
  await f.sender(legacy,nextScope)(next.id);
  assert.equal(f.hints.length,1);
  assert.equal(f.sessionReads,sessionReads);
  assert.equal(await f.read(),null,'old jobs had no session binding');
});
test('the request cannot substitute a target, event or deadline',async()=>{
  const f=await fixture();await f.send();
  for (const change of [{eventKey:scope.eventKey},{flight:flight.flight},{kind:'other'},{expiresAt:String(timing.expiresAt+1)},
    {eventId:'00000000-0000-4000-8000-000000000000'},{expiresAt:timing.expiresAt}])
    assert.equal(await f.read(A,{...f.hint,...change}),null);
});
for(const action of ['rotate','revoke']) test('binding '+action+' between receipt and tap',async()=>{
  const f=await fixture();await f.send();assert.deepEqual(await f.read(),expected);
  await f.change(A,action);assert.equal(await f.read(),null);
});
test('no tap on withdrawal, stale source, supersession, revision change or ambiguous occurrence',async()=>{
  const f=await fixture();await f.send();assert.deepEqual(await f.read(),expected);
  for(const read of [{status:'unavailable'},{status:'removed',ownerId:A.identity.ownerId,gateSourceKey:scope.gateSourceKey},
    {status:'available',source:{...source,observation:observation('26',-10_000)}},
    {status:'available',source:{...source,rosterRevision:'synthetic_roster_2'}},
    {status:'available',source:{...source,observation:{...source.observation,operationalConflicts:['gate']}}}]) {
    f.source=read;assert.equal(await f.read(),null);
  }
  f.source={status:'available',source};
  const before=f.current;
  for(const change of [{active:false},{authorityEpoch:'c'.repeat(64)},{revision:'synthetic_roster_2'},
    {ownerId:B.identity.ownerId},{installationId:B.installationId},{events:[events[0]]},
    {events:[...events,events[1]]},{roster:{...roster,days:[roster.days[0]]}}]) {
    f.current={...before,...change};assert.equal(await f.read(),null);
  }
  f.current=before;
  f.candidates=[source,{...source,observation:observation('26',-10_000)}];
  assert.equal(await f.read(),null);
});
for(const stage of ['before','onLock','onCommit']) test('expiration '+stage,async()=>{
  const f=await fixture();await f.send();
  const expire=()=>{f.time=timing.expiresAt;};
  if(stage==='before')expire();else f[stage]=expire;
  assert.equal(await f.read(),null);
});
for(const [published,provider] of [['LAN100','LA100'],['TAM100','JJ100']]) {
  test('authorized alias '+published+' resolves, ambiguous publication stays closed',async()=>{
    function asAlias(value) {
      return {...value,flight:provider,departureGateUpdate:{...value.departureGateUpdate,flight:provider}};
    }
    const fact={...source,identity:{...flight,flight:provider},observation:asAlias(source.observation),
      previousObservation:asAlias(source.previousObservation)};
    const f=await fixture(fact);await f.send();
    const asRoster=flightNumber=>({...roster,days:roster.days.map(day=>({...day,legs:[{...day.legs[0],flightNumber}]}))});
    const publishedRoster=asRoster(published);
    f.current.roster=publishedRoster;
    f.current.events=local.buildCanonicalRosterEvents(publishedRoster).filter(e=>e.kind==='flight');
    assert.deepEqual(await f.read(),{...expected,flight:provider});
    const second=asRoster(provider);
    f.current.roster={...roster,days:publishedRoster.days.map((day,i)=>({...day,legs:[...day.legs,...second.days[i].legs]}))};
    f.current.events=[...f.current.events,...local.buildCanonicalRosterEvents(second).filter(e=>e.kind==='flight')];
    assert.equal(await f.read(),null);
  });
}

const clientRoot=process.env.CREWCHECK_GATE_CLIENT_ROOT || fileURLToPath(new URL('../',import.meta.url));
test('actual client matcher selects only the exact leg among repeated flight numbers', {
  skip:!existsSync(clientRoot+'/client/src/lib/gateNoticeTarget.ts') && 'supply checkout with the gate notice matcher',
},async()=>{
  const ui=await client(clientRoot,true);
  const f=await fixture();await f.send();
  const target=await f.read();
  const rows=canonical(ui).map(e=>({id:e.id,canonical:e}));
  const match=ui.gateNoticeRosterEvent(roster,rows,target,NOW);
  assert.equal(match?.id,rows[1].id);assert.notEqual(rows[0].id,rows[1].id);
  assert.equal(ui.gateNoticeRosterEvent(roster,[rows[0]],target,NOW),null);
  assert.equal(ui.gateNoticeRosterEvent(roster,rows,target,timing.expiresAt),null);
  assert.equal(ui.gateNoticeRosterEvent(roster,[...rows,rows[1]],target,NOW),null);
});
