import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommuteOwnerProof,commuteOwnerKey,generationCommuteRouteKey} from '../server/commute-owner-proof.mjs';
const email='synthetic@example.test';
function fixture(){
 let now=Date.parse('2027-01-01T12:00:00Z'),generation='A',rows=new Map(),states=new Map(),afterCommit=null,failCommit=false,seq=0;
 const link=(code='cc_fixture_123456789012',chatId='42')=>{
  const payload={email,ownerGeneration:generation,code,chatId};
  for(const key of ['link-email:'+email,'link-chat:'+chatId,'link-code:'+code])states.set(key,payload);
 };
 link();
 const db={getConnection:async()=>{let snapshot;return {
  beginTransaction:async()=>{snapshot=structuredClone({rows,states});},
  commit:async()=>{snapshot=null;const callback=afterCommit;afterCommit=null;callback?.();if(failCommit){failCommit=false;throw Error('COMMIT_UNKNOWN');}},
  rollback:async()=>{if(snapshot){rows=snapshot.rows;states=snapshot.states;}},
  release(){},destroy(){},
  query:async(sql,args)=>{
   if(sql.startsWith('SELECT public_id'))return [[{public_id:generation}]];
   if(sql.startsWith('SELECT payload'))return [states.has(args[0])?[{payload:structuredClone(states.get(args[0]))}]:[]];
   if(sql.startsWith('INSERT INTO crewcheck_telegram_state')){assert.ok(!states.has(args[0]));states.set(args[0],JSON.parse(args[1]));return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE crewcheck_telegram_state')){assert.ok(states.has(args[1]));states.set(args[1],JSON.parse(args[0]));return [{affectedRows:1}];}
   if(sql.includes('SELECT * FROM crewcheck_commute_monitors')){
    let found=[...rows.values()];if(sql.includes('WHERE id='))found=found.filter(r=>r.id===args[0]);else if(sql.includes('route_key='))found=found.filter(r=>r.email===args[0]&&r.route_key===args[1]);else found=found.filter(r=>r.email===args[0]);return [structuredClone(found)];
   }
   if(sql.startsWith('INSERT INTO crewcheck_commute_monitors')){const [email,route_key,origin,destination,travel_mode,presentation_at,margin_minutes]=args;const id=++seq;rows.set(id,{id,email,route_key,origin,destination,travel_mode,presentation_at,margin_minutes,active:1,next_check_at:new Date(now)});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE crewcheck_commute_monitors SET origin')){const [origin,destination,travel_mode,presentation_at,margin_minutes,id]=args;Object.assign(rows.get(id),{origin,destination,travel_mode,presentation_at,margin_minutes,active:1});return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE crewcheck_commute_monitors SET active=0')){rows.get(args[0]).active=0;return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE crewcheck_commute_monitors SET last_alert_at')){rows.get(args[0]).last_alert_at=new Date(now);return [{affectedRows:1}];}
   throw Error('Unexpected mock SQL: '+sql);
  }
 }}};
 const owner=(g='A')=>({email,generation:g,expiresAt:now+100000});
 const input={origin:'synthetic origin',destination:'synthetic destination',travelMode:'driving',presentationAt:new Date(now+3600000),marginMinutes:25};
 const service=createCommuteOwnerProof({db,clock:()=>now}), register=(g='A',patch={})=>service.register(owner(g),{...input,...patch},async()=>({samples:0,averageSeconds:0}));
 return {service,owner,register,input,rows:()=>rows,states:()=>states,advance:ms=>now+=ms,recreate:()=>{generation='B';link();},rebind:()=>link('cc_fixture_987654321012','43'),afterCommit:cb=>afterCommit=cb,failCommit:()=>failCommit=true};
}
async function ready(f){await f.register();return f.service.claim(f.owner(),{id:1});}
const process=async(_c,_row,check)=>{assert.ok(check());return {sampled:true,message:'synthetic alert'};};
test('generation-scoped route, previous proof never adopted, cancel exact current generation',async()=>{
 const f=fixture(),a=await f.register();assert.equal(a.routeKey,generationCommuteRouteKey('A',f.input.origin,f.input.destination,'driving'));
 const proof=f.states().get(commuteOwnerKey(1));assert.equal(proof.ownerGeneration,'A');
 await f.register();assert.equal(f.states().get(commuteOwnerKey(1)).revision,proof.revision);
 f.recreate();await assert.rejects(f.service.list(f.owner()),/STALE_OWNER_GENERATION/);
 assert.deepEqual(await f.service.list(f.owner('B')),[]);
 assert.equal(await f.service.cancel(f.owner('B'),a.routeKey),0);
 const b=await f.register('B');assert.notEqual(a.routeKey,b.routeKey);
 assert.equal((await f.service.list(f.owner('B'))).length,1);
 assert.equal(await f.service.cancel(f.owner('B'),b.routeKey),1);
});
test('old claim after recreate, cancel, update, expiry never queries route',async()=>{
 for(const phase of ['recreate','cancel','update','expire']){
  const f=fixture(),lease=await ready(f);let calls=0;
  if(phase==='recreate')f.recreate();
  if(phase==='cancel')await f.service.cancel(f.owner(),f.rows().get(1).route_key);
  if(phase==='update')await f.register('A',{marginMinutes:40});
  if(phase==='expire')f.advance(30001);
  const result=await f.service.sample(f.owner(),lease,async()=>{calls++;}).catch(e=>{assert.equal(e.code,'STALE_OWNER_GENERATION');return null;});
  assert.equal(result,null,phase);assert.equal(calls,0,phase);
 }
});
test('committed alert only exact revalidated link and lease, no replay after unknown transport',async()=>{
 for(const phase of ['valid','rebind','recreate','expire','unknown','commit','between-commit']){
  const f=fixture(),lease=await ready(f),{alert}=await f.service.sample(f.owner(),lease,process);let calls=0;
  if(phase==='rebind')f.rebind();if(phase==='recreate')f.recreate();if(phase==='expire')f.advance(5001);
  if(phase==='commit')f.failCommit();if(phase==='between-commit')f.afterCommit(()=>f.rebind());
  const send=async(chat,text,{signal})=>{calls++;assert.equal(chat,'42');assert.equal(text,'synthetic alert');assert.ok(signal instanceof AbortSignal);if(phase==='unknown')throw Error('transport unknown');return {ok:true};};
  const outcome=await f.service.dispatch(f.owner(),lease,alert,send).catch(()=>false);
  assert.equal(outcome,phase==='valid',phase);
  await f.service.dispatch(f.owner(),lease,alert,send).catch(()=>false);
  assert.equal(calls,['valid','unknown'].includes(phase)?1:0,phase);
 }
});
