// Real prepared app: retain #919's navigation, focus and hit-target coverage.
// The canonical geometry and inset matrix remains in regression-bottom-nav-uniform-browser.mjs.
// A short decorative icon animation is allowed; resting geometry must be stable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const out = path.resolve('artifacts/footer-geometry');
fs.mkdirSync(out, { recursive: true });
const dist = path.resolve('dist');
function extract(file, name) {
  const tree = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = tree.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(found.length, 1, name);
  return found[0].getText(tree);
}
const scope = vm.createContext({ guardStaticHtml: require('../../server/static-html-guard.mjs').guardStaticHtml, fs, path, Buffer, distDir: dist, sendJson: (res, code, body) => { res.writeHead(code); res.end(JSON.stringify(body)); } });
vm.runInContext(extract('server.mjs', 'serveStatic') + '\nglobalThis.respond=serveStatic;', scope);
const fixtures = vm.createContext({});
vm.runInContext(extract('scripts/regression-financial-ui-browser.cjs', 'seed') + '\nglobalThis.seed=seed;', fixtures);
const server = http.createServer((req, res) => scope.respond(req, res, new URL(req.url, 'http://localhost')));
const roster = { year: 2032, month: 2, base: 'BSB', rank: 'CC', airline: 'LA', days: [{ date: '02/02/2032', year: 2032, month: 2, dayOfWeek: 'SYN', type: 'CRM', pairingCode: 'CRM', base: 'BSB', dutyReport: '07:25', dutyDebrief: '14:05', dutyReportSource: 'published', dutyDebriefSource: 'published', legs: [], rawText: 'SYNTHETIC' }] };
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const results = [];
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  for (const [width, height] of [[320, 740], [390, 844], [844, 390], [1440, 900]]) for (const theme of ['light', 'dark']) for (const reducedMotion of ['no-preference', 'reduce']) {
    const id = `${width}x${height}-${theme}-${reducedMotion}`;
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion, timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
    let page;
    const snapshots = [];
    try {
      await context.route('**/*', route => {
        const target = new URL(route.request().url());
        if (target.origin !== origin) return route.abort();
        if (target.pathname.startsWith('/api/')) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false,"items":[],"data":[]}' });
        return route.continue();
      });
      await context.addInitScript(fixtures.seed, { theme, kind: roster, amount: 100 });
      page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/app?view=cockpit');
      const nav = page.locator('body > nav.cz-bottom-nav[aria-label="Navegação principal"]');
      const buttons = nav.locator(':scope > button');
      const onView = async view => {
        await page.locator(`.cz-app[data-view="${view}"]`).waitFor();
        await nav.waitFor({ state: 'visible' });
      };
      await onView('cockpit');
      assert.equal(await buttons.count(), 5);
      // Wait for font and short visual feedback, without turning off animations or altering CSS.
      const settle = async () => {
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(550);
      };
      const measure = () => nav.evaluate(element => {
        const box = node => {
          const r = node.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height].map(n => Math.round(n * 10) / 10);
        };
        return {
          nav: box(element), theme: document.documentElement.dataset.crewTheme,
          buttons: [...element.querySelectorAll(':scope > button')].map(button => {
            const label = button.querySelector(':scope > span');
            const style = getComputedStyle(label);
            const r = box(label);
            return { button: box(button), icon: box(button.querySelector('svg')), label: [r[1], r[3]], font: [style.fontFamily, style.fontSize, style.lineHeight] };
          }),
        };
      });
      const capture = async (state, ref) => {
        await settle();
        const m = await measure();
        assert.equal(m.theme, theme);
        assert.ok(m.buttons.every(b => b.button[2] >= 44 && b.button[3] >= 44), id + ': minimum target');
        if (ref) assert.deepEqual(m, ref, id + '/' + state + ': resting footer geometry');
        snapshots.push({ state, ...m });
        return m;
      };
      const ref = await capture('initial');
      const sample=width===390&&reducedMotion==='no-preference';
      const save=async (target,name)=>{
        const png=await target.screenshot({path:path.join(out,'FlightDeck-'+theme+'-'+name+'.png')});
        console.log('Cockpit '+theme+name+' (PNG): '+png.toString('base64'));
      };
      if(sample){
        await save(nav,'footer');
        // Preserve the previous two paths only in this comparison fixture.
        // Use the mounted SVG for the new symbol and leave the app untouched.
        const live=await buttons.first().locator('svg.cc-flightdeck-icon').evaluate(svg=>({
          markup:svg.outerHTML,color:getComputedStyle(svg).color,width:svg.getBoundingClientRect().width
        }));
        assert.equal(Math.round(live.width),22);
        const sheet=await context.newPage();
        try {
          await sheet.setViewportSize({width:390,height:180});
          await sheet.setContent('<main></main>');
          await sheet.evaluate(({live,theme,before})=>{
            const board=document.querySelector('main');
            document.body.style.cssText='margin:0;font:600 14px system-ui;background:'+(theme==='dark'?'#101828;color:#eaf1fd':'#f8fafc;color:#263344');
            board.style.cssText='display:grid;align-items:center;text-align:center;grid-template-columns:120px repeat(3,1fr);grid-template-rows:36px 66px 66px;padding:6px 12px';
            const label=value=>{const cell=document.createElement('span');cell.textContent=value;board.append(cell);};
            const template=new DOMParser().parseFromString(live.markup,'text/html').querySelector('svg');
            const sizes=[22,24,32];
            ['FlightDeck',...sizes.map(s=>s+' px')].forEach(label);
            for(const old of [true,false]){
              label(old?'Anterior':'Atual');
              for(const size of sizes){
                const svg=template.cloneNode(true);
                if(old){
                  // Previous stroke as painted by the app-wide .lucide rule.
                  svg.setAttribute('stroke-width','2');
                  svg.style.strokeWidth='2.15';
                  svg.replaceChildren(...before.map(d=>{
                    const path=document.createElementNS(svg.namespaceURI,'path');
                    path.setAttribute('d',d);
                    return path;
                  }));
                }
                Object.assign(svg.style,{margin:'auto',color:live.color,height:size+'px',width:size+'px'});
                board.append(svg);
              }
            }
          },{live,theme,before:["M3 12 6 5h12l3 7v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 12h18M12 5v7","M7 16h2m6 0h2"]});
          await save(sheet.locator('main'),'compare');
        } finally { await sheet.close(); }
      }
      for (const [index, view] of [[1, 'roster'], [2, 'departure'], [3, 'alerts'], [0, 'cockpit']]) {
        await buttons.nth(index).click();
        await onView(view);
        await capture(view, ref);
        if(sample&&view==='roster'){
          const header=page.locator('.cz-global-header').filter({has:page.locator('[data-back-to="cockpit"]')});
          const icon=header.locator('svg.cc-flightdeck-icon');
          assert.equal(Math.round((await icon.boundingBox()).width),24);
          await save(header,'header');
          await save(nav,'inactive');
        }
      }
      await buttons.nth(4).click();
      await page.locator('.cz-menu-overlay').waitFor();
      assert.equal(await nav.isVisible(), false, 'drawer owns footer visibility');
      const presentation = page.locator('.cc-menu-destination[data-menu-label="Apresentação"]');
      await presentation.click();
      await onView('presentation');
      await capture('presentation', ref);
      await buttons.nth(0).click();
      await onView('cockpit');
      for (let i = 0; i < 5; i++) {
        const button = buttons.nth(i);
        await button.hover();
        await capture('hover' + i, ref);
        const box = await button.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        assert.ok(await button.evaluate(el => {const r = el.getBoundingClientRect(); return r.width >= 44 && r.height >= 44;}), id + ': pressed hit target');
        await page.mouse.move(1, 1);
        await page.mouse.up();
        await capture('released' + i, ref);
      }
      await buttons.nth(0).focus();
      await page.keyboard.press('Tab');
      assert.equal(await buttons.nth(1).evaluate(el => el.matches(':focus-visible')), true);
      assert.notEqual(await buttons.nth(1).evaluate(el => getComputedStyle(el).outlineStyle), 'none');
      await capture('focus', ref);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: path.join(out, id + '.png') });
      results.push({ id, snapshots });
      console.log(id + ': ' + snapshots.length + ' real app snapshots');
    } catch (error) {
      if (page) await page.screenshot({ path: path.join(out, id + '-failure.png') }).catch(() => {});
      fs.writeFileSync(path.join(out, id + '-failure.json'), JSON.stringify({ error: String(error), snapshots }, null, 2));
      throw error;
    } finally { await context.close(); }
  }
  console.log('PASS actual app footer: ' + results.length + ' cases');
} finally {
  fs.writeFileSync(path.join(out, 'measurements.json'), JSON.stringify({ browser: browser?.version(), synthetic: true, results }, null, 2));
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
