import { createRequire } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';

// Run with CREWCIERGE_WEB_DIST pointing at a prepared Vite build.
// The prepared web app is real. All HTTP responses, including operational data,
// are fixtures. No server, messaging provider or user session is needed.
const capture = async (element, name) => {
  if (process.env.CREWCIERGE_CAPTURE_DIR) {
    await element.screenshot({ path: path.join(process.env.CREWCIERGE_CAPTURE_DIR, name) });
  }
};
const dist = path.resolve(process.env.CREWCIERGE_WEB_DIST || 'dist');
const origin = 'https://crewcierge.invalid';
const cases = [
  ['Próxima', '/proximo', 'Programação de teste QA1234 · AAA → BBB'],
  ['Hoje', '/hoje', 'Hoje sem dados disponíveis.'],
  ['Radar', '/radar', 'Portão 33 · informação antiga, confirme na origem.'],
  ['Saída inteligente', '/saida', 'Saída Inteligente indisponível.'],
  ['Pernoite', '/hoteis', 'Pernoite de teste no hotel fictício.'],
  [null, 'Que horas a van me pega no hotel?', 'Pick-up não confirmado.'],
  [null, '/regulamentacao', 'Regulamentação indisponível para esta programação.'],
  ['Rotina', '/rotina', 'Rotina de teste.'],
  [null, 'Qual o portão de QA1234?', 'Consulta indisponível.'],
];
test('CrewCierge web preview submits commands, replaces answers and navigates back offline', async t => {
  assert(existsSync(path.join(dist, 'index.html')), 'Build the prepared web app first or set CREWCIERGE_WEB_DIST');
  const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, locale: 'pt-BR', serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  let rosterMode = 'old';
  const rosterAfter = new Map();
  const pending = [];
  const held = new Map(['/saida', cases.at(-1)[1], '/metar'].map(command => [command, Promise.withResolvers()]));
  const sent = [], effects = [], errors = [];
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app') return route.fulfill({ path: path.join(dist, 'index.html') });
    if (url.pathname === '/api/telegram/roster' && request.method() === 'GET') {
      if (rosterMode === 'offline') {
        return route.fulfill({ status: 503, json: { ok: false, message: 'Sem conexão.' } });
      }
      const snapshot = rosterMode === 'old' ? {
        updatedAt: '2001-02-14T15:00:00.000Z',
        roster: { year: 2001, month: 2, days: [{ date: '14/02/2001', type: 'DO', legs: [] }] },
      } : null;
      return route.fulfill({ json: { ok: true, snapshot } });
    }
    if (url.pathname === '/api/telegram/link/status' && request.method() === 'GET') {
      return route.fulfill({ json: { ok: true, linked: false } });
    }
    if (url.pathname === '/api/telegram/concierge/ask' && request.method() === 'POST') {
      const { text } = request.postDataJSON();
      sent.push(text);
      if (text === '/metar') {
        await held.get(text).promise;
        return route.fulfill({ json: { ok:true, linked:true, hasRoster:true, reply:'Resposta da sessão anterior.' } });
      }
      const reply = cases.find(entry => entry[1] === text)?.[2];
      if (held.has(text)) return held.get(text).promise.then(() => route.fulfill(
        text === '/saida' ? { json: { ok: true, linked: false, hasRoster: false, reply } }
          : { status: 503, json: { ok: false, message: reply } }
      ));
      // After the first reply invalidates the snapshot, a boolean alone must not revive it.
      return route.fulfill({ json: { ok: true, linked: false, hasRoster: text === '/hoje', reply } });
    }
    if (request.method() !== 'GET' && /^\/api\/(telegram|whatsapp)\//.test(url.pathname)) effects.push(url.pathname);
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { ok: false, items: [], enabled: false } });
    if (/^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
    return route.abort();
  });
  await context.addInitScript(() => {
    // Exercise the remote UI path even on builds with a local conversation mode.
    // Chromium is still offline. Only matched routes above have fixture responses.
    Object.defineProperty(navigator, 'onLine', { get: () => true });
    // This fixture asserts Portuguese labels; avoid the default CI locale translating Rotina.
    localStorage.setItem('crewcheck_language', 'pt');
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'synthetic-web', role: 'user', name: 'SYNTHETIC' }));
    localStorage.setItem('crewcheck_auth_token', 'synthetic-only');
    localStorage.setItem('crewcheck_intro_seen_v1278', '1');
    localStorage.setItem('crewcheck_demo_mode_seen', '1');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(origin + '/app?view=concierge');
  const preview = page.locator('[data-concierge-preview=true]');
  await preview.waitFor();
  if (await button('Fechar tutorial').count()) await button('Fechar tutorial').click();
  const shortcut = name => preview.locator('.cc-ops-grid').getByRole('button', { name, exact: true });
  assert.equal(await page.locator('html').getAttribute('lang'), 'pt-BR');
  const kpis = page.locator('.cz-finance-grid').filter({ hasText: 'Escala no bot' });
  await kpis.getByText(/14\/02\/(?:20)?01/).waitFor();
  console.log('Snapshot from 2001:', (await kpis.innerText()).replaceAll('\n', ' · '));
  const oldLabel = await kpis.innerText();
  await capture(kpis, 'old-roster.png');
  const question = preview.getByRole('textbox', { name: 'Pergunte ao Concierge' });
  for (const [label, command, answer] of cases) {
    if (label) await shortcut(label).click();
    else {
      await question.fill(command);
      await button('Consultar').click();
    }
    if (held.has(command)) {
      try {
        await button('Consultando...').waitFor();
        assert.equal(await question.inputValue(), command);
        pending.push(await preview.locator('article').count());
        if (command === '/saida') {
          await question.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await capture(page, 'pending-departure.png');
        }
      } finally {
        held.get(command).resolve();
      }
    }
    await preview.getByText(answer, { exact: true }).waitFor();
    assert.equal(await question.inputValue(), command);
    assert.equal(sent.at(-1), command);
    assert.equal(await preview.locator('article').count(), 1);
    assert.equal(await preview.locator('article p').innerText(), answer);
    rosterAfter.set(command, await kpis.innerText());
  }
  rosterMode = 'offline';
  await preview.getByRole('button', { name: 'Atualizar status', exact: true }).click();
  await kpis.getByText('Concierge aguardando conexão.', { exact: true }).waitFor();
  const unavailableLabel = await kpis.innerText();
  rosterMode = 'empty';
  await preview.getByRole('button', { name: 'Atualizar status', exact: true }).click();
  await kpis.getByText('Verificando bot', { exact: true }).waitFor();
  await kpis.getByText('Aguardando', { exact: true }).waitFor();
  assert.doesNotMatch(await kpis.innerText(), /14\/02/);
  const isWeather = request => request.url().endsWith('/api/telegram/concierge/ask')
    && request.method() === 'POST' && request.postDataJSON().text === '/metar';
  const started = page.waitForRequest(isWeather);
  await shortcut('Meteorologia').click();
  await started;
  await button('Consultando...').waitFor();
  await page.locator('button[data-header-navigation="back"]').click();
  await preview.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).searchParams.get('view'), 'cockpit');
  await button('Menu').click();
  await button('Concierge').click();
  await preview.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('view'), 'concierge');
  assert.equal(await question.inputValue(), '/proximo');
  assert.equal(await preview.locator('article').count(), 0);
  await kpis.getByText('Aguardando', { exact: true }).waitFor();
  const delayed = page.waitForResponse(response => isWeather(response.request()));
  held.get('/metar').resolve();
  await (await delayed).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await t.test('a late reply after Back cannot repopulate the reopened preview', async () => {
    assert.equal(await preview.locator('article').count(), 0);
    assert.equal(await question.inputValue(), '/proximo');
    assert.match(await kpis.innerText(), /Aguardando/);
    assert.doesNotMatch(await kpis.innerText(), /Vinculado|Sincronizada/);
  });
  assert.deepEqual(sent, [...cases.map(entry => entry[1]), '/metar']);
  assert.deepEqual(effects, []);
  assert.deepEqual(errors, []);
  console.log('Responses visible during pending requests:', pending);
  console.log('Intercepted web POST text:', sent);
  console.log('No extra messaging writes. Back → cockpit → Menu → Concierge restored /proximo with no answer.');
  await t.test('previous roster dates are labelled as past', () => {
    assert.match(oldLabel, /Escala antiga/);
    assert.doesNotMatch(oldLabel, /Sincronizada/);
  });
  await t.test('a source failure and a boolean alone cannot restore a discarded snapshot', () => {
    assert.match(rosterAfter.get('/proximo'), /Aguardando/);
    assert.doesNotMatch(rosterAfter.get('/proximo'), /14\/02/);
    assert.match(rosterAfter.get('/hoje'), /Não confirmada/);
    assert.doesNotMatch(rosterAfter.get('/hoje'), /14\/02|Sincronizada/);
    assert.match(unavailableLabel, /Indisponível/);
  });
  await t.test('no preceding answer waits on screen for either a shortcut or a free question', () => {
    assert.deepEqual(pending, [0, 0]);
  });
});
