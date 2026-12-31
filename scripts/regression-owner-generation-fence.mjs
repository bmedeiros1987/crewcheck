import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnerGenerationFence } from '../server/owner-generation-fence.mjs';

const email='test@example.invalid', key='snapshot:'+email;
const claims=(sub='A')=>({iss:'crewcheck',aud:'crewcheck-web',email,sub,exp:Math.floor(Date.now()/1000)+100});
const record=(generation='A', data={})=>({email,ownerGeneration:generation,...data});
function fixture() {
  let profile={email,public_id:'A'}, rows=new Map(), pause=null, fault=null, event=[];
  const query=async(sql,args)=> {
    if (sql.includes('profiles')) return [[profile].filter(Boolean)];
    const k=args[0];
    if (sql.startsWith('SELECT')) {
      const value=rows.get(k);
      if (pause && sql.includes('LIMIT 1')) { const fn=pause; pause=null; await fn(); }
      return [value===undefined?[]:[{payload:JSON.stringify(value)}]];
    }
    if (sql.startsWith('INSERT')) rows.set(k,JSON.parse(args[1]));
    else if(sql.startsWith('UPDATE')) rows.set(args[1],JSON.parse(k));
    else if(sql.startsWith('DELETE')) rows.delete(k);
    else throw Error(sql);
    return [{affectedRows:1}];
  };
  const connection={query,beginTransaction:async()=>{event.push('begin'); if(fault==='begin') throw Error('begin');},commit:async()=>{event.push('commit');if(fault==='commit')throw Error('commit');},rollback:async()=>{event.push('rollback');if(fault==='rollback')throw Error('rollback');},release:()=>event.push('release'),destroy:()=>event.push('destroy')};
  const fence=createOwnerGenerationFence({db:async()=>({query,getConnection:async()=>connection}),token:req=>req,verify:req=>req});
  return {rows,event,fence,recreate:()=>{profile={email,public_id:'B'};},erase:()=>{profile=null;},pause:fn=>pause=fn,fault:x=>fault=x};
}
test('JWT must identify main account, freezes admitted claims; recreated B rejects old A',async()=>{
  const f=fixture();
  assert.throws(()=>f.fence.fromRequest({...claims(),role:'visitor'}),/AUTH_REQUIRED/);
  assert.throws(()=>f.fence.fromRequest({...claims(),mustChangePassword:true}),/AUTH_REQUIRED/);
  const c=claims(), old=f.fence.fromRequest(c);
  c.sub='B'; f.erase();
  await assert.rejects(old.withOwnerLock(()=>assert.fail()),/STALE_OWNER_GENERATION/);
  f.recreate();
  await assert.rejects(old.withOwnerLock(()=>assert.fail()),/STALE_OWNER_GENERATION/);
  await f.fence.fromRequest(claims('B')).withOwnerLock(async tx=>assert.equal(tx.generation,'B'));
});
test('B must not inherit or reassign untagged or A snapshots',async()=>{
  const f=fixture();f.recreate();
  for(const value of [{email,roster:'private'},record('A'),{...record('B'),email:'other@example.invalid'},[]]){
    f.rows.set(key,value);
    await f.fence.fromRequest(claims('B')).withOwnerLock(async tx=>{
      assert.notEqual((await tx.read(key)).status,'current');
      await assert.rejects(tx.replace(key,record('B')),/OWNER_STATE_CONFLICT/);
      await assert.rejects(tx.create(key,record('B')),/OWNER_STATE_CONFLICT/);
      await assert.rejects(tx.remove(key),/OWNER_STATE_CONFLICT/);
    });
    assert.deepEqual(f.rows.get(key),value);
  }
  f.rows.delete(key);
  await f.fence.fromRequest(claims('B')).withOwnerLock(async tx=>{
    await assert.rejects(tx.create(key,record('A')),/OWNER_STATE_MISMATCH/);
    assert.equal((await tx.create(key,{email})).ownerGeneration,'B');
    await assert.rejects(tx.read('snapshot:other@example.invalid'),/OWNER_STATE_KEY_MISMATCH/);
    await assert.rejects(tx.read('release:protected'),/OWNER_STATE_KEY_MISMATCH/);
  });
});
test('pending callback admitted before erase then reacquires lock: rejected; callback after recreate stale pending rejected',async()=>{
  const f=fixture(), code='cc_old123', pending='pending:'+code;
  f.rows.set(pending,record('A',{code})); f.pause(async()=>f.recreate());
  await assert.rejects(f.fence.withBoundOwnerState(pending,()=>assert.fail()),/STALE_OWNER_GENERATION/);
  await assert.rejects(f.fence.withBoundOwnerState(pending,()=>assert.fail()),/STALE_OWNER_GENERATION/);
  f.rows.set(pending,{email,code});
  await assert.rejects(f.fence.withBoundOwnerState(pending,()=>assert.fail()),/OWNER_BINDING_UNPROVEN/);
});
test('revoked or rebound link alias cannot authorize old callback; valid link requires canonical owner proof',async()=>{
  const f=fixture(), code='cc_link123', canonical='link-email:'+email, chat='link-chat:42';
  const value=record('A',{code,chatId:'42'});
  f.rows.set(canonical,value);f.rows.set(chat,value);
  await f.fence.withBoundOwnerState(chat,async(tx,b)=>assert.equal(b.code,code));
  f.pause(async()=>f.rows.set(chat,record('A',{code:'cc_new123',chatId:'42'})));
  await assert.rejects(f.fence.withBoundOwnerState(chat,()=>assert.fail()),/OWNER_BINDING_REVOKED/);
  f.rows.set(chat,value);f.rows.delete(canonical);
  await assert.rejects(f.fence.withBoundOwnerState(chat,()=>assert.fail()),/OWNER_BINDING_REVOKED/);
});
test('one-use pending deletion and invalidated transaction object',async()=>{
  const f=fixture(), code='cc_one123', pending='pending:'+code;
  f.rows.set(pending,record('A',{code}));let escaped;
  await f.fence.withBoundOwnerState(pending,async tx=>{escaped=tx;await tx.remove(pending);});
  await assert.rejects(escaped.read(pending),/OWNER_LOCK_CLOSED/);
  await assert.rejects(f.fence.withBoundOwnerState(pending,()=>assert.fail()),/OWNER_BINDING_UNPROVEN/);
});
test('connection poison is destroyed and not returned to pool',async()=>{
  for(const stage of ['begin','commit','rollback']){
    const f=fixture();f.fault(stage);
    await assert.rejects(f.fence.fromRequest(claims()).withOwnerLock(async()=>{if(stage==='rollback')throw Error('callback');}));
    assert.ok(f.event.includes('destroy'));assert.ok(!f.event.includes('release'));
  }
});

import {createTelegramOwnerBinding} from '../server/telegram-owner-binding.mjs';
test('prepared link lifecycle: no legacy adoption, consume once, revoke before callback, A cannot revoke B',async()=>{
  const f=fixture(), codeA='cc_aaaaaaaaaaaaaaaa', codeB='cc_bbbbbbbbbbbbbbbb';
  let code=codeA, time=1000;
  const binding=createTelegramOwnerBinding(f.fence,{now:()=>time,newCode:()=>code});
  const canonical='link-email:'+email, chat='link-chat:42';
  f.rows.set(canonical,{email,chatId:'42'});
  await assert.rejects(binding.createPending(claims()),/TELEGRAM_LINK_REQUIRES_REVIEW/);
  f.rows.delete(canonical);
  await binding.createPending(claims());
  await binding.bindPending(codeA,'42');
  await assert.rejects(binding.bindPending(codeA,'42'),/OWNER_BINDING_UNPROVEN/);
  await binding.revoke(claims(),codeA);
  await assert.rejects(f.fence.withBoundOwnerState(chat,()=>assert.fail()),/OWNER_BINDING_UNPROVEN/);
  f.recreate();code=codeB;
  await binding.createPending(claims('B'));
  await binding.bindPending(codeB,'42');
  await assert.rejects(binding.revoke(claims(),codeB),/STALE_OWNER_GENERATION/);
  await assert.rejects(binding.revoke(claims('B'),codeA),/TELEGRAM_LINK_STALE/);
  assert.equal(f.rows.get(canonical).ownerGeneration,'B');
});
test('expired pending and stale reverse alias block without writes',async()=>{
  const f=fixture(), code='cc_aaaaaaaaaaaaaaaa';let time=0;
  const binding=createTelegramOwnerBinding(f.fence,{now:()=>time,newCode:()=>code});
  await binding.createPending(claims());
  time=600001;
  await assert.rejects(binding.bindPending(code,'42'),/TELEGRAM_PENDING_EXPIRED/);
  time=1000;
  f.rows.set('link-chat:42',{email,code});
  await assert.rejects(binding.bindPending(code,'42'),/TELEGRAM_LINK_REQUIRES_REVIEW/);
  assert.equal(f.rows.has('link-email:'+email),false);
});
test('new pending invalidates old code; revoked link cannot be recreated by stale pending or replay',async()=>{
  const f=fixture();let code='cc_aaaaaaaaaaaaaaaa';
  const binding=createTelegramOwnerBinding(f.fence,{now:()=>1000,newCode:()=>code});
  const old=code;await binding.createPending(claims());
  code='cc_bbbbbbbbbbbbbbbb';await binding.createPending(claims());
  await assert.rejects(binding.bindPending(old,'42'),/OWNER_BINDING_UNPROVEN/);
  await binding.bindPending(code,'42');
  await binding.revoke(claims(),code);
  f.rows.set('pending:'+old,record('A',{code:old,createdAtMs:1000}));
  await assert.rejects(binding.bindPending(old,'42'),/TELEGRAM_PENDING_REVOKED/);
});

import {notificationStateDeletionStatements} from '../server/v139/notificationStateDeletion.mjs';
test('erasure includes durable reverse aliases and pending indexes, scoped by payload email',()=>{
  const [sql,args]=notificationStateDeletionStatements(email)[1];
  for(const prefix of ['link-chat:','link-code:','pending:','pending-owner:'])assert.ok(sql.includes("state_key LIKE '"+prefix+"%'"));
  assert.match(sql,/AND JSON_UNQUOTE\(JSON_EXTRACT\(payload,'\$\.email'\)\)=\$1$/);
  assert.deepEqual(args,[email]);
  assert.doesNotMatch(sql,/release:%/);
});

import {createOwnerTelegramMessageSender} from '../server/owner-telegram-message.mjs';
test('message dispatch uses only current owner binding, matching aliases and no fallback',async()=>{
 const f=fixture(), code='cc_aaaaaaaaaaaaaaaa', value=record('A',{code,chatId:'42'}), calls=[];
 const send=createOwnerTelegramMessageSender({fence:f.fence,dispatch:async value=>{calls.push(value);return {accepted:true};}});
 f.rows.set('link-email:'+email,value);
 await assert.rejects(send(claims(),'test'),/TELEGRAM_LINK_UNCONFIRMED/);
 f.rows.set('link-chat:42',value);f.rows.set('link-code:'+code,value);
 assert.deepEqual(await send(claims(),'test'),{ok:true,accepted:true,received:null,deliveryUnknown:false});
 assert.equal(calls.length,1);assert.equal(calls[0].chatId,'42');assert.ok(calls[0].signal instanceof AbortSignal);
 f.recreate();await assert.rejects(send(claims(),'test'),/STALE_OWNER_GENERATION/);
 await assert.rejects(send(claims('B'),'test'),/TELEGRAM_LINK_UNCONFIRMED/);
 assert.equal(calls.length,1);
});
test('ambiguous dispatch or commit is unknown and is never retried',async()=>{
 const f=fixture(), code='cc_aaaaaaaaaaaaaaaa', value=record('A',{code,chatId:'42'});let calls=0;
 for(const key of ['link-email:'+email,'link-chat:42','link-code:'+code])f.rows.set(key,value);
 const send=createOwnerTelegramMessageSender({fence:f.fence,dispatch:async()=>{calls++;throw Error('timeout');}});
 assert.deepEqual(await send(claims(),'test'),{ok:false,accepted:null,received:null,deliveryUnknown:true});assert.equal(calls,1);
 f.fault('commit');
 const sendAck=createOwnerTelegramMessageSender({fence:f.fence,dispatch:async()=>{calls++;return {accepted:true};}});
 assert.deepEqual(await sendAck(claims(),'test'),{ok:false,accepted:null,received:null,deliveryUnknown:true});assert.equal(calls,2);
 assert.ok(f.event.includes('destroy'));
});
