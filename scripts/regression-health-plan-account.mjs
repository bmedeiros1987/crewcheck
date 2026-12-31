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
globalThis.localStorage = new MemoryStorage();
// The value of older versions names nobody: erased when the app opens, never shown.
const fields = ['plan', 'care', 'state', 'city'];
for (const field of fields) localStorage.setItem('crewcheck:amil-' + field, 'old ' + field);
const bundled = await build({ stdin: { contents: `export * from './client/src/lib/healthPlanPreference'; export { eraseDeletedAccountRecords } from './client/src/lib/deletedAccountRecords';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'browser' });
const plan = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const signIn = (token, id, email) => { localStorage.setItem('crewcheck_auth_token', token); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, email })); };
const signOut = () => localStorage.removeItem('crewcheck_auth_token');
const read = field => plan.readHealthPlanSetting('crewcheck:amil-' + field, 'none');
const write = (field, value) => plan.writeHealthPlanSetting('crewcheck:amil-' + field, value);

for (const field of fields) assert.equal(localStorage.getItem('crewcheck:amil-' + field), null);
signIn('token-A', 'A:1', 'a@fixture.invalid');
for (const field of fields) assert.equal(read(field), 'none');

for (const [field, value] of [['plan', 'S450'], ['care', 'obstetric'], ['state', 'DF'], ['city', '']]) { assert.equal(write(field, value), true); assert.equal(read(field), value); }
signOut(); assert.equal(read('plan'), 'none', 'nobody signed in'); assert.equal(write('plan', 'S750'), false);
signIn('token-B', 'A', 'b@fixture.invalid');
for (const field of fields) assert.equal(read(field), 'none', 'another account: ' + field);
signIn('token-C', 'C', 'a@fixture.invalid'); assert.equal(read('plan'), 'none', 'reused e-mail, other id');
signIn('token-D', null, 'a@fixture.invalid'); assert.equal(read('plan'), 'none', 'an e-mail alone is not an owner'); assert.equal(write('plan', 'S750'), false);
signIn('token-A2', 'a:1', 'new@fixture.invalid'); assert.equal(read('plan'), 'S450', 'same person, new session');

// Without a choice in the search, the plan of the saved profile counts, and it follows later changes of the profile.
signIn('token-E', 'E', 'e@fixture.invalid');
plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S450' }); assert.equal(read('plan'), 'S450'); assert.equal(read('care'), 'none');
plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }); assert.equal(read('plan'), 'S750');
plan.rememberProfilePlan({}); plan.rememberProfilePlan(undefined); assert.equal(read('plan'), 'S750', 'an unreadable profile erases nothing');
write('plan', 'S450'); plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }); assert.equal(read('plan'), 'S450', 'a choice wins');
plan.rememberProfilePlan({ healthPlanProvider: 'Amil', healthPlanCode: 'S750' }, true); assert.equal(read('plan'), 'S750', 'saving the profile renews it');
plan.eraseDeletedAccountRecords('E', 'e@fixture.invalid', localStorage); assert.equal(read('plan'), 'none');
plan.rememberProfilePlan({ healthPlanProvider: 'Outro', healthPlanCode: 'X' }); assert.equal(read('plan'), 'none');

// Deleting the account removes its choices and leaves the others.
signIn('token-B', 'A', 'b@fixture.invalid'); write('plan', 'S750');
plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage);
assert.equal(read('plan'), 'S750'); signIn('token-A', 'A:1', 'a@fixture.invalid'); assert.equal(read('plan'), 'none');

// The location records name their owner too: they go with the deleted account and only with it.
const place = owner => { localStorage.setItem('crewcheck_last_address', JSON.stringify({ accountId: owner })); localStorage.setItem('crewcheck_last_geo', '1,2'); localStorage.setItem('crewcheck_last_geo_meta', JSON.stringify({ accountId: owner })); };
const places = () => ['crewcheck_last_address', 'crewcheck_last_geo', 'crewcheck_last_geo_meta'].filter(key => localStorage.getItem(key) !== null).length;
place('B'); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.equal(places(), 3);
place('a:1'); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.equal(places(), 0);
place('a@fixture.invalid'); plan.eraseDeletedAccountRecords('A:1', 'A@fixture.invalid', localStorage); assert.equal(places(), 0, 'saved before the account had an id');
localStorage.setItem('crewcheck_departure_area', JSON.stringify({ account: 'A:1', code: 'BSB' })); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); assert.equal(localStorage.getItem('crewcheck_departure_area'), null);
const typed = owner => { localStorage.setItem('crewcheck_manual_route_origin', 'Fictional street 1'); localStorage.setItem('crewcheck_manual_route_account', owner); plan.eraseDeletedAccountRecords('A:1', 'a@fixture.invalid', localStorage); return localStorage.getItem('crewcheck_manual_route_origin'); };
assert.equal(typed('B'), 'Fictional street 1'); assert.equal(typed(''), 'Fictional street 1'); assert.equal(typed('A:1'), null);

// Every reader and writer in the app goes through the account storage.
for (const file of fs.readdirSync('client/src', { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name)))
  assert.doesNotMatch(fs.readFileSync('client/src/' + file, 'utf8'), /(?:localStorage|storage)\.\w+\(\s*['"`]crewcheck:amil/, file);
console.log('PASS: health plan choices are separate per account id, the unowned value is erased and account deletion removes them');
