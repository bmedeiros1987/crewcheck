import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

// Built application. Nearby places and the health plan search while another tab changes the account:
// list on screen, typed city, search and location still in progress. Fictional accounts, every API answered here.
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist = path.resolve('dist'), types = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' };
const server = http.createServer((req, res) => {
  let file = path.join(dist, path.normalize(new URL(req.url, 'http://localhost').pathname));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const accounts = { 'synthetic-A': { id: 'SYNTHETIC-A', name: 'Fictional A', role: 'user' }, 'synthetic-B': { id: 'SYNTHETIC-B', name: 'Fictional B', role: 'user' } };
let browser;
try {
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
  const scenario = async (name, category, run) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const state = { hold: false, held: [], geocodes: 0, plans: [], places: 'Synthetic place of A' };
    await context.route('**/*', async route => {
      const url = new URL(route.request().url()), token = String(route.request().headers().authorization || '').slice(7);
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname === '/api/auth/me' && state.offline) return route.fulfill({ status: 503, json: { ok: false } });
      if (url.pathname === '/api/auth/me') return accounts[token]
        ? route.fulfill({ json: { ok: true, authenticated: true, user: accounts[token], stayAlarmLease: { serverNow: Date.now(), sessionExpiresAt: Date.now() + (state.lease || 3_600_000) } } })
        : route.fulfill({ status: 401, json: { ok: false, code: 'AUTH_REQUIRED' } });
      if (url.pathname === '/api/maps/reverse-geocode') { state.geocodes++; const reply = () => route.fulfill({ json: { ok: true, address: 'Synthetic street', shortAddress: 'Synthetic street', city: 'City of A', state: 'DF' } }); return state.hold ? state.held.push(reply) : reply(); }
      if (url.pathname === '/api/places/search') { const body = { ok: true, places: [{ id: state.places, name: state.places, address: 'Synthetic address' }] }; const reply = () => route.fulfill({ json: body }); return state.hold ? state.held.push(reply) : reply(); }
      if (/amil/.test(url.pathname)) state.plans.push(url.search);
      return route.fulfill({ status: 503, json: { ok: false } });
    });
    await context.addInitScript(({ user, category }) => {
      if (!localStorage.getItem('synthetic-seeded')) { localStorage.setItem('synthetic-seeded', '1');
        localStorage.setItem('crewcheck_auth_token', 'synthetic-A'); localStorage.setItem('crewcheck_auth_user', JSON.stringify(user));
        localStorage.setItem('crewcheck:places-category', category); localStorage.setItem('crewcheck:places-mode', 'current');
        localStorage.setItem('crewcheck_last_geo', '1,2'); localStorage.setItem('crewcheck_last_geo_meta', JSON.stringify({ lat: 1, lng: 2, accuracy: 10, accountId: user.id, capturedAt: new Date().toISOString() }));
      }
      localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1');
      Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: resolve => { window.located = () => resolve({ timestamp: Date.now(), coords: { latitude: 3, longitude: 4, accuracy: 10 } }); }, watchPosition: () => 1, clearWatch() {} } });
    }, { user: accounts['synthetic-A'], category });
    const page = await context.newPage(); page.setDefaultTimeout(12000);
    await page.goto(origin + '/app'); await page.locator('.cz-app').waitFor();
    const open = async () => { await page.locator('.cz-app').waitFor(); await page.waitForTimeout(300); await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'gyms' }))); await page.locator('.cz-place-category-tabs').waitFor(); };
    await open();
    const amil = () => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(key => key.startsWith('crewcheck:amil')).sort().map(key => [key, localStorage.getItem(key)])));
    // Same tab, so no storage event: exactly the moment between another tab's write and its notice here.
    const halfway = () => page.evaluate(() => localStorage.setItem('crewcheck_auth_token', 'synthetic-B'));
    // A real second tab signs B in: token first, user after.
    const otherTab = async () => {
      const tab = await context.newPage(); await tab.route('**/blank', route => route.fulfill({ contentType: 'text/html', body: '' })); await tab.goto(origin + '/blank');
      await tab.evaluate(user => { localStorage.setItem('crewcheck_auth_token', 'synthetic-B'); localStorage.setItem('crewcheck_auth_user', JSON.stringify(user)); }, accounts['synthetic-B']); await tab.close();
    };
    await run({ page, state, open, amil, halfway, otherTab, text: () => page.locator('body').innerText(), city: page.getByPlaceholder('Ex.: Brasília') });
    await context.close(); console.log('ok ' + name);
  };

  await scenario('typed city', 'hospital', async ({ page, state, amil, halfway, otherTab, open, city }) => {
    await city.fill('First city'); await city.blur(); assert.deepEqual(await amil(), { 'crewcheck:amil:v2:synthetic-a:state': '', 'crewcheck:amil:v2:synthetic-a:city': 'First city' });
    await city.fill('Typed by A'); await halfway(); await city.blur(); await page.locator('.cc-amil-filter-grid select').first().selectOption('S450');
    assert.deepEqual(await amil(), { 'crewcheck:amil:v2:synthetic-a:state': '', 'crewcheck:amil:v2:synthetic-a:city': 'First city' }, 'half a change neither writes for A nor for B');
    state.offline = true; await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForFunction(() => document.querySelector('input[placeholder="Ex.: Brasília"]')?.value === '');
    assert.equal(await page.locator('.cc-amil-filter-grid select').first().inputValue(), 'S750', 'token of B with user of A reads nothing of A');
    state.offline = false;
    await otherTab(); await page.waitForFunction(() => JSON.parse(localStorage.getItem('crewcheck_auth_user')).id === 'SYNTHETIC-B'); await open();
    assert.equal(await city.inputValue(), ''); await city.fill('City of B'); await city.blur();
    assert.deepEqual(await amil(), { 'crewcheck:amil:v2:synthetic-a:state': '', 'crewcheck:amil:v2:synthetic-a:city': 'First city', 'crewcheck:amil:v2:synthetic-b:state': '', 'crewcheck:amil:v2:synthetic-b:city': 'City of B' });
  });
  await scenario('list on screen', 'pharmacy', async ({ page, state, halfway, otherTab, open, text }) => {
    await page.getByText('Synthetic place of A').first().waitFor(); state.places = 'Synthetic place of B'; state.hold = true;
    await halfway(); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForFunction(() => !document.body.innerText.includes('Synthetic place of A'));
    state.hold = false; for (const reply of state.held.splice(0)) await reply().catch(() => {});
    await otherTab(); await page.waitForTimeout(500); await open(); assert.doesNotMatch(await text(), /Synthetic place of A/);
  });
  await scenario('search in progress', 'pharmacy', async ({ page, state, halfway, text }) => {
    await page.getByText('Synthetic place of A').first().waitFor(); state.hold = true; state.places = 'Late place of A';
    await page.getByRole('button', { name: 'Pesquisar', exact: true }).click(); await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Pesquisando…'));
    await halfway(); assert.equal(state.held.length, 1); await state.held[0](); await page.waitForTimeout(400); assert.doesNotMatch(await text(), /Late place of A/, 'late answer is not shown');
  });
  await scenario('repeated search', 'pharmacy', async ({ page, state, text }) => {
    await page.getByText('Synthetic place of A').first().waitFor(); state.hold = true; const field = page.getByPlaceholder('Nome de farmácia ou referência');
    await field.fill('one'); state.places = 'Older answer'; await field.press('Enter'); await page.waitForTimeout(150); state.places = 'Newer answer'; await field.press('Enter'); await page.waitForTimeout(150);
    assert.equal(state.held.length, 2); await state.held[1](); await page.getByText('Newer answer').first().waitFor(); await state.held[0](); await page.waitForTimeout(300); assert.doesNotMatch(await text(), /Older answer/);
  });
  await scenario('location in progress', 'hospital', async ({ page, state, halfway, amil, text, city }) => {
    await page.getByRole('button', { name: 'Usar localização atual' }).click(); await page.waitForFunction(() => window.located); await halfway(); await page.evaluate(() => window.located()); await page.waitForTimeout(400);
    assert.equal(state.geocodes, 0, 'the position of A is not looked up in the session of B'); assert.doesNotMatch(await text(), /Busca ajustada/); assert.equal(await city.inputValue(), '');
    assert.deepEqual(await amil(), {}); assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('crewcheck_last_geo') || ''), /3/, 'nor kept');
  });
  await scenario('address in progress', 'hospital', async ({ page, state, halfway, amil, text, city }) => {
    state.hold = true; await page.getByRole('button', { name: 'Usar localização atual' }).click(); await page.waitForFunction(() => window.located); await page.evaluate(() => window.located());
    await page.waitForTimeout(400); assert.ok(state.held.length); await halfway(); for (const reply of state.held) await reply(); await page.waitForTimeout(400);
    assert.doesNotMatch(await text(), /Busca ajustada/); assert.equal(await city.inputValue(), ''); assert.deepEqual(await amil(), {}); assert.equal(await page.evaluate(() => localStorage.getItem('crewcheck_last_address') || ''), '');
  });
  await scenario('account confirmed only later', 'hospital', async ({ page, state, amil, open, city }) => {
    await city.fill('City of A'); await city.blur(); const kept = await amil(); state.offline = true; state.plans = []; await page.goto(origin + '/app'); await open();
    await page.getByText('Confirmando sua conta para usar o plano salvo').first().waitFor(); assert.deepEqual(state.plans, [], 'no hospital is searched with a plan that may not be the person\'s');
    assert.equal(await city.inputValue(), '', 'the server has not said whose session it is'); const plan = page.locator('.cc-amil-filter-grid select').first(); await plan.selectOption('S450'); await page.waitForTimeout(300); assert.ok(state.plans.length && state.plans.every(query => query.includes('S450')), 'the plan the person chose is searched'); await city.focus(); await city.blur(); assert.deepEqual(await amil(), kept);
    state.offline = false; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForFunction(() => document.querySelector('input[placeholder="Ex.: Brasília"]')?.value === 'City of A');
    assert.equal(await plan.inputValue(), 'S450', 'a choice made meanwhile is not lost'); assert.deepEqual(await amil(), { ...kept, 'crewcheck:amil:v2:synthetic-a:plan': 'S450' });
    // Searching with the plan on screen is a choice too: later filters search again.
    state.offline = true; state.plans = []; await page.goto(origin + '/app'); await open(); await page.getByText('Confirmando sua conta para usar o plano salvo').first().waitFor(); const region = page.locator('.cc-amil-filter-grid label').filter({ hasText: /^UF/ }).locator('select').first();
    await page.getByRole('button', { name: /^Pesquisar/ }).first().click(); await page.waitForTimeout(300); const asked = state.plans.length; assert.ok(asked); await region.selectOption('RJ'); await page.waitForTimeout(300); assert.ok(state.plans.length > asked);
    await page.evaluate(() => { window.dispatchEvent(new Event('crewcheck:auth-will-change')); }); // forgets that region
    // Coming from another category, whose search says nothing about the plan.
    await page.evaluate(() => localStorage.setItem('crewcheck:places-category', 'pharmacy')); state.offline = false; await page.goto(origin + '/app'); await open(); await page.getByText('Synthetic place of A').first().waitFor(); // the position is of A again
    state.offline = true; state.plans = []; await page.goto(origin + '/app'); await open(); await page.getByText('Synthetic place of A').first().waitFor();
    await page.getByRole('button', { name: /Hospita/ }).first().click(); await page.getByText('Confirmando sua conta para usar o plano salvo').first().waitFor(); await page.waitForTimeout(300); assert.deepEqual(state.plans, []);
    // Leaving the screen before the answer keeps the choice; a region set meanwhile is never mixed with the saved one.
    state.offline = true; await page.goto(origin + '/app'); await open();
    const uf = page.locator('.cc-amil-filter-grid label').filter({ hasText: /^UF/ }).locator('select').first(); await uf.selectOption('SP'); await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'cockpit' }))); await page.locator('.cz-place-category-tabs').waitFor({ state: 'detached' });
    state.offline = false; await open(); await page.waitForFunction(() => Object.values(localStorage).includes('SP')); assert.equal(await uf.inputValue(), 'SP'); assert.equal(await city.inputValue(), '', 'not the saved city of another state');
  });
  await scenario('places typed, car and location of another person', 'pharmacy', async ({ page, state, open, otherTab, text }) => {
    const add = async name => { await page.getByRole('button', { name: 'Não encontrei', exact: true }).click(); await page.locator('.cz-manual-place-form input').first().fill(name); await page.locator('.cz-manual-place-form button.primary').click(); await page.getByText(name).first().waitFor(); };
    await page.evaluate(() => { localStorage.setItem('crewcheck:manual-places-v1', JSON.stringify([{ id: 'old', name: 'Unowned old place', category: 'pharmacy' }]));
      localStorage.setItem('crewcheck_last_address', JSON.stringify({ accountId: 'SYNTHETIC-A', address: 'Address of A', shortAddress: 'Address of A', coordinates: { latitude: 1, longitude: 2 } }));
      localStorage.setItem('crewcheck_my_car_parking_position_v1', JSON.stringify({ accountId: 'SYNTHETIC-A', lat: 1, lng: 2, spot: 'Spot of A', savedAt: new Date().toISOString() })); });
    await add('Typed by A');
    const car = async () => { await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'mycar' }))); await page.locator('.cz-place-category-tabs').waitFor({ state: 'detached' }); await page.waitForTimeout(300); return page.evaluate(() => document.body.innerText + [...document.querySelectorAll('input,textarea')].map(field => field.value).join(' ')); };
    assert.match(await car(), /Spot of A/, 'A sees the own car');
    await page.goto(origin + '/app'); await open(); assert.match(await text(), /Typed by A/); assert.doesNotMatch(await text(), /Unowned old place/);
    // Expired session, then the demonstration: the user of A is still stored.
    const token = await page.evaluate(() => { localStorage.removeItem('crewcheck_auth_token'); localStorage.setItem('crewcheck_demo_mode_seen', '1'); return JSON.parse(localStorage.getItem('crewcheck_auth_user')).id; }); assert.equal(token, 'SYNTHETIC-A');
    await page.goto(origin + '/app'); await open(); assert.doesNotMatch(await text(), /Typed by A|Address of A/); assert.doesNotMatch(await car(), /Spot of A/); assert.match(await page.evaluate(() => localStorage.getItem('crewcheck_last_geo_meta') || ''), /SYNTHETIC-A/, 'kept for A'); await open(); assert.doesNotMatch(await text(), /1[.,]0+ *, *2[.,]0/, 'and not shown');
    await open(); await add('Typed in demonstration');
    await otherTab(); await page.goto(origin + '/app'); await open(); assert.doesNotMatch(await text(), /Typed by A|Typed in demonstration/); assert.doesNotMatch(await car(), /Spot of A/);
    // A again: the own list is back. What is typed while the server does not answer joins it afterwards.
    await page.evaluate(user => { localStorage.setItem('crewcheck_auth_token', 'synthetic-A'); localStorage.setItem('crewcheck_auth_user', JSON.stringify(user)); }, accounts['synthetic-A']); state.offline = true;
    await page.goto(origin + '/app'); await open(); assert.doesNotMatch(await text(), /Typed by A/); await add('Typed while waiting');
    state.offline = false; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.getByText('Typed by A').first().waitFor(); assert.match(await text(), /Typed while waiting/);
    await page.goto(origin + '/app'); await open(); assert.match(await text(), /Typed by A/); assert.match(await text(), /Typed while waiting/);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('session%3A')).length), 0, 'the waiting list left the device'); assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('crewcheck:manual-places:v2:synthetic-a')).length), 2, 'joined once');
    // Proven once, the same session opens its own records without a network.
    await page.evaluate(() => { localStorage.setItem('crewcheck:places-mode', 'layover'); localStorage.setItem('crewcheck:places-location', 'Hotel of A'); localStorage.setItem('crewcheck:places-origin-meta', JSON.stringify({ mode: 'layover', location: 'Hotel of A', selectedAt: new Date().toISOString(), accountId: 'SYNTHETIC-A' }));
      localStorage.setItem('crewcheck_my_car_parking_position_v1', JSON.stringify({ accountId: 'SYNTHETIC-A', lat: 1, lng: 2, spot: 'Spot of A', notes: 'Notes of A', savedAt: new Date().toISOString() })); });
    state.offline = true; await page.goto(origin + '/app'); await open(); assert.match(await text(), /Typed by A/); assert.match(await text(), /Hotel of A/); assert.match(await car(), /Spot of A/);
    // Before the app starts: a page already proven would write the link again.
    await page.addInitScript(() => { if (sessionStorage.getItem('forget')) { sessionStorage.removeItem('forget'); localStorage.removeItem('crewcheck_confirmed_session_v1'); } });
    // A device where this token was never proven: the car and the hotel arrive with the server's answer.
    await page.evaluate(() => sessionStorage.setItem('forget', '1')); await page.goto(origin + '/app'); await open(); assert.doesNotMatch(await text(), /Hotel of A|Typed by A/);
    state.offline = false; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.getByText('Hotel of A').first().waitFor();
    state.offline = true; await page.evaluate(() => sessionStorage.setItem('forget', '1')); await page.goto(origin + '/app'); await open(); assert.doesNotMatch(await car(), /Spot of A/);
    await page.locator('.cz-parking-form input').first().fill('Typed level');
    state.offline = false; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForFunction(() => (document.body.innerText + [...document.querySelectorAll('input,textarea')].map(field => field.value).join(' ')).includes('Spot of A'));
    assert.equal(await page.locator('.cz-parking-form input').first().inputValue(), 'Typed level', 'what is being typed is not replaced'); assert.equal(await page.locator('.cz-parking-form textarea').inputValue(), 'Notes of A', 'and the other fields arrive');
    // Deleted while a new mark is still being saved: the late save does not bring the car back.
    let save; const calls = []; await page.route('**/api/platform/parking', route => { const method = route.request().method(); calls.push(method); if (method === 'POST') { save = route; return; } return route.fulfill({ json: { ok: true, position: null } }); });
    await page.evaluate(() => { window.located = null; }); await page.getByRole('button', { name: 'Atualizar marcação' }).click(); await page.waitForFunction(() => window.located); await page.evaluate(() => window.located());
    for (let i = 0; i < 50 && !save; i++) await page.waitForTimeout(100); await page.getByRole('button', { name: 'Apagar marcação' }).click(); await page.waitForTimeout(200);
    const seen = calls.length; await save.fulfill({ json: { ok: true, position: JSON.parse(save.request().postData()) } }); await page.waitForTimeout(400);
    assert.deepEqual(calls.slice(seen), ['DELETE']); assert.equal(await page.evaluate(() => localStorage.getItem('crewcheck_my_car_parking_position_v1')), null);
  });
  await scenario('proof ended with the screen open', 'hospital', async ({ page, state, amil, open, city }) => {
    await city.fill('City of A'); await city.blur(); const kept = await amil(); assert.equal(kept['crewcheck:amil:v2:synthetic-a:city'], 'City of A');
    state.lease = 1500; await page.goto(origin + '/app'); await open(); await page.waitForTimeout(1800); state.offline = true;
    await city.fill('Without a proof'); await city.blur(); await page.waitForTimeout(300); assert.deepEqual(await amil(), kept, 'an expired proof writes nothing');
    state.lease = 0; state.offline = false; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForFunction(() => Object.values(localStorage).includes('Without a proof'));
    assert.equal((await amil())['crewcheck:amil:v2:synthetic-a:city'], 'Without a proof', 'the server answered for the same session');
  });
  await scenario('expired session and demonstration', 'hospital', async ({ page, amil, open, city }) => {
    await city.fill('City of A'); await city.blur(); const kept = await amil(); assert.equal(Object.keys(kept).length, 2);
    await page.evaluate(() => { localStorage.removeItem('crewcheck_auth_token'); localStorage.setItem('crewcheck_demo_mode_seen', '1'); }); await page.goto(origin + '/app'); await open();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('crewcheck_auth_user')).id), 'SYNTHETIC-A', 'the expired session leaves its user on the device');
    assert.equal(await city.inputValue(), ''); await city.fill('Typed in the demonstration'); await city.blur(); assert.deepEqual(await amil(), kept);
  });
  console.log('PASS: nearby places and the health plan search never carry a list, typed value, search or location to the next account; no outbound network');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
