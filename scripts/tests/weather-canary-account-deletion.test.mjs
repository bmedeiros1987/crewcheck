import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { notificationStateDeletionStatements } from '../../server/v139/notificationStateDeletion.mjs';
import { financialLedgerErasureStatements } from '../../server/financial-ledger-erasure.mjs';
import { rosterArchiveErasureStatements } from '../../server/roster-archive.mjs';
import { eraseWhatsAppAccountState } from '../../server/whatsapp-lifecycle.mjs';
import { eraseNativeRegistryInPlatformTransaction,nativeMutationPlan,nativeBindingKey,NATIVE_PROJECT,NATIVE_PACKAGE } from '../../server/native-push/registry.mjs';
import { matchesSessionProfile } from '../../server/v139/common.mjs';

const source = fs.readFileSync(new URL('../../server/platform.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function handleAccountDeletion(req, res) {');
const end = source.indexOf('\n}\n', start) + 2;
assert(start >= 0 && end > start);
const revokedStart=source.indexOf('function revokedPlatformSession() {');
const revokedEnd=source.indexOf('\n}',revokedStart)+2;
assert(revokedStart>=0&&revokedEnd>revokedStart);
const revokedPlatformSession=vm.runInNewContext('('+source.slice(revokedStart,revokedEnd)+')');

for(const state of ['same','missing','replacement','foreign-claim','stale-claim','malformed-binding','post-native-failure']) test('existing account-deletion transaction preserves other account; profile '+state, async () => {
  const email = 'synthetic@example.test';
  const other = 'other@example.test';
  const profile={email,public_id:'CC-SYNTH-A'};
  const token={email,sub:profile.public_id,iss:'crewcheck',aud:'crewcheck-web',exp:Math.floor(Date.now()/1000)+3600};
  const financialTables = ['crewcheck_financial_channel_consents', 'crewcheck_financial_source_observations', 'crewcheck_financial_revisions', 'crewcheck_financial_heads'];
  const financialKey = (table, owner) => `${table}:${owner}`;
  const otherFinancial = financialTables.map(table => financialKey(table, other));
  const records = new Set([`link-email:${email}`, `snapshot:${email}`, `profile:${email}`, `weather-consent:${email}`, `weather-consent:${other}`, ...financialTables.map(table => financialKey(table, email)), ...otherFinancial]);
  const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
  const nativeEntries = (identity,label) => {
    const installationId='synthetic-install-'+label;
    const binding=nativeMutationPlan(null,{identity,installationId,mutationId:'synthetic-mutation-'+label,project:NATIVE_PROJECT,package:NATIVE_PACKAGE,
      action:'register',generation:1,tokenRevision:1,expectedRevision:0,expectedConsentRevision:0,consent:true,token:'SYNTHETIC_NATIVE_TOKEN_'+label},1000).next;
    binding.sealedToken={format:'native-token-aes256gcm-v1',iv:Buffer.alloc(12,1).toString('base64url'),tag:Buffer.alloc(16,2).toString('base64url'),ciphertext:Buffer.alloc(32,3).toString('base64url')};
    const key=nativeBindingKey(identity,installationId);
    return [[key,binding],['crewcheck-native-push:token:'+binding.tokenHash,{schema:1,bindingKey:key,active:true,revision:1}],
      ['crewcheck-native-push:outbox:'+digest(identity.ownerId)+':'+digest('synthetic-outbox-key'),{schema:1,state:'queued'}]];
  };
  const ownNative=nativeEntries({email,ownerId:profile.public_id},'owner-a');
  const peerNative=nativeEntries({email:other,ownerId:'CC-SYNTH-B'},'owner-b');
  const nativeRecords=new Map([...ownNative,...peerNative]);
  if(state==='foreign-claim')nativeRecords.set(ownNative[1][0],{...ownNative[1][1],bindingKey:peerNative[0][0]});
  if(state==='stale-claim')nativeRecords.set(ownNative[1][0],{...ownNative[1][1],revision:2});
  if(state==='malformed-binding')nativeRecords.set(ownNative[0][0].replace(/[a-f0-9]{64}$/,'0'.repeat(64)),ownNative[0][1]);
  const initialRecords=[...records], initialNative=[...nativeRecords];
  const queries = [];
  let reply, lifecycleCalls = 0;
  const client = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if(sql==='ROLLBACK') {
        records.clear();for(const key of initialRecords)records.add(key);
        nativeRecords.clear();for(const [key,value] of initialNative)nativeRecords.set(key,value);
        return {rows:[]};
      }
      if(sql==='SELECT * FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE') {
        assert.deepEqual([...values],[email]);
        return {rows:state==='missing'?[]:[state==='replacement'?{...profile,public_id:'CC-NEW-A'}:profile]};
      }
      if(sql==='SELECT public_id FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE') {
        assert.deepEqual([...values],[email]);assert.equal(queries[0].sql,'BEGIN');
        return {rows:[profile]};
      }
      if(sql==='SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE $1 ORDER BY state_key FOR UPDATE')
        return {rows:[...nativeRecords].filter(([key])=>key.startsWith(values[0].slice(0,-1))).map(([state_key,payload])=>({state_key,payload}))};
      if(sql==='SELECT payload FROM crewcheck_telegram_state WHERE state_key=$1 FOR UPDATE')
        return {rows:nativeRecords.has(values[0])?[{payload:nativeRecords.get(values[0])}]:[]};
      if(sql==='DELETE FROM crewcheck_telegram_state WHERE state_key=$1'){nativeRecords.delete(values[0]);}
      if (sql.startsWith('DELETE FROM crewcheck_telegram_state')) for (const key of values) records.delete(key);
      if(sql==='DELETE FROM crewcheck_platform_profiles WHERE email=$1' && state==='post-native-failure') {
        assert(ownNative.every(([key])=>!nativeRecords.has(key)),'native deletes executed before canonical failure');
        throw Error('synthetic canonical SQL failure');
      }
      if (sql.startsWith('DELETE FROM crewcheck_financial_')) {
        const match = /^DELETE FROM (crewcheck_financial_[a-z_]+) WHERE owner_id=\$1$/.exec(sql);
        assert(match, 'financial erasure must use an exact owner-scoped predicate');
        assert(financialTables.includes(match[1]), 'unexpected financial table');
        assert.deepEqual(values, [email], 'cannot erase another owner');
        records.delete(financialKey(match[1], values[0]));
      }
      return { rows: [] };
    }, release() {},
  };
  const context = {
    readBody: async () => ({ confirmation: 'EXCLUIR' }),
    requireMain: async () => ({ identity: { email, token }, profile, db: { query: async () => ({ rows: [] }), connect: async () => client } }),
    matchesSessionProfile, revokedPlatformSession,eraseNativeRegistryInPlatformTransaction,
    normalizeText: value => String(value),
    platformTableReady: async () => false,
    accountHealthDeletionStatements: () => [],
    notificationStateDeletionStatements,
    financialLedgerErasureStatements,
    rosterArchiveErasureStatements,
    eraseWhatsAppAccountState: async (ownerEmail, {client: transaction}) => {
      assert.equal(ownerEmail, email); assert.equal(transaction, client);
      assert.equal(queries[0].sql, 'BEGIN'); lifecycleCalls++;
      await eraseWhatsAppAccountState(ownerEmail, {client: transaction});
    },
    deleteIfTableExists: async (connection, sql, values) => connection.query(sql, values),
    env: () => 'production',
    sendJson: (_res, status, data) => { reply = { status, data }; },
    Set,
  };
  const handler = vm.runInNewContext(`(${source.slice(start, end)})`, context);
  if(state!=='same') {
    const before=[...records],nativeBefore=[...nativeRecords];
    const expected=state==='post-native-failure'? /synthetic canonical SQL failure/ : state==='malformed-binding'?{status:503,code:'NATIVE_REGISTRY_STATE_INVALID'}:
      ['foreign-claim','stale-claim'].includes(state)?{status:409,code:'NATIVE_TOKEN_CLAIM_CHANGED'}:{status:401,code:'AUTH_REQUIRED'};
    await assert.rejects(handler({method:'POST'},{setHeader(){}}),expected);
    assert.deepEqual([...records],before);assert.deepEqual([...nativeRecords],nativeBefore);assert.equal(lifecycleCalls,state==='post-native-failure'?1:0);assert.equal(queries.at(-1).sql,'ROLLBACK');assert.equal(reply,undefined);
    return;
  }
  await handler({ method: 'POST' }, { setHeader() {} });
  assert.equal(reply.status, 200); assert.equal(reply.data.deleted, true);
  assert.equal(lifecycleCalls, 1);
  assert.deepEqual([...nativeRecords],peerNative,'canonical deletion erases only own native generation, claim and outbox');
  assert.deepEqual([...records], [`weather-consent:${other}`, ...otherFinancial]);
  const financialDeletes = queries.filter(query => /^DELETE FROM crewcheck_financial_/.test(query.sql));
  assert.deepEqual(financialDeletes.map(query => query.sql), financialTables.map(table => `DELETE FROM ${table} WHERE owner_id=$1`), 'all four prepared financial tables must be erased exactly once');
  for (const table of financialTables) {
    assert.equal(records.has(financialKey(table, email)), false, `${table}: target erased`);
    assert.equal(records.has(financialKey(table, other)), true, `${table}: other account preserved`);
  }
  for (const query of financialDeletes) assert.deepEqual(query.values, [email], 'financial erasure must remain owner-scoped inside account transaction');
  assert.deepEqual(queries.filter(query => query.sql.includes('crewcheck_roster_archive')).map(({ sql, values }) => [sql, [...values]]), [['DELETE FROM crewcheck_roster_archive WHERE owner_id=$1', [email]]], 'the old-roster archive is erased with its account only');
  const deletion = queries.find(query => query.sql.startsWith('DELETE FROM crewcheck_telegram_state') && query.sql.includes('state_key IN'));
  assert.match(deletion.sql, /IN \(\$1,\$2,\$3,\$4\)/);
  assert.equal(deletion.values[3], `weather-consent:${email}`);
  assert.equal(queries[0].sql, 'BEGIN'); assert.equal(queries.at(-1).sql, 'COMMIT');
});

// The real route handlers after admission, with a generation-changing DB
// barrier and a provider mock that can never issue external requests.
function sourceFunction(name) {
  const match = new RegExp(`(?:async )?function ${name}\\(`).exec(source);
  assert(match, 'function missing: '+name);
  const end = source.indexOf('\n}\n', match.index) + 2;
  assert(end > match.index);
  return source.slice(match.index,end);
}
const routeCode = ['safeEmail','normalizeText','sendJson','revokedPlatformSession','meaningfulComplianceAlerts','rosterSummary','activeRosterForSession','handleRosterActive','handleLegacyDatabase','handleAccountDeletion','handlePlatformRoute']
  .filter(name => name !== 'activeRosterForSession' || source.includes('function activeRosterForSession('))
  .map(sourceFunction).join('\n')+'\nhandlePlatformRoute';
function deferred() { let resolve; const promise = new Promise(r=>{resolve=r;}); return {promise,resolve}; }
function reachBeforeReply(barrier,pending) {return Promise.race([barrier,pending.then(()=>assert.fail('route answered before required barrier'))]);}
const ownerEmail='synthetic-owner@fixture.invalid';
const oldProfile={email:ownerEmail,public_id:'CC-OLD-AAAA'};
const newProfile={email:ownerEmail,public_id:'CC-NEW-AAAA'};
const oldSubscription={provider:'asaas',provider_ref:'synthetic-old/subscription',status:'active'};
const newSubscription={provider:'asaas',provider_ref:'synthetic-new/subscription',status:'active'};
const oldRoster={id:'old-roster',roster_key:'2032-10',owner_email:ownerEmail,active:true,roster:{crewName:'OLD-SYNTHETIC',days:[]},compliance:{score:100},gym:[],source_name:'old-fixture',updated_at:'2032-10-01T12:00:00Z'};
const newRoster={...oldRoster,id:'new-roster',roster:{crewName:'REPLACEMENT-SECRET-SYNTHETIC',days:[]}};
const clone=value=>structuredClone(value);

function generationFixture({barrier=null,providerError=null,rollbackError=false,initialRoster=oldRoster,initialSubscription=oldSubscription,writeError=false,ownerProfile=oldProfile,successorProfile=newProfile}={}) {
  let state={profile:clone(ownerProfile),subscription:clone(initialSubscription),roster:clone(initialRoster)};
  let locked=false, transaction=false, erasing=false, releases=0, discards=0, lifecycleCalls=0;
  const calls=[],providerCalls=[],reached=deferred(),proceed=deferred(),providerReached=deferred(),providerProceed=deferred(),unlocked=deferred();
  const other={id:'untouched-synthetic-other-owner'};
  async function pause(name) { if (barrier===name) { reached.resolve(); await proceed.promise; } }
  function unlock() { locked=false;transaction=false;unlocked.resolve(); }
  const client={
    async query(sql, params=[]) {
      calls.push({sql,params:[...params],transaction});
      if(sql==='BEGIN') {transaction=true;return {rows:[]};}
      if(sql==='ROLLBACK') { if(rollbackError) throw Error('synthetic rollback failed');erasing=false;unlock();return {rows:[]};}
      if(sql==='COMMIT') {if(erasing) state={profile:null,subscription:null,roster:null};unlock();return {rows:[]};}
      if(sql==='SELECT * FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE') {
        assert(transaction);assert.deepEqual([...params],[ownerEmail]);
        await pause('lock');locked=true;return {rows:state.profile?[clone(state.profile)]:[]};
      }
      if(sql==='SELECT public_id FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE') {
        assert(locked && transaction,'native erasure must join the canonical generation lock');
        assert.deepEqual([...params],[ownerEmail]);
        return {rows:state.profile?[{public_id:state.profile.public_id}]:[]};
      }
      if(sql==='SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE $1 ORDER BY state_key FOR UPDATE') {
        assert(locked && transaction);return {rows:[]};
      }
      if(sql.startsWith('SELECT provider,provider_ref,status FROM crewcheck_platform_subscriptions')) {
        assert(locked,'subscription read requires the same generation lock');
        return {rows:state.subscription?[clone(state.subscription)]:[]};
      }
      if(sql==='DELETE FROM crewcheck_platform_profiles WHERE email=$1') {assert(locked);if(writeError)throw Error('synthetic DB deletion failed');erasing=true;}
      return {rows:[]};
    },
    release(){releases++},
    discard(){discards++;erasing=false;unlock();},
  };
  const db={
    async connect(){return client;},
    async query(sql,params=[]) {
      calls.push({sql,params:[...params],transaction:false});
      await pause('read');
      // Contrast with the old email-only queries: a row then belongs to the
      // *current* account. The actual generation-aware SQL must own the join.
      if(sql.includes('crewcheck_platform_rosters') && sql.includes('LEFT JOIN crewcheck_platform_rosters')) {
        assert.match(sql,/WHERE p\.email=\$1 AND p\.public_id=\$2/);
        assert.deepEqual([...params],[ownerEmail,ownerProfile.public_id]);
        if(!state.profile || state.profile.public_id!==params[1])return {rows:[]};
        return {rows:[{...clone(state.roster||{id:null}),session_email:state.profile.email,session_public_id:state.profile.public_id}]};
      }
      if(sql.startsWith('SELECT provider,provider_ref,status FROM crewcheck_platform_subscriptions')) {
        await pause('lock');return {rows:state.subscription?[clone(state.subscription)]:[]};
      }
      if(sql.includes('crewcheck_platform_rosters')) return {rows:state.roster?[clone(state.roster)]:[]};
      throw Error('Unexpected fixture query '+sql);
    },
  };
  const context={
    requireMain:async()=>({identity:{email:ownerEmail,token:{email:ownerEmail,sub:ownerProfile.public_id,iss:'crewcheck',aud:'crewcheck-web',exp:Math.floor(Date.now()/1000)+3600}},profile:ownerProfile,db}),
    readBody:async()=>({confirmation:'EXCLUIR'}),matchesSessionProfile,eraseNativeRegistryInPlatformTransaction,
    enforcePlatformMethod:()=>true, financialLedgerRoute:async()=>false,
    RELEASE_JOURNAL_PATH:'/unused-journal',FINANCIAL_FX_PATH:'/unused-fx',FINANCIAL_LEDGER_PATH:'/unused-ledger',FINANCIAL_UPCOMING_PATH:'/unused-upcoming',FINANCIAL_CAPTURE_PATH:'/unused-capture',ROSTER_ARCHIVE_PATH:'/unused-archive',
    AbortSignal,console:{error(){}},env:()=> 'production',platformTableReady:async()=>false,
    eraseWhatsAppAccountState:async(email,{client:actual})=>{assert.equal(email,ownerEmail);assert.equal(actual,client);assert(locked);lifecycleCalls++;},
    financialLedgerErasureStatements,notificationStateDeletionStatements,rosterArchiveErasureStatements,accountHealthDeletionStatements:()=>[],
    deleteIfTableExists:async(actual,sql,params)=>actual.query(sql,params),
    asaasRequest:async(path,options)=>{
      providerCalls.push({path,method:options.method});
      assert(locked,'generation lock must cover provider dispatch');assert(options.signal instanceof AbortSignal,'provider wait must be bounded');
      assert.equal(path,'/subscriptions/synthetic-old%2Fsubscription');assert.equal(options.method,'DELETE');
      if(barrier==='provider') {providerReached.resolve();await providerProceed.promise;}
      if(providerError)throw providerError;
      return {};
    },
  };
  const handler=vm.runInNewContext(routeCode,context);
  async function run(path='/api/platform/account/delete'){
    let status,body,cookie; const req={method:path.endsWith('/delete')?'POST':'GET',headers:{}};
    const res={writeHead(value){status=value;},end(value){body=JSON.parse(value);},setHeader(name,value){if(name==='Set-Cookie')cookie=value;}};
    assert.equal(await handler(req,res,new URL('https://fixture.invalid'+path)),true);
    return {status,body,cookie};
  }
  async function replace({missing=false}={}){
    if(locked)await unlocked.promise;
    state=missing?{profile:null,subscription:null,roster:null}:{profile:clone(successorProfile),subscription:clone(newSubscription),roster:clone(newRoster)};
  }
  return {run,replace,atBarrier:reached.promise,finishBarrier:proceed.resolve,atProvider:providerReached.promise,finishProvider:providerProceed.resolve,
    inspect:()=>({state:clone(state),other:clone(other),locked,releases,discards,lifecycleCalls,calls:clone(calls),providerCalls:clone(providerCalls)})};
}

for(const route of ['/api/rosters/active','/api/platform/rosters/active']) {
  for(const missing of [false,true])test(route+' stale admitted read rejects '+(missing?'erased':'replaced')+' generation',async()=>{
    const f=generationFixture({barrier:'read'}), pending=f.run(route);
    await reachBeforeReply(f.atBarrier,pending);await f.replace({missing});f.finishBarrier();
    const reply=await pending;
    assert.equal(reply.status,401);assert.equal(reply.body.code,'AUTH_REQUIRED');
    assert(!JSON.stringify(reply.body).includes('REPLACEMENT-SECRET-SYNTHETIC'));
    assert.equal(f.inspect().calls.length,1,'one profile/roster snapshot');
  });
  test(route+' preserves original response and valid empty account',async()=>{
    const present=await generationFixture().run(route),empty=await generationFixture({initialRoster:null}).run(route);
    assert.equal(present.status,200);assert.equal(present.body.roster.id,oldRoster.id);
    assert(!JSON.stringify(present.body).includes('session_public_id'));assert(!JSON.stringify(present.body).includes('session_email'));
    assert.equal(present.body.data.roster.crewName,oldRoster.roster.crewName);
    assert.equal(present.body.roster.owner_email,undefined);
    if(route==='/api/platform/rosters/active')assert.equal(present.body.databasePrimary,true);
    assert.equal(empty.status,200);assert.equal(empty.body.roster,null);assert.equal(empty.body.data,null);
  });
}

for(const missing of [false,true])test('stale admitted account deletion cannot read/cancel a '+(missing?'missing':'replacement')+' subscription',async()=>{
  const f=generationFixture({barrier:'lock'}),pending=f.run();
  await reachBeforeReply(f.atBarrier,pending);await f.replace({missing});const before=f.inspect().state;f.finishBarrier();
  const reply=await pending,after=f.inspect();
  assert.equal(reply.status,401);assert.equal(reply.body.code,'AUTH_REQUIRED');
  assert.deepEqual(after.state,before);assert.equal(after.lifecycleCalls,0);assert.equal(after.providerCalls.length,0);
  assert.equal(after.calls.some(c=>c.sql.startsWith('SELECT provider,provider_ref,status')),false);
  assert.equal(after.calls.at(-1).sql,'ROLLBACK');assert.equal(after.releases,1);assert.equal(after.discards,0);assert.equal(reply.cookie,undefined);
});

test('provider dispatch remains generation-locked; same-email recreation can proceed only after old erase commits',async()=>{
  const f=generationFixture({barrier:'provider'}),pending=f.run();await reachBeforeReply(f.atProvider,pending);
  let replaced=false;const replacement=f.replace().then(()=>{replaced=true;});await Promise.resolve();
  assert.equal(replaced,false);assert.equal(f.inspect().locked,true);assert.deepEqual(f.inspect().state.subscription,oldSubscription);
  f.finishProvider();const reply=await pending;await replacement;
  const after=f.inspect();assert.equal(reply.status,200);assert.equal(reply.body.externalCancellation,true);
  assert.deepEqual(after.providerCalls,[{path:'/subscriptions/synthetic-old%2Fsubscription',method:'DELETE'}]);
  assert.deepEqual(after.state,{profile:newProfile,subscription:newSubscription,roster:newRoster});
  assert.equal(after.lifecycleCalls,1);assert.equal(after.calls.at(-1).sql,'COMMIT');assert.equal(after.releases,1);
});

test('already inactive subscription requires no external cancellation; still erases under lock',async()=>{
  const f=generationFixture({initialSubscription:{...oldSubscription,status:'canceled'}});const reply=await f.run();
  assert.equal(reply.status,200);assert.equal(reply.body.externalCancellation,true);assert.equal(f.inspect().providerCalls.length,0);assert.equal(f.inspect().lifecycleCalls,1);
});
test('provider 404 is idempotent cancellation, preserving existing behavior',async()=>{
  const f=generationFixture({providerError:Object.assign(Error('synthetic 404'),{providerStatus:404})});const reply=await f.run();
  assert.equal(reply.status,200);assert.equal(reply.body.externalCancellation,true);assert.equal(f.inspect().lifecycleCalls,1);
});
for(const rollbackError of [false,true])test('provider failure preserves original account; '+(rollbackError?'discard poisoned connection':'rollback releases connection'),async()=>{
  const f=generationFixture({providerError:Object.assign(Error('synthetic provider failure'),{status:503}),rollbackError});
  const before=f.inspect().state,reply=await f.run(),after=f.inspect();
  assert.equal(reply.status,503);assert.equal(reply.body.code,'ASAAS_CANCELLATION_REQUIRED');assert.equal(reply.body.deleted,false);
  assert.deepEqual(after.state,before);assert.equal(after.lifecycleCalls,0);assert.equal(reply.cookie,undefined);
  assert.equal(after.calls.at(-1).sql,'ROLLBACK');assert.equal(after.discards,rollbackError?1:0);assert.equal(after.releases,rollbackError?0:1);
});
test('DB mutation failure rolls back local state and discards if rollback fails',async()=>{
  const f=generationFixture({writeError:true,rollbackError:true});const before=f.inspect().state,reply=await f.run(),after=f.inspect();
  assert.equal(reply.status,500);assert.deepEqual(after.state,before);assert.equal(after.discards,1);assert.equal(after.releases,0);assert.equal(reply.cookie,undefined);
});


test('canonical deletion accepts exact schema-valid short legacy public_id without enrolling native',async()=>{
  const short={...oldProfile,public_id:'SYNTHC'};
  const f=generationFixture({ownerProfile:short,initialSubscription:{...oldSubscription,status:'canceled'}});
  const reply=await f.run();
  assert.equal(reply.status,200);assert.equal(reply.body.deleted,true);assert.equal(f.inspect().state.profile,null);
  assert.equal(f.inspect().providerCalls.length,0);assert.equal(f.inspect().calls.at(-1).sql,'COMMIT');
  const reads=f.inspect().calls.filter(c=>c.sql.includes('state_key LIKE $1 ORDER BY state_key FOR UPDATE'));
  const ownerDigest=crypto.createHash('sha256').update(short.public_id).digest('hex');
  assert.deepEqual(reads.map(c=>c.params),[['crewcheck-native-push:binding:'+ownerDigest+':%'],['crewcheck-native-push:outbox:'+ownerDigest+':%']]);
  assert.throws(()=>nativeMutationPlan(null,{identity:{email:ownerEmail,ownerId:short.public_id}},1000),{code:'NATIVE_IDENTITY_REQUIRED'});
});

for(const [label,successor] of [['same-email replacement','SYNTHC2'],['case-only mismatch','synthc']])test('short canonical owner stale admission rejects '+label,async()=>{
  const f=generationFixture({barrier:'lock',ownerProfile:{...oldProfile,public_id:'SYNTHC'},successorProfile:{...newProfile,public_id:successor}});
  const pending=f.run();await reachBeforeReply(f.atBarrier,pending);await f.replace();const before=f.inspect().state;f.finishBarrier();
  const reply=await pending;assert.equal(reply.status,401);assert.equal(reply.body.code,'AUTH_REQUIRED');
  assert.deepEqual(f.inspect().state,before);assert.equal(f.inspect().providerCalls.length,0);
  assert.equal(f.inspect().calls.some(c=>c.sql.includes('crewcheck_telegram_state')),false);
  assert.equal(f.inspect().calls.at(-1).sql,'ROLLBACK');
});
test('short canonical owner rollback retains account if later delete fails',async()=>{
  const f=generationFixture({ownerProfile:{...oldProfile,public_id:'SYNTHC'},initialSubscription:{...oldSubscription,status:'canceled'},writeError:true});
  const before=f.inspect().state,reply=await f.run();assert.equal(reply.status,500);assert.deepEqual(f.inspect().state,before);
  assert.equal(f.inspect().calls.at(-1).sql,'ROLLBACK');assert.equal(f.inspect().providerCalls.length,0);
});
test('borrowed canonical native erasure validates bound identity shape, binary exact generation and digest',async()=>{
  const email='synthetic-c@example.invalid',ownerId='SYNTHC';
  const identity={email,ownerId};
  let calls=[];
  const clientFor=profile=>({query:async(sql,params)=>{calls.push({sql,params});
    if(sql==='SELECT public_id FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE')return {rows:profile?[{public_id:profile}]:[]};
    if(sql==='SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE $1 ORDER BY state_key FOR UPDATE')return {rows:[]};
    throw Error('Unexpected write or lock '+sql);
  }});
  for (const malformed of ['',null,123,'A'.repeat(25),'  SYNTHC','SYNTHC\n','SYNTHC\u0000','\ud800']) {
    calls=[];await assert.rejects(eraseNativeRegistryInPlatformTransaction(clientFor(ownerId),{email,ownerId:malformed}),{code:'NATIVE_IDENTITY_REQUIRED'});assert.equal(calls.length,0);
  }
  for (const current of [null,'SYNTHC2','synthc']) {
    calls=[];await assert.rejects(eraseNativeRegistryInPlatformTransaction(clientFor(current),identity),{code:'NATIVE_SESSION_REVOKED'});assert.equal(calls.length,1);
  }
  calls=[];assert.equal(await eraseNativeRegistryInPlatformTransaction(clientFor(ownerId),identity),0);
  const digest=crypto.createHash('sha256').update(ownerId).digest('hex');
  assert.deepEqual(calls.map(c=>c.params),[[email],['crewcheck-native-push:binding:'+digest+':%'],['crewcheck-native-push:outbox:'+digest+':%']]);
});
