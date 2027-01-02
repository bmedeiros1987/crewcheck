// Run after canonical preparation and Vite build. No accounts or external traffic.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { preview } from 'vite';

const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist = resolve(process.env.CREWCHECK_PUBLIC_DIST || 'dist');
const server = await preview({ configFile: false, envFile: false, build: { outDir: dist },
  preview: { host: '127.0.0.1', port: 0, open: false } });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const browser = await chromium.launch({ headless: true });
const errors = [];
async function visit(path, width = 1280, maintenance = false) {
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
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto(origin + path);
  assert.equal(response.status(), 200);
  return page;
}

try {
  for (const [path, width, maintenance] of [['/', 1280, false], ['/about', 390, false],
    ['/', 320, true], ['/sobre', 1280, true]]) {
    const page = await visit(path, width, maintenance);
    await page.locator('h1, input[type=password]').first().waitFor();
    assert.equal(new URL(page.url()).pathname, path, 'public URL must remain visible');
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
      await page.screenshot({ path: resolve(process.env.CREWCHECK_PUBLIC_QA_DIR, 'homepage-' + width + '.png') });
    }
    if (!maintenance) {
      for (const [href, title] of [['/privacy', 'Política de Privacidade'], ['/terms', 'Termos de Uso'],
        ['/google-calendar', 'CrewCheck + Google Calendar'], ['/login', 'Entrar no CrewCheck']]) {
        const link = home.locator('a[href="'+href+'"]').first();
        await link.focus();
        await link.press('Enter');
        await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
        assert.equal(new URL(page.url()).pathname, href);
        if (href === '/google-calendar') {
          assert.match(await page.locator('main').innerText(), /autorização renovável/);
          assert(await page.locator('a[href="https://myaccount.google.com/connections"]').first().isVisible());
        }
        await page.goBack();
        await home.waitFor();
      }
    }
    await page.context().close();
    console.log('PASS public', path, width, { maintenance });
  }
  for (const path of ['/app', '/home', '/results', '/?source=pwa', '/?app=1', '/?view=import']) {
    const page = await visit(path);
    await page.locator('input[type=password]').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');
    assert.equal(await page.locator('main.cc-about, .cz-app').count(), 0);
    await page.context().close();
    console.log('PASS protected', path);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
