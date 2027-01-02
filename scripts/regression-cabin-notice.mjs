// Run only the production notice functions. No GPS, operating system or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync('client/src/components/premium/CabinChiefAssistant.tsx', 'utf8');
const file = ts.createSourceFile('cabin.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function pick(parent, name) {
  const found = parent.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.ok(found, name);
  return found;
}
const component = pick(file, 'CabinChiefAssistant').body;
const listeners = component.statements.filter(n => ts.isExpressionStatement(n) && n.getText(file).includes('watchPosition'));
assert.equal(listeners.length, 1);
const script = [pick(file, 'captureCabinNoticeSession'), pick(file, 'requestLocalNotification'),
  pick(component, 'remindCheckin'), listeners[0]].map(n => n.getText(file)).join('\n');
let current = true, choice = '1', accepted = true, deferred, cleanup, fallback = 0;
const calls = [], feedback = [];
const world = {
  window: { CrewCheckNative: { notify(...args) { calls.push(args); return accepted; } },
    CrewCheckPremium: { notify() { fallback++; return true; } } },
  localStorage: { getItem(key) {
    assert.equal(key, 'crewcheck_device_notifications');
    if (choice === 'error') throw Error('unavailable');
    return choice;
  } },
  captureAuthSession: () => ({ token: 'synthetic', owner: 'synthetic-A', isCurrent: () => current }),
  toast: { message: text => feedback.push(text) },
  useEffect: fn => { cleanup = fn(); },
  flight: { id: 'synthetic', destination: 'SYN' }, log: { general: {} },
  REPORT_AIRPORT_COORDS: { SYN: [0, 0] }, landingWatchActive: true,
  specialLandingAlerts: () => ['SYNTHETIC-PRIVATE'], distanceKmFromCoords: () => 1,
  flightReportWindow: () => ({ arrival: new Date(0) }), lastLandingNotificationKey: '',
  setLandingDistanceKm() {}, setLandingWatchStatus() {}, setLastLandingNotificationKey() {},
  setTimelineValue() {}, formatNow: () => '00:00',
  navigator: { geolocation: { watchPosition(callback) { deferred = callback; return 1; }, clearWatch() {} } },
};
vm.createContext(world);
vm.runInContext(ts.transpileModule('const noticeSession=captureCabinNoticeSession();\n' + script, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText, world);
const fix = { coords: { latitude: 0, longitude: 0, accuracy: 10 } };
current = false;
deferred(fix);
world.remindCheckin();
assert.equal(calls.length, 0);
current = true;
for (choice of ['0', 'error', 'unknown', null]) {
  deferred(fix);
  world.remindCheckin();
  assert.equal(calls.length, 0);
}
choice = '1';
accepted = false;
world.remindCheckin();
assert.match(feedback.at(-1), /não aceitou/);
deferred(fix);
assert.match(feedback.at(-1), /não solicitado/);
assert.equal(fallback, 0);
accepted = true;
world.remindCheckin(); // No checklist setter in this fixture. A request is not a completed form.
assert.match(feedback.at(-1), /solicitado/);
deferred(fix);
assert.equal(calls.length, 4);
assert.doesNotMatch(JSON.stringify(calls), /PRIVATE|synthetic|SYN/);
cleanup();
deferred(fix);
assert.equal(calls.length, 4);
assert.equal(fallback, 0);
console.log('PASS cabin: stale or disposed callback, OFF, unavailable choice, refusal, no form completion, generic notice only');
