// Compiled app against a server that accepts every request and never answers: it must still open
// the local roster, never a blank page, and pending terms must appear if the answer arrives later.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist = path.resolve('dist'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let file = path.join(dist, new URL(req.url, 'http://localhost').pathname);
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    const now = new Date(), date = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const roster = { crewName: 'SYNTHETIC QA', crewId: '900001', base: 'BSB', rank: 'CMS', airline: 'LA', month: now.getMonth() + 1, year: now.getFullYear(), rawText: 'SYNTHETIC', days: [{ date, dayOfWeek: 'SYN', type: 'CRM', pairingCode: 'CRM', dutyReport: '08:00', dutyDebrief: '12:00', dutyReportSource: 'published', dutyDebriefSource: 'published', legs: [], dutyHours: 4, flyingHours: 0, isNextDay: false, hotel: null, base: 'BSB' }] };
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'silent-server-qa', name: 'SYNTHETIC QA', role: 'user' }));
    localStorage.setItem('crewcheck_auth_token', 'synthetic-local-only');
    localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1'); sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen', '1');
    localStorage.setItem('crewcheck_roster_choice_v1_silent-server-qa', JSON.stringify({ owner: 'silent-server-qa', roster, selection: 'explicit', cacheSchema: 'p0-operational-date-anchor-v2', sourceFileName: 'SYNTHETIC' }));
  });
  let answerTerms;
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/platform/terms/current') answerTerms = () => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, terms: { id: 'syn', version: 7, title: 'Termos SYNTHETIC', body: 'SYNTHETIC', contentHash: 'syn', accepted: false } }) });
    return undefined; // Accepted, never answered.
  });
  const page = await context.newPage();
  await page.goto(`${origin}/app`);
  const started = Date.now();
  let opened = false;
  while (!opened && Date.now() - started < 25_000) {
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => ({ text: document.body.innerText.trim(), app: Boolean(document.querySelector('.cz-app')) }));
    if (Date.now() - started > 1_500) assert(state.text.length > 0, `blank page ${Date.now() - started} ms after opening`);
    opened = state.app;
  }
  assert(opened, 'the local roster opens without any server answer');
  assert.equal(await page.locator('.cc-terms-gate').count(), 0);
  assert(answerTerms, 'terms are still requested'); await answerTerms();
  await page.getByText('Termos SYNTHETIC').waitFor({ timeout: 5_000 });
  console.log(`PASS silent server: app opened in ${Math.round((Date.now() - started) / 1000)} s, never blank, late terms still shown.`);
} finally { await browser.close(); server.close(); }
