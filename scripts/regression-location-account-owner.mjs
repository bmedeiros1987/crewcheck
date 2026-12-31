import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { loadFreshNearbyCurrentGeo, loadNearbyPlacesOrigin, saveNearbyPlacesOrigin } from '../client/src/lib/nearbyPlacesOrigin.ts';

// The last address, position and hotel kept on a shared device are read only by the account that saved them.
// Fictional accounts and coordinates, in-memory storage, no network.
const functions = (file, names, env) => {
  const source = fs.readFileSync(file, 'utf8'), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const body = names.map(name => { const node = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name); assert.ok(node, name); return node.getText(ast); }).join('\n');
  const code = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(env), code + '\nreturn {' + names.join(',') + '};')(...Object.values(env));
};
const values = new Map();
const storage = { get: (key, fallback = '') => values.get(key) ?? fallback, set: (key, value) => values.set(key, String(value)) };
const user = () => JSON.parse(values.get('crewcheck_auth_user') || 'null');
let generation = 0;
const signIn = id => { generation++; values.set('crewcheck_auth_user', JSON.stringify({ id })); };
const captureAuthSession = () => { const mine = generation; return { owner: String(user()?.id || user()?.email || '').toLowerCase(), isCurrent: () => mine === generation }; };

let answer;
const home = functions('client/src/pages/Home.tsx', ['coordinatePair', 'loadNearbyAddress', 'reverseGeocodePosition'], {
  storage, captureAuthSession, getStoredUser: user, LAST_ADDRESS_STORAGE_KEY: 'crewcheck_last_address', writeHealthPlanSetting: () => true,
  fetch: () => new Promise(resolve => { answer = () => resolve({ json: async () => ({ ok: true, address: 'Fictional street 1', shortAddress: 'Fictional A', city: 'X', state: 'DF' }) }); }),
});
signIn('A');
const lookup = home.reverseGeocodePosition(1, 2); answer(); assert.equal((await lookup).shortAddress, 'Fictional A');
assert.equal(home.loadNearbyAddress('1,2').shortAddress, 'Fictional A');
signIn('B'); assert.equal(home.loadNearbyAddress(), null, 'the next account never sees the address'); assert.equal(home.loadNearbyAddress('1,2'), null);
signIn('A'); assert.equal(home.loadNearbyAddress(), null, 'and it left the device');
const late = home.reverseGeocodePosition(1, 2); signIn('B'); answer();
assert.equal(await late, null, 'an answer for the previous account is not shown'); assert.equal(values.get('crewcheck_last_address'), '', 'nor saved');
values.set('crewcheck_last_address', JSON.stringify({ shortAddress: 'Old version', coordinates: { latitude: 1, longitude: 2 } }));
assert.equal(home.loadNearbyAddress(), null, 'an address of older versions names nobody');

// Position sent to the Concierge, and the hotel chosen for the places search.
const now = new Date();
const position = accountId => { values.set('crewcheck_last_geo', '1,2'); values.set('crewcheck_last_geo_meta', JSON.stringify({ lat: 1, lng: 2, accuracy: 20, capturedAt: now.toISOString(), accountId })); };
signIn('A'); position('A'); assert.equal(loadFreshNearbyCurrentGeo(storage, { now }).lat, 1);
signIn('B'); assert.equal(loadFreshNearbyCurrentGeo(storage, { now }), null, 'the previous position is not sent for another account');
position(undefined); assert.equal(loadFreshNearbyCurrentGeo(storage, { now }), null, 'nor one without an owner');
signIn('A'); saveNearbyPlacesOrigin(storage, 'layover', 'Fictional hotel', now); assert.equal(loadNearbyPlacesOrigin(storage, { now }).location, 'Fictional hotel');
signIn('B'); assert.deepEqual([loadNearbyPlacesOrigin(storage, { now }).mode, values.get('crewcheck:places-location')], ['current', '']);

// Two accounts stored without an id are not the same person, and nobody signed in is not an owner.
values.set('crewcheck_auth_user', JSON.stringify({ id: null, email: 'a@fixture.invalid' })); saveNearbyPlacesOrigin(storage, 'layover', 'Fictional hotel', now);
const byEmail = home.reverseGeocodePosition(1, 2); answer(); await byEmail; assert.equal(home.loadNearbyAddress().shortAddress, 'Fictional A');
values.set('crewcheck_auth_user', JSON.stringify({ id: null, email: 'b@fixture.invalid' }));
assert.equal(loadNearbyPlacesOrigin(storage, { now }).location, ''); assert.equal(home.loadNearbyAddress(), null);
values.delete('crewcheck_auth_user'); values.set('crewcheck_last_address', JSON.stringify({ shortAddress: 'Old', coordinates: {} })); assert.equal(home.loadNearbyAddress(), null);

// A position asked by one account and answered after another signed in is not saved.
let located; const writes = [];
const runtime = functions('client/src/lib/crewcheckPremiumRuntime.ts', ['storedAccount', 'persistLocation', 'requestLocation'], {
  localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => { writes.push(key); values.set(key, String(value)); } },
  captureAuthSession, bridge: () => null, window: { dispatchEvent() {} }, CustomEvent: class {}, navigator: { geolocation: { getCurrentPosition: resolve => { located = resolve; } } },
});
const observed = Date.now() - 50_000, fix = { timestamp: observed, coords: { latitude: 3, longitude: 4, accuracy: 10 } };
signIn('A'); let pending = runtime.requestLocation(); signIn('B'); located(fix); assert.equal(await pending, true); assert.ok(!writes.includes('crewcheck_last_geo'));
pending = runtime.requestLocation(); located(fix); assert.equal(await pending, true); assert.equal(values.get('crewcheck_last_geo'), '3,4');
if (writes.includes('crewcheck_last_geo_meta')) {
  const meta = JSON.parse(values.get('crewcheck_last_geo_meta'));
  assert.equal(loadFreshNearbyCurrentGeo(storage).lat, 3, 'its own account reads it');
  assert.equal(meta.accountId, 'B'); assert.equal(Date.parse(meta.capturedAt), observed, 'an older fix is not presented as new');
}
// Same rule for accounts stored without an id: B neither receives nor erases by mistake its own position.
const email = value => { generation++; values.set('crewcheck_auth_user', JSON.stringify({ id: null, email: value })); };
email('a@fixture.invalid'); values.set('crewcheck_last_geo', ''); pending = runtime.requestLocation(); email('b@fixture.invalid'); located(fix); await pending; assert.equal(values.get('crewcheck_last_geo'), '');
pending = runtime.requestLocation(); located(fix); await pending; if (writes.includes('crewcheck_last_geo_meta')) assert.equal(loadFreshNearbyCurrentGeo(storage)?.lat, 3);
values.delete('crewcheck_auth_user'); position(undefined); assert.equal(loadFreshNearbyCurrentGeo(storage, { now }), null, 'nobody signed in reads nothing');
// The demonstration has no account and keeps working; an account never receives what it left.
generation++; saveNearbyPlacesOrigin(storage, 'layover', 'Demo hotel', now); assert.equal(loadNearbyPlacesOrigin(storage, { now }).location, 'Demo hotel');
const ahead = { ...fix, timestamp: Date.now() + 5000 }; pending = runtime.requestLocation(); located(ahead); await pending;
if (writes.includes('crewcheck_last_geo_meta')) assert.equal(loadFreshNearbyCurrentGeo(storage)?.lat, 3, 'a GPS clock slightly ahead does not discard the position');
const demo = home.reverseGeocodePosition(1, 2); answer(); await demo; assert.equal(home.loadNearbyAddress().shortAddress, 'Fictional A');
signIn('A'); assert.equal(loadNearbyPlacesOrigin(storage, { now }).location, ''); assert.equal(loadFreshNearbyCurrentGeo(storage), null); assert.equal(home.loadNearbyAddress(), null);
console.log('PASS: last address, position and hotel stay with the account that saved them');
