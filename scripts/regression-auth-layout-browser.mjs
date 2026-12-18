// Run after npm run build, with Playwright available as in the menu browser tests.
// The compiled app uses a fresh context. No account is submitted or API contacted.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist = path.resolve(process.env.AUTH_LAYOUT_DIST || 'dist');
const origin = 'http://localhost';
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE && { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }),
});
try {
  for (const [width, height] of [[1280, 840], [768, 1024], [412, 915], [360, 740], [360, 480]]) {
    const context = await browser.newContext({
      viewport: { width, height }, isMobile: width < 768, hasTouch: width < 768, serviceWorkers: 'block',
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/login') return route.fulfill({ path: path.join(dist, 'index.html') });
      if (url.pathname.startsWith('/assets/')) return route.fulfill({ path: path.join(dist, url.pathname) });
      return route.fulfill({ status: 503, json: { ok: false } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(origin + '/login?app=1');
    await page.getByRole('tab', { name: 'Criar conta' }).click();
    await page.getByRole('checkbox').check();
    const form = page.locator('.cz-login-card');
    const layout = await form.evaluate(card => {
      const brand = document.querySelector('.cz-auth-brand').getBoundingClientRect();
      const footer = document.querySelector('.cz-auth-footer').getBoundingClientRect();
      const box = card.getBoundingClientRect();
      return { headerGap: box.top - brand.bottom, footerGap: footer.top - box.bottom };
    });
    assert.ok(layout.headerGap >= 0 && layout.footerGap >= 0,
      width + 'x' + height + ': sign-up overlaps brand or footer ' + JSON.stringify(layout));
    await page.getByRole('button', { name: /Criar cadastro/ }).click({ trial: true });
    await page.getByRole('tab', { name: 'Entrar' }).click();
    await page.getByRole('button', { name: /Entrar no CrewCheck/ }).click({ trial: true });
    await context.close();
    console.log('PASS auth layout ' + width + 'x' + height);
  }
} finally {
  await browser.close();
}
