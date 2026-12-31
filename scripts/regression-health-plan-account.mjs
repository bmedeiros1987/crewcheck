import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';

// The health plan chosen on a shared device belongs to one account id. Fictional accounts, in-memory storage, no network.
class MemoryStorage {
  #data = new Map();
  get length() { return this.#data.size; }
  key(index) { return [...this.#data.keys()][index] ?? null; }
  getItem(key) { return this.#data.get(key) ?? null; }
  setItem(key, value) { this.#data.set(key, String(value)); }
  removeItem(key) { this.#data.delete(key); }
}
globalThis.localStorage = new MemoryStorage(); globalThis.sessionStorage = new MemoryStorage();
globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://fixture.invalid' } });
// The fictional server: it alone knows whose token it is.
const accounts = new Map(); let online = true, hold = null;
const answer = token => { const user = accounts.get(token), now = Date.now(); return !online ? Response.json({ ok: false }, { status: 503 }) : user
  ? Response.json({ ok: true, authenticated: true, user, stayAlarmLease: { serverNow: now, sessionExpiresAt: now + 3_600_000 } }) : Response.json({ ok: false, code: 'AUTH_REQUIRED' }, { status: 401 }); };
globalThis.fetch = async (url, init) => { assert.equal(url, '/api/auth/me'); const token = init.headers.authorization.slice(7); if (hold) await hold; return answer(token); };
// The value of older versions names nobody: erased when the app opens, never shown.
const fields = ['plan', 'care', 'state', 'city'];
for (const field of fields) localStorage.setItem('crewcheck:amil-' + field, 'old ' + field);
const bundled = await build({ stdin: { contents: `export * from './client/src/lib/healthPlanPreference'; export * from './client/src/lib/authClient'; export { rememberConfirmedAccount, confirmedAccountId, recordOwner, ownsRecord, ownerSettled } from './client/src/lib/confirmedAccount'; export { eraseDeletedAccountRecords } from './client/src/lib/deletedAccountRecords';`, resolveDir: process.cwd(), loader: 'ts' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' },
  bundle: true, write: false, format: 'esm', platform: 'browser' });
const plan = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const storeToken = token => localStorage.setItem('crewcheck_auth_token', token), storeUser = (id, email) => localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, email }));
const confirm = async () => { await plan.getMe().catch(() => {}); plan.rememberConfirmedAccount(); };
const signIn = async (token, id, email) => { accounts.set(token, { id, email }); storeToken(token); storeUser(id, email); window.dispatchEvent(new Event('crewcheck:auth-changed')); await confirm(); };
const signOut = () => localStorage.removeItem('crewcheck_auth_token');
const read = field => plan.readHealthPlanSetting('crewcheck:amil-' + field, 'none');
const write = (field, value) => plan.writeHealthPlanSetting('crewcheck:amil-' + field, value);

for (const field of fields) assert.equal(localStorage.getItem('crewcheck:amil-' + field), null);
await signIn('token-A', 'A:1', 'a@fixture.invalid');
for (const field of fields) assert.equal(read(field), 'none');

for (const [field, value] of [['plan', 'S450'], ['care', 'obstetric'], ['state', 'DF'], ['city', '']]) { assert.equal(write(field, value), true); assert.equal(read(field), value); }
signOut(); assert.equal(read('plan'), 'none', 'nobody signed in'); assert.equal(write('plan', 'S750'), false);
await signIn('token-B', 'A', 'b@fixture.invalid');
for (const field of fields) assert.equal(read(field), 'none', 'another account: ' + field);
await signIn('token-C', 'C', 'a@fixture.invalid'); assert.equal(read('plan'), 'none', 'reused e-mail, other id');
await signIn('token-D', null, 'a@fixture.invalid'); assert.equal(read('plan'), 'none', 'an e-mail alone is not an owner'); assert.equal(write('plan', 'S750'), false);
await signIn('token-A2', 'a:1', 'new@fixture.invalid'); assert.equal(read('plan'), 'S450', 'same person, new session');

// Without a choice in the search, the plan of the saved profile counts, and it follows later changes of the profile.
await signIn('token-E', 'E', 'e@fixture.invalid');
plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S450' }); assert.equal(read('plan'), 'S450'); assert.equal(read('care'), 'none');
plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }); assert.equal(read('plan'), 'S750');
plan.rememberProfilePlan({}); plan.rememberProfilePlan(undefined); assert.equal(read('plan'), 'S750', 'an unreadable profile erases nothing');
write('plan', 'S450'); plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }); assert.equal(read('plan'), 'S450', 'a choice wins');
plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }, true); assert.equal(read('plan'), 'S750', 'saving the profile renews it');
plan.eraseDeletedAccountRecords('E', 'e@fixture.invalid', localStorage); assert.equal(read('plan'), 'none');
plan.rememberProfilePlan({ healthPlanProvider: 'Outro', healthPlanCode: 'X' }); assert.equal(read('plan'), 'none');

// Deleting the account removes its choices and leaves the others.
await signIn('token-B', 'A', 'b@fixture.invalid'); write('plan', 'S750');
plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage);
assert.equal(read('plan'), 'S750'); await signIn('token-A', 'A:1', 'a@fixture.invalid'); assert.equal(read('plan'), 'none');

// Token and user are two writes. Halfway through another tab's sign-in, the pair on the device names nobody.
await signIn('token-P', 'P', 'p@fixture.invalid'); write('plan', 'S450'); accounts.set('token-Q', { id: 'Q', email: 'q@fixture.invalid' });
const kept = JSON.stringify([...Array(localStorage.length)].map((_, i) => localStorage.key(i)).filter(key => key.startsWith('crewcheck:amil:v2:')).map(key => [key, localStorage.getItem(key)]));
const untouched = message => assert.equal(JSON.stringify([...Array(localStorage.length)].map((_, i) => localStorage.key(i)).filter(key => key.startsWith('crewcheck:amil:v2:')).map(key => [key, localStorage.getItem(key)])), kept, message);
const nobody = message => { assert.equal(read('plan'), 'none', message); assert.equal(write('plan', 'S750'), false, message); plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }, true); untouched(message); };
storeToken('token-Q'); nobody('token of Q, user of P'); storeToken('token-other'); assert.equal(plan.confirmedAccountId(), null);
assert.equal(write('plan', 'S450'), false); storeToken('token-Q'); // a choice waits only for its own token
online = false; await confirm(); nobody('and the server does not answer'); online = true;
await confirm(); assert.equal(plan.getStoredUser().id, 'Q'); assert.equal(read('plan'), 'none', 'the answer that corrects the user is not yet a proof'); untouched('nor a reason to write');
assert.equal(write('care', 'pediatric'), false); await confirm(); assert.equal(plan.confirmedAccountId(), 'q'); assert.equal(read('care'), 'pediatric', 'a choice of this very token is kept once proven'); assert.equal(plan.readHealthPlanSetting('crewcheck:amil-state', 'none'), 'none');
plan.eraseDeletedAccountRecords('Q', 'q@fixture.invalid', localStorage); untouched('nothing of P changed');
await signIn('token-P', 'P', 'p@fixture.invalid'); storeUser('Q', 'q@fixture.invalid'); nobody('token of P, user of Q');
// Same person again, with another token; then an expired session, the demonstration, and an unconfirmed return.
await signIn('token-P2', 'P', 'p@fixture.invalid'); assert.equal(read('plan'), 'S450', 'same person, new session');
plan.expireSession(); assert.equal(plan.getStoredUser().id, 'P'); nobody('expired session still names P on the device');
sessionStorage.setItem('crewcheck_demo_active', '1'); nobody('demonstration after an expired session');
storeToken('token-P3'); accounts.set('token-P3', { id: 'P', email: 'p@fixture.invalid' }); assert.equal(read('plan'), 'none', 'a new token is not confirmed yet'); untouched('and writes nothing'); await confirm(); assert.equal(read('plan'), 'S450');
// The answer about P arrives after Q signed in.
let release; hold = new Promise(resolve => { release = resolve; }); const late = confirm();
storeToken('token-Q'); storeUser('Q', 'q@fixture.invalid'); window.dispatchEvent(new Event('crewcheck:auth-changed')); hold = null; release(); await late;
assert.equal(read('plan'), 'none', 'late answer about the previous account'); await confirm(); assert.equal(plan.confirmedAccountId(), 'q'); assert.equal(read('plan'), 'none');
// The proof belongs to the token, so the screen does not lose the plan when the five minutes of getMe pass.
await signIn('token-P2', 'P', 'p@fixture.invalid'); const realNow = Date.now; Date.now = () => realNow() + 3_000_000; assert.equal(plan.captureConfirmedGetMe(), null); assert.equal(read('plan'), 'S450'); Date.now = realNow;

// The location records name their owner too: they go with the deleted account and only with it.
const place = owner => { localStorage.setItem('crewcheck_last_address', JSON.stringify({ accountId: owner })); localStorage.setItem('crewcheck_last_geo', '1,2'); localStorage.setItem('crewcheck_last_geo_meta', JSON.stringify({ accountId: owner })); };
const places = () => ['crewcheck_last_address', 'crewcheck_last_geo', 'crewcheck_last_geo_meta'].filter(key => localStorage.getItem(key) !== null).length;
place('B'); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.equal(places(), 3);
place('a:1'); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.equal(places(), 0);
accounts.set('token-Z', { id: 'Z', email: 'z@fixture.invalid' }); storeToken('token-Z'); storeUser('Z', 'z@fixture.invalid'); place('session:fixture'); assert.equal(plan.eraseDeletedAccountRecords('A:1', 'A@fixture.invalid', localStorage).unidentified, true); assert.equal(places(), 3, 'someone else already signed in');
await confirm(); assert.equal(plan.recordOwner(), 'Z'); assert.equal(places(), 0, 'and erased once that account is proven'); signOut();
place('session:fixture'); plan.eraseDeletedAccountRecords('A:1', 'A@fixture.invalid', localStorage); assert.equal(places(), 0, 'saved before the server confirmed the account');
localStorage.setItem('crewcheck_departure_area', JSON.stringify({ account: 'A:1', code: 'BSB' })); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.equal(localStorage.getItem('crewcheck_departure_area'), null);
localStorage.setItem('crewcheck:manual-places:v2:a%3A1', '[]'); localStorage.setItem('crewcheck:manual-places:v2:b', '[]'); localStorage.setItem('crewcheck_my_car_parking_position_v1', JSON.stringify({ accountId: 'A:1' })); localStorage.setItem('crewcheck_platform_gym_checkins_local_v2', JSON.stringify({ accountId: 'B', entries: [] }));
plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.deepEqual(['crewcheck:manual-places:v2:a%3A1', 'crewcheck:manual-places:v2:b', 'crewcheck_my_car_parking_position_v1', 'crewcheck_platform_gym_checkins_local_v2'].map(key => localStorage.getItem(key) !== null), [false, true, false, true]);
const typed = owner => { localStorage.setItem('crewcheck_manual_route_origin', 'Fictional street 1'); localStorage.setItem('crewcheck_manual_route_account', owner); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); return localStorage.getItem('crewcheck_manual_route_origin'); };
assert.equal(typed('B'), 'Fictional street 1'); assert.equal(typed(''), 'Fictional street 1'); assert.equal(typed('A:1'), null);

// Without a network, what a session saves carries a label of its very token. The same token still reads it after a restart, and it joins the account once proven.
const restart = async () => import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text + '\n//' + Math.random()).toString('base64'));
accounts.set('token-R', { id: 'R:1', email: 'r@fixture.invalid' }); storeToken('token-R'); storeUser('R:1', 'r@fixture.invalid'); online = false;
let app = await restart(); const label = app.recordOwner(); assert.match(label, /^session:[a-z0-9-]+$/); assert.ok(!label.includes('token-R')); assert.equal(app.ownerSettled(), false);
place(label); localStorage.setItem('crewcheck_manual_route_account', label); const search = `crewcheck_positioning_search:["${label}","leg"]`; localStorage.setItem(search, JSON.stringify({ contextId: `["${label}","leg"]` })); localStorage.setItem('crewcheck:manual-places:v2:session%3Aold-token', '[]'); localStorage.setItem('crewcheck:manual-places:v2:' + encodeURIComponent(label), '["waiting"]'); localStorage.setItem('crewcheck:manual-places:v2:r%3A1', '["own"]');
localStorage.setItem(`crewcheck_positioning_flight:["${label}","busy"]`, JSON.stringify({ status: 'checking' })); const foreign = JSON.stringify({ accountId: 'B' }); localStorage.setItem('crewcheck_departure_area', foreign);
app = await restart(); assert.equal(app.recordOwner(), label, 'the same token after a restart'); assert.equal(app.ownsRecord(label), true); assert.equal(app.ownsRecord('R:1'), false, 'not proven yet');
storeToken('token-S'); assert.equal(app.ownsRecord(label), false, 'another token'); storeToken(''); assert.equal(app.recordOwner(), 'demo'); assert.equal(app.ownsRecord(label), false, 'the demonstration'); storeToken('token-R');
online = true; await app.getMe(); app.rememberConfirmedAccount(); assert.equal(app.recordOwner(), 'R:1');
const ownerOf = key => JSON.parse(localStorage.getItem(key)).accountId; assert.equal(ownerOf('crewcheck_last_address'), 'R:1'); assert.equal(ownerOf('crewcheck_last_geo_meta'), 'R:1'); assert.equal(localStorage.getItem('crewcheck_manual_route_account'), 'R:1');
assert.equal(localStorage.getItem(search), null); assert.equal(JSON.parse(localStorage.getItem('crewcheck_positioning_search:["R:1","leg"]')).contextId, '["R:1","leg"]', 'the record still names its own key');
assert.equal(localStorage.getItem('crewcheck:manual-places:v2:session%3Aold-token'), null, 'nobody can read what another token never proven left'); assert.equal(localStorage.getItem('crewcheck:manual-places:v2:' + encodeURIComponent(label)), null); assert.equal(localStorage.getItem('crewcheck:manual-places:v2:r%3A1'), '["waiting","own"]', 'the lists are joined');
assert.equal([...Array(localStorage.length)].filter((_, i) => localStorage.key(i).includes('"busy"')).length, 0, 'a search in progress does not block the next one'); assert.equal(localStorage.getItem('crewcheck_departure_area'), foreign, 'records of others are not touched');
// Proven once, the same token opens its own records offline; any other pair of token and user does not.
online = false; app = await restart(); assert.equal(app.recordOwner(), 'R:1'); assert.equal(app.ownerSettled(), true); assert.equal(app.confirmedAccountId(), null, 'the health plan still asks for the server');
storeUser('B', 'b@fixture.invalid'); assert.equal(app.ownsRecord('R:1'), false); assert.equal(app.ownsRecord('B'), false, 'token of R, user of B'); assert.equal(app.ownerSettled(), false);
storeToken('token-B'); assert.equal(app.ownsRecord('B'), false, 'token of B never proven'); storeUser('R:1', 'r@fixture.invalid'); assert.equal(app.ownsRecord('R:1'), false, 'token of B, user of R');
storeToken(''); assert.equal(app.recordOwner(), 'demo'); storeToken('token-R'); assert.equal(app.recordOwner(), 'R:1'); online = true;
localStorage.setItem(`crewcheck_positioning_flight:["${label}","leg"]`, '1'); localStorage.setItem('crewcheck:manual-places:v2:' + encodeURIComponent(label), '[]'); app.eraseDeletedAccountRecords('R:1', 'r@fixture.invalid', localStorage);
assert.equal([...Array(localStorage.length)].map((_, i) => localStorage.key(i)).filter(key => /session/.test(key) || /positioning/.test(key)).length, 0, 'the link and what was never proven leave with the account');

// Every reader and writer in the app goes through the account storage.
for (const file of fs.readdirSync('client/src', { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name)))
  assert.doesNotMatch(fs.readFileSync('client/src/' + file, 'utf8'), /(?:localStorage|storage)\.\w+\(\s*['"`]crewcheck:amil/, file);
console.log('PASS: health plan choices are separate per account id, the unowned value is erased and account deletion removes them');
