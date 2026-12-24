import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const require = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url), { chromium } = require('playwright');
const out = await build({ stdin: { contents: `import React,{useEffect} from 'react';import{createRoot}from'react-dom/client';import Dialog from './client/src/components/WhatsNewDialog';import Page from './client/src/pages/PublicUpdatesPage';import{releaseNotes,unseenReleaseNotes}from'./client/src/lib/releaseNotes';
window.notes=releaseNotes;window.unseen=unseenReleaseNotes;const admin=localStorage.getItem('fixture_admin')==='1';
function Shell(){useEffect(()=>{localStorage.setItem('crewcheck_last_loaded_version','x')},[]);return location.pathname==='/atualizacoes'?<Page technical={admin}/>:<Dialog technical={admin}/>}
createRoot(document.getElementById('root')).render(<Shell/>);`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outfile: 'f.js', jsx: 'automatic', define: { 'import.meta.env': '{}' } });
const js = out.outputFiles.find(f => f.path.endsWith('.js')).text, css = out.outputFiles.find(f => f.path.endsWith('.css')).text;
const server = http.createServer((req, res) => { if (req.url === '/f.js') { res.setHeader('content-type', 'text/javascript'); return res.end(js); } res.setHeader('content-type', 'text/html'); res.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style><div id="root"></div><script src="/f.js"></script>`); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`, SEEN = 'crewcheck:release-notes:seen:v1';
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const open = async (storage, path = '/') => { const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await context.addInitScript(s => { if (!sessionStorage.getItem('init')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('init', '1'); } }, storage); const page = await context.newPage(); await page.goto(origin + path); return page; };
const src = await import('node:fs').then(fs => fs.readFileSync('client/src/lib/authClient.ts', 'utf8')), TOKEN = src.match(/TOKEN_KEY\s*=\s*['"]([^'"]+)/)[1];
const signed = { [TOKEN]: 'synthetic', crewcheck_last_loaded_version: 'old' };
try {
  const [fresh, returning, seenOld, current, guest, admin, elsewhere, busy] = await Promise.all([
    open({ [TOKEN]: 'synthetic' }), open(signed), open(signed), open(signed), open({ crewcheck_last_loaded_version: 'old' }), open({ ...signed, fixture_admin: '1' }), open(signed, '/results'), open(signed)]);
  const ids = await returning.evaluate(() => window.notes.map(n => n.id));
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
  const texts = await returning.evaluate(() => window.notes.flatMap(n => n.items).join('\n'));
  assert(!/#\d|\bPR\b|cache|commit|merge|deploy|aria-/i.test(texts), 'texto do usuário sem termos técnicos');
  const counts = await returning.evaluate(() => [window.unseen(null).length, window.unseen(null, true).length, window.unseen(window.notes[0].id).length, window.unseen(window.notes[1].id).length, window.unseen('removida').length]);
  assert.deepEqual(counts, [0, ids.length, 0, 1, 1]);
  await seenOld.evaluate(([k, v]) => localStorage.setItem(k, v), [SEEN, ids[1]]); await current.evaluate(([k, v]) => localStorage.setItem(k, v), [SEEN, ids[0]]);
  await busy.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="other">importação</div>'));
  await Promise.all([seenOld.reload(), current.reload()]);
  const dialog = page => page.getByRole('dialog', { name: 'O que mudou no CrewCheck' });
  await Promise.all([returning, seenOld, admin].map(p => dialog(p).waitFor({ timeout: 8000 })));
  assert.equal(await returning.evaluate(() => document.activeElement?.textContent), 'Entendi', 'foco inicial no botão');
  await returning.waitForTimeout(3500);
  for (const [name, p] of Object.entries({ fresh, current, guest, elsewhere, busy })) assert.equal(await dialog(p).count(), 0, `não abre: ${name}`);
  assert.equal(await fresh.evaluate(k => localStorage.getItem(k), SEEN), ids[0], 'primeira visita só registra a versão');
  assert.equal(await guest.evaluate(k => localStorage.getItem(k), SEEN), null, 'visitante sem sessão não consome a novidade');
  await busy.evaluate(() => document.getElementById('other').remove()); await dialog(busy).waitFor({ timeout: 8000 });
  assert.equal(await returning.locator('.cc-release-note').count(), ids.length); assert.equal(await seenOld.locator('.cc-release-note').count(), 1);
  assert.equal(await returning.getByText('Detalhes técnicos').count(), 0); assert.equal(await admin.getByText('Detalhes técnicos (admin)').count(), ids.length);
  for (const theme of ['light', 'dark']) for (const [width, height, font] of [[320, 568, 16], [320, 568, 28], [390, 844, 16], [820, 1180, 16]]) {
    await returning.setViewportSize({ width, height }); await returning.evaluate(([t, f]) => { document.documentElement.dataset.crewTheme = t; document.querySelector('.cc-whats-new').style.fontSize = f + 'px'; }, [theme, font]);
    const box = await returning.getByRole('button', { name: 'Entendi' }).boundingBox();
    assert(box.y >= 0 && box.y + box.height <= height && box.height >= 44 && box.x >= 0 && box.x + box.width <= width, `botão visível ${width}/${font}`);
    assert(await returning.evaluate(() => { const b = document.querySelector('.cc-whats-new-body'); return b.scrollWidth <= b.clientWidth; }), 'sem rolagem lateral');
    if (process.env.WHATS_NEW_SHOTS && width === 390) await returning.screenshot({ path: `${process.env.WHATS_NEW_SHOTS}/${theme}.png` });
  }
  await returning.getByRole('button', { name: 'Entendi' }).click(); await dialog(returning).waitFor({ state: 'detached' });
  await seenOld.keyboard.press('Escape'); await dialog(seenOld).waitFor({ state: 'detached' });
  await Promise.all([returning.reload(), seenOld.reload()]); await returning.waitForTimeout(3500);
  assert.equal(await dialog(returning).count(), 0, 'não repete após Entendi'); assert.equal(await dialog(seenOld).count(), 0, 'não repete após Esc');
  await admin.getByRole('link', { name: 'Ver todas' }).click(); await admin.getByRole('heading', { name: 'O que mudou', exact: true }).waitFor();
  assert.equal(await admin.locator('.cc-release-note').count(), ids.length); assert.equal(await admin.getByRole('heading', { name: 'Próximos passos' }).count(), 1);
  console.log('PASS novidades: uma vez por atualização, primeira visita, sessão, outra janela aberta, admin, temas, telas pequenas e página completa');
} finally { await browser.close(); await new Promise(r => server.close(r)); }
