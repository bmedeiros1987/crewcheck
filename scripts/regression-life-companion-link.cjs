// Samsung Health has no CrewCheck account: only the account that claimed this device reads its summary.
// Real Life view, synthetic accounts and a synthetic native bridge.
const assert = require('node:assert/strict');
const http = require('node:http');
const { build } = require('esbuild');
const { createRequire } = require('node:module');
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || __filename)('playwright');

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import CrewCheckLifeView from './client/src/components/v1434/CrewCheckLifeView';
window.login = id => {
  dispatchEvent(new Event('crewcheck:auth-will-change'));
  localStorage.setItem('crewcheck_auth_token', id);
  localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id }));
  dispatchEvent(new Event('crewcheck:auth-changed'));
};
createRoot(document.getElementById('root')).render(<CrewCheckLifeView/>);`;

(async () => {
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false,
    outfile: '/tmp/life-link.js', alias: { '@': `${process.cwd()}/client/src` }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' },
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.webp': 'empty' } });
  const server = http.createServer((request, response) => {
    if (request.url === '/app.js') { response.setHeader('content-type', 'text/javascript'); return response.end(bundle.outputFiles[0].text); }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><html lang="pt-BR"><body><div id="root"></div><script src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript(() => {
      if (!localStorage.getItem('crewcheck_auth_token')) {
        localStorage.setItem('crewcheck_auth_token', 'synthetic-A');
        localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'synthetic-A' }));
      }
      window.reads = 0;
      window.summary = { automatic: true, generatedAtEpochMs: Date.now() - 60000, steps: 4321, sleepMinutes: 420, activityMinutes: 35, energyScore: 80 };
      window.AndroidCrewCheckNative = {
        lifeCompanionStatus: () => JSON.stringify({ installed: true, state: 'connected' }),
        readLifeCompanionSummary: () => { window.reads += 1; return JSON.stringify(window.summary); },
        openLifeCompanion: () => true,
      };
    });
    await page.goto(origin);
    const button = name => page.getByRole('button', { name, exact: true });
    const steps = page.locator('.cc-life-metrics article').filter({ hasText: 'Passos' });
    const activate = async () => { await page.locator('.cc-life-check input[type=checkbox]').first().check(); await button('Ativar CrewCheck Life').click(); };
    const stored = account => page.evaluate(id => localStorage.getItem(`crewcheck:life:account:v2:${id}:crewcheck:life:companion-summary:v1`), account);
    const broadcast = detail => page.evaluate(value => dispatchEvent(new CustomEvent('crewcheck:life-companion-summary', { detail: value })), detail);
    const reads = () => page.evaluate(() => window.reads);

    await activate();
    await button('Usar nesta conta').waitFor();
    await broadcast({ automatic: true, steps: 999999, accountOwner: 'synthetic-a' });
    assert.equal(await reads(), 0, 'nothing is read before the account claims the device');
    assert.match(await steps.innerText(), /Sem dado/);

    await button('Usar nesta conta').click();
    await steps.getByText('4.321').waitFor();
    assert.ok(await stored('synthetic-a'), 'the summary is kept under the linked account');
    await broadcast({ automatic: true, steps: 999999 });
    assert.match(await steps.innerText(), /4\.321/, 'the content of a broadcast is never adopted');

    // Another account on the same device sees neither the numbers nor the summary.
    const before = await reads();
    await page.evaluate(() => window.login('synthetic-B'));
    await activate();
    await button('Passar para esta conta').waitFor();
    await broadcast({ automatic: true, steps: 5 });
    assert.equal(await reads(), before, 'the other account never reads the device summary');
    assert.match(await steps.innerText(), /Sem dado/);
    assert.equal(await stored('synthetic-b'), null);

    page.once('dialog', dialog => dialog.dismiss());
    await button('Passar para esta conta').click();
    assert.equal(await reads(), before, 'declining keeps the link where it was');

    page.once('dialog', dialog => dialog.accept());
    await button('Passar para esta conta').click();
    await steps.getByText('4.321').waitFor();
    const moved = await reads();
    await page.evaluate(() => window.login('synthetic-A'));
    await button('Passar para esta conta').waitFor();
    assert.equal(await reads(), moved, 'the previous account stops reading');

    await page.evaluate(() => window.login('synthetic-B'));
    await button('Desligar desta conta').click();
    await button('Usar nesta conta').waitFor();
    assert.match(await steps.innerText(), /Sem dado/);
    assert.equal(await stored('synthetic-b'), null, 'unlinking removes the last summary');

    // An old summary is shown as outdated, never as today's numbers, and is not stored.
    await page.evaluate(() => { window.summary.generatedAtEpochMs = Date.now() - 7 * 3600000; });
    await button('Usar nesta conta').click();
    await page.getByText('Samsung Health conectado · resumo desatualizado', { exact: true }).waitFor();
    assert.match(await steps.innerText(), /Sem dado/);
    assert.equal(await stored('synthetic-b'), null);
    console.log('PASS: Samsung Health summary reaches only the account that claimed the device');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
