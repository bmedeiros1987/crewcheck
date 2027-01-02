import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the real source functions without initializing the app or contacting APIs.
function sourceFunction(path, name) {
  const source = fs.readFileSync(path, 'utf8');
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let match;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) match = node.getText(file);
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.ok(match, `${name} exists in ${path}`);
  return ts.transpileModule(match, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
const runtimePath = 'client/src/lib/crewcheckPremiumRuntime.ts';
// Stable authenticated fixture for boundary/feedback contracts. The owner suite
// executes the complete runtime and actual auth-generation implementation.
const runtime = `const pendingBrowserNotificationTimers = new Map();
const captureAuthSession = () => ({ token: 'synthetic-runtime-token', owner: 'synthetic-runtime-owner', isCurrent: () => true });\n`
  + ['bridge', 'notify', 'scheduleNotification'].map(name => sourceFunction(runtimePath, name)).join('\n');
const feedback = ['scheduleReminders', 'savePreferences']
  .map(name => sourceFunction('client/src/components/v14313/LifeConciergePanel.tsx', name)).join('\n');
let cases = 0;
async function check(name, run) { await run(); cases++; console.log(`PASS ${name}`); }
function setup({ permission = 'granted', supported = true, throws = false, native, sessionCurrent = true } = {}) {
  const timers = [], notifications = [], messages = [];
  function Notification(title, options) { notifications.push({ title, ...options }); }
  Notification.permission = permission;
  const window = { setTimeout(callback, delay) { if (throws) throw new Error('timer unavailable'); timers.push({ callback, delay }); return timers.length; }, ...(native ? { CrewCheckNative: native } : {}) };
  if (supported) window.Notification = Notification;
  const context = vm.createContext({ lifeSession: {isCurrent:()=>sessionCurrent}, window, ...(supported ? { Notification } : {}), Date: { now: () => 1000 }, preferences: { remindersEnabled: true }, scheduleLifeRemindersForToday: () => ({ count: 1, confirmed: true }), toast: { warning: message => messages.push({ kind: 'warning', message }), info: message => messages.push({ kind: 'info', message }), success: message => messages.push({ kind: 'success', message }) } });
  vm.runInContext(runtime + '\n' + feedback, context);
  return { context, timers, notifications, messages, schedule: epoch => context.scheduleNotification('Reminder', 'Body', epoch) };
}
for (const epoch of [NaN, Infinity, -Infinity, 1000 + 2147483648]) {
  await check(`reject invalid/out-of-range epoch ${epoch}`, async () => { const s = setup(); assert.equal(s.schedule(epoch), false); assert.equal(s.timers.length, 0); });
}
for (const delay of [1, 2147483647]) {
  await check(`accept supported timer boundary ${delay}`, async () => { const s = setup(); assert.equal(s.schedule(1000 + delay), true); assert.equal(s.timers.length, 1); assert.equal(s.timers[0].delay, delay); });
}
for (const epoch of [900, 1000]) {
  await check(`expired timestamp ${epoch} cannot replay immediately`, async () => { const s = setup(); assert.equal(s.schedule(epoch), false); assert.equal(s.timers.length, 0); });
  await check(`expired timestamp ${epoch} never reaches native bridge`, async () => { const s = setup({ native: { scheduleNotification() { throw new Error('expired bridge call'); } } }); assert.equal(s.schedule(epoch), false); });
}
for (const options of [{ permission: 'denied' }, { permission: 'default' }, { supported: false }, { throws: true }]) {
  await check(`reject unavailable delivery/timer ${JSON.stringify(options)}`, async () => { const s = setup(options); assert.equal(s.schedule(2000), false); assert.equal(s.timers.length, 0); });
}
await check('notification created only when timer runs', async () => { const s = setup(); s.schedule(2000); assert.equal(s.notifications.length, 0); s.timers[0].callback(); assert.equal(s.notifications.length, 1); });
await check('permission revocation prevents notification at delivery', async () => { const s = setup(); s.schedule(2000); s.context.Notification.permission = 'denied'; s.timers[0].callback(); assert.equal(s.notifications.length, 0); });
for (const result of [true, false]) {
  await check(`native result ${result} remains authoritative with no browser timer`, async () => {
    let received;
    const s = setup({ permission: 'denied', native: { scheduleNotification(...args) { received = args; return result; } } });
    assert.equal(s.schedule(1234.7), result); assert.deepEqual(received, ['Reminder', 'Body', '1235']); assert.equal(s.timers.length, 0);
  });
}
await check('browser feedback explains tab lifetime without success toast', async () => { const s = setup(); await s.context.scheduleReminders(); assert.equal(s.messages[0].kind, 'info'); assert.match(s.messages[0].message, /nesta aba/); assert.match(s.messages[0].message, /não são um alarme em segundo plano/); assert.match(s.messages[0].message, /fechar ou recarregar/); });
await check('zero scheduled is not reported as unnecessary', async () => { const s = setup(); s.context.scheduleLifeRemindersForToday = () => ({ count: 0, confirmed: true }); await s.context.scheduleReminders(); assert.match(s.messages[0].message, /Nenhum lembrete foi programado/); assert.doesNotMatch(s.messages[0].message, /foi necessário/); });
await check('missing permission feedback explains browser settings', async () => { const s = setup({ permission: 'default' }); s.context.scheduleLifeRemindersForToday = () => ({ count: 0, confirmed: true }); await s.context.scheduleReminders(); assert.match(s.messages[0].message, /permitidas nas configurações do navegador/); });
await check('disabled reminder feedback', async () => { const s = setup(); s.context.preferences.remindersEnabled = false; s.context.scheduleLifeRemindersForToday = () => ({ count: 0, confirmed: true }); await s.context.scheduleReminders(); assert.match(s.messages[0].message, /Ative os lembretes/); });
await check('native feedback retained', async () => { const s = setup({ native: { scheduleNotification() { return true; } } }); await s.context.scheduleReminders(); assert.equal(s.messages[0].kind, 'success'); assert.doesNotMatch(s.messages[0].message, /nesta aba/); });

await check('stale account never schedules or reports reminder success',async () => {const s=setup({sessionCurrent:false});s.context.scheduleLifeRemindersForToday=()=>{throw Error('stale scheduler invoked')};await s.context.scheduleReminders();assert.equal(s.timers.length,0);assert.equal(s.messages.length,0);});

await check('unconfirmed scheduling never claims that none exist', async () => { const s = setup({ native: { scheduleNotification() { return true; } } }); s.context.scheduleLifeRemindersForToday = () => ({ count: 0, confirmed: false }); await s.context.scheduleReminders(); assert.equal(s.messages[0].kind, 'warning'); assert.match(s.messages[0].message, /podem chegar/); });
// Switching reminders off must cancel what was already scheduled, and never claim it when it is not confirmed.
for (const { name, before, after, cancelled, olderJobs, cancels, kind, says } of [
  { name: 'off cancels and confirms', before: true, after: false, cancelled: true, olderJobs: false, cancels: 1, kind: 'success' },
  { name: 'off with unconfirmed cancellation warns', before: true, after: false, cancelled: false, olderJobs: false, cancels: 1, kind: 'warning' },
  { name: 'off with older jobs possible says reminders may still arrive', before: true, after: false, cancelled: true, olderJobs: true, cancels: 1, kind: 'info' },
  { name: 'unconfirmed cancellation also names older jobs', before: true, after: false, cancelled: false, olderJobs: true, cancels: 1, kind: 'warning', says: /programados antes/ },
  { name: 'saving while on cancels nothing', before: true, after: true, cancelled: true, olderJobs: false, cancels: 0, kind: 'success' },
]) await check(`saving reminders: ${name}`, async () => {
  const s = setup(); let calls = 0, saves = 0;
  Object.assign(s.context, { olderLifeRemindersPossible: () => olderJobs, preferences: { remindersEnabled: after }, setPreferences() {}, setContext() {}, getLifeRoutineContext: () => ({}),
    getLifeAdaptivePreferences: () => ({ remindersEnabled: before }), saveLifeAdaptivePreferences: value => { saves++; return value; },
    cancelDailyLifeReminders: () => { calls++; return Promise.resolve(cancelled); } });
  await s.context.savePreferences();
  assert.equal(saves, 1); assert.equal(calls, cancels); assert.deepEqual(s.messages.map(m => m.kind), [kind]);
  if (says) assert.match(s.messages[0].message, says);
});
await check('stale account never saves or cancels reminders', async () => {
  const s = setup({ sessionCurrent: false });
  s.context.getLifeAdaptivePreferences = s.context.saveLifeAdaptivePreferences = s.context.cancelDailyLifeReminders = () => { throw Error('stale panel acted'); };
  await s.context.savePreferences(); assert.equal(s.messages.length, 0);
});

const pauseSource = sourceFunction('client/src/components/v1434/CrewCheckLifeView.tsx', 'pauseLife');
for (const [cancelled, older, kind] of [[true, false, 'success'], [true, true, 'info'], [false, true, 'warning']]) await check(`pausing Life cancels reminders, confirmed=${cancelled}, older=${older}`, async () => {
  const s = setup(); let calls = 0;
  Object.assign(s.context, { consent: { active: true }, olderLifeRemindersPossible: () => older, KEYS: { consent: 'consent' }, setConsent() {}, writeStored() {}, cancelDailyLifeReminders: () => { calls++; return Promise.resolve(cancelled); } });
  vm.runInContext(pauseSource, s.context); await s.context.pauseLife();
  assert.equal(calls, 1); assert.deepEqual(s.messages.map(m => m.kind), [kind]);
});

console.log(JSON.stringify({ status: 'PASS', cases, scope: 'actual-source runtime and feedback; no real APIs or notifications' }));
