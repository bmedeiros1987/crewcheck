/** The Android app ignores page downloads: files go through the native saver or the phone's browser. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { createDownloadRelay } from '../server/download-relay.mjs';

const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const bundle = await build({
  stdin: { contents: "export * from './client/src/lib/blobDownload'; export { imagePdf, tablePdf } from './client/src/lib/simplePdf';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'downloads', platform: 'browser',
});
let clock = Date.now();
let signedIn = true;
const uploads = [];
const relay = createDownloadRelay({ identify: () => (signedIn ? 'synthetic-account' : ''), now: () => clock });
const server = http.createServer(async (req, res) => {
  if (req.method === 'POST') { const chunks = []; req.on('data', (chunk) => chunks.push(chunk)); req.on('end', () => uploads.push(Buffer.concat(chunks))); }
  if (await relay(req, res, new URL(req.url, 'http://local'))) return;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end('<!doctype html><script>' + bundle.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true });
const TEXT = '%PDF-1.4\nSYNTHETIC ONLY ção\n%%EOF';

async function app(kind) {
  const page = await browser.newPage();
  await page.addInitScript((mode) => {
    window.calls = { saved: [], opened: [], external: [] };
    window.AndroidCrewCheckNative = { openExternal(url) { window.calls.external.push(url); return true; } };
    if (mode === 'new') Object.assign(window.AndroidCrewCheckNative, {
      saveDownload(name, type, base64) { window.calls.saved.push([name, type, base64]); return '{"ok":true,"uri":"content://media/synthetic/1"}'; },
      openDownload(uri) { window.calls.opened.push(uri); return true; },
    });
    if (mode === 'old-android') window.AndroidCrewCheckNative.saveDownload = () => '{"ok":false}';
  }, kind);
  await page.goto(origin);
  return page;
}
const request = (page, options) => page.evaluate(async ([text, opts]) => {
  const done = await downloads.requestBlobDownload(new Blob([text], { type: 'application/pdf' }), 'CrewCheck_Outubro.pdf', opts);
  return { done, calls: window.calls };
}, [TEXT, options]);

try {
  // New app: straight to Downloads, nothing leaves the phone.
  let page = await app('new');
  let result = await request(page, { localOnly: true });
  assert.equal(result.done, true);
  assert.deepEqual(result.calls.saved.map(([name, type, data]) => [name, type, Buffer.from(data, 'base64').toString()]), [['CrewCheck_Outubro.pdf', 'application/pdf', TEXT]]);
  assert.equal(uploads.length, 0);
  await page.close();

  // Installed app of today, and new app on Android 9 or older: through the phone's browser.
  for (const kind of ['current', 'old-android']) {
    uploads.length = 0;
    page = await app(kind);
    result = await request(page);
    assert.equal(result.done, true);
    const [link] = result.calls.external;
    assert.match(link, new RegExp(`^${origin}/api/downloads/[A-Za-z0-9_-]{24}#[A-Za-z0-9_-]{43}$`));
    assert.equal(uploads.length, 1);
    assert(!uploads[0].includes('SYNTHETIC') && !uploads[0].includes('CrewCheck_Outubro'), 'the server must not see the file or its name');
    for (const theme of ['light', 'dark']) {
      const phone = await browser.newContext({ viewport: { width: 360, height: 740 }, colorScheme: theme, acceptDownloads: true });
      const tab = await phone.newPage();
      const waiting = tab.waitForEvent('download');
      await tab.goto(link);
      const download = await waiting;
      assert.equal(download.suggestedFilename(), 'CrewCheck_Outubro.pdf');
      assert.equal(fs.readFileSync(await download.path(), 'utf8'), TEXT);
      await tab.getByText('Download iniciado').waitFor();
      if (process.env.EVIDENCE_DIR && kind === 'current') await tab.screenshot({ path: `${process.env.EVIDENCE_DIR}/navegador-${theme}.png` });
      const again = tab.waitForEvent('download');
      await tab.getByRole('button', { name: 'Baixar de novo' }).click();
      await again;
      await phone.close();
    }
    clock += 11 * 60_000;
    const late = await browser.newPage();
    await late.goto(link);
    await late.getByText('Este download expirou').waitFor();
    await late.close();
    await page.close();
  }

  // Consent withdrawn or account changed while the file is being prepared: nothing goes out.
  for (const kind of ['new', 'current']) for (const change of ['consent', 'account']) {
    uploads.length = 0;
    page = await app(kind);
    result = await page.evaluate(async (what) => {
      let consent = true;
      const pending = downloads.requestBlobDownload(new Blob(['x'.repeat(64)]), 'SYNTHETIC.pdf', { isCurrent: () => consent });
      if (what === 'consent') consent = false; else localStorage.setItem('crewcheck_auth_token', 'other-synthetic-account');
      return { done: await pending, calls: window.calls };
    }, change);
    assert.equal(result.done, false, `${kind}/${change}`);
    assert.deepEqual([result.calls.saved.length, uploads.length, result.calls.external.length], [0, 0, 0], `${kind}/${change}`);
    await page.close();
  }

  // Health image: refused rather than sent out of the phone, even encrypted.
  uploads.length = 0;
  page = await app('current');
  result = await request(page, { localOnly: true });
  assert.equal(result.done, false);
  assert.deepEqual([uploads.length, result.calls.external.length], [0, 0]);
  // Signed out: told, nothing opened.
  signedIn = false;
  result = await request(page);
  assert.equal(result.done, false);
  assert.equal(result.calls.external.length, 0);
  signedIn = true;

  // The PDF versions of screens that only had an image or a calendar file.
  const headers = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 40;
    const files = [await downloads.imagePdf('QR', 'x', canvas.toDataURL('image/png'), { width: 40, height: 40 }), await downloads.tablePdf('BIDS', 'x', ['Janela'], [['Sintética']])];
    return Promise.all(files.map(async (file) => (await file.text()).slice(0, 5)));
  });
  assert.deepEqual(headers, ['%PDF-', '%PDF-']);

  // One account cannot fill the server: only its three latest files stay.
  const ids = [];
  for (let index = 0; index < 4; index += 1) ids.push((await (await fetch(`${origin}/api/downloads`, { method: 'POST', body: Buffer.alloc(64, index) })).json()).id);
  const states = await Promise.all(ids.map(async (id) => (await fetch(`${origin}/api/downloads/${id}/data`)).status));
  assert.deepEqual(states, [404, 200, 200, 200]);
  assert.equal((await fetch(`${origin}/api/downloads`, { method: 'POST', body: Buffer.alloc(13 * 1024 * 1024) })).status, 413);
  console.log('PASS Android app downloads: native save, encrypted browser hand-off with exact bytes, expiry, sign-in, local-only and limits. Synthetic bridge; no physical phone.');
} finally { await browser.close(); server.close(); }
