import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync('client/src/lib/crewcheckPremiumRuntime.ts', 'utf8');
const file = ts.createSourceFile('runtime.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const names = ['bridge', 'notify', 'browserLifeDeviceChoiceAllows', 'scheduleNotification'];
const functions = file.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(file));
assert.equal(functions.length, names.length);
const code = ts.transpileModule(functions.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
let cases = 0;
function run(native, permission = 'granted', deviceChoice = null, blockedStorage = false) {
  const timers = [];
  function Notification() { throw new Error('No real notification may be constructed'); }
  Notification.permission = permission;
  const window = { localStorage: { getItem(key) { assert.equal(key, 'crewcheck_device_notifications'); if (blockedStorage) throw Error('Synthetic storage unavailable'); return deviceChoice; } }, ...(native ? { CrewCheckNative: native } : {}), setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; } };
  const context = vm.createContext({ window, Notification, Date: { now: () => 1000 } });
  // Stable authenticated browser fixture; real auth-generation transitions are
  // exercised by regression-browser-reminder-owner.mjs.
  Object.assign(context, { pendingBrowserNotificationTimers: new Map(), captureAuthSession: () => ({ token: 'synthetic-runtime-token', owner: 'synthetic-runtime-owner', isCurrent: () => true }) });
  vm.runInContext(code, context);
  return { accepted: context.scheduleNotification('Synthetic reminder', 'Synthetic body', 2000), timers };
}
const thrown = run({ scheduleNotification() { throw new Error('Synthetic native bridge failure'); } });
assert.equal(thrown.accepted, false, 'native bridge failure must not be reported as an accepted Android alarm');
assert.equal(thrown.timers.length, 0, 'native bridge failure must not silently create a page-only timer'); cases++;
for (const value of [true, false, undefined, null, 'true', 1, {}, Promise.resolve(true)]) {
  const result = run({ scheduleNotification() { return value; } });
  assert.equal(result.accepted, value === true, 'only the native boolean receipt authorizes accepted scheduling');
  assert.equal(result.timers.length, 0); cases++;
}
const browser = run(null);
assert.equal(browser.accepted, true); assert.equal(browser.timers.length, 1); cases++;
const denied = run(null, 'denied');
assert.equal(denied.accepted, false); assert.equal(denied.timers.length, 0); cases++;
for (const deviceChoice of ['0','unknown','']) {
  const result = run(null, 'granted', deviceChoice);
  assert.equal(result.accepted, false); assert.equal(result.timers.length, 0); cases++;
}
const blocked = run(null, 'granted', null, true);
assert.equal(blocked.accepted, false); assert.equal(blocked.timers.length, 0); cases++;
const explicitOn = run(null, 'granted', '1');
assert.equal(explicitOn.accepted, true); assert.equal(explicitOn.timers.length, 1); cases++;
for (const [choice, blocked] of [['0'], ['unknown'], [''], [null, true], [null], ['1']]) {
  let called = 0;
  const result = run({ scheduleNotification() { called++; return true; } }, 'granted', choice, blocked);
  const permitted = !blocked && (choice === null || choice === '1');
  assert.equal(result.accepted, permitted);
  assert.equal(called, Number(permitted));
  assert.equal(result.timers.length, 0); cases++;
}
for (const partial of [{}, { scheduleNotification: 'invalid' }]) {
  const result = run(partial, 'granted', '1');
  assert.equal(result.accepted, false); assert.equal(result.timers.length, 0); cases++;
}

// Generic manual notification uses the same bridge authority boundary. A
// legacy or partial native host must never be treated as a plain browser.
function runNotice(window) {
  const browserCalls = [], context = vm.createContext({ window, showBrowserNotice(...args) { browserCalls.push(args); return true; } });
  vm.runInContext(code, context);
  const options = { personal: false, allowed: () => true };
  return { accepted: context.notify('Synthetic notice', 'Synthetic body', options), browserCalls, options };
}
for (const host of ['CrewCheckNative', 'AndroidCrewCheckNative']) {
  for (const native of [{}, { notify: 'not callable' }]) {
    const result = runNotice({ [host]: native });
    assert.equal(result.accepted, false); assert.equal(result.browserCalls.length, 0); cases++;
  }
  for (const receipt of [true, false, 'throw']) {
    const nativeCalls = [], result = runNotice({ [host]: { notify(...args) { nativeCalls.push(args); if (receipt === 'throw') throw Error('Synthetic native refusal'); return receipt; } } });
    assert.equal(result.accepted, receipt === true); assert.deepEqual(nativeCalls, [['Synthetic notice', 'Synthetic body']]);
    assert.equal(result.browserCalls.length, 0); cases++;
  }
}
const browserNotice = runNotice({});
assert.equal(browserNotice.accepted, true); assert.deepEqual(browserNotice.browserCalls, [['Synthetic notice', 'Synthetic body', browserNotice.options]]); cases++;
console.log(`PASS ${cases} actual-source native notice and reminder receipt cases; native refusal or missing method cannot become browser fallback; plain-browser behavior retained; synthetic only, no sends`);
