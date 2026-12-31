import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

// Actual React component, hook, auth reads and API client. All APIs/contacts are fictional;
// no application server, credentials, database or outbound network is used.
const require = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url);
const { chromium } = require('playwright');
const bundled = await build({
  stdin: { contents: `import React from 'react'; import { createRoot } from 'react-dom/client';
    import View from './client/src/components/v1391/EmergencyCenterView';
    import { getMe } from './client/src/lib/authClient'; import { rememberConfirmedAccount } from './client/src/lib/confirmedAccount';
    let root; window.remount = () => { root?.unmount(); root = createRoot(document.getElementById('root')); root.render(<View/>); };
    // The app does it before opening any screen: the server says whose token this is.
    window.confirmAccount = () => getMe().then(rememberConfirmedAccount).catch(() => {}); window.remount();`,
    resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' },
  plugins: [{ name: 'fixture-chrome', setup(builder) {
    builder.onResolve({ filter: /\.css$/ }, () => ({ path: 'css', namespace: 'fixture' }));
    builder.onResolve({ filter: /^@\/components\/v139\/Shell$/ }, () => ({ path: 'shell', namespace: 'fixture' }));
    builder.onResolve({ filter: /^sonner$/ }, () => ({ path: 'toast', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({ contents: name === 'css' ? '' : name === 'shell'
      ? 'export const V139Header = () => null;'
      : `const record = (type, text) => { window.toasts ||= []; window.toasts.push({type,text}); }; const show = type => (text, options = {}) => { if (type === 'warning' && (options.duration !== Infinity || !options.closeButton)) throw new Error('warning must stay until dismissed'); if (type === 'warning') window.closeWarning = options.onDismiss; const id = options.id ?? record.next++; (window.screen_ ||= {})[id] = text; record(type, text); return id; }; record.next = 1; export const toast = { error: show('error'), success: show('success'), info: show('info'), warning: show('warning') };`, loader: 'js' }));
    builder.onResolve({ filter: /^@\// }, ({ path: name }) => ({ path: path.resolve('client/src', name.slice(2) + '.ts') }));
  } }],
});
const server = http.createServer((req, res) => {
  if (req.url === '/fixture.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundled.outputFiles[0].text); }
  res.setHeader('content-type', 'text/html'); res.end('<div id="root"></div><script src="/fixture.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const fixtureAlert = (alertId, name) => ({ alertId, kind: 'security', createdAt: '2026-10-07T00:00:00Z', sent: 1, failed: 0, recipients: [{ name, source: 'saved-contact', ok: true }] });
const accounts = { A: [fixtureAlert('old-A', 'Recipient A old'), fixtureAlert('recent-A', 'Recipient A recent')], B: [fixtureAlert('only-B', 'Recipient B')] };
let closeNotice = {}, failProfile = false, failList = false, malformed = false, failClose = false, closeAlready = false, holdNext = false, held, releaseHeld;
const posts = [], gets = [];
let confirming = false; // whether the server answers whose token it is
const medical = { A: { allergies: 'Synthetic A', healthPlanProvider: 'Amil', healthPlanCode: 'S450' }, B: { allergies: 'Synthetic B' } };
const savedPreferences = { A: { includeLocation: false }, B: { includeLocation: false } };
const writes = [];
let holdWrite = '', writeStarted, releaseWrite;
let delayedClose, delayedB, allowSyntheticSend = false;
const syntheticSends = [];
try {
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addCookies([{ name: 'crewcheck_auth_token', value: 'B', url: origin }]);
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const bearer = request.headers().authorization?.replace('Bearer ', '');
    const cookie = request.headers().cookie?.match(/crewcheck_auth_token=([^;]+)/)?.[1];
    const token = bearer || cookie; // Match requestToken: Bearer takes precedence.
    const ok = payload => route.fulfill({ contentType: 'application/json', body: JSON.stringify(payload) });
    if (url.pathname === '/api/auth/me') return !confirming ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }) : ok({ ok: true, authenticated: true, user: { id: token, email: `${token.toLowerCase()}@fixture.invalid` }, stayAlarmLease: { serverNow: Date.now(), sessionExpiresAt: Date.now() + 3_600_000 } });
    for (const gate of [delayedClose, delayedB]) {
      if (gate && !gate.used && gate.token === token && gate.path === url.pathname && gate.method === request.method()) {
        gate.used = true; gate.started(); await new Promise(resolve => { gate.resume = resolve; });
        if (gate.fail) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, message: 'Synthetic delayed failure' }) });
      }
    }
    if (url.pathname.endsWith('/active')) {
      gets.push(token);
      const snapshot = structuredClone(accounts[token] || []);
      if (holdNext) { holdNext = false; held?.(); await new Promise(resolve => { releaseHeld = resolve; }); }
      if (failList) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, message: 'PRIVATE DATABASE DETAIL' }) });
      return ok({ ok: true, alerts: malformed ? 'invalid' : snapshot });
    }
    if (url.pathname.endsWith('/profile') || url.pathname.endsWith('/preferences')) {
      const resource = url.pathname.endsWith('/profile') ? 'profile' : 'preferences';
      if (failProfile) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false }) });
      if (request.method() === 'POST') {
        const body = request.postDataJSON(); writes.push({ token, bearer, cookie, resource, body });
        assert.ok(bearer, 'writes must never fall back to cookie identity');
        if (resource === 'profile') medical[token] = { ...body }; else savedPreferences[token] = { ...body };
        const snapshot = structuredClone(resource === 'profile' ? medical[token] : savedPreferences[token]);
        if (holdWrite === resource) { holdWrite = ''; writeStarted?.(); await new Promise(resolve => { releaseWrite = resolve; }); }
        return ok({ ok: true, saved: true, [resource]: snapshot, consentMedicalShare: Boolean(snapshot.consentMedicalShare) });
      }
      return ok({ ok: true, [resource]: resource === 'profile' ? medical[token] : savedPreferences[token], consentMedicalShare: false });
    }
    if (url.pathname.endsWith('/send')) {
      assert.ok(allowSyntheticSend && token === 'B', 'only explicit in-memory B send fixture is permitted');
      syntheticSends.push({ token, body: request.postDataJSON() });
      return ok({ ok: true, alertId: 'synthetic-send-B', sent: 1, failed: 0, recipients: [{ name: 'Synthetic B recipient', source: 'saved-contact', ok: true }] });
    }
    assert.match(url.pathname, /\/(cancel|assisted)$/, 'all closure calls must stay in the fixture');
    const body = request.postDataJSON(); posts.push({ token, path: url.pathname, body });
    assert.equal(body.confirmed, true); assert.ok(body.alertId);
    if (failClose) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, message: 'PRIVATE CLOSE DETAIL' }) });
    const found = accounts[token]?.some(alert => alert.alertId === body.alertId);
    accounts[token] = (accounts[token] || []).filter(alert => alert.alertId !== body.alertId);
    return ok({ ok: true, [url.pathname.endsWith('/cancel') ? 'cancelled' : 'assisted']: found && !closeAlready, alertId: body.alertId, ...closeNotice });
  });
  const page = await context.newPage();
  // Requests the page has not finished handling. One leaves only after its body was read, the code waiting for it ran
  // and a frame was drawn, so a check that expects nothing on screen cannot pass just because it looked too early.
  await page.addInitScript(() => {
    const pending = window.pendingAnswers = {}, original = window.fetch;
    window.fetch = async (input, init = {}) => {
      const key = [new Headers(init.headers).get('authorization')?.replace('Bearer ', ''), init.method || 'GET', new URL(input, location.href).pathname.split('/').pop()].join(' ');
      pending[key] = (pending[key] || 0) + 1;
      const handled = () => setTimeout(() => requestAnimationFrame(() => setTimeout(() => { pending[key] -= 1; })));
      try {
        const response = await original.call(window, input, init), json = response.json.bind(response);
        response.json = () => json().finally(handled);
        return response;
      } catch (error) { handled(); throw error; }
    };
  });
  const handled = async (key, release) => {
    assert.ok(await page.evaluate(key => window.pendingAnswers[key], key), key + ' must be held before it is released');
    release(); await page.waitForFunction(key => window.pendingAnswers[key] === 0, key);
  };
  await page.addInitScript(() => {
    if (!localStorage.getItem('crewcheck_auth_token')) {
      localStorage.setItem('crewcheck_auth_token', 'A');
      localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'A', email: 'a@fixture.invalid' }));
    }
  });
  const card = id => page.locator(`[data-alert-id="${id}"]`);
  const empty = () => page.getByText('Nenhum alerta ativo nesta conta.', { exact: true }).waitFor();
  const switchAccount = async token => {
    await page.evaluate(token => {
      localStorage.setItem('crewcheck_auth_token', token);
      localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: token, email: `${token.toLowerCase()}@fixture.invalid` }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_auth_token' }));
    }, token);
  };
  // The confirmation is part of the page; the browser's own confirm() would freeze the tab with the names on screen.
  const nativeDialogs = []; page.on('dialog', dialog => { nativeDialogs.push(dialog.type()); void dialog.dismiss(); });
  const sosConfirm = page.locator('dialog.cc-sos-confirm');
  const answerSos = accept => sosConfirm.locator('button').nth(accept ? 0 : 1).click();
  const expectDialog = async (id, recipient, accept) => {
    await sosConfirm.waitFor(); const text = await sosConfirm.innerText();
    assert.match(text, new RegExp(id)); assert.match(text, /Data:/); assert.match(text, new RegExp(recipient));
    assert.doesNotMatch(text, /PRIVATE|Recipient B/); await answerSos(accept); await sosConfirm.waitFor({ state: 'detached' });
  };
  await page.addInitScript(() => localStorage.setItem('crewcheck:amil-plan', 'S750'));
  await page.goto(origin); await card('old-A').waitFor(); await card('recent-A').waitFor();
  const allergies = page.getByRole('textbox', { name: 'Alergias', exact: true });
  const save = () => page.getByRole('button', { name: 'Salvar proteção e preferências', exact: true });
  await page.waitForFunction(() => document.querySelector('input[placeholder="Nenhuma ou descreva"]')?.value === 'Synthetic A');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('amil'))), [], 'nothing is kept for an account the server has not confirmed');
  confirming = true; await page.evaluate(() => window.confirmAccount());
  await save().click();
  await page.waitForFunction(() => window.toasts?.some(t => t.text === 'Preferências e perfil médico protegidos.'));
  await page.evaluate(() => window.dispatchEvent(new Event('crewcheck:auth-will-change')));
  assert.deepEqual(await page.evaluate(() => Object.values(window.screen_)), ['Sessão alterada.'], 'medical profile message leaves with the session');
  assert.equal(writes.length, 2);
  confirming = false;
  // The plan is a health choice: kept for this account id only, and the old device-wide value is gone.
  assert.deepEqual(await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.includes('amil')).sort()), [['crewcheck:amil:v2:a:profile-plan', 'S450']]);
  assert.ok(writes.every(write => write.bearer === 'A' && write.cookie === 'B' && write.token === 'A'));
  assert.equal(medical.B.allergies, 'Synthetic B', 'Bearer A/cookie B must not write medical data to B');
  await page.reload(); await card('old-A').waitFor(); assert.equal(await page.locator('[data-alert-id]').count(), 2, 'reload restores both, no implicit newest');
  const declined = () => expectDialog('old-A', 'Recipient A old', false);
  await card('old-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click();
  await declined();
  await page.waitForFunction(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Atualizar alertas')?.disabled === false);
  assert.equal(posts.length, 0, 'rejecting confirmation does nothing');
  const cancelled = () => expectDialog('old-A', 'Recipient A old', true);
  await card('old-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click();
  await cancelled();
  await card('old-A').waitFor({ state: 'detached' }); await card('recent-A').waitFor();
  assert.deepEqual(posts[0], { token: 'A', path: '/api/platform/emergency/cancel', body: { alertId: 'old-A', confirmed: true } });
  await page.reload(); await card('recent-A').waitFor();
  // Telegram confirmed nobody: the screen must warn, never show the closure as a delivered notice.
  closeNotice = { message: 'Synthetic: nobody confirmed', notice: { confirmed: false, notified: 0, pending: ['Recipient A recent'] } };
  const assisted = () => expectDialog('recent-A', 'Recipient A recent', true);
  await card('recent-A').getByRole('button', { name: 'Já estou sendo assistido' }).click(); await assisted(); await empty();
  assert.deepEqual(await page.evaluate(() => window.toasts), [{ type: 'warning', text: 'Synthetic: nobody confirmed' }]); closeNotice = {};
  // Closed by the person: a later session change does not bring anything back.
  const NAMED = 'Synthetic: nobody confirmed', NEUTRAL = 'Sessão alterada.';
  const texts = () => page.evaluate(() => (window.toasts || []).map(item => item.text));
  const onScreen = () => page.evaluate(() => Object.values(window.screen_ || {}));
  const fire = (name, changes = {}) => page.evaluate(([name, changes]) => {
    for (const [key, value] of Object.entries(changes)) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
    window.dispatchEvent(name === 'storage' ? new StorageEvent('storage', { key: Object.keys(changes)[0] || 'unrelated' }) : new Event(name));
  }, [name, changes]);
  const TOKEN = 'crewcheck_auth_token', USER = 'crewcheck_auth_user', user = (id, email) => JSON.stringify({ id, email });
  await page.evaluate(() => window.closeWarning()); await page.waitForTimeout(350); await fire('crewcheck:auth-expired', { [TOKEN]: null }); assert.deepEqual(await texts(), [NAMED]);
  await fire('crewcheck:auth-changed', { [TOKEN]: 'A' });
  assert.equal(posts.length, 2); assert.equal(posts[1].body.alertId, 'recent-A'); assert.match(posts[1].path, /assisted$/);
  assert.equal(await page.getByRole('button', { name: 'Estou bem / encerrar este alerta' }).count(), 0, 'no alert has no silent close button');
  // An SOS message is shown only under the exact session that used it. Any other session, even one that looks like the
  // same person or has the same token again, sees nothing about an SOS: not from a late answer, not from an open toast.
  const closeSos = async (stored, whileSending, notice = { message: NAMED, notice: { confirmed: false, notified: 0, pending: ['Recipient A old'] } }) => {
    accounts.A = [fixtureAlert('names-A', 'Recipient A old')]; await switchAccount('A'); await fire('storage', { [USER]: stored }); await page.reload(); await card('names-A').waitFor();
    closeNotice = notice || {}; const failing = notice === null;
    const sending = new Promise(resolve => { delayedClose = { token: 'A', path: '/api/platform/emergency/cancel', method: 'POST', started: resolve, fail: failing }; });
    const accepted = () => expectDialog('names-A', 'Recipient A old', true);
    await card('names-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); await accepted(); await sending; await whileSending?.();
    await handled('A POST cancel', delayedClose.resume); delayedClose = null; closeNotice = {};
  };
  const A = user('42', 'a@fixture.invalid'), noId = user(null, 'a@fixture.invalid');
  const kept = [
    ['screen left', A, () => page.evaluate(() => window.remount())],
    ['unrelated storage', A, () => fire('storage')],
    ['user gains its id', noId, () => fire('storage', { [USER]: user('42', 'A@fixture.invalid') })],
    ['same tab gains its id', noId, () => fire('crewcheck:auth-changed', { [USER]: A })],
    ['e-mail updated', A, () => fire('storage', { [USER]: user('42', 'new@fixture.invalid') })],
    ['missing user restored', null, () => fire('storage', { [USER]: A })],
  ];
  const replaced = [
    ['new token beside the previous user', A, () => fire('storage', { [TOKEN]: 'B' })],
    ['new token beside a user without id', noId, () => fire('storage', { [TOKEN]: 'B' })],
    ['new token without a stored user', null, () => fire('storage', { [TOKEN]: 'B' })],
    ['new token found on focus', A, () => fire('focus', { [TOKEN]: 'B' })],
    ['reused e-mail, other id', A, async () => { await fire('crewcheck:auth-expired', { [TOKEN]: null }); await fire('crewcheck:auth-changed', { [TOKEN]: 'B', [USER]: user('43', 'a@fixture.invalid') }); }],
    ['reused e-mail, first without id', noId, async () => { await fire('storage', { [TOKEN]: null }); await fire('storage', { [TOKEN]: 'B' }); await fire('storage', { [USER]: user('43', 'a@fixture.invalid') }); }],
    ['same person, new session', A, async () => { await fire('crewcheck:auth-expired', { [TOKEN]: null }); await fire('crewcheck:auth-changed', { [TOKEN]: 'A-again' }); }],
    ['other id under the same token', A, () => fire('storage', { [USER]: user('43', 'a@fixture.invalid') })],
    ['signed out', A, () => fire('storage', { [TOKEN]: null })],
    ['change announced, token still equal', A, () => fire('crewcheck:auth-will-change')],
    ['same token again after expiry', A, async () => { await fire('crewcheck:auth-expired', { [TOKEN]: null }); await fire('crewcheck:auth-changed', { [TOKEN]: 'A' }); }],
    ['same token again from another tab', A, async () => { await fire('storage', { [TOKEN]: null }); await fire('storage', { [TOKEN]: 'A' }); }],
    ['storage cleared', A, () => page.evaluate(() => { const token = localStorage.getItem('crewcheck_auth_token'); localStorage.clear(); localStorage.setItem('crewcheck_auth_token', token); window.dispatchEvent(new StorageEvent('storage', { key: null })); })],
  ];
  for (const [label, stored, change] of kept) {
    await closeSos(stored, change); assert.deepEqual(await texts(), [NAMED], 'in flight: ' + label);
    await closeSos(stored); await change(); assert.deepEqual(await texts(), [NAMED], 'open: ' + label);
  }
  for (const [label, stored, change] of replaced) {
    await closeSos(stored, change); assert.deepEqual(await texts(), [], 'in flight: ' + label);
    await closeSos(stored); assert.deepEqual(await onScreen(), [NAMED]);
    await change(); assert.deepEqual(await texts(), [NAMED, NEUTRAL], 'open: ' + label);
    assert.deepEqual(await onScreen(), [NEUTRAL], 'overwritten in place: ' + label);
  }
  // Closed a moment before the change: still readable in the exit animation, so still overwritten.
  await closeSos(A); await page.evaluate(() => window.closeWarning()); await fire('crewcheck:auth-will-change'); assert.deepEqual(await onScreen(), [NEUTRAL]);
  // The id gained during the session counts: a later different id is another account.
  await closeSos(noId); await fire('storage', { [USER]: A }); assert.deepEqual(await onScreen(), [NAMED]);
  await fire('storage', { [USER]: user('43', 'a@fixture.invalid') }); assert.deepEqual(await onScreen(), [NEUTRAL]);
  // Not only the warning: a confirmed closure and a failed one follow the same boundary.
  for (const notice of [{ message: 'Synthetic: all confirmed', notice: { confirmed: true, notified: 1, pending: [] } }, null]) {
    await closeSos(A, () => fire('crewcheck:auth-will-change'), notice); assert.deepEqual(await texts(), []);
    await page.waitForFunction(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Atualizar alertas')?.disabled === false);
    await closeSos(A, undefined, notice); assert.equal((await onScreen()).length, 1);
    await fire('crewcheck:auth-will-change'); assert.deepEqual(await onScreen(), [NEUTRAL]);
  }
  // A late or failed user write, or the first token coming back, never restores anything.
  await closeSos(A); await fire('crewcheck:auth-will-change'); await fire('storage', { [TOKEN]: 'B' }); await page.waitForTimeout(700);
  await fire('storage', { [TOKEN]: 'A' }); await fire('focus'); assert.deepEqual(await texts(), [NAMED, NEUTRAL]);
  // An open confirmation leaves in the same task as the change, unanswered, whatever announces it.
  const visible = () => page.locator('body').innerText();
  for (const [label, stored, change] of replaced) {
    accounts.A = [fixtureAlert('names-A', 'Recipient A old')]; await switchAccount('A'); await fire('storage', { [USER]: stored }); await page.reload(); await card('names-A').waitFor();
    const sent = posts.length;
    await card('names-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); await sosConfirm.waitFor(); assert.match(await sosConfirm.innerText(), /Recipient A old/);
    await change(); await sosConfirm.waitFor({ state: 'detached' }); await page.waitForTimeout(50);
    assert.equal(posts.length, sent, 'confirmation unanswered: ' + label); assert.deepEqual(await texts(), [], label);
  }
  const during = await (async () => {
    accounts.A = [fixtureAlert('names-A', 'Recipient A old')]; await switchAccount('A'); await fire('storage', { [USER]: A }); await page.reload(); await card('names-A').waitFor();
    await card('names-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); await sosConfirm.waitFor();
    holdNext = true; const reading = new Promise(resolve => { held = resolve; });
    const open = await page.evaluate(() => { window.dispatchEvent(new Event('crewcheck:auth-will-change')); return document.querySelectorAll('dialog[open]').length; });
    assert.ok(await Promise.race([reading.then(() => true), page.waitForTimeout(3000)]), 'the announced change reads the alerts again');
    return { open, cards: await page.locator('[data-alert-id]').count(), text: await visible() };
  })();
  assert.deepEqual([during.open, during.cards], [0, 0], 'the announced change hides the confirmation and the active alerts');
  assert.doesNotMatch(during.text, /Recipient|names-A/);
  releaseHeld(); await card('names-A').waitFor(); // The credential did not change after all: the list comes back by itself.
  // Android's Back refuses the question and stays on the screen; a key still held down cannot answer it.
  const idle = () => page.waitForFunction(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Atualizar alertas')?.disabled === false);
  const beforeBack = posts.length;
  await card('names-A').getByRole('button', { name: 'Já estou sendo assistido' }).click(); await sosConfirm.waitFor();
  await page.keyboard.press('Enter'); await page.keyboard.press('Space'); assert.equal(await sosConfirm.count(), 1);
  await page.evaluate(() => history.back()); await sosConfirm.waitFor({ state: 'detached' }); await card('names-A').waitFor(); await idle();
  assert.equal(posts.length, beforeBack); assert.equal(await page.evaluate(() => history.state?.crewcheckOverlay), undefined);
  // Browsers without modal dialogs: the question still opens, answers and leaves at the account change.
  await page.evaluate(() => { const proto = HTMLDialogElement.prototype; window.modalMethods = [proto.showModal, proto.close]; proto.showModal = proto.close = undefined; });
  await card('names-A').getByRole('button', { name: 'Já estou sendo assistido' }).click(); await answerSos(false); await sosConfirm.waitFor({ state: 'detached' }); await idle();
  await card('names-A').getByRole('button', { name: 'Já estou sendo assistido' }).click(); await sosConfirm.waitFor();
  assert.equal(await page.evaluate(() => { window.dispatchEvent(new Event('crewcheck:auth-will-change')); return document.querySelectorAll('dialog[open]').length; }), 0);
  await sosConfirm.waitFor({ state: 'detached' }); await card('names-A').waitFor(); await idle();
  await page.evaluate(() => { [HTMLDialogElement.prototype.showModal, HTMLDialogElement.prototype.close] = window.modalMethods; });
  // Escape is a refusal, and the page never opens a native dialog.
  await card('names-A').getByRole('button', { name: 'Já estou sendo assistido' }).click(); await sosConfirm.waitFor(); await page.keyboard.press('Escape');
  await sosConfirm.waitFor({ state: 'detached' }); await page.waitForFunction(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Atualizar alertas')?.disabled === false);
  // Sending asks in the same way: the kind of emergency leaves with the session and nothing is sent.
  await page.getByRole('button', { name: 'Emergência médica', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar e enviar alerta' }).click(); await sosConfirm.waitFor(); assert.match(await sosConfirm.innerText(), /Emergência médica/);
  await fire('crewcheck:auth-expired', { [TOKEN]: null }); await sosConfirm.waitFor({ state: 'detached' }); assert.equal(syntheticSends.length, 0); assert.deepEqual(await texts(), []);
  assert.doesNotMatch(await visible(), /Recipient/); assert.deepEqual(nativeDialogs, []);
  // The loading failure is overwritten at the change too.
  await fire('crewcheck:auth-changed', { [TOKEN]: 'A' }); failProfile = true; await page.reload();
  await page.waitForFunction(() => window.toasts?.length === 1); assert.match((await onScreen())[0], /Central de Emergência/);
  failProfile = false; await fire('crewcheck:auth-will-change'); assert.deepEqual(await onScreen(), [NEUTRAL], 'loading failure leaves with the session');
  posts.length = 2; await switchAccount('A');
  accounts.A = [fixtureAlert('already-A', 'Recipient A old')]; await page.reload(); await card('already-A').waitFor(); accounts.A = [];
  await card('already-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); await empty(); assert.equal(posts.length, 2, 'already closed preflight cannot close a different alert');
  await switchAccount('B'); await card('only-B').waitFor(); assert.doesNotMatch(await page.locator('body').innerText(), /Recipient A/);
  // Old responses cannot expose account A after a switch to B.
  accounts.A = [fixtureAlert('delayed-A', 'Recipient A old')]; holdNext = true;
  const started = new Promise(resolve => { held = resolve; }); await switchAccount('A'); await started;
  await switchAccount('B'); await card('only-B').waitFor(); await handled('A GET active', releaseHeld);
  assert.equal(await card('delayed-A').count(), 0); assert.doesNotMatch(await page.locator('body').innerText(), /Recipient A/);
  // Account switch while a close revalidation is pending cancels the action.
  await switchAccount('A'); await card('delayed-A').waitFor(); holdNext = true;
  const preflight = new Promise(resolve => { held = resolve; });
  await card('delayed-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); await preflight;
  await switchAccount('B'); await card('only-B').waitFor(); await handled('A GET active', releaseHeld); assert.equal(posts.length, 2);
  for (const failure of ['http', 'malformed']) {
    failList = failure === 'http'; malformed = failure === 'malformed'; await page.evaluate(() => window.remount());
    await page.getByRole('alert').waitFor(); assert.doesNotMatch(await page.locator('body').innerText(), /PRIVATE|Recipient/);
    assert.equal(await page.locator('[data-alert-id]').count(), 0);
    failList = false; malformed = false; await page.getByRole('button', { name: 'Atualizar alertas' }).click(); await card('only-B').waitFor();
  }
  failClose = true;
  await card('only-B').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); await answerSos(true);
  await page.waitForFunction(() => window.toasts.some(t => t.text.includes('Não consegui confirmar o encerramento')));
  await card('only-B').waitFor(); assert.doesNotMatch(JSON.stringify(await page.evaluate(() => window.toasts)), /PRIVATE/);
  failClose = false; closeAlready = true; const successes = await page.evaluate(() => window.toasts.filter(t => t.type === 'success').length);
  await card('only-B').getByRole('button', { name: 'Já estou sendo assistido' }).click(); await answerSos(true); await empty();
  assert.equal(await page.evaluate(() => window.toasts.filter(t => t.type === 'success').length), successes, 'race closure never claims a new notification');
  assert.ok(gets.includes('A') && gets.includes('B'), 'requests pin synthetic account authorization');
  assert.equal(posts.length, 4); assert.equal(posts[2].body.alertId, 'only-B'); assert.equal(posts[3].body.alertId, 'only-B');
  // Switch during either write: the already submitted write stays on A; its
  // response must not update B, start a second write, emit toast, or update Amil.
  for (const phase of ['profile', 'preferences']) {
    await switchAccount('A'); await page.waitForFunction(() => document.querySelector('input[placeholder="Nenhuma ou descreva"]')?.value.startsWith('Synthetic A'));
    await allergies.fill('Synthetic A ' + phase);
    await page.evaluate(() => { window.toasts = []; localStorage.setItem('crewcheck:amil:v2:b:plan', 'B-marker'); });
    const before = writes.length; const unchangedB = structuredClone(medical.B);
    holdWrite = phase; const pendingSave = new Promise(resolve => { writeStarted = resolve; });
    await save().click(); await pendingSave;
    await switchAccount('B'); await page.waitForFunction(() => document.querySelector('input[placeholder="Nenhuma ou descreva"]')?.value === 'Synthetic B');
    confirming = true; await page.evaluate(() => window.confirmAccount()); confirming = false; // B is proven, so only the ended session of A keeps the answer out
    await handled('A POST ' + phase, releaseWrite);
    assert.equal(await allergies.inputValue(), 'Synthetic B'); assert.deepEqual(medical.B, unchangedB);
    assert.equal(writes.length - before, phase === 'profile' ? 1 : 2);
    assert.ok(writes.slice(before).every(write => write.token === 'A' && write.bearer === 'A'));
    assert.equal(await page.evaluate(() => localStorage.getItem('crewcheck:amil:v2:b:plan')), 'B-marker');
    assert.deepEqual(await page.evaluate(() => window.toasts), []);
  }
  // A stale geolocation success or failure cannot alter B or clear B's busy state.
  await page.evaluate(() => {
    window.pendingLocations = [];
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition(success, failure) { window.pendingLocations.push({ success, failure }); } } });
  });
  const locationInput = page.getByRole('textbox', { name: 'Localização', exact: true });
  for (const outcome of ['success', 'failure']) {
    await switchAccount('A'); await page.waitForFunction(() => document.querySelector('input[placeholder="Nenhuma ou descreva"]')?.value.startsWith('Synthetic A'));
    await page.getByRole('button', { name: 'Usar localização atual' }).click();
    await switchAccount('B'); await page.waitForFunction(() => document.querySelector('input[placeholder="Nenhuma ou descreva"]')?.value === 'Synthetic B');
    await page.getByRole('button', { name: 'Usar localização atual' }).click();
    await page.evaluate(outcome => { window.toasts = []; const old = window.pendingLocations.shift(); outcome === 'success' ? old.success({ coords: { latitude: 1, longitude: 2 } }) : old.failure({}); }, outcome);
    await page.waitForTimeout(100); assert.equal(await locationInput.inputValue(), '');
    assert.equal(await page.getByRole('button', { name: 'Localizando…' }).isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.toasts), []);
    await page.evaluate(() => window.pendingLocations.shift().success({ coords: { latitude: 3, longitude: 4 } }));
    await page.waitForFunction(() => document.querySelector('input[placeholder="Link do mapa, opcional"]')?.value.includes('3,4'));
  }
  // Hold A closure at revalidation or POST, switch to B and start a different
  // pending operation. A's success/error/finally must not unlock or update B.
  const gate = (token, resource, method, fail = false) => {
    const record = { token, path: '/api/platform/emergency/' + resource, method, fail };
    record.wait = new Promise(resolve => { record.started = resolve; }); return record;
  };
  closeAlready = false;
  for (const phase of ['revalidate', 'post']) for (const fail of [false, true]) for (const next of ['send', 'save', 'location', 'close']) {
    accounts.A = [fixtureAlert('race-A', 'Recipient A race')]; accounts.B = [fixtureAlert('race-B', 'Recipient B race')];
    await switchAccount('A'); await card('race-A').waitFor();
    delayedClose = gate('A', phase === 'post' ? 'cancel' : 'active', phase === 'post' ? 'POST' : 'GET', fail);
    await card('race-A').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click(); if (phase === 'post') await answerSos(true); await delayedClose.wait;
    await switchAccount('B'); await card('race-B').waitFor();
    await page.waitForFunction(() => document.querySelector('input[placeholder="Nenhuma ou descreva"]')?.value === 'Synthetic B');
    await page.getByRole('button', { name: 'Segurança ou violência', exact: true }).click();
    const resource = next === 'send' ? 'send' : next === 'save' ? 'profile' : 'active';
    delayedB = next === 'location' ? null : gate('B', resource, next === 'close' ? 'GET' : 'POST');
    const pendingLabel = next === 'send' ? 'Enviando alerta…' : next === 'save' ? 'Salvando…' : next === 'location' ? 'Localizando…' : 'Atualizar alertas';
    allowSyntheticSend = next === 'send';
    if (next === 'send') { await page.getByRole('button', { name: 'Confirmar e enviar alerta' }).click(); await answerSos(true); }
    else if (next === 'save') await save().click();
    else if (next === 'location') await page.getByRole('button', { name: 'Usar localização atual' }).click();
    else await card('race-B').getByRole('button', { name: 'Estou bem / encerrar este alerta' }).click();
    if (delayedB) await delayedB.wait; else await page.waitForFunction(() => window.pendingLocations.length === 1);
    await page.evaluate(() => { window.toasts = []; });
    const bSendsBefore = syntheticSends.length;
    await handled(phase === 'post' ? 'A POST cancel' : 'A GET active', delayedClose.resume);
    const label = `${phase}/${fail ? 'failure' : 'success'} → B ${next}`;
    const sendButton = page.locator('button.danger');
    assert.equal(await sendButton.isDisabled(), true, label + ': send remains disabled while B is pending');
    assert.equal(await page.getByRole('button', { name: pendingLabel, exact: true }).isDisabled(), true, label + ': stale finally must keep B busy');
    await sendButton.evaluate(button => button.click()); assert.equal(syntheticSends.length, bSendsBefore, label + ': no duplicate send');
    assert.deepEqual(await page.evaluate(() => window.toasts), [], label + ': no stale A notification');
    if (delayedB) delayedB.resume(); else await page.evaluate(() => window.pendingLocations.shift().success({ coords: { latitude: 5, longitude: 6 } }));
    if (next === 'close') await answerSos(false);
    await page.waitForFunction(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Usar localização atual')?.disabled === false);
    assert.equal(await page.getByRole('button', { name: 'Confirmar e enviar alerta' }).isDisabled(), false, label + ': B completion owns the cleanup');
    assert.equal(syntheticSends.length - bSendsBefore, next === 'send' ? 1 : 0, label + ': only one explicit synthetic send');
    delayedClose = null; delayedB = null; allowSyntheticSend = false;
  }
  accounts.B = [fixtureAlert('logout-B', 'Recipient B')];
  await page.getByRole('button', { name: 'Atualizar alertas' }).click(); await card('logout-B').waitFor();
  const requestsBeforeLogout = gets.length;
  await page.evaluate(() => { localStorage.removeItem('crewcheck_auth_token'); window.dispatchEvent(new Event('crewcheck:auth-expired')); });
  await page.getByRole('alert').waitFor(); assert.equal(await page.locator('[data-alert-id]').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /Recipient B/);
  assert.equal(gets.length, requestsBeforeLogout, 'expired local session never falls back to a retained cookie');
  console.log('PASS: prior SOS/reload/auth/write/location safety; 16 cross-operation closure races (preflight/POST, success/error, B send/save/location/close) preserve B busy, prevent duplicate send and suppress stale A updates; local fixtures only');
} finally {
  releaseHeld?.(); releaseWrite?.(); delayedClose?.resume?.(); delayedB?.resume?.(); await browser?.close(); await new Promise(resolve => server.close(resolve));
}
