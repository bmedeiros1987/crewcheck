// The real share functions with the real session fence and the real Android delivery.
// The share sheet, the phone's native saver, the clipboard and the windows are synthetic.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

const bundle = (await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts',
    contents: `export * from './client/src/lib/sharing'; export { captureAuthSession } from './client/src/lib/authClient'; export { requestBlobDownload } from './client/src/lib/blobDownload';`,
  },
  bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent', define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'quiet-toast', setup(builder) {
    builder.onResolve({ filter: /^sonner$/ }, () => ({ path: 'sonner', namespace: 'synthetic' }));
    builder.onLoad({ filter: /.*/, namespace: 'synthetic' }, () => ({ contents: 'export const toast = globalThis.__toast;' }));
  } }],
})).outputFiles[0].text;

const NAME = 'CrewCheck_Outubro_2032_PESSOA-A.pdf';
class SessionChanged extends Error {}

/** `share`: undefined (no share sheet), 'ok', or the name of the error it ends with. `save`: what the phone does. */
function fixture({ share, save = 'ok', legacy, during } = {}) {
  const store = new Map(), seen = { shared: 0, saved: 0, copied: [], opened: [], href: '', toasts: [] };
  const events = new EventTarget();
  const localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
  const window = {
    addEventListener: events.addEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events), setTimeout,
    location: { origin: 'https://crewcheck.invalid', get href() { return seen.href; }, set href(value) { seen.href = value; } },
    open: url => { seen.opened.push(url); return {}; },
  };
  const signIn = id => {
    store.set('crewcheck_auth_token', 'synthetic-' + id); store.set('crewcheck_auth_user', JSON.stringify({ id }));
    window.dispatchEvent(new Event('crewcheck:auth-changed'));
  };
  signIn('A');
  const at = moment => { if (during === moment) signIn('B'); };
  const navigator = { clipboard: { writeText: async text => { seen.copied.push(text); } } };
  if (share) navigator.share = async () => {
    at('share');
    if (share !== 'ok') throw new DOMException('synthetic', share);
    seen.shared++;
  };
  window.AndroidCrewCheckNative = {
    saveDownload: () => { if (save === 'ok') { seen.saved++; return JSON.stringify({ ok: true, uri: 'content://synthetic' }); } return '{}'; },
  };
  const note = kind => text => seen.toasts.push(kind + ': ' + text);
  const module = { exports: {} };
  vm.runInNewContext(bundle, {
    module, exports: module.exports, window, navigator, localStorage, sessionStorage: localStorage, console, Event, CustomEvent, URL, Blob, File, TextEncoder, crypto: webcrypto,
    btoa, setTimeout, clearTimeout, performance, __toast: { success: note('success'), message: note('message'), error: note('error') },
    fetch: async () => { throw new TypeError('synthetic offline'); },
  });
  const api = module.exports, session = api.captureAuthSession(), blob = new Blob(['%PDF-synthetic'], { type: 'application/pdf' });
  const file = legacy ? { fileName: NAME, blob, ...legacy } : {
    fileName: NAME, blob,
    assertCurrent: () => {
      if (!session.isCurrent()) throw new SessionChanged();
      // Right after the helper's last check, before its caller continues.
      if (during === 'return' && seen.copied.length) queueMicrotask(() => signIn('B'));
    },
    download: async () => {
      const pending = api.requestBlobDownload(blob, NAME, { isCurrent: session.isCurrent });
      at('delivery');
      const saved = await pending;
      at('after-save');
      return saved;
    },
  };
  if (during === 'before') signIn('B');
  return { api, file, seen };
}
const quiet = (seen, label) => assert.deepEqual({ copied: seen.copied, opened: seen.opened, href: seen.href }, { copied: [], opened: [], href: '' }, label + ': nothing of A reaches the clipboard or another app');

const actions = {
  native: { run: f => f.api.shareExportedPdfNative(f.file, 'PESSOA A · 10/2032'), done: 'downloaded' },
  whatsapp: { run: f => f.api.shareExportedPdfToWhatsApp(f.file), done: 'opened' },
  email: { run: f => f.api.shareExportedPdfByEmail(f.file, 'synthetic@example.invalid'), done: 'opened' },
};
for (const [name, { run, done }] of Object.entries(actions)) {
  for (const during of ['before', 'delivery', 'after-save']) {
    const f = fixture({ during });
    await assert.rejects(run(f), SessionChanged, `${name}: account changed ${during}`);
    quiet(f.seen, `${name}/${during}`);
    assert.equal(f.seen.saved, during === 'after-save' ? 1 : 0, `${name}/${during}`);
    if (during !== 'after-save') assert.deepEqual(f.seen.toasts, [], `${name}/${during}: no download is claimed`);
  }
  {
    const f = fixture({ save: 'fails' });
    assert.equal(await run(f), 'cancelled', name + ': a download that failed is not a download');
    quiet(f.seen, name + '/failed');
    assert.equal(f.seen.toasts.length, 1); assert.match(f.seen.toasts[0], /^error/);
  }
  {
    const f = fixture({ share: 'AbortError', during: 'share' });
    await assert.rejects(run(f), name === 'native' ? { name: 'AbortError' } : SessionChanged);
    quiet(f.seen, name + '/closed share sheet after a change'); assert.equal(f.seen.saved, 0);
  }
  {
    const f = fixture({ share: 'AbortError' });
    if (name === 'native') await assert.rejects(run(f), { name: 'AbortError' }); else assert.equal(await run(f), 'cancelled');
    quiet(f.seen, name + '/closed share sheet'); assert.equal(f.seen.saved, 0);
  }
  {
    const f = fixture({ share: 'ok' });
    assert.equal(await run(f), 'shared'); assert.equal(f.seen.shared, 1); quiet(f.seen, name + '/shared');
  }
  // Same session, and callers from before the guard whose download reports nothing.
  for (const legacy of [undefined, { download: () => {} }]) {
    const f = fixture({ legacy });
    assert.equal(await run(f), done); assert.equal(f.seen.copied.length, 1);
    assert.equal(f.seen.opened.length, name === 'whatsapp' ? 1 : 0); assert.equal(f.seen.href.startsWith('mailto:synthetic@example.invalid'), name === 'email');
  }
}
for (const [name, { run }] of Object.entries(actions)) {
  const f = fixture({ legacy: {} });
  assert.equal(await run(f), 'cancelled', name + ': without a download nothing says the file was saved'); quiet(f.seen, name + '/no download');
}
for (const name of ['whatsapp', 'email']) {
  const h = fixture({ during: 'return' });
  await assert.rejects(actions[name].run(h), SessionChanged, name + ': account changed while the result came back');
  assert.deepEqual([h.seen.opened, h.seen.href, h.seen.saved], [[], '', 1], name + ': no other app opens with the file name of A');
  // The browser refused the share sheet: save first, only then say that it was saved.
  const f = fixture({ share: 'NotAllowedError' });
  assert.equal(await actions[name].run(f), 'opened'); assert.equal(f.seen.saved, 1);
  const g = fixture({ share: 'NotAllowedError', during: 'share' });
  await assert.rejects(actions[name].run(g), SessionChanged); quiet(g.seen, name + '/refused after a change'); assert.equal(g.seen.saved, 0);
}
console.log('PASS exported PDF sharing: account change before, during and after the phone saves, failed save, closed share sheet, legacy callers; no real share, send or account');
