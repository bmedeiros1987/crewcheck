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
  lifeReminderState: () => JSON.stringify({ schemaVersion:1, module:'life', available:true, context:scope, records }),
  updateLifeReminder(s) {
    const r=JSON.parse(s);
    calls.push(r);
    const status = fault || (r.op==='replace' ? 'accepted' : 'cancelled');
    return JSON.stringify({ schemaVersion:1, module:'life', id:r.id, revision:r.revision,
      deliveryConfirmed:false, status, ok:['accepted','cancelled'].includes(status) });
  },
};
const window = { localStorage:storage, AndroidCrewCheckNative:bridge,
  CrewCheckPremium:{ scheduleNotification(){ legacy++;return true; } } };
const api = {};
let stored = '{"remindersEnabled":true}', cleared = 0, marked, full = false;
const modules = {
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
const schedule=()=>{ calls.length=0;return api.scheduleLifeRemindersForToday(); };
const water='hydration:2026-12-22:daily';
const other='hydration:2026-12-22:evening';
const at=clock+7200000;
bridge.scheduleNotification=()=>true;
assert.equal(api.olderLifeRemindersPossible(),true,'before the first selective schedule, older jobs cannot be ruled out');
full=true;assert.equal(schedule(),0);assert.equal(calls.length,0,'no arming when the mark cannot be stored');full=false;
const readable=bridge.lifeReminderState;
bridge.lifeReminderState=()=>JSON.stringify({schemaVersion:1,module:'life',available:false});
assert.equal(api.cancelDailyLifeReminders(),true,'never scheduled: unavailable state is not a failed cancel');
assert.equal(api.clearLifeConciergeData(),true);cleared=0;
bridge.lifeReminderState=readable;
assert.equal(schedule(),3);
bridge.lifeReminderState=()=>JSON.stringify({schemaVersion:1,module:'life',available:false});
assert.equal(api.cancelDailyLifeReminders(),false,'scheduled before: unavailable state cannot confirm');
assert.equal(api.clearLifeConciergeData(),false);assert.equal(marked.pending,true,'erase keeps the pending retry');cleared=0;
bridge.lifeReminderState=readable;
assert.equal(api.cancelDailyLifeReminders(),true);assert.equal(marked.pending,false);
assert.equal(api.olderLifeRemindersPossible(),true,'same day as the first selective use: an older job may remain');
clock+=86400000;assert.equal(api.olderLifeRemindersPossible(),false,'none can remain the day after');clock-=86400000;
assert.equal(schedule(),3);
assert.deepEqual(calls.map(r=>r.id).sort(),[water,'movement:2026-12-22:daily','study:2026-12-22:daily']);
assert.ok(calls.every(r=>r.revision===1 && r.context===scope && r.op==='replace'));
assert.equal(calls.find(r=>r.id===water).at,at);
records[water]={revision:1, phase:'armed', at};
records[other]={revision:8, phase:'armed', at};
const revisions=()=>calls.filter(r=>r.id===water).map(r=>r.revision);
// Even an identical repeat asks Android again: it may have dropped the alarm. One request per tap, never a loop.
assert.equal(schedule(),3);assert.deepEqual(revisions(),[2]);
for (const phase of ['arm_pending','cancel_pending','failed','cancelled']) {
  records[water].phase=phase;
  fault='';assert.equal(schedule(),3,phase+' does not block the slot');assert.deepEqual(revisions(),[2]);
  for (const status of ['uncertain','partial','revision_conflict','failed']) {
    fault=status; assert.equal(schedule(),0); assert.deepEqual(revisions(),[2]);
  }
}
records[water].phase='armed';fault='';
clock++;assert.equal(schedule(),3);assert.deepEqual(revisions(),[2]);
assert.equal(calls.find(r=>r.id===water).at,at+1);
for (const failure of ['stale_revision','wrong_context','partial','uncertain']) {
  fault=failure;assert.equal(schedule(),0);assert.deepEqual(revisions(),[2]);
}
fault='';calls.length=0;
assert.equal(api.cancelDailyLifeReminders(),true);
assert.deepEqual(calls,[{schemaVersion:1,context:scope,id:water,revision:2,op:'cancel'}]);
fault='partial';assert.equal(api.cancelDailyLifeReminders(),false);
// Erasing Life data turns the preference off: it cancels too, and an unconfirmed cancel is not a clean erase.
assert.equal(api.clearLifeConciergeData(),false);assert.equal(cleared,1);
fault='';calls.length=0;assert.equal(api.clearLifeConciergeData(),true);
assert.deepEqual(calls.map(r=>[r.id,r.op]),[[water,'cancel']]);
fault='';clock=Date.parse('2026-12-23T00:03:00+14:00');
process.env.TZ='Pacific/Kiritimati';
if (code.includes('function isLifeQuietTime(')) {
  schedule();assert.ok(!calls.some(r=>r.id.startsWith('hydration:')), 'quiet time suppresses 02:03');
}
clock=Date.parse('2026-12-23T07:03:00+14:00'); // 09:03 local, still the previous date in UTC.
schedule();assert.ok(calls.some(r=>r.id==='hydration:2026-12-23:daily'));
bridge.updateLifeReminder=()=>JSON.stringify({ok:true,status:'accepted',deliveryConfirmed:true});
assert.equal(schedule(),0);
bridge.lifeReminderState=()=>'{invalid';
assert.equal(schedule(),0);
delete bridge.lifeReminderState;
assert.equal(schedule(),0);assert.equal(legacy,0);
delete bridge.updateLifeReminder;
assert.ok(schedule()>0 && legacy>0,'unchanged legacy path only when neither API exists');
console.log('PASS planner: local civil day, independent IDs, repeat asks Android again, changed text/time, selective cancellation, uncertain/rejected receipts, no native-to-legacy replay.');
