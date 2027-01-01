import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { createNativeDeliveryQueue } from '../server/native-push/outbox.mjs';
import { nativeGateEvent } from '../server/native-push/gate-source.mjs';
import { createNativePushSender } from '../server/native-push/sender.mjs';
import { createNativeRegistryPlatformAdapter, deleteNativeAccountWithRegistry, eraseNativeRegistryInPlatformTransaction, nativeBindingKey, mutateNativeInstallation, readNativeInstallation, NATIVE_PACKAGE, NATIVE_PROJECT } from '../server/native-push/registry.mjs';
import { mysqlAdapter } from '../server/mysql-platform-adapter.mjs';

const fixtureUrl = process.env.NATIVE_PUSH_TEST_MYSQL_URL;
const url = new URL(fixtureUrl || 'mysql://invalid/');
assert.equal(process.env.NATIVE_PUSH_SQL_DISPOSABLE, '1', 'disposable fixture only');
assert.equal(url.protocol, 'mysql:');
assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'loopback only');
assert.equal(url.search, '', 'no socket override or connection parameters');
assert.equal(url.hash, '');
assert(/^\/crewcheck_native_fixture_[a-z0-9_]+$/.test(url.pathname));
assert.equal(decodeURIComponent(url.username), 'native_fixture');

const pool = mysql.createPool({uri:fixtureUrl,connectionLimit:8});
const {registryDb} = createNativeRegistryPlatformAdapter(mysqlAdapter(pool));
const key = crypto.randomBytes(32);
const protection = {
  seal(value, context) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
    return {format:'native-token-aes256gcm-v1',iv:iv.toString('base64url'),tag:cipher.getAuthTag().toString('base64url'),ciphertext:ciphertext.toString('base64url')};
  },
  open(envelope, context) {
    const decipher = crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.iv,'base64url'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(envelope.tag,'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64url')),decipher.final()]).toString('utf8');
  },
};
const NOW = 1_700_000_000_000;
const timing = {scheduledAt:NOW,expiresAt:NOW+60_000};
const settings = {enabled:true,db:registryDb,protection,clock:()=>NOW};
const queue = createNativeDeliveryQueue(settings);
const fixturePublicId = name => { const digest=crypto.createHash('sha256').update(name).digest('hex').toUpperCase();return 'CC-'+digest.slice(0,4)+'-'+digest.slice(4,8); };
const scope = name => ({identity:{ownerId:fixturePublicId(name),email:`delivery-${name}@example.test`},
  installationId:`delivery-install-${name}`,eventKey:`fixture-event-${name}`});
const token = name => `SYNTHETIC_DELIVERY_TOKEN_${name}`;
async function register(name) {
  const {identity,installationId} = scope(name);
  await pool.query('INSERT INTO crewcheck_platform_profiles(email,public_id) VALUES(?,?)',[identity.email,identity.ownerId]);
  await mutateNativeInstallation(registryDb,{identity,installationId,mutationId:`fixture-register-${name}`,project:NATIVE_PROJECT,package:NATIVE_PACKAGE,
    action:'register',generation:1,tokenRevision:1,expectedRevision:0,expectedConsentRevision:0,consent:true,token:token(name)},{protection,now:NOW});
  return scope(name);
}
function edit(where, action, db = registryDb) {
  const {identity,installationId} = where;
  return mutateNativeInstallation(db,{identity,installationId,mutationId:`fixture-${action}`,project:NATIVE_PROJECT,package:NATIVE_PACKAGE,
    action,generation:1,tokenRevision:2,expectedRevision:1,expectedConsentRevision:1,consent:false,
    ...(action==='rotate'?{token:token(`rotated-${installationId}`)}:{} )},{protection,now:NOW+1});
}
function commitBoundary(at, hook) {
  let transactions = 0;
  return {async getConnection() {
    const c = await registryDb.getConnection(), number = ++transactions;
    return { ...c, async commit() { if (number === at) await hook(c); else await c.commit(); } };
  }};
}
const forbidden = () => { throw Error('Unexpected attempt or database access'); };
let unexpected = 0;
const noSend = () => { unexpected++; return forbidden(); };
let requests = 0;
function sender(forQueue, where, onRequest = () => {}) {
  return createNativePushSender({enabled:true,withAuthorizedDelivery:forQueue.authorityFor(where),getAccessToken:async()=> 'synthetic.oauth-token',
    clock:()=>NOW,request:async (_url, options) => {
      requests++;
      await onRequest(JSON.parse(options.body).message);
      return {status:200,json:async()=>({name:`projects/${NATIVE_PROJECT}/messages/fixture-response`})};
    }});
}

try {
  const off = createNativeDeliveryQueue({db:new Proxy({},{get:forbidden}),clock:forbidden});
  const poison = new Proxy({},{get:forbidden});
  assert.deepEqual(await off.enqueue(poison,poison),{state:'disabled',received:null});
  await off.authorityFor(poison)(poison,noSend);

  const single = await register('single');
  const both = await Promise.all([queue.enqueue(single,timing),queue.enqueue(single,timing)]);
  assert.equal(both[0].id,both[1].id);
  await assert.rejects(queue.enqueue(single,{...timing,expiresAt:timing.expiresAt+1}),{code:'NATIVE_DELIVERY_EVENT_REUSED'});
  const send = sender(queue,single,message=>assert.equal(message.token,token('single')));
  const outcomes = await Promise.all([send(both[0].id),send(both[0].id)]);
  assert.equal(outcomes.filter(x=>x.state==='accepted_unconfirmed').length,1);
  assert(outcomes.every(x=>x.received===null));
  assert.equal(requests,1);

  const [left,right] = await Promise.all([register('other-left'),register('other-right')]);
  const crossAccount = await Promise.all([queue.enqueue(left,timing),queue.enqueue(right,timing)]);
  assert(crossAccount.every(job=>job.state==='queued'));
  assert.notEqual(crossAccount[0].id,crossAccount[1].id);
  await queue.authorityFor(right)(crossAccount[0].id,noSend);
  assert.equal((await queue.enqueue(right,timing)).state,'queued');

  for (const action of ['revoke','rotate']) {
    const where = await register(action);
    const entry = await queue.enqueue(where,timing);
    const db = commitBoundary(1,async connection=>{await connection.commit();await edit(where,action);});
    const raced = createNativeDeliveryQueue({...settings,db});
    await raced.authorityFor(where)(entry.id,noSend);
    assert.equal((await queue.enqueue(where,timing)).state,'cancelled');
  }

  const wrong = await register('wrong-token');
  const unavailable = createNativeDeliveryQueue({...settings,protection:{open:()=>token('incorrect')}});
  const wrongJob = await queue.enqueue(wrong,timing);
  await unavailable.authorityFor(wrong)(wrongJob.id,noSend);
  assert.equal((await queue.enqueue(wrong,timing)).state,'cancelled');

  const badAad = await register('wrong-aad');
  const aadJob = await queue.enqueue(badAad,timing);
  const wrongAad = createNativeDeliveryQueue({...settings,protection:{open:(sealed,context)=>protection.open(sealed,context+'!')}});
  await wrongAad.authorityFor(badAad)(aadJob.id,noSend);
  assert.equal((await queue.enqueue(badAad,timing)).state,'cancelled');

  const inconsistent = await register('inconsistent');
  const inconsistentJob = await queue.enqueue(inconsistent,timing);
  await queue.authorityFor(inconsistent)(inconsistentJob.id,async()=>({state:'accepted_unconfirmed',providerAccepted:false,received:null}));
  assert.equal((await queue.enqueue(inconsistent,timing)).state,'uncertain');

  const before = await register('lost-before');
  const beforeJob = await queue.enqueue(before,timing);
  const lostClaim = createNativeDeliveryQueue({...settings,db:commitBoundary(1,async c=>{await c.commit();throw Error('fixture claim ACK lost');})});
  assert.equal((await sender(lostClaim,before)(beforeJob.id)).state,'blocked');
  assert.equal((await queue.enqueue(before,timing)).state,'dispatching');
  await createNativeDeliveryQueue(settings).authorityFor(before)(beforeJob.id,noSend);

  const after = await register('lost-after');
  const afterJob = await queue.enqueue(after,timing);
  const lostResult = createNativeDeliveryQueue({...settings,db:commitBoundary(2,async()=>{throw Error('fixture completion failed');})});
  assert.equal((await sender(lostResult,after)(afterJob.id)).state,'uncertain');
  assert.equal((await queue.enqueue(after,timing)).state,'dispatching');
  await createNativeDeliveryQueue(settings).authorityFor(after)(afterJob.id,noSend);
  assert.equal(requests,2,'both lost ACKs still permit only the single already-issued attempt');

  const locked = await register('locked');
  const lockedJob = await queue.enqueue(locked,timing);
  let releaseTransport, sawTransport, sawProfileQuery;
  const hold = new Promise(resolve=>{releaseTransport=resolve;});
  const started = new Promise(resolve=>{sawTransport=resolve;});
  const lookedUp = new Promise(resolve=>{sawProfileQuery=resolve;});
  const observeRevoke = {async getConnection() {
    const c = await registryDb.getConnection();
    return {...c,query(sql,params) {
      const result = c.query(sql,params);
      if (sql.startsWith('SELECT public_id FROM crewcheck_platform_profiles')) sawProfileQuery();
      return result;
    }};
  }};
  const finishing = sender(queue,locked,async()=>{sawTransport();await hold;})(lockedJob.id);
  await Promise.race([started,finishing.then(()=>{throw Error('fixture never reached transport');})]);
  const revocation = edit(locked,'revoke',observeRevoke);
  try {
    await Promise.race([lookedUp,revocation.then(()=>{throw Error('fixture never queried the profile');})]);
    assert.equal(await Promise.race([revocation.then(()=>false),new Promise(resolve=>setTimeout(()=>resolve(true),40))]),true,
      'revocation waits on the same profile lock while the bounded callback runs');
  } finally { releaseTransport(); }
  assert.equal((await finishing).state,'accepted_unconfirmed');
  assert.equal((await revocation).active,false);

  const erased = await register('erased');
  const erasedJob = await queue.enqueue(erased,timing);
  await assert.rejects(deleteNativeAccountWithRegistry(pool,erased.identity,async()=>{}),{code:'NATIVE_ACCOUNT_DELETION_NOT_CONFIRMED'});
  assert.equal((await queue.enqueue(erased,timing)).id,erasedJob.id,'rolled back deletion preserves queue');
  await deleteNativeAccountWithRegistry(pool,erased.identity,async c=>c.query('DELETE FROM crewcheck_platform_profiles WHERE email=?',[erased.identity.email]));
  const digest = crypto.createHash('sha256').update(erased.identity.ownerId).digest('hex');
  const [outbox] = await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key LIKE ?',[`crewcheck-native-push:outbox:${digest}:%`]);
  assert.equal(outbox.length,0,'successful deletion erases job and dedupe state');
  await pool.query('INSERT INTO crewcheck_platform_profiles(email,public_id) VALUES(?,?)',[erased.identity.email,fixturePublicId('recreated')]);
  await assert.rejects(queue.authorityFor(erased)(erasedJob.id,noSend),{code:'NATIVE_SESSION_REVOKED'});
  assert.equal(unexpected,0,'no rejected, stale or already claimed job reached the callback');

  // Production-route composition borrows the existing canonical transaction;
  // the registry must not acquire a second connection or commit the erasure.
  const routeErase = await register('account-route-erase');
  const routeJob = await queue.enqueue(routeErase,timing);
  const routeBinding=nativeBindingKey(routeErase.identity,routeErase.installationId);
  const routeTokenKey='crewcheck-native-push:token:'+crypto.createHash('sha256').update(token('account-route-erase')).digest('hex');
  const routePrefix='crewcheck-native-push:outbox:'+crypto.createHash('sha256').update(routeErase.identity.ownerId).digest('hex')+':';
  const platformDb=mysqlAdapter(pool);
  const routeState=async client=> {
    const result=await client.query('SELECT state_key FROM crewcheck_telegram_state WHERE state_key IN ($1,$2) OR state_key LIKE $3 ORDER BY state_key',[routeBinding,routeTokenKey,routePrefix+'%']);
    return result.rows.map(row=>row.state_key);
  };
  // Official profile IDs are VARCHAR(24), with no minimum of eight. A
  // legacy short owner can erase its canonical account without enrollment.
  // Test the real borrowed MySQL transaction, not an email-only shortcut.
  const legacy={email:'legacy-short@example.test',ownerId:'SYNTHC'};
  await pool.query('INSERT INTO crewcheck_platform_profiles(email,public_id) VALUES(?,?)',[legacy.email,legacy.ownerId]);
  const [peerBefore]=await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?',[routeBinding]);
  const legacyTx=await platformDb.connect();
  try {
    await legacyTx.query('BEGIN');
    assert.equal(await eraseNativeRegistryInPlatformTransaction(legacyTx,legacy),0);
    await legacyTx.query('DELETE FROM crewcheck_platform_profiles WHERE email=$1',[legacy.email]);
    await legacyTx.query('ROLLBACK');
  } finally {legacyTx.release();}
  assert.equal((await pool.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=?',[legacy.email]))[0][0].public_id,legacy.ownerId);
  for(const wrong of ['synthc','SYNTHC2']) {
    const client=await platformDb.connect();
    try {
      await client.query('BEGIN');
      await assert.rejects(eraseNativeRegistryInPlatformTransaction(client,{...legacy,ownerId:wrong}),{code:'NATIVE_SESSION_REVOKED'});
      await client.query('ROLLBACK');
    } finally {client.release();}
  }
  // A corrupt foreign binding under the short owner's digest cannot erase
  // the actual foreign claim. Staged corruption/erasure stays synthetic.
  const foreignKey='crewcheck-native-push:binding:'+crypto.createHash('sha256').update(legacy.ownerId).digest('hex')+':'+crypto.createHash('sha256').update(routeErase.installationId).digest('hex');
  await pool.query('INSERT INTO crewcheck_telegram_state(state_key,payload,updated_at) VALUES(?,?,NOW(3))',[foreignKey,peerBefore[0].payload]);
  const corruptTx=await platformDb.connect();
  try {
    await corruptTx.query('BEGIN');
    await assert.rejects(eraseNativeRegistryInPlatformTransaction(corruptTx,legacy),{code:'NATIVE_REGISTRY_STATE_INVALID'});
    assert.equal((await corruptTx.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=$1',[foreignKey])).rows.length,1);
    await corruptTx.query('ROLLBACK');
  } finally {corruptTx.release();}
  await pool.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[foreignKey]);
  await pool.query('UPDATE crewcheck_platform_profiles SET public_id=? WHERE email=?',['SYNTHC2',legacy.email]);
  const successorTx=await platformDb.connect();
  try {
    await successorTx.query('BEGIN');
    await assert.rejects(eraseNativeRegistryInPlatformTransaction(successorTx,legacy),{code:'NATIVE_SESSION_REVOKED'});
    assert.equal(await eraseNativeRegistryInPlatformTransaction(successorTx,{...legacy,ownerId:'SYNTHC2'}),0);
    await successorTx.query('DELETE FROM crewcheck_platform_profiles WHERE email=$1',[legacy.email]);
    await successorTx.query('COMMIT');
  } finally {successorTx.release();}
  assert.equal((await pool.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=?',[legacy.email]))[0].length,0);
  assert.deepEqual((await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?',[routeBinding]))[0],peerBefore);
  const beforeRouteState=await routeState(platformDb);
  assert.equal(beforeRouteState.length,3);
  const ownClaim=(await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?',[routeTokenKey]))[0][0].payload;
  const peerBinding=nativeBindingKey(left.identity,left.installationId);
  const mutateClaim=payload=>pool.query('UPDATE crewcheck_telegram_state SET payload=? WHERE state_key=?',[JSON.stringify(payload),routeTokenKey]);
  for (const corruption of [
    {schema:1,bindingKey:peerBinding,active:true,revision:1},
    {schema:1,bindingKey:routeBinding,active:true,revision:2},
    {schema:1,bindingKey:routeBinding,active:false,revision:1},
  ]) {
    await mutateClaim(corruption);
    const connection=await platformDb.connect();
    try {
      await connection.query('BEGIN');
      await assert.rejects(eraseNativeRegistryInPlatformTransaction(connection,routeErase.identity),{code:'NATIVE_TOKEN_CLAIM_CHANGED'});
      assert.deepEqual(await routeState(connection),beforeRouteState,'foreign/stale claim protects all rows');
      await connection.query('ROLLBACK');
    } finally {connection.release();}
    await pool.query('UPDATE crewcheck_telegram_state SET payload=? WHERE state_key=?',[ownClaim,routeTokenKey]);
  }
  const originalBinding=(await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?',[routeBinding]))[0][0].payload;
  const malformedBinding=routeBinding.replace(/[a-f0-9]{64}$/,'0'.repeat(64));
  assert.notEqual(malformedBinding,routeBinding);
  await pool.query('INSERT INTO crewcheck_telegram_state(state_key,payload,updated_at) VALUES(?,?,NOW(3))',[malformedBinding,originalBinding]);
  const malformedConnection=await platformDb.connect();
  try {
    await malformedConnection.query('BEGIN');
    await assert.rejects(eraseNativeRegistryInPlatformTransaction(malformedConnection,routeErase.identity),{code:'NATIVE_REGISTRY_STATE_INVALID'});
    assert.deepEqual(await routeState(malformedConnection),beforeRouteState);
    await malformedConnection.query('ROLLBACK');
  } finally {malformedConnection.release();}
  await pool.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[malformedBinding]);
  // Simulate later canonical SQL failure: no registry COMMIT/independent lock.
  let transaction=await platformDb.connect();
  try {
    await transaction.query('BEGIN');
    await transaction.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE',[routeErase.identity.email]);
    assert.equal(await eraseNativeRegistryInPlatformTransaction(transaction,routeErase.identity),1);
    assert.deepEqual(await routeState(transaction),[]);
    await transaction.query('DELETE FROM crewcheck_platform_profiles WHERE email=$1',[routeErase.identity.email]);
    await transaction.query('ROLLBACK');
  } finally {transaction.release();}
  assert.deepEqual(await routeState(platformDb),beforeRouteState);
  assert.equal((await queue.enqueue(routeErase,timing)).id,routeJob.id,'rollback restores native queue and canonical profile');
  assert.equal((await readNativeInstallation(registryDb,routeErase.identity,routeErase.installationId)).active,true);
  // Competing native register/revoke/read/enqueue/dispatch admitted before
  // deletion waits on the same profile lock, then cannot recreate old state.
  transaction=await platformDb.connect();
  let pending;
  try {
    await transaction.query('BEGIN');
    await transaction.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE',[routeErase.identity.email]);
    assert.equal(await eraseNativeRegistryInPlatformTransaction(transaction,routeErase.identity),1);
    let entrants=0,notify;
    const entered=new Promise(resolve=>{notify=resolve;});
    const observe={async getConnection(){
      const c=await registryDb.getConnection();
      return {...c,query(sql,params){
        const result=c.query(sql,params);
        if(sql.startsWith('SELECT public_id FROM crewcheck_platform_profiles') && ++entrants===5)notify();
        return result;
      }};
    }};
    const observedQueue=createNativeDeliveryQueue({...settings,db:observe});
    const staleRegister=()=>mutateNativeInstallation(observe,{identity:routeErase.identity,installationId:routeErase.installationId,
      mutationId:'late-register-fixture',project:NATIVE_PROJECT,package:NATIVE_PACKAGE,action:'register',generation:2,tokenRevision:1,
      expectedRevision:1,expectedConsentRevision:1,consent:true,token:token('account-route-erase')},{protection,now:NOW});
    pending=Promise.allSettled([staleRegister(),edit(routeErase,'revoke',observe),readNativeInstallation(observe,routeErase.identity,routeErase.installationId),
      observedQueue.enqueue(routeErase,timing),observedQueue.authorityFor(routeErase)(routeJob.id,noSend)]);
    await Promise.race([entered,pending.then(()=>{throw Error('competing native operations did not reach profile lock');})]);
    assert.equal(await Promise.race([pending.then(()=>false),new Promise(resolve=>setTimeout(()=>resolve(true),40))]),true);
    await transaction.query('DELETE FROM crewcheck_platform_profiles WHERE email=$1',[routeErase.identity.email]);
    await transaction.query('COMMIT');
  } catch(error) { await transaction.query('ROLLBACK');throw error; }
  finally {transaction.release();}
  const settled=await pending;
  assert(settled.every(item=>item.status==='rejected'&&item.reason.code==='NATIVE_SESSION_REVOKED'));
  assert.deepEqual(await routeState(platformDb),[]);
  const successor={ownerId:fixturePublicId('route-successor'),email:routeErase.identity.email};
  await pool.query('INSERT INTO crewcheck_platform_profiles(email,public_id) VALUES(?,?)',[successor.email,successor.ownerId]);
  await assert.rejects(readNativeInstallation(registryDb,routeErase.identity,routeErase.installationId),{code:'NATIVE_SESSION_REVOKED'});
  await assert.rejects(queue.authorityFor(routeErase)(routeJob.id,noSend),{code:'NATIVE_SESSION_REVOKED'});
  const successorScope={...routeErase,identity:successor};
  await mutateNativeInstallation(registryDb,{identity:successor,installationId:routeErase.installationId,mutationId:'successor-register-fixture',
      project:NATIVE_PROJECT,package:NATIVE_PACKAGE,action:'register',generation:1,tokenRevision:1,expectedRevision:0,
      expectedConsentRevision:0,consent:true,token:token('account-route-erase')},{protection,now:NOW});
  assert.equal((await readNativeInstallation(registryDb,successor,routeErase.installationId)).active,true);
  assert.notEqual((await queue.enqueue(successorScope,timing)).id,routeJob.id,'same email successor receives independent dedupe namespace');
  assert.equal((await queue.enqueue(left,timing)).id,crossAccount[0].id,'peer queue untouched');
  assert.equal(unexpected,0);
  const oldClient=await platformDb.connect();
  try {
    await oldClient.query('BEGIN');
    await assert.rejects(eraseNativeRegistryInPlatformTransaction(oldClient,routeErase.identity),{code:'NATIVE_SESSION_REVOKED'});
    await oldClient.query('ROLLBACK');
  } finally {oldClient.release();}
  assert.equal((await readNativeInstallation(registryDb,successor,routeErase.installationId)).active,true);
  // Inverse race: a started dispatch owns the lock until its bounded
  // synthetic callback finishes. Erasure waits and then removes the result;
  // it does not assert a cancellation of an already accepted provider call.
  const inverse=await register('route-erase-after-dispatch');
  const inverseJob=await queue.enqueue(inverse,timing);
  let notifyTransport,releaseInverse,notifyErase;
  const atTransport=new Promise(resolve=>{notifyTransport=resolve;});
  const inverseHold=new Promise(resolve=>{releaseInverse=resolve;});
  const atEraseLock=new Promise(resolve=>{notifyErase=resolve;});
  const inFlight=sender(queue,inverse,async()=>{notifyTransport();await inverseHold;})(inverseJob.id);
  await Promise.race([atTransport,inFlight.then(()=>{throw Error('fixture did not reach bounded simulated dispatch');})]);
  const inverseErase=(async()=>{
    const conn=await platformDb.connect();
    try {
      await conn.query('BEGIN');
      const lock=conn.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE',[inverse.identity.email]);
      notifyErase();
      await lock;
      assert.equal(await eraseNativeRegistryInPlatformTransaction(conn,inverse.identity),1);
      await conn.query('DELETE FROM crewcheck_platform_profiles WHERE email=$1',[inverse.identity.email]);
      await conn.query('COMMIT');
    } catch(error) {await conn.query('ROLLBACK');throw error;}
    finally {conn.release();}
  })();
  try {
    await Promise.race([atEraseLock,inverseErase.then(()=>{throw Error('fixture did not reach generation lock');})]);
    assert.equal(await Promise.race([inverseErase.then(()=>false),new Promise(resolve=>setTimeout(()=>resolve(true),40))]),true);
  } finally {releaseInverse();}
  assert.equal((await inFlight).state,'accepted_unconfirmed');
  await inverseErase;
  await assert.rejects(queue.enqueue(inverse,timing),{code:'NATIVE_SESSION_REVOKED'});
  console.log('PASS borrowed canonical account transaction: malformed/foreign claim, rollback, five late operations, inverse dispatch lock, same-email successor and peer isolation; simulated provider only');

  // Real SQL CAS for an exact provider-invalidated token. No real request.
  const dead = await register('unregistered-token');
  const deadJob = await queue.enqueue(dead,timing);
  let policyRequests=0;
  const deadSend=createNativePushSender({enabled:true,withAuthorizedDelivery:queue.authorityFor(dead),
    clock:()=>NOW,getAccessToken:async()=> 'synthetic.oauth-token',request:async()=>{
      policyRequests++;
      return {status:404,json:async()=>({error:{code:404,details:[{'@type':'type.googleapis.com/google.firebase.fcm.v1.FcmError',errorCode:'UNREGISTERED'}]}})};
    }});
  assert.equal((await deadSend(deadJob.id)).tokenInvalid,true);
  const retired=await readNativeInstallation(registryDb,dead.identity,dead.installationId);
  assert.equal(retired.active,false);assert.equal(retired.revision,2);assert.equal(retired.consentRevision,1);
  assert.equal((await queue.enqueue({...dead,eventKey:'fixture-no-dead-token'},timing)).state,'blocked');
  assert.equal(policyRequests,1);

  const retry=await register('before-send-retry');
  let retryNow=NOW;
  const retryQueue=createNativeDeliveryQueue({...settings,clock:()=>retryNow});
  const retryTiming={scheduledAt:NOW,expiresAt:NOW+120_000};
  const retryJob=await retryQueue.enqueue(retry,retryTiming);
  let authAttempts=0,transportAttempts=0;
  const retrySend=createNativePushSender({enabled:true,withAuthorizedDelivery:retryQueue.authorityFor(retry),
    clock:()=>retryNow,getAccessToken:async()=>{authAttempts++;throw Error('fixture OAuth unavailable before request');},
    request:async()=>{transportAttempts++;return forbidden();}});
  assert.equal((await retrySend(retryJob.id)).state,'credentials_unavailable');
  assert.equal((await retrySend(retryJob.id)).state,'blocked');
  retryNow=NOW+30_000;assert.equal((await retrySend(retryJob.id)).state,'credentials_unavailable');
  retryNow=NOW+60_000;assert.equal((await retrySend(retryJob.id)).state,'credentials_unavailable');
  assert.equal((await retryQueue.enqueue(retry,retryTiming)).state,'rejected');
  assert.equal(authAttempts,3);assert.equal(transportAttempts,0);

  // Exercise the real canonical source validator + SQL queue + sender. Only
  // the source storage and provider transport are supplied by the fixture.
  const gateFlight = {
    flight: 'QA9001', origin: 'GRU', destination: 'REC', departureDate: '2023-11-14',
    scheduledDepartureUtc: new Date(NOW + 600_000).toISOString(),
  };
  function gateObservation(flight, gate, offset, reference = NOW) {
    return { ok: true, provider: 'custom', ...flight, gate, sourceReceivedAt: reference + offset + 1_000,
      departureGateUpdate: { schema: 'crewcheck.departure-gate-update.v1', ...flight, gate,
        updatedAt: new Date(reference + offset).toISOString() } };
  }
  async function registerGate(name, flight = gateFlight, reference = NOW) {
    const binding = await register(name);
    const source = {
      ownerId: binding.identity.ownerId, rosterRevision: 'fixture_gate_roster_v1', identity: flight,
      previousObservation: gateObservation(flight, '24', -60_000, reference),
      observation: gateObservation(flight, '25', -30_000, reference),
    };
    const event = nativeGateEvent(source, source.ownerId, reference);
    assert.ok(event);
    const where = { ...binding, ...event };
    const stateKey = 'fixture:' + event.gateSourceKey;
    const updateSource = value => pool.query(
      'INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW(3)) ON DUPLICATE KEY UPDATE payload=VALUES(payload)',
      [stateKey, JSON.stringify(value)],
    );
    const readAvailable = { status: 'available', source };
    await updateSource(readAvailable);
    return { where, source, stateKey, readAvailable, updateSource };
  }
  async function lockGateSource(readSourceState, scope) {
    return readSourceState('fixture:' + scope.gateSourceKey);
  }
  let gateTokenOpens = 0;
  const gateSettings = { ...settings, lockGateSource, protection: {
    open(sealed, context) {
      gateTokenOpens++;
      return protection.open(sealed, context);
    },
  } };
  const gateQueue = createNativeDeliveryQueue(gateSettings);

  const confirmedGate = await registerGate('gate-confirmed');
  const { where: gateScope } = confirmedGate;
  await assert.rejects(gateQueue.enqueue({ ...gateScope, gateSourceKey: undefined }, timing),
    { code: 'NATIVE_INVALID_GATE_SOURCE' });
  assert.equal((await queue.enqueue(gateScope, timing)).state, 'blocked', 'without a locked reader, no gate job is admitted');
  assert.equal((await gateQueue.enqueue({ ...gateScope, eventKey: 'gate_' + 'a'.repeat(64) }, timing)).state, 'blocked');
  const gateJobs = await Promise.all([gateQueue.enqueue(gateScope, timing), gateQueue.enqueue(gateScope, timing)]);
  assert.equal(gateJobs[0].id, gateJobs[1].id);
  assert.ok(gateJobs.every(job => job.state === 'queued'));
  const beforeConfirmed = requests;
  const sendGate = sender(gateQueue, gateScope, message => {
    assert.deepEqual(message.data, {
      kind: 'crewcheck-update-v1', eventId: gateJobs[0].id, expiresAt: String(timing.expiresAt),
    });
    assert.equal('notification' in message, false);
  });
  const gateResults = await Promise.all([sendGate(gateJobs[0].id), sendGate(gateJobs[0].id)]);
  assert.equal(gateResults.filter(result => result.state === 'accepted_unconfirmed').length, 1);
  assert.ok(gateResults.every(result => result.received === null));
  assert.equal(requests - beforeConfirmed, 1, 'the confirmed change has one simulated attempt across workers');

  const removedGate = await registerGate('gate-removed');
  const removedJob = await gateQueue.enqueue(removedGate.where, timing);
  const explicitRemoval = { status: 'removed', ownerId: removedGate.source.ownerId, gateSourceKey: removedGate.where.gateSourceKey };
  const removalBetweenCommits = createNativeDeliveryQueue({ ...gateSettings,
    db: commitBoundary(1, async connection => {
      await connection.commit();
      await removedGate.updateSource(explicitRemoval);
    }),
  });
  let unauthorizedEntry = 0;
  const mustNotEnter = () => { unauthorizedEntry++; throw Error('Gate invalidated before transport'); };
  await removalBetweenCommits.authorityFor(removedGate.where)(removedJob.id, mustNotEnter);
  await removedGate.updateSource(removedGate.readAvailable);
  assert.equal((await gateQueue.enqueue(removedGate.where, timing)).state,'cancelled');
  await gateQueue.authorityFor(removedGate.where)(removedJob.id,mustNotEnter);

  const temporaryGate = await registerGate('gate-temporary');
  const temporaryJob = await gateQueue.enqueue(temporaryGate.where, timing);
  const lostConfirmation = { status: 'available', source: { ...temporaryGate.source, observation: null } };
  const transientBetweenCommits = createNativeDeliveryQueue({ ...gateSettings,
    db: commitBoundary(1, async connection => {
      await connection.commit();
      await temporaryGate.updateSource(lostConfirmation);
    }),
  });
  await transientBetweenCommits.authorityFor(temporaryGate.where)(temporaryJob.id, mustNotEnter);
  const held = await gateQueue.enqueue(temporaryGate.where, timing);
  assert.equal(held.state,'queued');
  assert.equal(held.id,temporaryJob.id);
  await gateQueue.authorityFor(temporaryGate.where)(temporaryJob.id, mustNotEnter);
  await temporaryGate.updateSource({ status: 'available', source: { ...temporaryGate.source,
    observation: { ...temporaryGate.source.observation, operationalConflicts: {} } } });
  await gateQueue.authorityFor(temporaryGate.where)(temporaryJob.id, mustNotEnter);
  assert.equal((await gateQueue.enqueue(temporaryGate.where, timing)).state,'queued','malformed source is unavailable');
  await temporaryGate.updateSource(temporaryGate.readAvailable);
  assert.equal((await sender(gateQueue, temporaryGate.where)(temporaryJob.id)).state,'accepted_unconfirmed');

  const supersededGate = await registerGate('gate-newer');
  const oldGateJob = await gateQueue.enqueue(supersededGate.where,timing);
  const newer = { ...supersededGate.source, previousObservation: supersededGate.source.observation,
    observation: gateObservation(gateFlight, '26', -10_000) };
  await supersededGate.updateSource({ status: 'available', source: newer });
  await gateQueue.authorityFor(supersededGate.where)(oldGateJob.id,mustNotEnter);
  assert.equal((await gateQueue.enqueue(supersededGate.where,timing)).state,'cancelled');
  const newScope = { ...supersededGate.where, ...nativeGateEvent(newer, newer.ownerId, NOW) };
  assert.equal(newScope.gateSourceKey, supersededGate.where.gateSourceKey);
  assert.notEqual(newScope.eventKey, supersededGate.where.eventKey);
  const newGateJob = await gateQueue.enqueue(newScope,timing);
  assert.notEqual(newGateJob.id,oldGateJob.id);
  assert.equal((await sender(gateQueue,newScope)(newGateJob.id)).state,'accepted_unconfirmed');

  for (const [name, replace, expected] of [
    ['revision', source => ({ ...source, rosterRevision: 'fixture_gate_roster_v2' }), 'cancelled'],
    ['other-occurrence', source => {
      const flight = { ...gateFlight, scheduledDepartureUtc: new Date(NOW + 720_000).toISOString() };
      return { ...source, identity: flight, observation: gateObservation(flight, '25', -30_000),
        previousObservation: gateObservation(flight, '24', -60_000) };
    }, 'queued'],
    ['older', source => ({ ...source, observation: gateObservation(gateFlight, '26', -40_000) }), 'queued'],
  ]) {
    const { where, source, updateSource } = await registerGate('gate-' + name);
    const job = await gateQueue.enqueue(where,timing);
    await updateSource({ status: 'available', source: replace(source) });
    await gateQueue.authorityFor(where)(job.id,mustNotEnter);
    assert.equal((await gateQueue.enqueue(where,timing)).state,expected,name);
  }

  const editedGate = await registerGate('gate-rotation');
  const editedGateJob = await gateQueue.enqueue(editedGate.where,timing);
  const rotatedBetweenCommits = createNativeDeliveryQueue({ ...gateSettings,
    db: commitBoundary(1, async connection => { await connection.commit(); await edit(editedGate.where,'rotate'); }),
  });
  await rotatedBetweenCommits.authorityFor(editedGate.where)(editedGateJob.id,mustNotEnter);
  assert.equal((await gateQueue.enqueue(editedGate.where,timing)).state,'cancelled');

  const failedGate = await registerGate('gate-sql-error');
  const failedGateJob = await gateQueue.enqueue(failedGate.where,timing);
  let lockedSourceReads = 0;
  const failingGateQueue = createNativeDeliveryQueue({ ...gateSettings,
    async lockGateSource(readSourceState, sourceScope) {
      const source = await lockGateSource(readSourceState, sourceScope);
      if (++lockedSourceReads === 2) throw Error('synthetic SQL error after durable claim');
      return source;
    },
  });
  await assert.rejects(failingGateQueue.authorityFor(failedGate.where)(failedGateJob.id,mustNotEnter), /synthetic SQL error/);
  assert.equal((await gateQueue.enqueue(failedGate.where,timing)).state,'dispatching');
  await gateQueue.authorityFor(failedGate.where)(failedGateJob.id,mustNotEnter);

  const lockedGate = await registerGate('gate-write-lock');
  const lockedGateJob = await gateQueue.enqueue(lockedGate.where,timing);
  let sourceWasLocked = false;
  const lockingSender = sender(gateQueue,lockedGate.where,async () => {
    const writer = await pool.getConnection();
    try {
      await writer.beginTransaction();
      await assert.rejects(writer.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE NOWAIT',
        [lockedGate.stateKey]), {code:'ER_LOCK_NOWAIT'});
      sourceWasLocked = true;
    } finally {
      await writer.rollback();
      writer.release();
    }
  });
  assert.equal((await lockingSender(lockedGateJob.id)).state,'accepted_unconfirmed');
  assert.equal(sourceWasLocked,true,'source row stays write-locked through the bounded simulated transport');

  const midnight = Date.parse('2023-11-15T03:00:00Z');
  let nearMidnight = midnight - 10_000;
  const midnightFlight = { ...gateFlight, scheduledDepartureUtc: new Date(midnight - 5_000).toISOString() };
  const midnightGate = await registerGate('gate-midnight',midnightFlight,nearMidnight);
  const midnightQueue = createNativeDeliveryQueue({ ...gateSettings, clock: () => nearMidnight });
  const midnightTiming = { scheduledAt: nearMidnight, expiresAt: midnight };
  assert.equal((await midnightQueue.enqueue(midnightGate.where,{ ...midnightTiming, expiresAt: midnight + 1 })).state,'blocked');
  const midnightJob = await midnightQueue.enqueue(midnightGate.where,midnightTiming);
  assert.equal(midnightJob.state,'queued');
  nearMidnight = midnight;
  await midnightQueue.authorityFor(midnightGate.where)(midnightJob.id,mustNotEnter);
  assert.equal((await midnightQueue.enqueue(midnightGate.where,midnightTiming)).state,'expired');
  assert.equal(unauthorizedEntry,0,'no removed, unconfirmed, superseded or rotated job opened the dispatch callback');
  assert.equal(gateTokenOpens,4,'only the four confirmed gate jobs opened a synthetic token');
  assert.equal(requests - beforeConfirmed,4,'only the four confirmed gate jobs reached the simulated transport');
  console.log('PASS canonical gate proof: dedupe, removal and recovery between commits, occurrence and revision, rotation, SQL failure and concurrent source lock');

  const [stored] = await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key LIKE ?',['crewcheck-native-push:outbox:%']);
  assert(stored.length>0);
  assert(stored.every(row=>!row.payload.includes('SYNTHETIC_DELIVERY_TOKEN')&&!row.payload.includes('@example.test')));
  console.log('PASS actual disposable MySQL delivery queue: durable claim, duplicate admission, rotation/revoke fence, token binding, lost commits, worker recreation and scoped cleanup; simulated transport only');
} finally { await pool.end(); }
