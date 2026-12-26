import test from 'node:test';
import assert from 'node:assert/strict';
import {createFinancialChannelReader,financialConversationBinding} from '../../server/financial-channel-read.mjs';
const instant = '2032-12-20T12:00:00.000Z', earlier='2032-12-20T11:00:00.000Z';
const context={channel:'telegram',chatType:'private',conversationId:'123456'};
const identity={authenticated:true,role:'owner',ownerId:'synthetic@example.invalid',active:true};
const profile={linked:true,channel:'telegram',chatType:'private',chatId:context.conversationId,email:identity.ownerId,linkedAt:'2032-12-01T00:00:00.000Z',accessKeyHash:'synthetic-binding'};
const binding=financialConversationBinding({ownerId:identity.ownerId,conversationId:context.conversationId,linkedAt:profile.linkedAt,accessKeyHash:profile.accessKeyHash});
const consent={version:1,ownerId:identity.ownerId,channel:'telegram',conversationId:context.conversationId,binding,revision:1,state:'granted',scope:'financial_forecast_on_request',delivery:'private_text',allowModels:false,allowAutomatic:false,categories:['allowance'],grantedAt:earlier,expiresAt:'2032-12-21T12:00:00.000Z'};
const record={id:'a'.repeat(64),ownerId:identity.ownerId,revision:2,category:'allowance',aggregationLevel:'item',periodStart:'2032-12-19',periodEnd:'2032-12-19',sourceId:'synthetic-reviewed-source',timezone:'UTC',ruleVersion:'synthetic-v1',currency:'BRL',amountMinor:12345,status:'forecast',expectedPaymentDate:'2032-12-21',expectedPaymentTimezone:'UTC'};
const snapshot={source:'persisted_financial_ledger',ownerId:identity.ownerId,records:[record],freshness:[{id:record.id,revision:2,sourceAsOf:earlier,recordedAt:instant}]};
function fixture(extra={}){
 const state={profile:structuredClone(profile),identity:structuredClone(identity),consent:structuredClone(consent),snapshot:structuredClone(snapshot),now:instant,calls:0,consentCalls:0,...extra};
 const read=createFinancialChannelReader({resolveProfile:async()=>state.profile,authorizeOwner:async()=>state.identity,readConsent:async()=>{state.consentCalls++;if(state.consentCalls===2)await state.onFinalConsent?.();return state.consent;},readSnapshot:async()=>{state.calls++;await state.onRead?.();return state.snapshot;},isCurrent:({ownerId,binding,consentRevision})=>state.identity.active===true&&state.identity.ownerId===ownerId&&state.profile.linked===true&&financialConversationBinding({ownerId:state.profile.email,conversationId:state.profile.chatId,linkedAt:state.profile.linkedAt,accessKeyHash:state.profile.accessKeyHash})===binding&&state.consent.state==='granted'&&state.consent.revision===consentRevision,now:()=>new Date(state.now),maxSourceAgeMs:7200000});
 return {state,read:(target=context,options)=>read(target,options)};
}
test('same canonical value/revision/competence, no internal provenance or writes/sends',async()=>{
 const {read,state}=fixture(),result=await read();assert.equal(result.state,'available');assert.equal(result.sourceFreshness,'verified');
 for(const key of ['amountMinor','currency','revision','periodStart','periodEnd','expectedPaymentDate','status'])assert.equal(result.events[0][key],record[key]);
 for(const key of ['ownerId','id','sourceId','ruleVersion','accessKeyHash','binding'])assert(!Object.hasOwn(result.events[0],key));
 assert.equal(state.calls,1);assert(!JSON.stringify(result).includes(identity.ownerId));
});
for(const target of [{...context,chatType:'group'},{...context,chatType:'supergroup'},{...context,channel:'app'},{...context,conversationId:'-123'}, {...context,conversationId:'arbitrary'}])test('reject transport '+JSON.stringify(target),async()=>{const f=fixture();assert.equal((await f.read(target)).state,'unavailable');assert.equal(f.state.calls,0);});
for(const patch of [{linked:false},{chatType:'group'},{chatId:'999'},{channel:'app'},{linkedAt:null}])test('reject invalid existing binding '+JSON.stringify(patch),async()=>{const f=fixture({profile:{...profile,...patch}});assert.equal((await f.read()).state,'unavailable');assert.equal(f.state.calls,0);});
for(const patch of [{authenticated:false},{role:'visitor'},{active:false},{ownerId:'other@example.invalid'}])test('binding email is not account authority '+JSON.stringify(patch),async()=>{const f=fixture({identity:{...identity,...patch}});assert.equal((await f.read()).state,'unavailable');assert.equal(f.state.calls,0);});
for(const patch of [{state:'revoked'},{channel:'app'},{binding:'old'},{conversationId:'999'},{ownerId:'other@example.invalid'},{categories:['payroll']},{allowModels:true},{allowAutomatic:true},{scope:'all_finance'},{delivery:'group'},{expiresAt:earlier},{grantedAt:'2033-01-01T00:00:00.000Z'}])test('explicit scoped consent required '+JSON.stringify(patch),async()=>{const f=fixture({consent:{...consent,...patch}});assert.equal((await f.read()).state,'unavailable');assert.equal(f.state.calls,0);});
for(const freshness of [[],[{...snapshot.freshness[0],revision:1}],[snapshot.freshness[0],snapshot.freshness[0]],[{...snapshot.freshness[0],sourceAsOf:'2032-12-19T00:00:00.000Z'}],[{...snapshot.freshness[0],sourceAsOf:null}],[{...snapshot.freshness[0],recordedAt:'2033-01-01T00:00:00.000Z'}]])test('unproven/old freshness '+JSON.stringify(freshness),async()=>{const f=fixture({snapshot:{...snapshot,freshness}});const result=await f.read();assert.equal(result.reason,'source_freshness_unproven');assert.deepEqual(result.events,[]);});
for(const change of ['revoke','relink','switch','expire','age'])test('async '+change+' discards all financial output',async()=>{const f=fixture();f.state.onRead=()=>{if(change==='revoke')f.state.consent={...consent,state:'revoked',revision:2};if(change==='relink')f.state.profile={...profile,linkedAt:instant};if(change==='switch')f.state.identity={...identity,ownerId:'other@example.invalid'};if(change==='expire')f.state.now=consent.expiresAt;if(change==='age')f.state.now='2032-12-20T14:00:00.000Z';};const result=await f.read();assert.equal(result.state,'unavailable');assert.deepEqual(result.events,[]);});
for(const amountMinor of [0,null])test('preserve '+amountMinor,async()=>{const f=fixture({snapshot:{...snapshot,records:[{...record,amountMinor}]}});const result=await f.read();assert.equal(result.events[0].amountMinor,amountMinor);assert.equal(result.state,amountMinor===null?'incomplete':'available');});
test('other accounts and invalid latest never enter projection',async()=>{const f=fixture({snapshot:{...snapshot,records:[record,{...record,id:'b'.repeat(64),ownerId:'other@example.invalid'},{...record,revision:3,amountMinor:'invalid'}]}});const result=await f.read();assert.equal(result.state,'incomplete');assert.deepEqual(result.events,[]);assert.equal(result.sourceFreshness,'unknown');});
test('missing adapters and unconfigured policy are unavailable; no fallback calculator',async()=>{assert.equal((await createFinancialChannelReader() (context)).state,'unavailable');const f=fixture({snapshot:{...snapshot,source:'browser_roster'}});assert.equal((await f.read()).reason,'source_unavailable');});

for(const change of ['expiry','source-age','relink','revoke'])test('last async consent read '+change+' cannot leak a prior authorization',async()=>{const f=fixture();f.state.onFinalConsent=async()=>{await Promise.resolve();if(change==='expiry')f.state.now=consent.expiresAt;if(change==='source-age')f.state.now='2032-12-20T14:00:00.000Z';if(change==='relink')f.state.profile={...profile,linkedAt:instant};if(change==='revoke')f.state.consent={...consent,state:'revoked',revision:2};};const result=await f.read();assert.equal(result.state,'unavailable');assert.deepEqual(result.events,[]);});

import {financialConversationQuery,formatFinancialChannelReply} from '../../server/financial-channel-reply.mjs';

test('direct reply excludes a settled complement and preserves pending allowance and competence',async()=>{
 const paid={...record,id:'b'.repeat(64),revision:3,amountMinor:7777,status:'payment_confirmed',paymentDate:'2032-12-20',evidence:{kind:'settlement',reference:'synthetic-paid'}};
 const paidOld={...paid,revision:2,status:'forecast',paymentDate:undefined,evidence:undefined};
 const unknown={...record,id:'c'.repeat(64),amountMinor:null,periodStart:'2032-12-20',periodEnd:'2032-12-20'};
 const f=fixture({snapshot:{...snapshot,records:[record,paidOld,paid,unknown],freshness:[...snapshot.freshness,{id:unknown.id,revision:2,sourceAsOf:earlier,recordedAt:instant}]}});
 const query=financialConversationQuery('Quanto vou receber de diárias?');assert.deepEqual(query,{kind:'forecast',category:'allowance'});
 const result=await f.read(context,{category:query.category});assert.equal(result.state,'incomplete');assert.equal(result.events.length,2);
 const reply=formatFinancialChannelReply(query,result);
 assert.match(reply,/123,45/);assert.match(reply,/19\/12\/2032/);assert.match(reply,/A conferir/);assert.match(reply,/não some como zero/);
 assert.doesNotMatch(reply,/77,77|R\$\s*0,00|synthetic|https?:\/\//);assert.equal(f.state.calls,1);
});
test('historical 13th and specific supplements never fall back to a payroll forecast',async()=>{
 const syntheticPay={state:'available',category:'payroll',source:'persisted_financial_ledger',horizonDays:30,sourceFreshness:'verified',events:[{...record,category:'payroll',amountMinor:987654}]};
 for(const text of ['Quanto caiu do 13º?', 'Quanto recebi de décimo terceiro?', 'Complemento de janeiro?', 'PPR', 'Descontos do holerite?']){
   const query=financialConversationQuery(text);assert.equal(query.kind,'unsupported');
   const f=fixture();assert.match(formatFinancialChannelReply(query,syntheticPay),/não consigo confirmar depósitos realizados/);
   assert.doesNotMatch(formatFinancialChannelReply(query,syntheticPay),/9\.876,54/);assert.equal(f.state.calls,0);
 }
});
test('source expiry or absent consent and malformed projections never render money',async()=>{
 const query=financialConversationQuery('/diarias');
 for(const extra of [{snapshot:{...snapshot,freshness:[{...snapshot.freshness[0],sourceAsOf:'2032-12-19T00:00:00.000Z'}]}},{consent:{...consent,state:'revoked'}}]){
   const f=fixture(extra);const reply=formatFinancialChannelReply(query,await f.read());assert.match(reply,/Nenhum valor foi estimado/);assert.doesNotMatch(reply,/123,45/);
 }
 const f=fixture();const good=await f.read();for(const result of [{...good,sourceFreshness:'unknown'},{...good,events:[{...good.events[0],status:'payment_confirmed'}]},{...good,events:[{...good.events[0],category:'payroll'}]}])assert.doesNotMatch(formatFinancialChannelReply(query,result),/123,45/);
});
