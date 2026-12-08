import test from 'node:test';
import assert from 'node:assert/strict';
import { availabilityAt, canDecideCase, canMessage, canOpenCase, chatNotice, chatRolloutGate, hasOwnerChatEntitlement,
  selectCaseEvidence, visiblePresence } from '../server/crew-chat/policy.mjs';

const now = 10000;
const session = { accountId:'a', authenticated:true, chatEligible:true, surface:'crewcheck' };
const sender = { id:'a', premium:true, sanctions:[] };
const recipient = { id:'b', chatEligible:true, sanctions:[], available:true, acceptNewRequests:true,
  urgentOptIn:true, trustedUrgentSenders:['a'] };
const pair = { current:true, type:'peer', blocked:false, accepted:true, members:['a','b'] };
const msg = { session, sender, recipient, pair, kind:'message', now };
const delivery = { surface:'crewcheck', systemPermits:true, preferenceLoaded:true, conversationMuted:false };
const thread = { id:'t', type:'thread', current:true, members:['a','b'] };
const sanction = { id:'case', type:'platform-sanction', current:true, subjectId:'a', appealable:true, evidenceThreadIds:['t'] };
const evidence = { session, kind:'report', record:thread, thread, selected:['m'],
  proof:{ serverVerified:true, accountId:'a', caseId:'t', threadId:'t', ids:['m'] },
  messages:[{ id:'m', threadId:'t', authorId:'b', sentAt:1000, text:'fixture', location:'never copied' }] };
const owner = { id:'b', chatEligible:true, activity:'training-scheduled',
  city:{ source:'verified-city-directory', label:'Brasília' }, coordinates:[1,2], hotel:'private' };
const presence = { session, owner, relation:pair };

test('accepted private conversations are shared across linked surfaces', () => {
  assert.equal(canMessage(msg).ok,true);
  assert.equal(canMessage({...msg,session:{...session,surface:'crewcierge',activeVerifiedLink:true}}).ok,true);
  for (const s of [{...session,authenticated:false},{...session,accountId:'other'},{...session,surface:'crewcierge'},
    {...session,surface:'crewcierge',activeVerifiedLink:false}]) assert.equal(canMessage({...msg, session:s}).ok,false);
});
test('strict membership, block in either direction, and missing current records', () => {
  for (const p of [{...pair,members:['a','other']},{...pair,members:['a','b','other']},
    {...pair,current:false},{...pair,blocked:true},{...pair,blocked:undefined}])
    assert.equal(canMessage({...msg,pair:p}).ok,false);
});
test('removed contact requires new acceptance; unavailable rejects new requests', () => {
  const p = {...pair,accepted:false};
  assert.equal(canMessage({...msg,pair:p}).ok,false);
  assert.equal(canMessage({...msg,pair:p,kind:'request'}).ok,true);
  assert.equal(canMessage({...msg,pair:p,kind:'request',recipient:{...recipient,available:false}}).ok,false);
  assert.equal(canMessage({...msg,pair:p,kind:'request',recipient:{...recipient,acceptNewRequests:false}}).ok,false);
});
test('direct owner conversation verifies effective Premium in both directions', () => {
  const p = {...pair,type:'owner',ownerId:'b',accepted:false};
  assert.equal(canMessage({...msg,pair:p}).ok,true);
  assert.equal(canMessage({...msg,pair:p,sender:{...sender,premium:false}}).ok,false);
  assert.equal(canMessage({...msg,pair:{...p,ownerId:'third'}}).ok,false);
  assert.equal(canMessage({...msg,pair:p,session:{...session,accountId:'b'},
    sender:{id:'b',sanctions:[]},recipient:{id:'a',chatEligible:true,premium:true,sanctions:[]}}).ok,true);
});
test('Unlimited alone enables the fixed owner conversation, not Free or client-like truthy strings', () => {
  const ownerPair={...pair,type:'owner',ownerId:'b',accepted:false};
  const unlimited={...sender,premium:false,unlimited:true};
  assert.equal(hasOwnerChatEntitlement(unlimited),true);
  assert.equal(hasOwnerChatEntitlement({premium:false,unlimited:false}),false);
  assert.equal(hasOwnerChatEntitlement({premium:'true',unlimited:'true'}),false);
  assert.equal(canMessage({...msg,pair:ownerPair,sender:unlimited}).ok,true);
  assert.equal(canMessage({...msg,pair:{...ownerPair,blocked:true},sender:unlimited}).ok,false);
  assert.equal(canMessage({...msg,pair:ownerPair,session:{...session,accountId:'b'},
    sender:{id:'b',sanctions:[]},recipient:{...unlimited,chatEligible:true}}).ok,true);
});
test('platform sanctions are independent of personal blocks and respect expiration', () => {
  for (const end of [null, now+1, undefined]) assert.equal(canMessage({...msg,
    recipient:{...recipient,sanctions:[{active:true,scope:'chat',endsAt:end}]}}).ok,false);
  assert.equal(canMessage({...msg,recipient:{...recipient,sanctions:[{active:true,scope:'chat',endsAt:now}]}}).ok,true);
  assert.equal(canMessage({...msg,recipient:{...recipient,sanctions:undefined}}).ok,false);
});
test('chat alerts on by default, no delivery unless OS and cloud settings permit', () => {
  assert.deepEqual(chatNotice({...msg,delivery}),{send:true,title:'Nova mensagem no CrewCheck'});
  for (const d of [{...delivery,systemPermits:false},{...delivery,chatEnabled:false},{...delivery,preferenceLoaded:false},
    {...delivery,conversationMuted:true},{...delivery,surface:'crewcierge'}])
    assert.equal(chatNotice({...msg,delivery:d}).send,false);
  assert.equal(chatNotice({...msg,delivery:{...delivery,surface:'crewcierge',telegramOptIn:true,activeVerifiedLink:true}}).send,true);
  assert.equal(chatNotice({...msg,recipient:{...recipient,available:false},delivery}).send,false);
});
test('opted-in urgent bypasses only conversation mute, not block, DND, or missing reservation', () => {
  const urgent = {...msg,urgent:true,delivery:{...delivery,conversationMuted:true,uniqueUrgentReservation:true}};
  assert.deepEqual(chatNotice(urgent),{send:true,title:'Pedido de ajuda urgente'});
  for (const d of [{systemPermits:false},{chatEnabled:false},{uniqueUrgentReservation:false}])
    assert.equal(chatNotice({...urgent,delivery:{...urgent.delivery,...d}}).send,false);
  for (const settings of [{urgentOptIn:false},{trustedUrgentSenders:[]},{available:false}])
    assert.equal(chatNotice({...urgent,recipient:{...recipient,...settings}}).send,false);
  assert.equal(chatNotice({...urgent,pair:{...pair,blocked:true}}).send,false);
  assert.equal(chatNotice({...urgent,sender:{...sender,sanctions:[{active:true,scope:'urgent',endsAt:null}]}}).send,false);
});
test('separate audiences, private by default, removal or blocking overrides matching audience', () => {
  assert.deepEqual(visiblePresence(presence),{});
  const sharing={city:{audience:'selected',viewerIds:['a']},activity:{audience:'all-chat-members'}};
  const view={...presence,owner:{...owner,sharing}};
  assert.deepEqual(visiblePresence(view),{city:'Brasília',activity:'training-scheduled'});
  assert.deepEqual(visiblePresence({...view,relation:{...pair,accepted:false}}),{activity:'training-scheduled'});
  assert.deepEqual(visiblePresence({...view,relation:{...pair,blocked:true}}),{});
  assert.deepEqual(visiblePresence({...view,session:{...session,chatEligible:false}}),{});
  assert.deepEqual(visiblePresence({...view,session:{...session,surface:'crewcierge',activeVerifiedLink:false}}),{});
  assert.deepEqual(visiblePresence({...view,owner:{...view.owner,city:{source:'gps',label:'private address'}}}),{activity:'training-scheduled'});
});
test('manual override, allowlisted routine sources, and exact end of window', () => {
  const d={now, settings:{enabled:true,roster:true,sleep:true,training:true,availableOutsideWindows:true},
    windows:[{source:'roster',evidence:'confirmed-roster',start:1,end:now+1}]};
  assert.deepEqual(availabilityAt(d),{available:false,source:'roster'});
  assert.deepEqual(availabilityAt({...d,manual:{active:true,available:true,until:now+1}}),{available:true,source:'manual'});
  assert.deepEqual(availabilityAt({...d,now:now+1}),{available:true,source:'preference'});
  assert.equal(availabilityAt({...d,windows:[{...d.windows[0],source:'training',evidence:'gps'}]}).available,true);
  assert.equal(availabilityAt({...d,settings:{...d.settings,enabled:false}}).available,true);
  assert.equal(availabilityAt({now}).available,false);
});
test('report without evidence allowed, only exact confirmed selection may leave thread', () => {
  assert.deepEqual(selectCaseEvidence({...evidence,selected:[]}),{ok:true,messages:[]});
  assert.deepEqual(selectCaseEvidence(evidence),{ok:true,messages:[{id:'m',authorId:'b',sentAt:1000,text:'fixture'}]});
  for (const f of [{selected:['m','m']},{proof:{...evidence.proof,ids:['other']}},
    {proof:{...evidence.proof,accountId:'other'}},{proof:undefined},{messages:[...evidence.messages,{id:'extra'}]},
    {messages:[{...evidence.messages[0],threadId:'other'}]},{messages:[{...evidence.messages[0],authorId:'other'}]},
    {thread:{...thread,members:['b','other']}},{record:{...thread,id:'other'}}])
    assert.equal(selectCaseEvidence({...evidence,...f}).ok,false);
});
test('appeal remains accessible with chat suspended and only applies to own platform sanction', () => {
  assert.equal(canOpenCase({session:{...session,chatEligible:false},kind:'appeal',record:sanction}).ok,true);
  for (const r of [{...sanction,type:'personal-block'},{...sanction,subjectId:'another'},{...sanction,appealable:false}])
    assert.equal(canOpenCase({session,kind:'appeal',record:r}).ok,false);
  assert.equal(selectCaseEvidence({...evidence,kind:'appeal',record:sanction,
    proof:{...evidence.proof,caseId:sanction.id}}).ok,true);
  assert.equal(selectCaseEvidence({...evidence,kind:'appeal',record:{...sanction,evidenceThreadIds:[]},
    proof:{...evidence.proof,caseId:sanction.id}}).ok,false);
});
test('appeals need an assigned different moderator, no action on complaint receipt', () => {
  const moderator={accountId:'mod',authenticated:true,canModerateChat:true};
  const record={state:'open',assigneeId:'mod',subjectId:'a',reporterId:'b',originalReviewerId:'other',type:'appeal'};
  assert.equal(canDecideCase({moderator,record}),true);
  for (const r of [{...record,originalReviewerId:'mod'},{...record,assigneeId:'other'},
    {...record,subjectId:'mod'},{...record,state:'closed'},{...record,type:'unknown'}])
    assert.equal(canDecideCase({moderator,record:r}),false);
});
test('rollout is off until independently evidenced; no partial or truthy string enables it', () => {
  const initial=chatRolloutGate();
  assert.equal(initial.ready,false);
  const all=Object.fromEntries(initial.missing.map(k=>[k,true]));
  assert.equal(chatRolloutGate(all).ready,true);
  for (const key of initial.missing)
    assert.equal(chatRolloutGate({...all,[key]:'true'}).ready,false,key);
});
