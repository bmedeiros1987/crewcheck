import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

// Run the prepared reader and effect with synthetic session, transport, storage and delivery.
const home = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
const anchor = home.indexOf('const incidents = route?.incidents || [];');
const start = home.lastIndexOf('useEffect(() => {', anchor) + 'useEffect(() => {'.length;
const end = home.indexOf('}, [route?.updatedAt, event.id]);', anchor);
assert(anchor >= 0 && start > 0 && end > start, 'canonical route incident effect');
const ownerMap = home.indexOf('const routeIncidentOwners = ');
const fetchStart = ownerMap >= 0 ? ownerMap : home.indexOf('async function fetchRoutePreviewInfo(');
const fetchEnd = home.indexOf('async function fetchNearbyPlaces(', fetchStart);
assert.ok(fetchStart >= 0 && fetchEnd > fetchStart);
const compile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
let owner = 'A', generation = 1, authenticated = true, answer;
const keyRef = { current: null };
let unavailable = false;
const user = () => owner ? { id: owner } : null;
const capture = () => {
  const at = generation;
  return { token: authenticated ? 'synthetic' : null, isCurrent: () => { if (unavailable) throw Error('fixture storage unavailable'); return generation === at; } };
};
const { read, run } = new Function('authFetch', 'fetch', 'getStoredUser', 'captureAuthSession', 'lastAlertedIncidentKeyRef', `
  ${compile(home.slice(fetchStart, fetchEnd))}
  return { read: fetchRoutePreviewInfo, run(route, event, storage, lastAlertedIncidentFingerprintRef, notifyCrewCheck, toast) {
    ${home.slice(start, end)}
  } };
`)(async () => structuredClone(answer), async () => Response.json(answer), user, capture, keyRef);
const data = new Map();
const routeSession = {};
new Function('exports', ts.transpileModule(fs.readFileSync('client/src/lib/departureRouteState.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText)(routeSession);
const storage = { get: (k, fallback) => data.get(k) ?? fallback, set: (k, v) => data.set(k, v) };
let ref = { current: null };
const notices = [], toasts = [];
let tick = 0;
const readRoute = (incidents, ok = true) => {
  answer = { ok, distanceMeters: 2300, incidents, updatedAt: new Date(1790938800000 + tick++ * 60000).toISOString() };
  return read('synthetic origin', 'synthetic destination');
};
const deliver = (route, duty='fictional-duty') => run(route, { id: duty }, storage, ref, (...args) => notices.push(args), { warning: (...args) => toasts.push(args) });
const refresh = async (incidents, ok = true) => {
  const session = routeSession.createDepartureRouteSession(route => deliver({ ...route }));
  session.complete(session.begin(), await readRoute(incidents, ok));
  session.dispose();
};
const critical = { id: 'fixture-road', title: 'Interdição fictícia', category: 'road_closure', severity: 'critical', roadClosure: true, delaySeconds: 240 };
const traffic = { id: 'fixture-traffic', title: 'Retenção fictícia', category: 'traffic', severity: 'info', roadClosure: false, delaySeconds: 240 };
run(null, { id: 'fictional-duty' }, storage, ref, (...args) => notices.push(args), { warning: (...args) => toasts.push(args) });
await refresh([traffic]);
assert.equal(notices.length, 0, 'pending and initial 4-minute retention do not emit critical notice');
await refresh([critical, traffic]);
assert.equal(notices.length, 1, 'first confirmed critical incident remains visible');
await refresh([{ ...critical, delaySeconds: 241 }, traffic]);
await refresh([traffic, { ...critical, delaySeconds: 240 }]);
assert.equal(notices.length, 1, 'same critical identities must not re-alert for delay jitter or ordering');
ref = { current: null };
await refresh([critical, traffic]);
assert.equal(notices.length, 1, 'remount retains dedupe');
await refresh([{ ...critical, id: 'fixture-new-road' }], false);
assert.equal(notices.length, 1, 'failed query cannot publish a new critical claim');
await refresh([critical, traffic]);
assert.equal(notices.length, 1, 'query failure cannot reset dedupe');
await refresh([critical, { ...traffic, severity: 'critical' }]);
assert.equal(notices.length, 2, 'real severity escalation still alerts');
await refresh([critical, { ...traffic, severity: 'critical' }, { ...critical, id: 'fixture-second-road' }]);
assert.equal(notices.length, 3, 'new critical incident still alerts');
assert.equal(toasts.length, notices.length, 'notification and UI delivery agree');
console.log('PASS: actual route effect; pending, retention, delay jitter, order, remount, failed query, escalation and new incident');

// A new account on the same device can have the very same canonical duty id.
const switchTo = id => { owner = id; generation++; };
const remount = () => { ref = { current: null }; keyRef.current = null; };
data.clear();
notices.length = toasts.length = 0;
remount();
await refresh([critical]);
await refresh([critical]);
assert.equal(notices.length, 1);
const fromA = readRoute([{ ...critical, id: 'late-A' }]);
switchTo('B');
remount();
await refresh([critical]);
assert.equal(notices.length, 2, 'B gets its first critical incident even after A saw it');
deliver(await fromA);
assert.equal(notices.length, 2, 'late A ignored after B login');
await refresh([critical]);
switchTo('A');
await refresh([critical]);
assert.equal(notices.length, 2, 'returning A keeps dedupe across sessions');
data.set('crewcheck_route_incident_signature_fictional-duty',
  JSON.stringify([critical.id, critical.category, critical.severity, critical.roadClosure]));
switchTo('C');
await refresh([critical]);
assert.equal(notices.length, 3, 'neither the in-memory fingerprint nor an unowned legacy key suppresses C');
const renewed = readRoute([{ ...critical, id: 'prior-session' }]);
switchTo('C');
deliver(await renewed);
assert.equal(notices.length, 3, 'renewed session rejects a stale response of the same owner');
deliver(await readRoute([critical]), 'other-duty');
assert.equal(notices.length, 4, 'distinct duty with the same incident remains independent');
const beforeInvalid = [...data];
switchTo(null);
await refresh([critical]);
switchTo('   ');
await refresh([critical]);
switchTo('owner-read-fails');
unavailable = true;
await refresh([critical]);
unavailable = false;
switchTo('D');
authenticated = false;
await refresh([critical]);
assert.equal(notices.length, 4, 'missing identity or session cannot deliver');
assert.deepEqual([...data], beforeInvalid, 'missing identity or session cannot consume a later alert');
authenticated = true;
await refresh([critical]);
assert.equal(notices.length, 5, 'valid session is eligible');
const unbound = structuredClone(await readRoute([{ ...critical, id: 'unbound' }]));
deliver(unbound);
assert.equal(notices.length, 5, 'a reconstructed incident has no fresh session proof');
assert.ok([...data.keys()].every(k => !k.includes('synthetic')), 'no token in storage keys');
data.clear();
storage.set = () => false;
remount();
await refresh([critical]);
await refresh([critical]);
switchTo('E');
await refresh([critical]);
await refresh([critical]);
assert.equal(notices.length, 7, 'failed storage preserves in-memory dedupe per active account');
assert.equal(notices.length, toasts.length);
console.log('PASS: route incident ownership, same device, remount, delayed response, reauthentication and distinct duties');
