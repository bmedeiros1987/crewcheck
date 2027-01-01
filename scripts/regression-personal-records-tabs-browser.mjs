import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

// Two real tabs of one browser, sharing one device. A keeps saving and reading while B signs in, saves and reads too, without waiting for
// each other, and a third tab still on an older version writes the single places that it shared between accounts.
// Whatever the device ends up with, each account reads only what it wrote. Fictional accounts, answered here.
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const bundled = await build({ stdin: { contents: `import * as auth from './client/src/lib/authClient'; import * as records from './client/src/lib/confirmedAccount'; Object.assign(window, { app: { ...auth, ...records } });`, resolveDir: process.cwd(), loader: 'ts' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' }, bundle: true, write: false, format: 'iife', platform: 'browser' });
const users = { 'token-A': { id: 'A', name: 'Fictional A', role: 'user' }, 'token-B': { id: 'B', name: 'Fictional B', role: 'user' } };
const server = http.createServer((req, res) => {
  if (req.url === '/api/auth/me') {
    const user = users[String(req.headers.authorization || '').slice(7)], now = Date.now();
    res.writeHead(user ? 200 : 401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(user ? { ok: true, authenticated: true, user, stayAlarmLease: { serverNow: now, sessionExpiresAt: now + 3_600_000 } } : { ok: false, code: 'AUTH_REQUIRED' }));
  }
  res.writeHead(200, { 'content-type': req.url === '/app.js' ? 'application/javascript' : 'text/html' });
  res.end(req.url === '/app.js' ? bundled.outputFiles[0].text : '<!doctype html><title>fixture</title><script src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;

/** Runs in the page: signs in if asked to, then saves every kind of record, with the name of the account inside, until the time is over. */
const work = async ({ name, signIn, until }) => {
  const app = window.app, records = app.personalRecords, pause = () => new Promise(resolve => setTimeout(resolve, 0));
  if (signIn) { localStorage.setItem('crewcheck_auth_token', 'token-' + name); await pause(); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: name, name: 'Fictional ' + name, role: 'user' })); window.dispatchEvent(new Event('crewcheck:auth-changed')); await app.getMe().catch(() => {}); }
  let saved = 0, answers = 0; const wrong = [], other = name === 'A' ? 'B' : 'A';
  for (let round = 1; Date.now() < until; round++) {
    // The page of A is not told that another tab signed in: it goes on with its own screen until it notices by itself.
    const owner = app.recordOwner(), day = new Date().toISOString(), lat = (name === 'A' ? 10 : 20) + round / 100000, place = `${name} ${round}`;
    if (app.confirmedAccountId() !== name.toLowerCase()) { await pause(); continue; }
    records.set('crewcheck_manual_route_origin', place); records.set('crewcheck_manual_route_account', owner);
    records.set('crewcheck_last_geo', `${lat},1`); records.set('crewcheck_last_geo_meta', JSON.stringify({ accountId: owner, lat, lng: 1, capturedAt: day }));
    records.set('crewcheck:places-mode', 'layover'); records.set('crewcheck:places-location', place); records.set('crewcheck:places-origin-meta', JSON.stringify({ accountId: owner, mode: 'layover', location: place, selectedAt: day }));
    records.set('crewcheck_last_address', JSON.stringify({ accountId: owner, address: place, shortAddress: place, coordinates: { latitude: lat, longitude: 1 }, updatedAt: day }));
    records.set('crewcheck:manual-places:v2:' + encodeURIComponent(owner.toLowerCase()), JSON.stringify([{ id: name, name: place, category: 'gym' }]));
    saved++;
    // Read while the other tabs write: every answer is whole and of this account, or nothing.
    for (const key of ['crewcheck_manual_route_origin', 'crewcheck_manual_route_account', 'crewcheck_last_geo', 'crewcheck_last_geo_meta', 'crewcheck:places-location', 'crewcheck:places-origin-meta', 'crewcheck_last_address', 'crewcheck:manual-places:v2:' + owner.toLowerCase()]) for (let time = 0; time < 5; time++) {
      const answer = records.get(key, ''); if (answer) answers++;
      if (answer.startsWith(other) || answer.includes(`"${other}`) || answer.includes('old ') || (key === 'crewcheck_last_geo' && answer && !answer.startsWith(name === 'A' ? '10' : '20'))) wrong.push(key + ' ' + answer);
    }
    if (round % 7 === 0) records.set('crewcheck_manual_route_origin', '');
    if (round % 3 === 0) await pause();
  }
  return { saved, answers, wrong };
};
/** A page of an older version: one place per device, whoever is signed in. */
const older = async until => { for (let round = 1; Date.now() < until; round++) {
  for (const [key, value] of [['crewcheck_manual_route_origin', 'old street'], ['crewcheck_manual_route_account', round % 2 ? 'A' : 'B'], ['crewcheck_last_geo', '3,4'], ['crewcheck:places-mode', 'layover'], ['crewcheck:places-location', 'old hotel'], ['crewcheck_last_address', '{"shortAddress":"old address"}']]) localStorage.setItem(key, value);
  await new Promise(resolve => setTimeout(resolve, 0)); } };
/** What this account is answered, in a page opened again. */
const read = name => {
  const get = key => window.app.personalRecords.get(key, '');
  return { route: get('crewcheck_manual_route_origin'), geo: get('crewcheck_last_geo'), hotel: get('crewcheck:places-location'), address: get('crewcheck_last_address'), places: get('crewcheck:manual-places:v2:' + name.toLowerCase()), owner: window.app.recordOwner() };
};
const ownOnly = (found, name, message) => {
  const other = name === 'A' ? 'B' : 'A';
  for (const field of ['route', 'hotel']) assert.ok(!found[field].startsWith(other), `${message}: ${field} ${found[field]}`);
  assert.ok(!found.geo || found.geo.startsWith(name === 'A' ? '10' : '20'), `${message}: ${found.geo}`);
  for (const field of ['address', 'places']) assert.ok(!found[field].includes(`"${other}`), `${message}: ${found[field]}`);
  assert.equal(found.owner, name, message);
};
let browser;
try {
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
  let both = 0, answered = 0, during = 0;
  for (let round = 0; round < 25; round++) {
    const context = await browser.newContext(), first = await context.newPage(), second = await context.newPage(), third = await context.newPage();
    await first.goto(origin); await second.goto(origin); await third.goto(origin);
    const signIn = (page, name) => page.evaluate(async name => { localStorage.setItem('crewcheck_auth_token', 'token-' + name); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: name, name: 'Fictional ' + name, role: 'user' })); window.dispatchEvent(new Event('crewcheck:auth-changed')); await window.app.getMe(); }, name);
    await signIn(first, 'A');
    const until = Date.now() + 250, ofA = first.evaluate(work, { name: 'A', signIn: false, until });
    await new Promise(resolve => setTimeout(resolve, 20 + round * 4));
    const [byA, byB] = await Promise.all([ofA, second.evaluate(work, { name: 'B', signIn: true, until }), third.evaluate(older, until)]);
    assert.deepEqual([...byA.wrong, ...byB.wrong], [], 'read while the others write'); during += byA.answers + byB.answers; if (byA.saved && byB.saved) both++;
    const raw = await second.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => !key.startsWith('crewcheck_auth'))));
    assert.equal(raw['crewcheck:places-location'], 'old hotel', 'what names nobody is as the older version left it');
    for (const [key, value] of Object.entries(raw)) if (/^crewcheck:personal:v1:[ab]:/.test(key)) assert.ok(!(key.includes(':a:') ? /\bB\b|^20/ : /\bA\b|^10/).test(value) && !value.includes('old '), `${key}: ${value}`);
    for (const name of ['B', 'A', 'B']) {
      const page = name === 'A' ? first : second; await signIn(page, name); await page.goto(origin); await page.evaluate(() => window.app.getMe());
      const found = await page.evaluate(read, name); ownOnly(found, name, `round ${round}, ${name}`); if (found.places) answered++;
    }
    const after = await second.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => !key.startsWith('crewcheck_auth'))));
    assert.deepEqual(after, raw, 'reading, by whichever account, changes nothing on the device');
    await context.close();
  }
  assert.ok(both >= 15, `both tabs must really have saved in most rounds: ${both}`); assert.ok(answered > 0 && during > 1000, `the own records are answered: ${during}`);
  // The mixed device that such a moment can leave, seen by both accounts in real tabs.
  const context = await browser.newContext(), page = await context.newPage(); await page.goto(origin);
  for (const [name, other] of [['B', 'A'], ['A', 'B']]) {
    await page.evaluate(({ name, other }) => { localStorage.clear(); localStorage.setItem('crewcheck_manual_route_account', name); localStorage.setItem('crewcheck_manual_route_origin', other + ' street'); 
      localStorage.setItem('crewcheck_auth_token', 'token-' + name); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: name, role: 'user' })); }, { name, other });
    await page.goto(origin); await page.evaluate(() => window.app.getMe()); assert.equal((await page.evaluate(read, name)).route, '', `${name} is not answered the address of ${other}`);
  }
  console.log(`PASS: two real tabs, 25 rounds, both saving in ${both}, ${during} answers while the others wrote; each account read only its own records`);
} finally { await browser?.close(); server.close(); }
