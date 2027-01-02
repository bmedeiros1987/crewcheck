// Run after canonical preparation and Vite build. No accounts or external traffic.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { guardStaticHtml } from '../server/static-html-guard.mjs';

const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
// Match the canonical SPA handler (as in regression-pwa-canonical-static).
// Vite preview can serve privacy.html at /privacy, hiding the actual React page.
const distDir = path.resolve(process.env.CREWCHECK_PUBLIC_DIST || 'dist');
const handler = fs.readFileSync('server.mjs', 'utf8').match(/function serveStatic\(req, res, url\) \{[\s\S]*?\n\}/)?.[0];
assert(handler, 'canonical static handler');
const serve = vm.runInNewContext(handler + ';serveStatic', {
  fs, path, distDir, Buffer, guardStaticHtml, sendJson(res, status) { res.writeHead(status).end(); },
});
const server = http.createServer((req, res) => serve(req, res, new URL(req.url, 'http://localhost')));
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ headless: true });
const errors = [];
async function visit(routePath, width = 1280, maintenance = false, mode = '') {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'pt-BR',
    colorScheme: width < 600 ? 'dark' : 'light', viewport: { width, height: 850 } });
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/')) {
      if (request.method() !== 'GET' || !['/api/maintenance/status', '/api/platform/terms/current', '/api/version'].includes(url.pathname)) {
        errors.push(request.method() + ' ' + url.pathname);
        return route.abort();
      }
      return route.fulfill({ json: url.pathname === '/api/maintenance/status' ? { enabled: maintenance } : {} });
    }
    return route.continue();
  });
  if (maintenance) await context.addInitScript(() => {
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'old', name: 'SYNTHETIC-OLD-USER' }));
  });
  if (mode === 'app') await context.addInitScript(() => localStorage.setItem('crewcheck_app_mode', '1'));
  if (mode === 'standalone') await context.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = q => q === '(display-mode: standalone)' ? { matches: true } : media(q);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto(origin + routePath);
  assert.equal(response.status(), 200);
  return page;
}

try {
  for (const [routePath, width, maintenance] of [['/', 1280, false], ['/about', 390, false],
    ['/', 320, true], ['/sobre', 1280, true]]) {
    const page = await visit(routePath, width, maintenance);
    await page.locator('h1, input[type=password]').first().waitFor();
    assert.equal(new URL(page.url()).pathname, routePath, 'public URL must remain visible');
    const home = page.locator('main.cc-about');
    await home.getByRole('heading', { name: 'Sobre o CrewCheck' }).waitFor();
    assert.match(await home.innerText(), /Google Calendar opcional/);
    assert.match(await home.innerText(), /não autoriza acesso/);
    assert.doesNotMatch(await page.locator('body').innerText(), /SYNTHETIC-OLD-USER/);
    assert.equal(await page.locator('.cz-app, input[type=password]').count(), 0);
    assert(await home.locator('a[href^="mailto:suporte@"]').first().isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    for (const href of ['/privacy', '/terms', '/google-calendar', '/login']) {
      assert(await home.locator('a[href="'+href+'"]').first().isVisible(), href);
    }
    if (process.env.CREWCHECK_PUBLIC_QA_DIR) {
      const name = (routePath.slice(1) || 'root') + '-' + width + '.png';
      await page.screenshot({ path: path.resolve(process.env.CREWCHECK_PUBLIC_QA_DIR, name) });
    }
    if (!maintenance) {
      for (const [href, title] of [['/privacy', 'Política de Privacidade'], ['/terms', 'Termos de Uso'],
        ['/google-calendar', 'CrewCheck + Google Calendar'], ['/login', 'Entrar no CrewCheck']]) {
        const link = home.locator('a[href="'+href+'"]').first();
        await link.focus();
        await link.press('Enter');
        await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
        assert.equal(new URL(page.url()).pathname, href);
        if (href === '/privacy' || href === '/terms') {
          await page.getByRole('link', { name: 'Como usamos o Google Calendar' }).click();
          await page.getByRole('heading', { name: 'CrewCheck + Google Calendar', exact: true }).waitFor();
          assert.equal(new URL(page.url()).pathname, '/google-calendar');
          await page.goBack();
          await page.getByRole('heading', { name: title, exact: true }).waitFor();
        }
        if (href === '/google-calendar') {
          assert.match(await page.locator('main').innerText(), /autorização renovável/);
          assert(await page.locator('a[href="https://myaccount.google.com/connections"]').first().isVisible());
        }
        await page.goBack();
        await home.waitFor();
      }
    }
    await page.context().close();
    console.log('PASS public', routePath, width, { maintenance });
  }
  for (const [routePath, mode] of [['/app'], ['/home'], ['/results'], ['/?source=pwa'], ['/?app=1'],
    ['/?view=import'], ['/?android=1'], ['/#import'], ['/', 'app'], ['/', 'standalone']]) {
    const page = await visit(routePath, 1280, false, mode);
    await page.locator('input[type=password]').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');
    assert.equal(await page.locator('main.cc-about, .cz-app').count(), 0);
    await page.context().close();
    console.log('PASS protected', routePath, mode || 'web');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
