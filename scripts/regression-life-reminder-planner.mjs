// Synthetic clock and bridge. Android ledger, receiver and OS scheduling have separate tests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
process.env.TZ = 'America/Sao_Paulo';
const code = ts.transpileModule(fs.readFileSync('client/src/lib/lifeConcierge.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
let clock = Date.parse('2026-12-22T12:03:00-03:00');
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}
const storage = {};
const records = {}, calls = [], scope = 'fixture-A';
let legacy = 0, fault = '';
const bridge = {
  lifeReminderState: () => ({ schemaVersion:1, module:'life', available:true, context:scope, records: structuredClone(records) }),
  updateLifeReminder(s) {
    const r=JSON.parse(s);
    calls.push(r);
    const status = fault || (r.op==='replace' ? 'accepted' : 'cancelled');
    return JSON.stringify({ schemaVersion:1, module:'life', id:r.id, revision:r.revision,
      deliveryConfirmed:false, status, ok:['accepted','cancelled'].includes(status) });
  },
};
let owner = 'A', onState = () => {};
const host = async (action, payload) => {
  await null;
  if (action === 'update') return JSON.parse(bridge.updateLifeReminder(payload));
  const state = bridge.lifeReminderState(); onState(); return state;
};
const window = { localStorage:storage, AndroidCrewCheckNative:{ scheduleNotification:()=>true },
  CrewCheckPremium:{ scheduleNotification(){ legacy++;return true; } } };
let connected = true;
const api = {};
let stored = '{"remindersEnabled":true}', cleared = 0, marked, full = false;
const modules = {
  './authClient': { captureAuthSession: () => { const captured = owner; return { token: 't', owner, isCurrent: () => captured === owner }; } },
  './lifeReminderHost': { lifeReminderHost: () => connected ? host : null },
  './gymVisits': { rememberGymVisit() {} },
  './lifeAccountStorage': {
    readLifeAccountJson: (key,fallback) => key.includes('native-reminders') ? marked ?? fallback : key.includes('adaptive-preferences') && stored ? JSON.parse(stored) : fallback,
    writeLifeAccountJson: (key,value) => { if (full) return false; if (key.includes('native-reminders')) marked = value; return true; },
    removeLifeAccountValue: key => { if (key.includes('native-reminders')) marked = undefined; return true; },
    clearLifeAccountStorage: () => { cleared++; marked = undefined; return true; },
  },
};
window.dispatchEvent = () => true;
vm.runInNewContext(code,{ window, exports:api, Date:Clock, CustomEvent:class {}, require:name => modules[name] });
let confirmed=true;
const schedule=async()=>{ calls.length=0;const plan=await api.scheduleLifeRemindersForToday();confirmed=plan.confirmed;return plan.count; };
const water='hydration:2026-12-22:daily';
const other='hydration:2026-12-22:evening';
const at=clock+7200000;
assert.equal(api.olderLifeRemindersPossible(),true,'before the first selective schedule, older jobs cannot be ruled out');
full=true;assert.equal(await schedule(),0);assert.equal(calls.length,0,'no arming when the mark cannot be stored');full=false;
const readable=bridge.lifeReminderState;
bridge.lifeReminderState=()=>({schemaVersion:1,module:'life',available:false});
assert.equal(await api.cancelDailyLifeReminders(),true,'never scheduled: unavailable state is not a failed cancel');
assert.equal(api.clearLifeConciergeData(),true);cleared=0;
bridge.lifeReminderState=readable;
assert.equal(await schedule(),3);
bridge.lifeReminderState=()=>({schemaVersion:1,module:'life',available:false});
assert.equal(await api.cancelDailyLifeReminders(),false,'scheduled before: unavailable state cannot confirm');
assert.equal(api.clearLifeConciergeData(),true);assert.equal(marked.pending,true,'erase keeps the pending retry');cleared=0;
bridge.lifeReminderState=readable;
assert.equal(await api.cancelDailyLifeReminders(),true);assert.equal(marked.pending,false);
assert.equal(api.olderLifeRemindersPossible(),true,'same day as the first selective use: an older job may remain');
clock+=86400000;assert.equal(api.olderLifeRemindersPossible(),false,'none can remain the day after');clock-=86400000;
assert.equal(await schedule(),3);
assert.deepEqual(calls.map(r=>r.id).sort(),[water,'movement:2026-12-22:daily','study:2026-12-22:daily']);
assert.ok(calls.every(r=>r.revision===1 && r.context===scope && r.op==='replace'));
assert.equal(calls.find(r=>r.id===water).at,at);
records[water]={revision:1, phase:'armed', at};
records[other]={revision:8, phase:'armed', at};
const revisions=()=>calls.filter(r=>r.id===water).map(r=>r.revision);
// Even an identical repeat asks Android again: it may have dropped the alarm. One request per tap, never a loop.
assert.equal(await schedule(),3);assert.deepEqual(revisions(),[2]);
for (const phase of ['arm_pending','cancel_pending','failed','cancelled']) {
  records[water].phase=phase;
  fault='';assert.equal(await schedule(),3,phase+' does not block the slot');assert.deepEqual(revisions(),[2]);
  for (const status of ['uncertain','partial','revision_conflict','rejected','failed']) {
    fault=status; assert.equal(await schedule(),0); assert.deepEqual(revisions(),[2]); assert.equal(confirmed,status==='failed');
  }
}
records[water].phase='armed';fault='';
clock++;assert.equal(await schedule(),3);assert.deepEqual(revisions(),[2]);
assert.equal(calls.find(r=>r.id===water).at,at+1);
for (const failure of ['stale_revision','wrong_context','partial','uncertain']) {
  fault=failure;assert.equal(await schedule(),0);assert.deepEqual(revisions(),[2]);
}
fault='';calls.length=0;
assert.equal(await api.cancelDailyLifeReminders(),true);
assert.deepEqual(calls,[{schemaVersion:1,context:scope,id:water,revision:2,op:'cancel'}]);
fault='partial';assert.equal(await api.cancelDailyLifeReminders(),false);
// Off tapped right after scheduling waits for it and cancels what it armed.
fault='';calls.length=0;for (const id of Object.keys(records)) delete records[id];
const update=bridge.updateLifeReminder;
bridge.updateLifeReminder=raw=>{const r=JSON.parse(raw),reply=update(raw);records[r.id]={revision:r.revision,phase:r.op==='cancel'?'cancelled':'armed',at:r.at??at};return reply;};
const [armed,off]=await Promise.all([api.scheduleLifeRemindersForToday(),api.cancelDailyLifeReminders()]);
assert.equal(armed.count,3);assert.equal(off,true);assert.ok(Object.values(records).every(r=>r.phase==='cancelled'));
bridge.updateLifeReminder=update;
// A slot that left the plan is cancelled when rescheduling; an unconfirmed cancel is reported.
const evening=Date.parse('2026-12-22T19:30:00-03:00'),movement='movement:2026-12-22:daily';
for (const id of Object.keys(records)) delete records[id];
records[movement]={revision:4,phase:'armed',at:evening};records['study:2026-12-22:daily']={revision:2,phase:'consumed',at:clock-1};
stored='{"remindersEnabled":true,"preferredExercisePeriod":"manha"}'; // 09:00 has passed.
await schedule();assert.equal(confirmed,true);
assert.deepEqual(calls.filter(r=>r.op==='cancel').map(r=>[r.id,r.revision]),[[movement,5]]);
fault='partial';await schedule();assert.equal(confirmed,false);fault='';
full=true;assert.equal(await schedule(),0);assert.equal(confirmed,false,'an older alarm remains when nothing can be stored');full=false;
// Still planned and due within the minute: neither re-armed nor cancelled.
stored='{"remindersEnabled":true,"preferredExercisePeriod":"tarde"}';const noon=clock,due=Date.parse('2026-12-22T16:00:00-03:00');
clock=due-30_000;records[movement]={revision:5,phase:'armed',at:due};
const others=()=>calls.filter(r=>r.op==='replace').length;
let told=await schedule();assert.ok(!calls.some(r=>r.id===movement));assert.equal(told,others()+1,'one about to arrive is counted');assert.equal(confirmed,true);
records[movement].phase='cancel_pending';told=await schedule();assert.equal(told,others());assert.equal(confirmed,false,'an unsettled one is not called absent');records[movement].phase='armed';
full=true;assert.equal(await schedule(),0);assert.equal(confirmed,false,'one about to arrive when nothing can be stored');full=false;
clock=due+600_000;told=await schedule();assert.ok(!calls.some(r=>r.id===movement),'late but still planned');assert.equal(told,others());assert.equal(confirmed,false,'an overdue one may still arrive');
stored='{"remindersEnabled":true,"preferredExercisePeriod":"manha"}';await schedule();
assert.deepEqual(calls.filter(r=>r.id===movement).map(r=>r.op),['cancel'],'late and no longer planned');
if (code.includes('function isLifeQuietTime(')) {
  stored='{"remindersEnabled":true,"preferredExercisePeriod":"tarde","quietStart":"15:00","quietEnd":"07:00"}';clock=due+600_000;await schedule();
  assert.deepEqual(calls.filter(r=>r.id===movement).map(r=>r.op),['cancel'],'late inside new quiet hours');
  stored='{"remindersEnabled":true}';
}
// 19:10: a new hydration would be 21:10, so the one already set for 19:30 stays.
const waterDue=Date.parse('2026-12-22T19:30:00-03:00');clock=waterDue-1_200_000;
for (const id of Object.keys(records)) delete records[id];records[water]={revision:1,phase:'armed',at:waterDue};
await schedule();assert.deepEqual(calls.filter(r=>r.id===water).map(r=>[r.op,r.at]),[['replace',waterDue]]);
// Due now or a little late: planning again leaves it alone. Past Android's hour, a new time is planned.
for (const [offset,op] of [[-30_000,[]],[600_000,[]],[3_600_000,['replace']]]) {
  clock=noon;for (const id of Object.keys(records)) delete records[id];records[water]={revision:1,phase:'armed',at:noon-offset};
  await schedule();assert.deepEqual(calls.filter(r=>r.id===water).map(r=>r.op),op,`hydration ${offset}`);assert.equal(confirmed,offset!==600_000);
}
clock=noon;
stored='{"remindersEnabled":true}';for (const id of Object.keys(records)) delete records[id];
records[water]={revision:1,phase:'armed',at};
// The account changes while Android answers: nothing is armed, cancelled or marked for the next one.
records[water].phase='armed';calls.length=0;marked=undefined;onState=()=>{owner='B';};
assert.equal((await api.scheduleLifeRemindersForToday()).count,0);owner='A';
assert.equal(await api.cancelDailyLifeReminders(),false);
assert.equal(calls.length,0);assert.equal(marked,undefined);onState=()=>{};owner='A';
fault='';clock=Date.parse('2026-12-23T00:03:00+14:00');
process.env.TZ='Pacific/Kiritimati';
if (code.includes('function isLifeQuietTime(')) {
  await schedule();assert.ok(!calls.some(r=>r.op==='replace'&&r.id.startsWith('hydration:')), 'quiet time suppresses 02:03');
}
clock=Date.parse('2026-12-23T07:03:00+14:00'); // 09:03 local, still the previous date in UTC.
await schedule();assert.ok(calls.some(r=>r.id==='hydration:2026-12-23:daily'));
bridge.updateLifeReminder=()=>JSON.stringify({ok:true,status:'accepted',deliveryConfirmed:true});
assert.equal(await schedule(),0);
bridge.lifeReminderState=()=>{throw Error('timeout');};
assert.equal(await schedule(),0);assert.equal(confirmed,false,'earlier alarms may still be armed');
assert.equal(legacy,0);
connected=false;
assert.ok(await schedule()>0 && legacy>0,'unchanged legacy path only without the port');
console.log('PASS planner: local civil day, independent IDs, repeat asks Android again, changed text/time, selective cancellation, uncertain/rejected receipts, ordered off after schedule, account change in flight, no native-to-legacy replay.');
