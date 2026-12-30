// Actual compiled app: saving "Personalizar início" closes the Menu and lands on FlightDeck. Synthetic account and roster.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http'), vm = require('node:vm'), ts = require('typescript');
const { createRequire } = require('node:module');
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || __filename)('playwright');
const out = path.resolve(process.env.HOME_SAVE_EVIDENCE_DIR || 'artifacts/home-layout-save'); fs.mkdirSync(out, { recursive: true });
const dist = path.resolve('dist'), KEY = 'crewcheck:home-layout:v1:financial-ui-qa';
function extract(file, name) {
  const ast = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = ast.statements.filter((n) => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.equal(found.length, 1, `${name} in ${file}`);
  return found[0].getText(ast);
}
const scope = vm.createContext({ guardStaticHtml: require('../server/static-html-guard.mjs').guardStaticHtml, fs, path, Buffer, distDir: dist, sendJson: (res, code, body) => { res.writeHead(code); res.end(JSON.stringify(body)); } });
vm.runInContext(extract('server.mjs', 'serveStatic') + '\nglobalThis.respond=serveStatic;', scope);
const server = http.createServer((req, res) => scope.respond(req, res, new URL(req.url, 'http://localhost')));
const fixtures = vm.createContext({});
vm.runInContext(extract('scripts/regression-financial-ui-browser.cjs', 'seed') + '\nglobalThis.seed=seed;', fixtures);
const leg = (flightNumber, origin, destination, departureTime, arrivalTime) => ({ flightNumber, origin, destination, departureTime, arrivalTime, duration: 2.25 });
const roster = { year: 2032, month: 2, base: 'BSB', rank: 'CC', airline: 'LA', days: [{ date: '02/02/2032', year: 2032, month: 2, dayOfWeek: 'SYN', type: 'VOO', pairingCode: 'SYN', base: 'BSB', dutyReport: '07:25', dutyDebrief: '14:05', dutyReportSource: 'published', dutyDebriefSource: 'published', legs: [leg('QA0001', 'BSB', 'GRU', '08:20', '10:35'), leg('QA0002', 'GRU', 'BSB', '11:20', '13:35')], rawText: 'SYNTHETIC' }] };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    for (const width of [360, 1440]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
      await context.route('**/*', (r) => {
        const target = new URL(r.request().url());
        if (target.origin !== origin) return r.abort();
        if (target.pathname.startsWith('/api/')) return r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false,"items":[],"data":[]}' });
        return r.continue();
      });
      await context.addInitScript(fixtures.seed, { theme, kind: roster, amount: 100 });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin + '/app'); await page.locator('.cz-app[data-version]').waitFor();
      const shot = (name) => page.screenshot({ path: path.join(out, `${width}-${theme}-${name}.png`) });
      const view = (id) => page.evaluate((detail) => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail })), id);
      const onView = (id) => page.waitForFunction((v) => document.querySelector('.cz-app')?.dataset.view === v, id);
      const openEditor = async () => {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:open-menu', { detail: { personalize: true } })));
        await page.locator('.cc-home-mode-options').waitFor();
      };
      const choose = (name) => page.getByRole('radio', { name }).click();
      const save = () => page.getByRole('button', { name: 'Salvar', exact: true }).click();
      const landed = async (mode) => {
        await page.locator('.cz-menu-overlay').waitFor({ state: 'detached' });
        await onView('cockpit');
        await page.locator(`.cc-home-layout[data-home-mode="${mode}"]`).waitFor();
        await page.waitForTimeout(400); // the closing overlay restores history and scroll asynchronously
        assert.equal(await page.locator('.cz-app').getAttribute('data-view'), 'cockpit', 'history cleanup must not leave FlightDeck');
        assert.equal(await page.locator('.cz-menu-overlay').count(), 0);
        assert.equal(await page.evaluate(() => document.body.style.overflow), '', 'page scroll is released');
        assert.ok(await page.evaluate(() => scrollY) < 5, 'the saved start is shown from the top');
      };

      // Nothing saved: "Escala e atalhos" is what the account sees, and the only option called default.
      await view('cockpit'); await onView('cockpit');
      assert.equal(await page.evaluate((k) => localStorage.getItem(k), KEY), null);
      assert.equal(await page.locator('.cc-home-layout').getAttribute('data-home-mode'), 'roster-mixed');
      await openEditor();
      assert.equal(await page.getByRole('radio').first().getAttribute('aria-checked'), 'true');
      assert.equal(await page.getByRole('radio', { name: /Padrão/ }).count(), 1);
      assert.match(await page.getByRole('radio', { name: /Padrão/ }).innerText(), /Escala e atalhos/);
      await page.waitForTimeout(400); await shot('editor');
      for (const block of ['h3', 'p', '.cc-fixed-order']) {
        const inset = await page.locator(`#cc-menu-personalization > ${block}`).first().evaluate((el) => el.getBoundingClientRect().left - el.parentElement.getBoundingClientRect().left);
        assert.ok(inset >= 12, `${block} keeps clear of the card border: ${inset}`);
      }
      await page.locator('.cz-menu-scroll').evaluate((el) => { el.scrollTop = 0; }); await shot('menu-top');

      // Saving from another screen, then from FlightDeck itself.
      await page.keyboard.press('Escape'); await page.locator('.cz-menu-overlay').waitFor({ state: 'detached' });
      await view('settings'); await onView('settings'); await openEditor();
      await choose(/Resumo completo/); await save(); await landed('standard');
      await page.evaluate(() => scrollTo(0, 300)); await openEditor();
      await choose(/Escala e atalhos/); await save(); await landed('roster-mixed'); await shot('saved');
      assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).mode, KEY), 'roster-mixed');
      await page.reload(); await page.locator('.cc-home-layout[data-home-mode="roster-mixed"]').waitFor();

      // A failed save keeps the Menu open with the reason.
      await openEditor(); await choose(/Mista/);
      await page.evaluate((k) => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (key === k) throw new Error('quota'); return set.call(this, key, value); }; }, KEY);
      await save();
      await page.getByText('Não foi possível salvar neste dispositivo.').waitFor();
      assert.equal(await page.locator('.cz-menu-overlay').count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('PASS actual app: default start, save closes Menu and opens FlightDeck, failed save stays (2 widths x 2 themes)');
  } finally { await browser.close(); server.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
