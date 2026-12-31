import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

// Built application, fictional accounts, every API answered here: SOS confirmation with Back, and the plan search per account.
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist = path.resolve('dist'), types = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' };
const server = http.createServer((req, res) => {
  let file = path.join(dist, path.normalize(new URL(req.url, 'http://localhost').pathname));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, serviceWorkers: 'block' });
  const writes = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/emergency/active')) return route.fulfill({ json: { ok: true, alerts: [{ alertId: 'SOS-1', kind: 'medical', createdAt: '2026-12-31T10:00:00Z', sent: 1, failed: 0, recipients: [{ name: 'Fictional Contact', ok: true }] }] } });
    if (url.pathname.includes('/emergency/')) {
      if (route.request().method() === 'POST') writes.push(url.pathname);
      return route.fulfill({ json: { ok: true, sent: 1, recipients: [], preferences: { includeLocation: false }, profile: route.request().headers().authorization?.includes('synthetic-A') ? { healthPlanProvider: 'Amil', healthPlanCode: 'S450' } : {} } });
    }
    const owner = /synthetic-(A|B)$/.exec(route.request().headers().authorization || '')?.[1];
    if (url.pathname === '/api/auth/me' && owner) return route.fulfill({ json: { ok: true, authenticated: true, user: { id: 'SYNTHETIC-' + owner, name: 'Fictional', role: 'user' }, stayAlarmLease: { serverNow: Date.now(), sessionExpiresAt: Date.now() + 3_600_000 } } });
    return route.fulfill({ status: 503, json: { ok: false } });
  });
  await context.addInitScript(() => {
    if (!localStorage.getItem('crewcheck_auth_token')) { localStorage.setItem('crewcheck_auth_token', 'synthetic-A'); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'SYNTHETIC-A', name: 'Fictional', role: 'user' })); }
    localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1'); localStorage.setItem('crewcheck_demo_mode_seen', '1');
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  await page.goto(origin + '/app?view=emergency');
  const confirm = page.locator('dialog.cc-sos-confirm'), closeAlert = page.getByRole('button', { name: 'Estou bem / encerrar este alerta' });
  const seen = name => page.waitForFunction(name => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === name && !b.disabled), name);
  await closeAlert.click(); await confirm.waitFor(); assert.match(await confirm.innerText(), /Fictional Contact/);
  const overflow = await confirm.locator('button').evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().height < 48).length); assert.equal(overflow, 0);
  await page.evaluate(() => history.back()); await confirm.waitFor({ state: 'detached' }); await seen('Atualizar alertas');
  await page.waitForTimeout(300); assert.equal(await closeAlert.count(), 1, 'Back refuses the question and stays in the Emergency Center'); assert.deepEqual(writes, []);
  await page.getByRole('button', { name: 'Emergência médica', exact: true }).click();
  await page.getByPlaceholder('Ex.: estou no lobby, preciso de ajuda médica').fill('Synthetic details');
  await page.getByRole('button', { name: 'Confirmar e enviar alerta' }).click(); await confirm.locator('button').nth(1).click(); await confirm.waitFor({ state: 'detached' });
  await page.waitForTimeout(300); assert.equal(await page.getByPlaceholder('Ex.: estou no lobby, preciso de ajuda médica').inputValue(), 'Synthetic details', 'refusing keeps what was typed');
  await page.getByRole('button', { name: 'Confirmar e enviar alerta' }).click(); await confirm.locator('button').first().click();
  await page.getByText('Alerta entregue a 1 contato(s)').waitFor(); assert.deepEqual(writes, ['/api/platform/emergency/send'], 'one accepted send, not interrupted by history');
  const plan = async () => {
    await page.waitForTimeout(500); await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'gyms' })));
    await page.locator('.cz-place-category-tabs button').filter({ hasText: /hospita/i }).first().click();
    return page.locator('.cc-amil-filter-grid select').first();
  };
  const signIn = async (token, id) => {
    await page.evaluate(([token, id]) => { localStorage.setItem('crewcheck_auth_token', token); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, name: 'Fictional', role: 'user' })); }, [token, id]);
    await page.goto(origin + '/app'); await page.locator('.cz-app').waitFor();
  };
  assert.equal(await (await plan()).inputValue(), 'S450', 'the search follows the saved profile of the account');
  await signIn('synthetic-B', 'SYNTHETIC-B'); const other = await plan();
  assert.equal(await other.inputValue(), 'S750', 'the next account never sees it');
  await signIn('synthetic-A', 'SYNTHETIC-A'); assert.equal(await (await plan()).inputValue(), 'S450');
  console.log('PASS: built Emergency Center keeps the screen on Back, sends once, and the health plan stays with its account; no outbound network');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
