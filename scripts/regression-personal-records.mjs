import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Address, position, car, typed places and flight searches kept on a shared device are opened only with the server's current
// proof of the account. Fictional accounts, in-memory storage, no network.
let full = false;
class MemoryStorage {
  data = new Map();
  get length() { return this.data.size; }
  key(index) { return [...this.data.keys()][index] ?? null; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { if (full && !key.startsWith('crewcheck_auth')) throw new Error('QuotaExceededError'); this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
globalThis.localStorage = new MemoryStorage(); globalThis.sessionStorage = new MemoryStorage(); globalThis.document = new EventTarget();
globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://fixture.invalid' }, setTimeout: (run, ms) => setTimeout(run, ms).unref(), clearTimeout });
const accounts = new Map(); let online = true, lease = 3_600_000, asked = 0;
globalThis.fetch = async (url, init) => {
  assert.equal(url, '/api/auth/me'); asked++;
  const user = accounts.get(init.headers.authorization.slice(7)), now = Date.now();
  return !online ? Response.json({ ok: false }, { status: 503 }) : user ? Response.json({ ok: true, authenticated: true, user, stayAlarmLease: { serverNow: now, sessionExpiresAt: now + lease } })
    : Response.json({ ok: false, code: 'AUTH_REQUIRED' }, { status: 401 });
};
const bundled = await build({ stdin: { contents: `export * from './client/src/lib/authClient'; export * from './client/src/lib/confirmedAccount';`, resolveDir: process.cwd(), loader: 'ts' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' }, bundle: true, write: false, format: 'esm', platform: 'browser' });
/** A page opened again: nothing of its memory is left. The old page leaves its listeners behind, which is harmless here. */
const restart = () => import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text + '\n//' + Math.random()).toString('base64'));
const event = name => window.dispatchEvent(new Event('crewcheck:' + name));
const pair = (token, id, email = id.toLowerCase().replace(':', '') + '@fixture.invalid') => { localStorage.setItem('crewcheck_auth_token', token); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, email })); };
const known = (token, id) => accounts.set(token, { id, email: id.toLowerCase().replace(':', '') + '@fixture.invalid' });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const realNow = Date.now, realPerformance = performance.now.bind(performance);
const later = ms => { Date.now = () => realNow() + ms; performance.now = () => realPerformance() + ms; };
const ADDRESS = 'crewcheck_last_address', CAR = 'crewcheck_my_car_parking_position_v1', PLACES = 'crewcheck:manual-places:v2:', FLIGHT = 'crewcheck_positioning_flight:', SEARCH = 'crewcheck_positioning_search:';
/** Where the app keeps a record of this account. A cleared one leaves only the time. */
const SHARED = ['crewcheck_last_address', 'crewcheck_my_car_parking_position_v1', 'crewcheck_platform_gym_checkins_local_v2', 'crewcheck_departure_area', 'crewcheck_last_geo', 'crewcheck_last_geo_meta', 'crewcheck_manual_route_origin', 'crewcheck_manual_route_account', 'crewcheck:places-mode', 'crewcheck:places-location', 'crewcheck:places-origin-meta'];
const at = (key, owner = 'B') => SHARED.includes(key) ? `crewcheck:personal:v1:${encodeURIComponent(owner.toLowerCase())}:${key}` : key;
const put = (key, value, owner) => localStorage.setItem(at(key, owner), value), kept = (key, owner) => { const value = localStorage.getItem(at(key, owner)); return value?.startsWith('\0cleared ') ? null : value; };
const device = (key, owner) => JSON.parse(kept(key, owner));
/** Everything that is not the session itself, byte by byte. */
const rest = () => JSON.stringify([...localStorage.data].filter(([key]) => !key.startsWith('crewcheck_auth')));
let app = await restart();
// The records as the app writes them.
const DAY = '2020-01-01T00:00:00Z', address = (accountId, text) => ({ accountId, text, address: 'Fictional street', shortAddress: 'Fictional', coordinates: { latitude: 1, longitude: 2 }, updatedAt: DAY });
const contextOf = (owner, id = 'leg', area = 'street') => JSON.stringify([owner, id, 'BSB', 'GRU', '10:00', '11:00', DAY, area]);
const searchOf = (contextId, more) => ({ contextId, eventId: JSON.parse(contextId)[1], status: 'none', checkedAt: DAY, expiresAt: DAY, message: 'none found', ...more });
const flightOf = (contextId, more) => ({ contextId, eventId: JSON.parse(contextId)[1], flightNumber: 'XX100', origin: 'BSB', destination: 'GRU', departureAt: DAY, arrivalAt: DAY, status: 'ok', source: 'fixture', confirmed: true, checkedAt: DAY, expiresAt: DAY, ...more });
const save = text => app.personalRecords.set(ADDRESS, JSON.stringify(address(app.recordOwner(), text)));
const shown = () => { const saved = JSON.parse(app.personalRecords.get(ADDRESS, 'null')); return saved && app.ownsRecord(saved.accountId) ? saved.text : null; };

// Other modules, free text and records of other people: none of them ever changes, whatever they contain.
const untouched = {
  crewcheck_notes_fixture: 'free text "accountId":"session:abc-1" and unproven:1 and "account":"A:1"', 'crewcheck:life:account:v2:b:x': '{"accountId":"session:abc-1"}', 'crewcheck:session:list': 'session:abc-1',
  'crewcheck_positioning_flight:["session:abc-1","leg"]': '{"contextId":"[\\"session:abc-1\\",\\"leg\\"]"}', 'crewcheck:manual-places:v2:session%3Aabc-1': '[{"id":"x"}]', 'crewcheck:manual-places:v2:b': '[{"id":"of B","name":"of B","category":"gym"}]', 'crewcheck:manual-places-v1': '[{"id":"old"}]',
  crewcheck_departure_area: '{ "account": "B", "code": "BSB" }', crewcheck_broken: '{"accountId":',
};
// The single places that older versions shared between accounts, even when they name the very account that is signed in, or a name beside the text of another.
Object.assign(untouched, { crewcheck_last_address: '{"accountId":"A:1","address":"street of B"}', crewcheck_my_car_parking_position_v1: '{"accountId":"B","lat":1,"lng":2,"spot":"old"}', crewcheck_last_geo: '1,2', crewcheck_last_geo_meta: '{"accountId":"A:1","lat":1,"lng":2,"capturedAt":"2020-01-01T00:00:00Z"}', crewcheck_manual_route_origin: 'old street of B', crewcheck_manual_route_account: 'A:1',
  'crewcheck:places-mode': 'layover', 'crewcheck:places-location': 'old hotel', 'crewcheck:places-origin-meta': '{"accountId":"B","mode":"layover","location":"old hotel","selectedAt":"2020-01-01T00:00:00Z"}', crewcheck_platform_gym_checkins_local_v1: '[1]' });
for (const [key, value] of Object.entries(untouched)) localStorage.setItem(key, value);
const same = message => { for (const [key, value] of Object.entries(untouched)) assert.equal(localStorage.getItem(key), value, `${message}: ${key}`); };

// Not proven: nothing is read from the device nor saved on it, and what is typed is of this page only.
known('token-A', 'A:1'); pair('token-A', 'A:1'); online = false;
put(ADDRESS, JSON.stringify(address('A:1', 'kept')), 'A:1'); let before = rest();
assert.equal(shown(), null); assert.equal(app.personalRecords.get(ADDRESS, 'none'), 'none', 'not even with an owner that matches the stored user');
save('typed'); assert.equal(shown(), 'typed'); assert.equal(rest(), before, 'nothing reaches the device'); assert.ok(!app.recordOwner().includes('token'));
app = await restart(); assert.equal(shown(), null, 'reload without a network'); assert.equal(rest(), before);
// The server confirms that very session: what it typed joins the account, record by record, and lists are joined.
const place = id => ({ id, name: id, category: 'gym' }), typedPlaces = items => app.personalRecords.set(PLACES + encodeURIComponent(app.recordOwner().toLowerCase()), JSON.stringify(items));
localStorage.setItem(PLACES + 'a%3A1', JSON.stringify([place('own'), place('both')]));
save('typed'); typedPlaces([place('new'), place('both')]); app.personalRecords.set('crewcheck_manual_route_origin', 'Street "1"'); app.personalRecords.set('crewcheck_manual_route_account', app.recordOwner());
const context = () => contextOf(app.recordOwner(), 'leg', 'a "quoted" text'); const waiting = context();
app.personalRecords.set(FLIGHT + waiting, JSON.stringify(flightOf(waiting, { note: `unproven:1 ${waiting}` }))); app.personalRecords.set(SEARCH + waiting, JSON.stringify(searchOf(waiting, { status: 'checking' })));
assert.equal(app.personalRecords.set('crewcheck_notes_fixture', 'x'), false, 'any other key is refused');
online = true; await app.getMe(); assert.equal(shown(), 'typed'); assert.equal(app.recordOwner(), 'A:1'); assert.deepEqual(device(ADDRESS, 'A:1'), address('A:1', 'typed'));
assert.deepEqual(device(PLACES + 'a%3A1').map(item => item.id), ['new', 'both', 'own']); assert.equal(kept('crewcheck_manual_route_account', 'A:1'), 'A:1'); assert.equal(kept('crewcheck_manual_route_origin', 'A:1'), 'Street "1"');
assert.deepEqual(device(FLIGHT + context()), flightOf(context(), { note: `unproven:1 ${waiting}` }), 'only the owner changes, never a text'); assert.equal(localStorage.getItem(SEARCH + context()), null, 'a search in progress does not block the next one');
assert.equal([...localStorage.data.keys()].filter(key => key.includes('unproven')).length, 0); same('proven');

// The proof ends (five minutes, or the server's own deadline): the device closes. The page keeps only what it wrote itself.
online = false; put(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: 'A:1', spot: 'kept' }), 'A:1'); assert.match(app.personalRecords.get(CAR), /kept/);
later(300_001); assert.equal(app.confirmedAccountId(), null); assert.equal(app.personalRecords.get(CAR, 'none'), 'none', 'after five minutes'); assert.equal(shown(), 'typed', 'typed in this very session');
before = rest(); save('offline'); assert.equal(rest(), before); await tick(); later(0); online = true; await app.getMe(); assert.equal(shown(), 'offline'); assert.equal(device(ADDRESS, 'A:1').text, 'offline');
lease = 1000; app = await restart(); await app.getMe(); assert.match(app.personalRecords.get(CAR), /kept/); online = false; later(1500); assert.equal(app.personalRecords.get(CAR, 'none'), 'none', 'the deadline of the server'); await tick(); lease = 3_600_000; later(0);
// Close to its end the proof is asked for again, at most once a minute, by whoever reads.
online = true; app = await restart(); await app.getMe(); asked = 0; app.personalRecords.get(CAR); assert.equal(asked, 0);
let told = 0; window.addEventListener('crewcheck:account-confirmed', () => told++);
later(241_000); assert.match(app.personalRecords.get(CAR), /kept/, 'the reading that renews it still answers'); app.personalRecords.get(CAR); await tick(); assert.deepEqual([asked, told], [1, 0]); later(480_000); assert.match(app.personalRecords.get(CAR), /kept/, 'renewed'); await new Promise(resolve => setTimeout(resolve, 0)); app.personalRecords.get(CAR); await tick(); later(0); await app.getMe();

// A reading halfway through another sign-in asks nothing: the answer would finish that sign-in here.
asked = 0; pair('token-other', 'A:1'); app.personalRecords.get(CAR); later(120_000); app.personalRecords.get(CAR); assert.equal(asked, 0); later(0); pair('token-A', 'A:1');
// Opened long before the first reading: the proof the app had is over, and the reading asks for another.
app = await restart(); app.personalRecords.get(CAR); assert.equal(asked, 0, 'the first question is of the app'); later(120_000); app.personalRecords.get(CAR); await tick(); assert.equal(asked, 1); assert.match(app.personalRecords.get(CAR), /kept/); later(0);

// Any end of the session drops what was typed, even when an identical token comes back (two sign-ins in the same second).
const drops = async (message, change) => {
  online = false; app = await restart(); pair('token-A', 'A:1'); before = rest(); save('typed before'); typedPlaces([place('typed before')]); const name = app.recordOwner();
  assert.equal(app.ownsRecord(name), true); await change(); pair('token-A', 'A:1'); assert.equal(shown(), null, message); assert.notEqual(app.recordOwner(), name, message); assert.equal(app.ownsRecord(name), false, message);
  online = true; await app.getMe(); assert.equal(shown(), 'offline', message); assert.equal(rest(), before, message);
};
await drops('auth-will-change', () => event('auth-will-change')); await drops('expired', () => event('auth-expired'));
known('token-B', 'B'); await drops('A, B and A again in this page', () => { event('auth-will-change'); pair('token-B', 'B'); event('auth-changed'); assert.equal(shown(), null); event('auth-will-change'); });
await drops('A, B and A again in another tab', () => { for (const token of ['token-B', 'token-A']) { localStorage.setItem('crewcheck_auth_token', token); window.dispatchEvent(Object.assign(new Event('storage'), { key: 'crewcheck_auth_token' })); } });
await drops('halfway through another sign-in', () => { pair('token-A', 'B'); assert.equal(shown(), null, 'token of A, user of B'); pair('token-B', 'A:1'); assert.equal(shown(), null, 'token of B, user of A'); });
// Proven, then revoked by the server with the token put back; then the account is created again with the same e-mail.
app = await restart(); await app.getMe(); assert.equal(shown(), 'offline'); accounts.delete('token-A'); await app.getMe().catch(() => {}); assert.equal(app.getToken(), null); assert.equal(shown(), null, 'the demonstration'); assert.equal(app.recordOwner(), 'demo');
pair('token-A', 'A:1'); assert.equal(app.personalRecords.get(CAR, 'none'), 'none', 'a revoked token put back'); await tick();
accounts.set('token-A', { id: 'A:2', email: 'a1@fixture.invalid' }); pair('token-A', 'A:1'); before = rest(); await app.getMe(); await app.getMe(); assert.equal(app.recordOwner(), 'A:2'); assert.equal(shown(), null, 'same e-mail, another account'); assert.equal(rest(), before, 'and nothing of the first is erased');
known('token-A', 'A:1'); app = await restart(); pair('token-A', 'A:1'); await app.getMe(); assert.equal(shown(), 'offline', 'its owner still has it');

// The demonstration and visitors never leave anything on the device, and never pass anything to an account.
event('auth-will-change'); localStorage.removeItem('crewcheck_auth_token'); before = rest(); save('demo'); assert.equal(shown(), 'demo'); assert.equal(rest(), before); pair('token-B', 'B'); await app.getMe(); assert.equal(shown(), null); assert.equal(rest(), before);
// B is proven: records of A are neither shown nor erased by a reading, and B deletes only its own.
app.personalRecords.remove(CAR); assert.equal(device(CAR, 'A:1').spot, 'kept', 'the car of A');
app.personalRecords.set(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: 'B', spot: 'of B' })); assert.equal(device(CAR).spot, 'of B'); assert.equal(device(CAR, 'A:1').spot, 'kept', 'each account has its own place'); app.personalRecords.remove(CAR); assert.equal(kept(CAR), null); assert.doesNotMatch(localStorage.getItem(at(CAR)), /of B|lat/, 'nothing personal is left');
// Deleted without a proof: it leaves when the account is confirmed.
app.personalRecords.set(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: 'B', spot: 'of B' })); online = false; app = await restart(); app.personalRecords.remove(CAR); assert.equal(device(CAR).spot, 'of B'); online = true; await app.getMe(); assert.equal(app.personalRecords.get(CAR, 'none'), 'none'); assert.equal(kept(CAR), null);

// B types, clears and saves its own: what A has is never read, taken over nor erased.
const ROUTE = 'crewcheck_manual_route_origin', WHO = 'crewcheck_manual_route_account', route = (text, page = app) => { page.personalRecords.set(ROUTE, text); if (text) page.personalRecords.set(WHO, page.recordOwner()); };
const routeOnDevice = owner => [kept(ROUTE, owner), kept(WHO, owner)], ofA = () => { put(ROUTE, 'street of A', 'A:1'); put(WHO, 'A:1', 'A:1'); }, sameA = message => assert.deepEqual(routeOnDevice('A:1'), ['street of A', 'A:1'], message);
ofA(); online = false; app = await restart(); route('typed'); const early = app.recordOwner(); route(''); online = true; await app.getMe(); app.personalRecords.get(ROUTE); sameA(); assert.equal(app.ownsRecord(early), true, 'a request made before the proof of this same session'); assert.equal(app.ownsRecord('unproven:999'), false);
route(''); sameA('nor with a proof'); assert.equal(app.personalRecords.get(ROUTE, 'none'), 'none', 'not even the text alone is answered to B');
// A device that refuses a write keeps what was there, tells the caller, and the page keeps the new one until there is room.
const write = localStorage.setItem; route('first of B'); localStorage.setItem = function (key, value) { if (/second of B|long note/.test(value)) throw new Error('QuotaExceededError'); return write.call(this, key, value); };
assert.equal(app.personalRecords.set(ROUTE, 'second of B'), false); assert.equal(app.personalRecords.get(ROUTE), 'second of B'); assert.deepEqual(routeOnDevice(), ['first of B', 'B']); sameA();
assert.equal(app.personalRecords.set(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: 'B', note: 'long note' })), false); assert.equal(device(CAR, 'A:1').spot, 'kept'); assert.match(app.personalRecords.get(CAR), /long note/, 'and the page keeps it'); app.personalRecords.remove(CAR);
localStorage.setItem = write; assert.equal(app.personalRecords.get(ROUTE), 'second of B'); assert.deepEqual(routeOnDevice(), ['second of B', 'B'], 'room again');
// Cleared without a proof, it does not come back with the proof.
online = false; app = await restart(); route(''); online = true; await app.getMe(); assert.equal(app.personalRecords.get(ROUTE, 'none'), 'none'); assert.equal(kept(ROUTE), null); sameA();
// A reading that found nothing while there was no proof is told when one comes back, whoever asked for it, and only once.
await tick(); app = await restart(); app.personalRecords.get(CAR); await app.getMe(); await tick(); told = 0; app.personalRecords.get(CAR); await tick(); app.personalRecords.get(CAR); await tick(); assert.equal(told, 1);
// A deletion that waited leaves the device with the proof, even if no screen reads anything afterwards.
put(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: 'B', spot: 'old' })); online = false; app = await restart(); app.personalRecords.remove(CAR); assert.equal(device(CAR).spot, 'old'); online = true; await app.confirmAccount(); assert.equal(kept(CAR), null);
// Two pages of B: the record that waited does not replace the newer one, and a future date proves nothing.
const mark = (page, spot, savedAt) => page.personalRecords.set(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: page.recordOwner(), spot, savedAt }));
for (const [there, kept] of [['2021-01-01T00:00:00Z', 'there'], ['2019-01-01T00:00:00Z', 'waiting'], ['2999-01-01T00:00:00Z', 'waiting']]) { online = false; app = await restart(); mark(app, 'waiting', '2020-01-01T00:00:00Z'); put(CAR, JSON.stringify({ lat: 1, lng: 2, accountId: 'B', spot: 'there', savedAt: there })); online = true; await app.getMe(); app.recordOwner(); assert.equal(device(CAR).spot, kept); }
assert.equal(app.personalRecords.onDevice(), true); app.personalRecords.set('crewcheck_departure_travel_v2:["B","street","BSB"]', '30'); assert.equal(localStorage.getItem('crewcheck_departure_travel_v2:["B","street","BSB"]'), '30');

// The gate is the same for reading, writing and deleting: an exact key, with the proven owner in it, and a value with the shape of its record.
const foreign = { 'crewcheck:manual-places:v2:a%3A1': '[{"id":"of A"}]', 'crewcheck_departure_travel_v2:["A:1","street","BSB"]': '40', 'crewcheck_positioning_flight:["A:1","leg"]': JSON.stringify({ contextId: '["A:1","leg"]' }), 'crewcheck_positioning_search:["A:1","leg"]': JSON.stringify({ contextId: '["A:1","leg"]' }),
  'crewcheck:manual-places:v2:unproven%3A1': '[{"id":"?"}]', 'crewcheck_positioning_flight:["unproven:1","leg"]': JSON.stringify({ contextId: '["unproven:1","leg"]' }), 'crewcheck:manual-places:v2:': '[]', 'crewcheck:manual-places:v2:%': '[]', 'crewcheck:manual-places:v2:B': '[]', 'crewcheck:manual-places:v2:b/x': '[]',
  'crewcheck_departure_travel_v2:': '1', 'crewcheck_departure_travel_v2:["B"': '1', 'crewcheck_departure_travel_v2:["B"]': '1', 'crewcheck_departure_travel_v2: ["B","x"]': '1', 'crewcheck_departure_travel_v2:["b","x"]': '1', 'crewcheck_departure_travel_v2:{"0":"B"}': '1', 'crewcheck_departure_travel_v2:[["B"],"x"]': '1',
  crewcheck_unrelated_note: '{"accountId":"B"}', toString: 'x', constructor: 'x', crewcheck_auth_note: 'B' };
const gate = message => { for (const [key, value] of Object.entries(foreign)) { assert.equal(app.personalRecords.get(key, 'none'), 'none', `${message}: get ${key}`); assert.equal(app.personalRecords.set(key, value.replace('of A', 'of B')), false, `${message}: set ${key}`); app.personalRecords.set(key, ''); app.personalRecords.remove(key); assert.equal(localStorage.getItem(key), value, `${message}: ${key}`); } };
for (const [key, value] of Object.entries(foreign)) localStorage.setItem(key, value);
app = await restart(); await app.getMe(); assert.equal(app.recordOwner(), 'B'); gate('proven'); online = false; app = await restart(); app.recordOwner(); localStorage.setItem('crewcheck_auth_token', 'token-B'); const mineNow = app.recordOwner(); gate('not proven, ' + mineNow); online = true; await app.getMe(); app.recordOwner(); gate('proven later'); for (const key of Object.keys(foreign)) assert.equal(localStorage.getItem(key), foreign[key]);
// An owned key whose value is not of this account, or not what the record looks like, is not answered, and a value like that is not saved.
for (const [key, value] of [[ADDRESS, '[]'], [ADDRESS, '{"text":"x"}'], [ADDRESS, '{"accountId":"A:1"}'], [ADDRESS, '{"accountId":'], ['crewcheck_last_geo', 'x'], ['crewcheck:places-mode', 'x'], [WHO, 'A:1'], [PLACES + 'b', '{}'], ['crewcheck_departure_travel_v2:["B","x"]', 'x'], [FLIGHT + '["B","x"]', '{"contextId":"[\\"A:1\\",\\"x\\"]"}'], ['crewcheck_platform_gym_checkins_local_v2', '{"accountId":"B"}']]) {
  const place = at(key), old = localStorage.getItem(place); assert.equal(app.personalRecords.set(key, value), false, key + value); assert.equal(localStorage.getItem(place), old); localStorage.setItem(place, value); assert.equal(app.personalRecords.get(key, 'none'), 'none', key + value); assert.equal(localStorage.getItem(place), value); if (old === null) localStorage.removeItem(place); else localStorage.setItem(place, old);
}
const HOTEL = 'crewcheck:places-location', MODE = 'crewcheck:places-mode', META = 'crewcheck:places-origin-meta', hotel = (place, mode) => { app.personalRecords.set(MODE, mode); app.personalRecords.set(HOTEL, place); app.personalRecords.set(META, JSON.stringify({ accountId: app.recordOwner(), mode, location: place, selectedAt: DAY })); };
hotel('', 'current'); assert.equal(app.personalRecords.get(HOTEL, 'none'), 'none'); hotel('Hotel of B', 'layover'); assert.deepEqual([app.personalRecords.get(HOTEL), app.personalRecords.get(MODE)], ['Hotel of B', 'layover']); same('shared places');
for (const key of Object.keys(foreign)) localStorage.removeItem(key); localStorage.setItem(PLACES + 'b', untouched[PLACES + 'b']);

// Deleted before the proof: the deletion is of that same record of the account that is confirmed, and of no other.
for (const end of ['B', 'none']) {
  const scoped = owner => [PLACES + encodeURIComponent(owner.toLowerCase()), SEARCH + contextOf(owner), FLIGHT + contextOf(owner), `crewcheck_departure_travel_v2:${JSON.stringify([owner, 'street', 'BSB'])}`];
  const content = key => key.startsWith(PLACES) ? JSON.stringify([place('x')]) : key.startsWith(SEARCH) ? JSON.stringify(searchOf(key.slice(SEARCH.length))) : key.startsWith(FLIGHT) ? JSON.stringify(flightOf(key.slice(FLIGHT.length))) : '40';
  const others = [...scoped('A:1'), SEARCH + contextOf('B', 'other leg'), FLIGHT + contextOf('B', 'leg', 'other street')];
  for (const key of [...scoped('B'), ...others]) localStorage.setItem(key, content(key));
  online = false; app = await restart(); pair('token-B', 'B'); before = rest(); const names = scoped(app.recordOwner());
  for (const key of names) { assert.equal(app.personalRecords.set(key, content(key)), true, key); app.personalRecords.remove(key); assert.equal(app.personalRecords.get(key, 'none'), 'none'); }
  for (const key of [SEARCH + '["' + app.recordOwner() + '"', SEARCH + JSON.stringify([app.recordOwner(), 'leg']), ...scoped('B')]) app.personalRecords.remove(key);
  assert.equal(rest(), before, 'nothing leaves without a proof'); if (end === 'none') event('auth-will-change');
  online = true; await app.getMe(); app.recordOwner();
  for (const key of scoped('B')) assert.equal(localStorage.getItem(key), end === 'B' ? null : content(key), `${end}: ${key}`);
  for (const key of others) assert.equal(localStorage.getItem(key), content(key), key);
  assert.equal([...localStorage.data.keys()].filter(key => key.includes('unproven')).length, 0);
  for (const key of [...scoped('B'), ...others]) localStorage.removeItem(key);
}
localStorage.setItem(PLACES + 'b', untouched[PLACES + 'b']);

// Each record has its own shape. Every change below makes it something the app never writes: neither saved nor answered, and left as it is.
const refused = (key, value, message) => { const place = at(key), old = localStorage.getItem(place), text = typeof value === 'string' ? value : JSON.stringify(value); assert.equal(app.personalRecords.set(key, text), false, message); assert.equal(localStorage.getItem(place), old); localStorage.setItem(place, text); assert.equal(app.personalRecords.get(key, 'none'), 'none', message); assert.equal(localStorage.getItem(place), text); if (old === null) localStorage.removeItem(place); else localStorage.setItem(place, old); };
const GEO = 'crewcheck_last_geo', GEO_META = 'crewcheck_last_geo_meta', GYM = 'crewcheck_platform_gym_checkins_local_v2', entry = { gymName: 'Gym', checkedInAt: DAY, expiresAt: DAY };
const shapes = [
  [ADDRESS, address('B', 'x'), { address: 1, shortAddress: '', coordinates: { latitude: 91, longitude: 0 }, updatedAt: 'x', city: {} }], [CAR, { accountId: 'B', lat: 1, lng: 2, savedAt: DAY }, { lat: null, lng: 181, savedAt: 'x', spot: {}, notes: 1 }],
  ['crewcheck_departure_area', { account: 'B', code: 'BSB', at: 1 }, { code: '', at: '1' }], [GEO_META, { accountId: 'B', lat: 1, lng: 2, capturedAt: DAY }, { lat: 'x', lng: undefined, capturedAt: 5 }],
  ['crewcheck:places-origin-meta', { accountId: 'B', mode: 'current', location: '', selectedAt: DAY }, { mode: 'x', location: null, selectedAt: '' }], [GYM, { accountId: 'B', entries: [entry] }, { entries: [{ ...entry, gymName: 1 }] }], [GYM, { accountId: 'B', entries: [] }, { entries: {} }],
  [SEARCH + contextOf('B'), searchOf(contextOf('B')), { contextId: contextOf('A:1'), eventId: 'other', status: 'x', checkedAt: 1, expiresAt: undefined, message: undefined, source: {} }],
  [FLIGHT + contextOf('B'), flightOf(contextOf('B')), { contextId: contextOf('B', 'other'), eventId: undefined, flightNumber: '', origin: 1, destination: null, departureAt: 'x', arrivalAt: undefined, confirmed: 'true', checkedAt: '', expiresAt: 0 }],
];
for (const [key, valid, wrong] of shapes) {
  const old = localStorage.getItem(at(key)); assert.equal(app.personalRecords.set(key, JSON.stringify(valid)), true, key); assert.deepEqual(JSON.parse(app.personalRecords.get(key)), valid); app.personalRecords.remove(key); if (old !== null) localStorage.setItem(at(key), old);
  for (const [field, value] of Object.entries(wrong)) refused(key, { ...valid, [field]: value }, `${key} ${field}`);
}
for (const value of ['1', '1,2,3', '91,0', '0,181', ',', 'NaN,1']) refused(GEO, value, GEO + value);
for (const value of ['4', '301', '40.5', '']) if (value) refused('crewcheck_departure_travel_v2:["B","street","BSB"]', value, value);
for (const value of [[1], [{}], [{ name: 'x' }], [{ category: 'gym' }], [{ name: 'x', category: 'gym', address: {} }]]) assert.equal(app.personalRecords.set(PLACES + 'b', JSON.stringify(value)), false, JSON.stringify(value));
localStorage.setItem(PLACES + 'b', JSON.stringify([1, { id: 'broken' }, place('good')])); assert.deepEqual(JSON.parse(app.personalRecords.get(PLACES + 'b')), [place('good')], 'a broken item neither appears nor hides the others'); localStorage.setItem(PLACES + 'b', untouched[PLACES + 'b']);
// A key is of a flight or a travel time only with every part of it, each of its kind.
const parts = JSON.parse(contextOf('B'));
for (const wrong of [parts.slice(0, 2), parts.slice(0, 7), [...parts, 'x'], ['B', null, ...parts.slice(2)], ['B', 'leg', 1, ...parts.slice(3)], [...parts.slice(0, 7), { a: 1 }], [['B'], ...parts.slice(1)], [...parts.slice(0, 6), null, 'street']]) { const contextId = JSON.stringify(wrong); refused(SEARCH + contextId, { ...searchOf(contextOf('B')), contextId, eventId: wrong[1] }, contextId); refused(FLIGHT + contextId, { ...flightOf(contextOf('B')), contextId, eventId: wrong[1] }, contextId); }
for (const wrong of [['B', 'street'], ['B', 'street', 'BSB', 'x'], ['B', 'Street 1', 'BSB'], ['B', 1, 'BSB'], ['B', 'street', '']]) refused('crewcheck_departure_travel_v2:' + JSON.stringify(wrong), '40', JSON.stringify(wrong));

// Another tab writes between the proof and the answer. Every step this page takes on the device is a moment when the other one can write:
// in each of them the other account saves everything it has, and then clears it. The answer is of B or nothing, and A keeps its bytes.
const GYMS = JSON.stringify({ accountId: 'A:1', entries: [entry] }), everythingOf = owner => [[ROUTE, `street of ${owner}`], [WHO, owner], [HOTEL, `hotel of ${owner}`], [MODE, 'layover'], [META, JSON.stringify({ accountId: owner, mode: 'layover', location: `hotel of ${owner}`, selectedAt: DAY })],
  [GEO, owner === 'B' ? '5,6' : '3,4'], [GEO_META, JSON.stringify({ accountId: owner, lat: owner === 'B' ? 5 : 3, lng: owner === 'B' ? 6 : 4, capturedAt: DAY })], [ADDRESS, JSON.stringify(address(owner, `street of ${owner}`))], [CAR, JSON.stringify({ accountId: owner, lat: 1, lng: 2, spot: `of ${owner}` })], [GYM, GYMS.replace('A:1', owner)], ['crewcheck_departure_area', JSON.stringify({ account: owner, code: owner === 'B' ? 'GRU' : 'BSB', at: 1 })]];
const real = { getItem: localStorage.getItem, setItem: localStorage.setItem, removeItem: localStorage.removeItem };
/** Runs the action and, at its nth step on the device, lets the other tab do its part. Returns false when the action has fewer steps. */
const between = (nth, other, action) => {
  let step = 0, done = false; const wrap = name => function (...args) { const out = real[name].apply(this, args); if (!done && /personal|crewcheck_(?!auth)|places-/.test(args[0]) && ++step === nth) { done = true; Object.assign(localStorage, real); other(); for (const each of Object.keys(real)) localStorage[each] = wrap(each); } return out; };
  for (const name of Object.keys(real)) localStorage[name] = wrap(name); try { action(); } finally { Object.assign(localStorage, real); } return done;
};
const olderTab = owner => () => { for (const [key, value] of everythingOf(owner)) localStorage.setItem(key, value); }, saveA = () => { for (const [key, value] of everythingOf('A:1')) put(key, value, 'A:1'); };
const ofAnother = () => JSON.stringify([...localStorage.data].filter(([key]) => key.startsWith('crewcheck:personal:v1:a%3A1:')));
saveA(); const bytesOfA = ofAnother(); let moments = 0;
for (const [key, value] of everythingOf('B')) for (const change of [saveA, olderTab('A:1'), olderTab('B')]) for (const action of ['get', 'set', 'remove', 'full'])
  for (let nth = 1; nth < 30; nth++) {
    app.personalRecords.set(key, value); let answer = null;
    const ran = between(nth, change, () => {
      if (action === 'get') answer = app.personalRecords.get(key); else if (action === 'remove') app.personalRecords.remove(key);
      else { full = action === 'full'; app.personalRecords.set(key, value); full = false; }
    });
    if (action === 'get') assert.equal(answer, value, `${key}, moment ${nth}`);
    assert.equal(app.personalRecords.get(key, 'none'), action === 'remove' ? 'none' : value, `${action} ${key}, moment ${nth}`); assert.equal(ofAnother(), bytesOfA, `${action} ${key}, moment ${nth}: A`);
    if (!ran) break; moments++;
  }
assert.ok(moments >= 130, `moments tried: ${moments}`); for (const [key, value] of Object.entries(untouched)) localStorage.setItem(key, value);
// A save that fails never brings back what another tab of the same account cleared meanwhile, nor what it saved.
for (const [key, value] of everythingOf('B')) for (const now of [null, 'x']) {
  app.personalRecords.set(key, value); localStorage.setItem = function (name, text) { if (name !== at(key)) return write.call(this, name, text); if (now === null) this.removeItem(name); else write.call(this, name, now); throw new Error('QuotaExceededError'); };
  assert.equal(app.personalRecords.set(key, value), false, key); localStorage.setItem = write; assert.equal(localStorage.getItem(at(key)), now, `${key}: as the other tab left it`); app.personalRecords.remove(key);
}
// Typed without a proof here, then cleared in another tab of the same account: it does not come back. Typed after that, it is saved.
for (const [typedFirst, expected] of [[true, null], [false, 'typed here']]) {
  online = true; const other = await restart(); await other.getMe(); other.recordOwner(); const mineToo = await restart(); online = false; if (typedFirst) mineToo.personalRecords.set(ROUTE, 'typed here'); await tick();
  put(ROUTE, 'old'); other.personalRecords.remove(ROUTE); await tick(); if (!typedFirst) mineToo.personalRecords.set(ROUTE, 'typed here'); online = true; await mineToo.getMe(); mineToo.recordOwner(); assert.equal(kept(ROUTE), expected); assert.equal(mineToo.personalRecords.get(ROUTE, 'none'), expected ?? 'none');
}
app = await restart(); await app.getMe(); app.recordOwner();

// A device without room: what was typed stays readable and reaches the device later.
online = false; app = await restart(); save('no room'); typedPlaces([place('no room')]); full = true; online = true; await app.getMe();
assert.equal(shown(), 'no room'); assert.deepEqual(JSON.parse(app.personalRecords.get(PLACES + 'b')).map(item => item.id), ['no room', 'of B']); assert.equal(app.personalRecords.set(CAR, '{}'), false);
full = false; untouched[PLACES + 'b'] = JSON.stringify([place('no room'), place('of B')]); assert.equal(shown(), 'no room'); assert.equal(device(ADDRESS).text, 'no room'); assert.equal(ofAnother(), bytesOfA); same('at the end');
console.log('PASS: personal records of the device open only with the current proof of the account, and nothing else is touched');
