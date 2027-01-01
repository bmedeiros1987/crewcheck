import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';

// The health plan chosen on a shared device belongs to one account id. Fictional accounts, in-memory storage, no network.
class MemoryStorage {
  data = new Map();
  get length() { return this.data.size; }
  key(index) { return [...this.data.keys()][index] ?? null; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
globalThis.localStorage = new MemoryStorage(); globalThis.sessionStorage = new MemoryStorage();
globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://fixture.invalid' }, setTimeout: (run, ms) => setTimeout(run, ms).unref(), clearTimeout }); globalThis.document = new EventTarget();
// The fictional server: it alone knows whose token it is.
const accounts = new Map(); let online = true, hold = null, lease = 3_600_000;
const answer = token => { const user = accounts.get(token), now = Date.now(); return !online ? Response.json({ ok: false }, { status: 503 }) : user
  ? Response.json({ ok: true, authenticated: true, user, stayAlarmLease: { serverNow: now, sessionExpiresAt: now + lease } }) : Response.json({ ok: false, code: 'AUTH_REQUIRED' }, { status: 401 }); };
globalThis.fetch = async (url, init) => { assert.equal(url, '/api/auth/me'); const token = init.headers.authorization.slice(7); if (hold) await hold; return answer(token); };
// The value of older versions names nobody: never shown, never moved and never lost. Every access to its keys is counted.
const fields = ['plan', 'care', 'state', 'city'], legacy = fields.map(field => 'crewcheck:amil-' + field), touched = [];
for (const key of legacy) localStorage.setItem(key, 'old ' + key);
for (const name of ['getItem', 'setItem', 'removeItem']) { const real = localStorage[name].bind(localStorage); localStorage[name] = (key, ...rest) => { if (legacy.includes(key) || /unowned/.test(key)) touched.push(name + ' ' + key); return real(key, ...rest); }; }
const bundled = await build({ stdin: { contents: `export * from './client/src/lib/healthPlanPreference'; export * from './client/src/lib/authClient'; export { confirmAccount, confirmedAccountId } from './client/src/lib/confirmedAccount'; export { eraseDeletedAccountRecords } from './client/src/lib/deletedAccountRecords';`, resolveDir: process.cwd(), loader: 'ts' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' },
  bundle: true, write: false, format: 'esm', platform: 'browser' });
const plan = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const storeToken = token => localStorage.setItem('crewcheck_auth_token', token), storeUser = (id, email) => localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, email }));
const confirm = async () => { await plan.getMe().catch(() => {}); };
const signIn = async (token, id, email) => { accounts.set(token, { id, email }); storeToken(token); storeUser(id, email); window.dispatchEvent(new Event('crewcheck:auth-changed')); await confirm(); };
const signOut = () => localStorage.removeItem('crewcheck_auth_token');
const read = field => plan.readHealthPlanSetting('crewcheck:amil-' + field, 'none');
const write = (field, value) => plan.writeHealthPlanSetting('crewcheck:amil-' + field, value);

// Two tabs open while a page on an older version saves another plan between the two: whatever the order, each value stays. Since nothing
// reads, moves or removes those keys, no order of the three can lose one, with or without room on the device.
const reopen = () => import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text + '\n//' + Math.random()).toString('base64'));
const raw = () => legacy.map(key => localStorage.data.get(key)), olderVersion = value => localStorage.data.set('crewcheck:amil-plan', value);
olderVersion('S450'); const firstTab = reopen(); olderVersion('S750'); await Promise.all([firstTab, reopen()]); assert.deepEqual(raw(), ['S750', ...legacy.slice(1).map(key => 'old ' + key)]);
olderVersion('S450'); await reopen(); const legacyBytes = raw(); assert.equal(legacyBytes[0], 'S450'); assert.deepEqual(touched, [], 'opening the app does not touch them');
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
plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.deepEqual(raw(), legacyBytes, 'what names nobody is not of the deleted account');
assert.equal(read('plan'), 'S750'); await signIn('token-A', 'A:1', 'a@fixture.invalid'); assert.equal(read('plan'), 'none');

// Token and user are two writes. Halfway through another tab's sign-in, the pair on the device names nobody.
await signIn('token-P', 'P', 'p@fixture.invalid'); write('plan', 'S450'); accounts.set('token-Q', { id: 'Q', email: 'q@fixture.invalid' });
const kept = JSON.stringify([...Array(localStorage.length)].map((_, i) => localStorage.key(i)).filter(key => key.startsWith('crewcheck:amil:v2:')).map(key => [key, localStorage.getItem(key)]));
const untouched = message => assert.equal(JSON.stringify([...Array(localStorage.length)].map((_, i) => localStorage.key(i)).filter(key => key.startsWith('crewcheck:amil:v2:')).map(key => [key, localStorage.getItem(key)])), kept, message);
// Without a proof a write asks the server again; here it does not answer.
const nobody = message => { online = false; assert.equal(read('plan'), 'none', message); assert.equal(write('plan', 'S750'), false, message); plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }, true); untouched(message); online = true; };
storeToken('token-Q'); nobody('token of Q, user of P'); storeToken('token-other'); assert.equal(plan.confirmedAccountId(), null);
online = false; assert.equal(write('plan', 'S450'), false); storeToken('token-Q'); // a choice waits only for its own session
online = false; await confirm(); nobody('and the server does not answer'); online = true;
await confirm(); assert.equal(plan.getStoredUser().id, 'Q'); assert.equal(read('plan'), 'none', 'the answer that corrects the user is not yet a proof'); untouched('nor a reason to write');
assert.equal(write('care', 'pediatric'), false); await confirm(); assert.equal(plan.confirmedAccountId(), 'q'); assert.equal(read('care'), 'pediatric', 'a choice of this very session is kept once proven'); assert.equal(plan.readHealthPlanSetting('crewcheck:amil-state', 'none'), 'none');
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
// The proof ends with its five minutes: nothing is read or written on it, and a choice asks the server again.
const settled = () => new Promise(resolve => setTimeout(resolve, 20)), realNow = Date.now, boundary = () => window.dispatchEvent(new Event('crewcheck:auth-will-change')), later = ms => { Date.now = () => realNow() + ms; };
await signIn('token-P2', 'P', 'p@fixture.invalid'); assert.equal(read('plan'), 'S450'); later(300_001); assert.equal(plan.confirmedAccountId(), null, 'expired proof'); nobody('expired proof, server silent'); await settled(); boundary();
assert.equal(write('plan', 'S750'), false); await settled(); assert.equal(plan.confirmedAccountId(), 'p', 'the choice renewed the proof'); assert.equal(read('plan'), 'S750'); write('plan', 'S450'); assert.equal(read('plan'), 'S450'); Date.now = realNow;
// The server's session deadline is shorter than five minutes: it counts.
await signIn('token-P2', 'P', 'p@fixture.invalid'); lease = 30; await confirm(); assert.equal(read('plan'), 'S450'); await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(plan.confirmedAccountId(), null, 'session deadline'); nobody('after the session deadline'); lease = 3_600_000; await settled(); boundary();
// The region of an address that waits is saved whole: the state of one place never keeps the city of another.
await confirm(); write('state', 'DF'); write('city', 'Synthetic city'); later(300_001); plan.rememberHealthPlanRegion('SP', ''); assert.equal(read('state'), 'none'); await settled(); assert.deepEqual([read('state'), read('city')], ['SP', '']);
plan.rememberHealthPlanRegion('SP', 'Other city'); plan.rememberHealthPlanRegion('SP', ''); assert.equal(read('city'), 'Other city'); localStorage.removeItem('crewcheck:amil:v2:p:state'); localStorage.removeItem('crewcheck:amil:v2:p:city'); Date.now = realNow;
// Same token and same user, but another generation: the old proof and what was waiting do not come back.
await confirm(); assert.equal(read('plan'), 'S450'); window.dispatchEvent(new Event('crewcheck:auth-will-change')); assert.equal(plan.confirmedAccountId(), null, 'auth-will-change'); nobody('same token, new generation'); await settled();
window.dispatchEvent(new Event('crewcheck:auth-will-change')); await confirm(); assert.equal(read('plan'), 'S450', 'what waited before the boundary was dropped'); untouched('and never written');
// A, then B, then A again with the very same token.
storeToken('token-Q'); storeUser('Q', 'q@fixture.invalid'); window.dispatchEvent(new Event('crewcheck:auth-changed')); nobody('B'); await settled();
storeToken('token-P2'); storeUser('P', 'p@fixture.invalid'); window.dispatchEvent(new Event('crewcheck:auth-changed')); assert.equal(plan.confirmedAccountId(), null, 'A is back, not yet proven'); assert.equal(read('plan'), 'none'); nobody('A back'); await settled(); boundary(); await confirm(); assert.equal(read('plan'), 'S450', 'nothing chosen before the way back was kept');
// Another getMe that fails or is refused ends the proof of the one before.
await confirm(); online = false; await confirm(); assert.equal(plan.confirmedAccountId(), null, 'no answer'); nobody('no answer'); await settled(); window.dispatchEvent(new Event('crewcheck:auth-will-change'));
await confirm(); assert.equal(read('plan'), 'S450'); accounts.delete('token-P2'); await confirm(); assert.equal(plan.confirmedAccountId(), null, 'revoked'); assert.equal(plan.getToken(), null); nobody('revoked'); assert.equal(plan.getStoredUser().id, 'P');
// Another account during the confirmation: the question about A proves nothing for B, and B asks its own.
await signIn('token-P4', 'P', 'p@fixture.invalid'); window.dispatchEvent(new Event('crewcheck:auth-will-change')); hold = new Promise(resolve => { release = resolve; }); const about = plan.confirmAccount();
storeToken('token-Q'); storeUser('Q', 'q@fixture.invalid'); window.dispatchEvent(new Event('crewcheck:auth-changed')); const mine = plan.confirmAccount(); hold = null; release(); assert.equal(await mine, true); await about; assert.equal(plan.confirmedAccountId(), 'q'); assert.equal(read('plan'), 'none'); untouched('B wrote nothing of A');
// The account was deleted and created again with the same e-mail: another id, another person.
await signIn('token-new', 'P-recreated', 'p@fixture.invalid'); assert.equal(plan.confirmedAccountId(), 'p-recreated'); assert.equal(read('plan'), 'none', 'same e-mail, new account'); storeUser(null, 'p@fixture.invalid'); nobody('only the e-mail'); await settled();
storeToken('token-new'); storeUser('P', 'p@fixture.invalid'); window.dispatchEvent(new Event('crewcheck:auth-changed')); nobody('token of the new account, user of the old one'); await settled(); await confirm(); assert.equal(read('plan'), 'none'); untouched('the old account is not reached by its e-mail');

// The location records of an account are in its own place: they go with the deleted account and only with it.
const records = ['crewcheck_last_address', 'crewcheck_last_geo', 'crewcheck_last_geo_meta', 'crewcheck_departure_area', 'crewcheck_my_car_parking_position_v1', 'crewcheck_platform_gym_checkins_local_v2', 'crewcheck_manual_route_origin', 'crewcheck_manual_route_account', 'crewcheck:places-mode', 'crewcheck:places-location', 'crewcheck:places-origin-meta'];
const own = (owner, text = owner) => records.map(key => [`crewcheck:personal:v1:${encodeURIComponent(owner.toLowerCase())}:${key}`, `${key} of ${text}`]), fill = entries => { for (const [key, value] of entries) localStorage.setItem(key, value); }, found = entries => entries.map(([key]) => localStorage.getItem(key)).filter(value => value !== null);
const places = owner => [['crewcheck:manual-places:v2:' + encodeURIComponent(owner.toLowerCase()), '[]']], others = ['B', 'A', 'A:1:x', 'A:10'].flatMap(owner => [...own(owner), ...places(owner)]);
// The single places of older versions, one owner beside the text of another, or nobody: what they hold is never proven, so it stays and the person is told.
const torn = owner => [['crewcheck_manual_route_account', owner], ['crewcheck_manual_route_origin', 'street of B'], ['crewcheck_last_geo_meta', JSON.stringify({ accountId: owner })], ['crewcheck_last_geo', '3,4'], ['crewcheck:places-origin-meta', JSON.stringify({ accountId: owner })], ['crewcheck:places-location', 'hotel of B'], ['crewcheck:places-mode', 'layover'], ['crewcheck_last_address', JSON.stringify({ accountId: owner, address: 'street of B' })], ['crewcheck_departure_area', JSON.stringify({ account: owner, code: 'BSB' })]];
for (const owner of ['A:1', 'a:1', 'B', '']) {
  fill([...own('A:1'), ...places('A:1'), ...others, ...torn(owner)]); const left = plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage);
  assert.deepEqual(found([...own('A:1'), ...places('A:1')]), []); assert.deepEqual(found(others), others.map(([, value]) => value)); assert.deepEqual(found(torn(owner)), torn(owner).map(([, value]) => value)); assert.deepEqual(left, { cleared: true, unidentified: true });
}
// Another tab, signed in as B, saves at every step of the deletion: nothing of it is lost.
const removeItem = localStorage.removeItem; let steps = 0; fill([...own('A:1'), ...torn('A:1')]);
localStorage.removeItem = key => { removeItem(key); fill([...own('B', 'B ' + ++steps), ...torn('B')]); }; plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); localStorage.removeItem = removeItem;
assert.ok(steps >= records.length); assert.deepEqual(found(own('A:1')), []); assert.deepEqual(found(own('B')), own('B', 'B ' + steps).map(([, value]) => value)); assert.deepEqual(found(torn('B')), torn('B').map(([, value]) => value));

// Every reader and writer in the app goes through the account storage.
for (const file of fs.readdirSync('client/src', { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name)))
  assert.doesNotMatch(fs.readFileSync('client/src/' + file, 'utf8'), /(?:localStorage|storage)\.\w+\(\s*['"`]crewcheck:amil/, file);
assert.deepEqual(raw(), legacyBytes, 'no account changed or erased what names nobody'); assert.deepEqual(touched, [], 'nor read it');
console.log('PASS: health plan choices are separate per account id, the unowned value is never touched and account deletion removes them');
