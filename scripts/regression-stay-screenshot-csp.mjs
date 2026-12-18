import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Exercise the real server handlers without starting the app, its schedulers or its database.
const source = fs.readFileSync('server.mjs', 'utf8');
const manifest = JSON.parse(fs.readFileSync('docs/stay-screenshot/ocr-assets-manifest.json', 'utf8'));
const workerPath = '/ocr/v7/' + manifest.boundary.name;
const origin = 'https://ocr.invalid';
const handlers = source.match(/function serveStatic\(req, res, url\) \{[\s\S]*?\n\}/)?.[0];
const security = source.match(/function applyCrewCheckSecurityHeaders\(req, res\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(handlers);
const serve = new Function('req', 'res', 'fs', 'path', 'distDir', 'url', 'guardStaticHtml',
  (security || '') + '\n' + handlers + (security ? '\napplyCrewCheckSecurityHeaders(req,res);' : '') + '\nserveStatic(req,res,url);');
function response(url, method = 'GET', missing = false, readAssets = false) {
  const headers = {};
  let body;
  const res = {
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    writeHead(status, values) { assert.equal(status, 200); Object.assign(headers, values); },
    end(value) { body = value; },
  };
  const files = { readFile(file, cb) {
    if (missing && !file.endsWith('/index.html')) return cb(new Error('Missing worker'));
    cb(null, readAssets && !file.endsWith('/index.html') ? fs.readFileSync(file) : Buffer.from('<!doctype html>'));
  }};
  serve({ method, url, headers: {} }, res, files, path, 'client/public', new URL(url, origin), html => html);
  return { headers, body };
}
const csp = (...args) => response(...args).headers['content-security-policy'];
const globalPolicy = csp('/');
assert.doesNotMatch(globalPolicy || '', /'wasm-unsafe-eval'|'unsafe-eval'/);
assert.match(response(workerPath).headers['content-type'], /javascript/);
assert.match(csp(workerPath), /(?:^|; )script-src 'self' 'wasm-unsafe-eval';/);
assert.match(csp(workerPath), /connect-src 'self';/);
assert.doesNotMatch(csp(workerPath), /'unsafe-eval'|'unsafe-inline'|https?:/);
for (const url of ['/index.html', '/assets/app.js', '/sw.js', '/ocr/v7/worker-0000000000000000.js',
  workerPath + '?v=1', workerPath + '.map', ...manifest.assets.map(asset => '/ocr/v7/' + asset.name)]) {
  assert.equal(csp(url), globalPolicy, url);
}
assert.equal(csp(workerPath, 'POST'), globalPolicy);
assert.equal(csp(workerPath, 'GET', true), globalPolicy, 'missing worker serves the normal HTML fallback');
console.log('PASS: only the pinned OCR worker receives WebAssembly permission.');

if (process.argv.includes('--browser')) {
  assert.ok(security, 'Run browser coverage after canonical server preparation');
  const { chromium } = createRequire(process.env.STAY_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const allowed = new Set(['/', workerPath, ...manifest.assets.map(asset => '/ocr/v7/' + asset.name)]);
    const unexpected = [];
    await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || request.method() !== 'GET' || url.search || !allowed.has(url.pathname)) {
        unexpected.push(request.url());
        return route.abort();
      }
      return route.fulfill(response(url.pathname, 'GET', false, true));
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(async pathname => {
      const base = new URL('./', new URL(pathname, location.origin)).href;
      const worker = new Worker(pathname);
      try {
        for (const [action, payload] of [
          ['load', { options: { lstmOnly: true, corePath: base } }],
          ['loadLanguage', { langs: ['eng', 'por'], options: { langPath: base, cacheMethod: 'none', gzip: true, lstmOnly: true } }],
          ['initialize', { langs: ['eng', 'por'], oem: 1, config: {} }],
        ]) {
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Timeout: ' + action)), 15000);
            worker.onerror = event => reject(new Error(event.message));
            worker.onmessage = ({ data }) => {
              if (data.jobId !== action || data.status === 'progress') return;
              clearTimeout(timeout);
              if (data.status === 'resolve') resolve();
              else reject(new Error('Failed: ' + action));
            };
            worker.postMessage({ workerId: 'stay-screenshot', jobId: action, action, payload });
          });
        }
      } finally { worker.terminate(); }
    }, workerPath);
    assert.deepEqual(unexpected, []);
    console.log('PASS: Chromium initialized the real OCR worker and both models under the prepared server CSP.');
  } finally { await browser.close(); }
}
