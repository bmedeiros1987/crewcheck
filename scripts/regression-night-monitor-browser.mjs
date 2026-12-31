// Night duties panel in real Chromium with the shipping CSS (dist): always visible, one notice, one
// alert, no overflow, readable contrast. Synthetic roster, no external request.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const output = path.resolve('artifacts/night-monitor'); fs.mkdirSync(output, { recursive: true });
await build({ entryPoints: ['scripts/fixtures/night-monitor-app.tsx'], bundle: true, jsx: 'automatic', format: 'iife', outfile: path.join(output, 'app.js'), logLevel: 'silent',
  define: { 'import.meta.env': '{}' }, alias: { '@': path.resolve('client/src'), '@shared': path.resolve('shared') } });
const links = [...fs.readFileSync('dist/index.html', 'utf8').matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\/[^"']+)["'][^>]*>/g)].map(match => `<link rel="stylesheet" href="${match[1]}">`).join('');
assert(links, 'shipping CSS is mandatory');
const page0 = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${links}<link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`;
const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(page0); return; }
  const file = pathname === '/fixture.js' ? path.join(output, 'app.js') : pathname === '/fixture.css' ? path.join(output, 'app.css') : path.join(process.cwd(), 'dist', pathname);
  if (!file.startsWith(process.cwd()) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const browser = await chromium.launch({ headless: true });
const matrix = [];
for (const theme of ['light', 'dark']) for (const name of ['limit', 'over', 'none', 'extra']) matrix.push({ theme, name, width: 390, scale: 1 });
for (const language of ['pt', 'en', 'es', 'fr', 'it', 'de']) for (const name of ['limit', 'extra']) matrix.push({ theme: 'light', name, width: 320, scale: 2, language });
try {
  for (const { theme, name, width, scale, language = 'pt' } of matrix) {
    const id = `${name}-${language}-${theme}-${width}`;
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(({ language, theme, scale }) => {
      localStorage.setItem('crewcheck_language', language);
      const apply = () => { const root = document.documentElement; root.dataset.crewTheme = theme; root.dataset.crewTextSize = String(scale * 100); root.style.setProperty('--cc-text-scale', String(scale)); };
      if (document.documentElement) apply(); else new MutationObserver((_, observer) => { if (document.documentElement) { observer.disconnect(); apply(); } }).observe(document, { childList: true });
    }, { language, theme, scale });
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/?case=${name}`); await page.locator('[data-night-monitor]').waitFor();
    const level = meter => page.locator(`[data-night-meter="${meter}"]`).getAttribute('data-night-level');
    assert.deepEqual([await level('streak'), await level('window')], { limit: ['limit', 'limit'], over: ['limit', 'over'], none: ['ok', 'ok'], extra: ['extra', 'ok'] }[name], id);
    assert.equal(await page.locator('[data-night-notice]').count(), name === 'limit' ? 1 : 0, `${id}: notice only before the fifth`);
    const cards = await page.locator('.cc-alert-card h2').allTextContents();
    if (language === 'pt') assert.equal(cards.filter(text => /madrugada/i.test(text)).length, name === 'over' ? 1 : 0, `${id}: ${cards}`);
    if (name === 'limit' && language === 'pt') assert.match(await page.locator('[data-night-notice]').innerText(), /do dia 01\/10 ao dia 02\/10; do dia 04\/10 ao dia 05\/10.*LA9906, apresentação 06\/10,? 12:00.*08\/10,? 01:00/s);
    await page.screenshot({ path: path.join(output, `${id}.png`), fullPage: true });
    const look = await page.evaluate(() => {
      const rgb = value => (value.match(/[\d.]+/g) || []).map(Number);
      const luminance = ([r, g, b]) => { const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
      const worst = [...document.querySelectorAll('.cc-night :is(h2,h3,p,dt,strong,small,span,summary)')].filter(node => node.offsetParent).map(node => {
        let host = node, bg = [0, 0, 0, 0]; while (host) { bg = rgb(getComputedStyle(host).backgroundColor); if (bg.length === 3 || bg[3] > 0.99) break; host = host.parentElement; }
        const [a, b] = [luminance(rgb(getComputedStyle(node).color)), luminance(host ? bg : [255, 255, 255])];
        return { text: node.textContent.slice(0, 40), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
      }).sort((a, b) => a.ratio - b.ratio)[0];
      return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, worst };
    });
    assert(look.overflow <= 0, `${id}: horizontal overflow ${look.overflow}`);
    assert(look.worst.ratio >= 4.5, `${id}: contrast ${JSON.stringify(look.worst)}`);
    assert.deepEqual(errors, [], id); await context.close();
  }
  console.log(`PASS night duties panel: ${matrix.length} renders`);
} finally { await browser.close(); server.close(); }
