// History-only roster archive in the compiled app: node scripts/v139/apply.mjs && npx vite build first.
// Synthetic PDFs only; every non-local request is aborted and every /api call is recorded.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist = path.resolve('dist');
const out = path.resolve('artifacts/SYNTHETIC-roster-archive');
fs.mkdirSync(out, { recursive: true });

function pdf(lines) {
  const text = ['BT /F1 10 Tf', ...lines.map((line, i) => `1 0 0 1 35 ${800 - i * 20} Tm (${line}) Tj`), 'ET'].join('\n');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R] /Count 1 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let body = '%PDF-1.4\n'; const offsets = [];
  objects.forEach((object, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = body.length;
  return Buffer.from(`${body}xref\n0 6\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
const roster = (month, name, flight, days = 30) => pdf(['Escala de Tripulante Convertida para padrao AIMS', `Tripulante: SYNTHETIC OWNER - BP: 99999999 - Base: BSB - 01/${month}/2032 ${days}/${month}/2032`,
  `10${name} Wed LA ${flight} 07:25 08:20 BSB GRU 10:50 11:20`, `12${name} Fri LA 9003 06:05 07:00 BSB GRU 08:00 08:30`, `13${name} Sat LA 9004 06:05 07:00 GRU BSB 08:00 08:30`]);
const active = roster('11', 'Nov', 9001), september = roster('09', 'Sep', 9101), revised = roster('09', 'Sep', 9102), june = roster('06', 'Jun', 9201);
const pdfFile = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });
const zip = new JSZip();
zip.file('pacote/2032-09/setembro.pdf', september).file('pacote/2032-09/setembro-copia.pdf', september).file('pacote/2032-09/setembro-b.pdf', revised)
  .file('pacote/sem-texto.pdf', pdf(['texto sem escala'])).file('pacote/falso.pdf', 'isto nao e um pdf').file('pacote/LEIA-ME.md', 'ignorado').file('__MACOSX/._setembro.pdf', 'x');
const zipFile = { name: 'pacote.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) };

const types = { '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = path.join(dist, pathname.startsWith('/assets/') ? path.normalize(pathname) : 'index.html');
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type', types[path.extname(file)] || 'text/html');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
  // Stand-in for /api/platform/roster-archive; the real one is covered by regression-roster-archive-mysql.mjs.
  const account = { online: false, files: new Map(), removed: new Map(), failReads: 0, uploads: [], revision: 0, refuse: '' };
  const accountRoute = (route, request, pathname) => {
    if (!account.online || request.headers().authorization !== 'Bearer synthetic-a') return route.fulfill({ status: 503, json: { ok: false, code: 'ARCHIVE_UNAVAILABLE' } });
    const sha256 = pathname.split('/')[4];
    if (request.method() === 'POST') {
      const body = request.postDataJSON(), key = createHash('sha256').update(Buffer.from(body.pdf, 'base64')).digest('hex');
      account.uploads.push(key);
      if (account.refuse) return route.fulfill({ status: 413, json: { ok: false, code: account.refuse } });
      if (account.removed.has(key) && body.restore !== account.removed.get(key)) return route.fulfill({ status: 409, json: { ok: false, code: 'ARCHIVE_REMOVED', revision: account.removed.get(key) } });
      account.files.set(key, { ...body, sha256: key, size: Buffer.from(body.pdf, 'base64').length, year: body.roster?.year ?? null, month: body.roster?.month ?? null });
      account.removed.delete(key);
      return route.fulfill({ status: 201, json: { ok: true, added: true, sha256: key } });
    }
    if (request.method() === 'DELETE') { account.files.delete(sha256); account.removed.set(sha256, `r${account.revision += 1}`); return route.fulfill({ json: { ok: true } }); }
    if (sha256 && account.failReads-- > 0) return route.fulfill({ status: 503, json: { ok: false } });
    if (sha256) return route.fulfill({ json: { ok: true, item: account.files.get(sha256) } });
    return route.fulfill({ json: { ok: true, items: [...account.files.values()].map(({ pdf: _pdf, roster: _roster, ...item }) => item), removed: [...account.removed.keys()], revisions: Object.fromEntries(account.removed) } });
  };
  const calls = [];
  const openDevice = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, serviceWorkers: 'block' });
    await context.route('**/*', (route) => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) { calls.push(`EXTERNAL ${url.origin}`); return route.abort(); }
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (/^\/api\/platform\/roster-archive(\/|$)/.test(url.pathname)) return accountRoute(route, request, url.pathname);
      calls.push(`${request.method()} ${url.pathname}`);
      if (url.pathname === '/api/rosters') return route.fulfill({ json: { ok: true, rosters: [] } });
      if (url.pathname === '/api/platform/account/delete') return route.fulfill({ json: { ok: true, deleted: true } });
      return route.fulfill({ status: 503, json: { ok: false, items: [], enabled: false } });
    });
    await context.addInitScript(() => {
      if (!localStorage.getItem('crewcheck_auth_token')) {
        localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'SYNTHETIC-A', name: 'SYNTHETIC OWNER', role: 'user' }));
        localStorage.setItem('crewcheck_auth_token', 'synthetic-a');
      }
      localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1');
      localStorage.setItem('crewcheck_demo_mode_seen', '1');
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return page;
  };
  const page = await openDevice();
  await page.clock.setFixedTime(new Date('2032-11-10T09:00:00Z'));
  await page.goto(`${origin}/app`);

  // The active roster comes in through the normal import.
  await page.locator('input[hidden][accept="application/pdf,.pdf"]').setInputFiles(pdfFile('ativa.pdf', active));
  await page.getByRole('button', { name: 'Ativar escala', exact: true }).click();
  await page.waitForFunction(() => sessionStorage.getItem('crewcheck_roster') && !document.querySelector('.cc-import-confirm-overlay'));

  const openHistory = async (page) => {
    await page.locator('.cz-app').waitFor();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'database' })));
    await page.getByRole('heading', { name: 'Escalas antigas' }).waitFor();
  };
  // Every roster, choice, planned-roster, review, notice, calendar and gate key the app keeps.
  const appState = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage].map((storage) => Object.keys(storage).sort().map((key) => [key, storage.getItem(key)]))));
  const status = page.locator('.cc-roster-archive > [role=status]');
  const syncText = (target, text) => target.locator('.cc-roster-archive-sync').getByText(text, { exact: false }).waitFor();
  const archiveInput = page.locator('.cc-roster-archive input[type=file]');
  const rows = page.locator('.cc-roster-archive ul > li');
  await openHistory(page);
  await page.waitForLoadState('networkidle');
  const before = await appState();
  assert.match(before, /LA ?9001/);
  const events = await page.evaluateHandle(() => {
    const seen = [], dispatch = window.dispatchEvent.bind(window);
    window.dispatchEvent = (event) => { seen.push(event.type); return dispatch(event); };
    return seen;
  });
  calls.length = 0;

  await archiveInput.setInputFiles([pdfFile('junho.pdf', june), pdfFile('ativa.pdf', active), zipFile]);
  await status.getByText('5 escalas arquivadas · 1 já estava no arquivo · 1 guardada sem leitura').waitFor();
  await status.getByText('falso.pdf: não é um PDF').waitFor();
  assert.deepEqual(await rows.locator('summary').allInnerTexts().then((all) => all.map((text) => text.replace(/\s*\n\s*/g, ' | '))), [
    'Novembro de 2032 | ativa.pdf', 'Setembro de 2032 | setembro-b.pdf', 'Setembro de 2032 | setembro.pdf', 'Junho de 2032 | junho.pdf', 'Período não identificado | sem-texto.pdf']);
  await rows.nth(2).locator('summary').click();
  await rows.nth(2).getByText('LA9101', { exact: false }).waitFor();
  assert.equal(await page.locator('.cc-roster-archive').evaluate((node) => node.scrollWidth <= node.clientWidth), true, 'no horizontal overflow');
  // Sending everything again changes nothing.
  await archiveInput.setInputFiles([pdfFile('junho-outro-nome.pdf', june), zipFile]);
  await status.getByText('0 escalas arquivadas · 5 já estavam no arquivo').waitFor();
  assert.equal(await rows.count(), 5);

  await rows.nth(3).locator('summary').click();
  const [download] = await Promise.all([page.waitForEvent('download'), rows.nth(3).getByRole('button', { name: 'Baixar PDF' }).click()]);
  assert.deepEqual(fs.readFileSync(await download.path()), june, 'the archived file is the original, byte for byte');
  page.once('dialog', (dialog) => dialog.accept());
  await rows.nth(3).getByRole('button', { name: 'Remover' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.cc-roster-archive ul > li').length === 4);

  assert.equal(await appState(), before, 'active roster, choices, notices and every other stored key are untouched');
  assert.deepEqual(calls, [], 'nothing but the archive route is called: no active roster, Telegram or calendar');
  assert.deepEqual((await events.jsonValue()).filter((type) => type.startsWith('crewcheck:')), [], 'no app event announced a roster');

  // Reload: the archive persists and the active roster is still the active one.
  await page.reload();
  await openHistory(page);
  await rows.nth(3).waitFor();
  assert.match(await page.evaluate(() => sessionStorage.getItem('crewcheck_roster')), /LA ?9001/);
  await rows.nth(2).locator('summary').click();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => {
      localStorage.setItem('crewcheck:appearance:v1', value);
      localStorage.setItem('crewcheck_theme_mode', value);
      window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_theme_mode' }));
      window.dispatchEvent(new CustomEvent('crewcheck:theme-change'));
    }, theme);
    await page.waitForTimeout(400);
    await page.locator('.cc-roster-archive').screenshot({ path: path.join(out, `SYNTHETIC-${theme}.png`) });
  }

  // Once the account copy answers, everything goes up; a second device gets the same files.
  await syncText(page, 'Cópia na conta indisponível');
  account.online = true;
  await page.reload();
  await openHistory(page);
  await syncText(page, 'Salvas na sua conta');
  assert.equal(account.files.size, 4);
  const second = await openDevice(), secondRows = second.locator('.cc-roster-archive ul > li');
  await second.clock.setFixedTime(new Date('2032-11-10T09:00:00Z'));
  account.failReads = 1;
  await second.goto(`${origin}/app`);
  await openHistory(second);
  await syncText(second, '1 escala da conta ainda não chegou');
  await second.waitForFunction(() => document.querySelectorAll('.cc-roster-archive ul > li').length === 3);
  await second.reload();
  await openHistory(second);
  await syncText(second, 'Salvas na sua conta');
  await secondRows.nth(3).waitFor(); // the label can come before the last row
  assert.deepEqual(await secondRows.locator('summary').allInnerTexts(), await rows.locator('summary').allInnerTexts());
  assert.equal(await second.evaluate(() => sessionStorage.getItem('crewcheck_roster')), null, 'the second device gets no active roster from the archive');
  await secondRows.nth(2).locator('summary').click();
  const [copy] = await Promise.all([second.waitForEvent('download'), secondRows.nth(2).getByRole('button', { name: 'Baixar PDF' }).click()]);
  assert.deepEqual(fs.readFileSync(await copy.path()), september);

  // The financial history gets the months that only the archive has.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'salary' })));
  await page.getByRole('button', { name: 'Gráficos', exact: true }).click();
  const bar = (month) => page.locator('.cc-financial-bars').getByRole('button', { name: `Abrir ${month} de 2032` });
  await page.waitForFunction(() => document.querySelectorAll('.cc-financial-bars button:not(:disabled)').length === 2);
  for (const month of ['setembro', 'novembro']) assert.doesNotMatch(await bar(month).innerText(), /sem escala/);
  assert.match(await bar('outubro').innerText(), /sem escala/);
  assert.match(await page.evaluate(() => sessionStorage.getItem('crewcheck_roster')), /LA ?9001/, 'reading old months keeps the active roster');
  await page.screenshot({ path: path.join(out, 'SYNTHETIC-finance.png'), fullPage: true });
  await openHistory(page);
  await syncText(page, 'Salvas na sua conta');

  // Offline removal is refused; online it reaches the other device, which does not send it back.
  second.on('dialog', (dialog) => dialog.accept());
  account.online = false;
  await secondRows.nth(2).getByRole('button', { name: 'Remover' }).click();
  await second.getByText('Não consegui remover da sua conta', { exact: false }).waitFor();
  assert.equal(await secondRows.count(), 4);
  account.online = true;
  await secondRows.nth(2).getByRole('button', { name: 'Remover' }).click();
  await second.waitForFunction(() => document.querySelectorAll('.cc-roster-archive ul > li').length === 3);
  await page.reload();
  await openHistory(page);
  await page.waitForFunction(() => document.querySelectorAll('.cc-roster-archive ul > li').length === 3);
  assert.equal(account.files.size, 3);

  // A device that archived a file before the account copy existed, and opens after its removal elsewhere.
  const removedKey = [...account.removed.keys()][0];
  assert.equal(createHash('sha256').update(september).digest('hex'), removedKey);
  account.online = false;
  const third = await openDevice(), thirdRows = third.locator('.cc-roster-archive ul > li'), thirdInput = third.locator('.cc-roster-archive input[type=file]');
  const apart = third.locator('.cc-roster-archive-apart article'), until = async (check, message) => { for (let wait = 0; !await check() && wait < 100; wait += 1) await third.waitForTimeout(100); assert.ok(await check(), message); };
  const counts = (listed, kept) => until(async () => await thirdRows.count() === listed && await apart.count() === kept, `${listed} listed and ${kept} set apart`);
  const reopen = async () => { await third.reload(); await openHistory(third); };
  third.on('dialog', (dialog) => dialog.accept());
  await third.clock.setFixedTime(new Date('2032-11-10T09:00:00Z'));
  await third.goto(`${origin}/app`);
  await openHistory(third);
  await thirdInput.setInputFiles([pdfFile('antigo.pdf', september)]);
  await counts(1, 0);
  await syncText(third, 'Cópia na conta indisponível');
  account.online = true;
  account.uploads.length = 0;
  // Whatever the clock does in between, the copy is set apart: not sent, not listed, not lost.
  for (const clock of ['2032-11-10T09:00:00Z', '2031-01-01T00:00:00Z', '2033-01-01T00:00:00Z']) {
    await third.clock.setFixedTime(new Date(clock));
    await reopen();
    await counts(3, 1);
  }
  await syncText(third, 'Salvas na sua conta');
  assert.deepEqual([account.files.has(removedKey), account.uploads], [false, []], 'an old copy neither undoes the removal nor is sent');
  const [kept] = await Promise.all([third.waitForEvent('download'), apart.getByRole('button', { name: 'Baixar PDF' }).click()]);
  assert.deepEqual(fs.readFileSync(await kept.path()), september, 'the only copy is preserved, byte for byte');
  assert.equal(await third.locator('.cc-roster-archive').evaluate((node) => node.scrollWidth <= node.clientWidth), true, 'no horizontal overflow');
  await third.locator('.cc-roster-archive').screenshot({ path: path.join(out, 'SYNTHETIC-apart.png') });
  // Choosing the same file again is not a request to undo the removal.
  await thirdInput.setInputFiles([pdfFile('antigo.pdf', september)]);
  await third.getByText('1 já estava no arquivo').waitFor();
  await counts(3, 1);
  // Restoring: refused offline, refused when the removal is newer than the one seen here, then done.
  account.online = false;
  await apart.getByRole('button', { name: 'Restaurar' }).click();
  await third.getByText('Não consegui restaurar na sua conta', { exact: false }).waitFor();
  await counts(3, 1);
  account.online = true;
  account.removed.set(removedKey, 'newer');
  await apart.getByRole('button', { name: 'Restaurar' }).click();
  await third.getByText('foi removida de novo em outro dispositivo', { exact: false }).waitFor();
  assert.equal(account.files.has(removedKey), false);
  await counts(3, 1);
  await apart.getByRole('button', { name: 'Restaurar' }).click();
  await counts(4, 0);
  assert.equal(account.files.has(removedKey), true, 'the explicit restore reaches the account');
  // Removed between reading the list and sending: the refusal sets the copy apart too, and it can be dropped.
  const raced = pdf(['corrida']), racedKey = createHash('sha256').update(raced).digest('hex');
  account.removed.get = function (key) { return key === racedKey ? 'raced' : Map.prototype.get.call(this, key); };
  account.removed.has = function (key) { return key === racedKey || Map.prototype.has.call(this, key); };
  await thirdInput.setInputFiles([pdfFile('corrida.pdf', raced)]);
  await counts(4, 1);
  delete account.removed.get; delete account.removed.has;
  await apart.getByRole('button', { name: 'Remover daqui' }).click();
  await counts(4, 0);

  // Refused for size: kept here, with the real reason, and never sent when the size is known beforehand.
  const large = Buffer.concat([june, Buffer.alloc(5 * 1024 * 1024, 32)]), largeKey = createHash('sha256').update(large).digest('hex');
  await thirdInput.setInputFiles([pdfFile('grande.pdf', large)]);
  await syncText(third, '1 escala passa de 4 MB e fica só neste dispositivo');
  await reopen();
  await syncText(third, '1 escala passa de 4 MB e fica só neste dispositivo');
  assert.equal(await third.getByRole('button', { name: 'Tentar enviar de novo' }).count(), 0, 'retrying a PDF over 4 MB would be pointless');
  await counts(5, 0);
  assert.equal(account.uploads.includes(largeKey), false, 'a file the account always refuses is not sent');
  await third.locator('.cc-roster-archive').screenshot({ path: path.join(out, 'SYNTHETIC-large.png') });
  await thirdInput.setInputFiles([pdfFile('pequeno.pdf', pdf(['pequeno']))]).catch(() => {});
  await counts(6, 0);
  await until(() => account.files.size === 5, 'the small file reaches the account');
  for (const [index, [code, text]] of [['ARCHIVE_ROSTER_TOO_LARGE', '1 escala tem dados demais para a conta'], ['ARCHIVE_REQUEST_TOO_LARGE', '1 escala passou do limite de envio da conta']].entries()) {
    account.refuse = code;
    await thirdInput.setInputFiles([pdfFile(`recusado-${index}.pdf`, pdf([`recusado ${index}`]))]);
    await syncText(third, text);
    const label = await third.locator('.cc-roster-archive-sync').innerText();
    assert.match(label, /^1 escala passa de 4 MB/, 'only the large PDF is blamed on 4 MB');
    // Not sent again by itself, however often the app opens; the user can ask for it.
    account.uploads.length = 0;
    for (let opening = 0; opening < 2; opening += 1) { await reopen(); await syncText(third, text); }
    assert.deepEqual(account.uploads, [], 'a refused file is not sent on every opening');
    const retry = third.getByRole('button', { name: 'Tentar enviar de novo' });
    await retry.click();
    await until(() => account.uploads.length === 1, 'the user can try again');
    await syncText(third, text);
    if (index) await third.locator('.cc-roster-archive').screenshot({ path: path.join(out, 'SYNTHETIC-refused.png') });
    account.refuse = '';
    await reopen();
    await syncText(third, text);
    assert.equal(account.uploads.length, 1, 'still only at the user\'s request');
    await retry.click();
    await until(() => account.files.size === 6 + index, 'sent once the account accepts it');
  }
  await third.context().close();
  await page.reload();
  await openHistory(page);
  await syncText(page, 'Salvas na sua conta');

  // Another account on the same device sees nothing, and a switch during a batch stops the writes.
  const login = (id) => page.evaluate((user) => {
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: user, name: 'SYNTHETIC', role: 'user' }));
    localStorage.setItem('crewcheck_auth_token', user.toLowerCase());
    window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
  }, id);
  await login('SYNTHETIC-B');
  await openHistory(page);
  await page.waitForFunction(() => !document.querySelector('.cc-roster-archive ul > li'));
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'troca.pdf') localStorage.setItem('crewcheck_auth_token', 'synthetic-c');
      return read.call(this);
    };
  });
  await archiveInput.setInputFiles([pdfFile('troca.pdf', june)]);
  await status.getByText('A conta mudou durante a operação', { exact: false }).waitFor();
  await login('SYNTHETIC-B');
  await openHistory(page);
  assert.equal(await rows.count(), 0, 'nothing was written after the switch');

  // Deleting the account deletes its archive and only its archive.
  await login('SYNTHETIC-A');
  await openHistory(page);
  await rows.nth(2).waitFor();
  // The erasure needs the server to confirm whose credential this is.
  await page.context().route('**/api/auth/me', (route) => {
    assert.equal(route.request().headers().authorization, 'Bearer synthetic-a');
    return route.fulfill({ json: { ok: true, authenticated: true, user: { id: 'SYNTHETIC-A', name: 'SYNTHETIC OWNER', email: 'synthetic-a@example.invalid', role: 'user' } } });
  });
  await page.goto(`${origin}/delete-account`);
  page.on('dialog', (dialog) => dialog.accept('EXCLUIR'));
  await page.getByRole('button', { name: 'Excluir agora no app' }).click();
  await page.waitForURL('**/login');
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name).filter((name) => name.startsWith('crewcheck-roster-archive')));
  assert.deepEqual(databases, ['crewcheck-roster-archive-v1:account:synthetic-b']);
  console.log('PASS history-only roster archive: batch and ZIP, byte dedupe, original preserved, active roster/storage/requests/events untouched, account isolation, erasure');
} finally {
  await browser?.close();
  server.close();
}
