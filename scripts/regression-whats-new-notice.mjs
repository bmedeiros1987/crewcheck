import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const require = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url), { chromium } = require('playwright');
const out = await build({ stdin: { contents: `import React,{useEffect} from 'react';import{createRoot}from'react-dom/client';import Notice from './client/src/components/WhatsNewNotice';import Page from './client/src/pages/PublicUpdatesPage';import{LATEST_RELEASE_NOTE_ID,hasUnseenReleaseNotes}from'./client/src/lib/releaseNotes';
window.latest=LATEST_RELEASE_NOTE_ID;window.unseen=hasUnseenReleaseNotes;
function Shell(){useEffect(()=>{localStorage.setItem('crewcheck_last_loaded_version','x')},[]);return location.pathname==='/atualizacoes'?<Page technical={localStorage.getItem('fixture_admin')==='1'}/>:<Notice/>}
createRoot(document.getElementById('root')).render(<Shell/>);`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outfile: 'f.js', jsx: 'automatic', define: { 'import.meta.env': '{}' } });
const js = out.outputFiles.find(f => f.path.endsWith('.js')).text, css = out.outputFiles.find(f => f.path.endsWith('.css')).text;
const raw = fs.readFileSync('client/public/novidades.json', 'utf8'), notes = JSON.parse(raw);
assert(!js.includes(notes[0].items[0]), 'o texto das novidades não pesa no app');
let reads = 0, broken = false;
const server = http.createServer((req, res) => { if (req.url === '/novidades.json') { reads++; res.statusCode = broken ? 503 : 200; res.setHeader('content-type', 'application/json'); return res.end(raw); } if (req.url === '/f.js') { res.setHeader('content-type', 'text/javascript'); return res.end(js); } res.setHeader('content-type', 'text/html'); res.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style><div id="root"></div><script src="/f.js"></script>`); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`, SEEN = 'crewcheck:release-notes:seen:v1';
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const open = async (storage, path = '/') => { const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); await context.addInitScript(s => { if (!sessionStorage.getItem('init')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('init', '1'); } }, storage); const page = await context.newPage(); await page.goto(origin + path); return page; };
const src = fs.readFileSync('client/src/lib/authClient.ts', 'utf8'), TOKEN = src.match(/TOKEN_KEY\s*=\s*['"]([^'"]+)/)[1];
const signed = { [TOKEN]: 'synthetic', crewcheck_last_loaded_version: 'old' };
try {
  const ids = notes.map(n => n.id), texts = notes.flatMap(n => n.items).join('\n');
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
  assert(!/#\d|(?<!\p{L})PRs?(?!\p{L})|cache|commit|merge|deploy|aria-|json/iu.test(texts), 'texto do usuário sem termos técnicos');
  const [fresh, returning, seenOld, current, guest, elsewhere, busy, updating] = await Promise.all([
    open({ [TOKEN]: 'synthetic' }), open(signed), open({ ...signed, [SEEN]: ids[1] }), open({ ...signed, [SEEN]: ids[0] }), open({ crewcheck_last_loaded_version: 'old' }), open(signed, '/results'), open(signed), open(signed)]);
  assert.equal(await fresh.evaluate(() => window.latest), ids[0], 'o id do app é o da novidade mais recente');
  await busy.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="other">importação</div>'));
  await updating.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<aside class="cc-play-update-notice">atualizar</aside>'));
  const notice = page => page.getByRole('complementary', { name: 'CrewCheck atualizado' });
  await Promise.all([returning, seenOld].map(p => notice(p).waitFor({ timeout: 8000 })));
  await returning.waitForTimeout(3500);
  for (const [name, p] of Object.entries({ fresh, current, guest, elsewhere, busy, updating })) assert.equal(await notice(p).count(), 0, `não abre: ${name}`);
  assert.equal(reads, 0, 'nada é baixado até tocar em O que mudou');
  assert.equal(await fresh.evaluate(k => localStorage.getItem(k), SEEN), ids[0], 'primeira visita só registra a versão');
  assert.equal(await guest.evaluate(k => localStorage.getItem(k), SEEN), null, 'visitante sem sessão não consome a novidade');
  await busy.evaluate(() => document.getElementById('other').remove()); await notice(busy).waitFor({ timeout: 8000 });
  for (const theme of ['light', 'dark']) for (const [width, height, font] of [[320, 568, 16], [320, 568, 28], [390, 844, 16], [820, 1180, 16]]) {
    await returning.setViewportSize({ width, height }); await returning.evaluate(([t, f]) => { document.documentElement.dataset.crewTheme = t; document.querySelector('.cc-whats-new-notice').style.fontSize = f + 'px'; }, [theme, font]);
    for (const control of [returning.getByRole('link', { name: 'O que mudou' }), returning.getByRole('button', { name: 'Fechar' })]) {
      const box = await control.boundingBox();
      assert(box.height >= 44 && box.width >= 44 && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `controle visível ${width}/${font}`);
    }
    if (process.env.WHATS_NEW_SHOTS && width === 390) await returning.screenshot({ path: `${process.env.WHATS_NEW_SHOTS}/aviso-${theme}.png` });
  }
  await seenOld.getByRole('button', { name: 'Fechar' }).click(); await seenOld.reload(); await seenOld.waitForTimeout(3500);
  assert.equal(await notice(seenOld).count(), 0, 'não repete depois de fechar');
  await returning.getByRole('link', { name: 'O que mudou' }).click(); await returning.getByRole('heading', { name: 'O que mudou' }).waitFor(); await returning.getByText(notes[0].items[0]).waitFor();
  assert.equal(await returning.locator('.cc-release-note').count(), ids.length, 'todas as atualizações'); assert.equal(await returning.locator('.cc-release-note[open]').count(), 1, 'só a mais recente aberta');
  assert.equal(await returning.getByText('Detalhes técnicos').count(), 0); assert.equal(await returning.getByRole('link', { name: '← Voltar ao app' }).getAttribute('href'), '/app');
  if (process.env.WHATS_NEW_SHOTS) await returning.screenshot({ path: `${process.env.WHATS_NEW_SHOTS}/pagina.png` });
  await returning.goto(origin); await returning.waitForTimeout(3500); assert.equal(await notice(returning).count(), 0, 'não repete depois de ver');
  const admin = await open({ ...signed, fixture_admin: '1' }, '/atualizacoes'); await admin.getByText('Detalhes técnicos (admin)').first().waitFor(); assert.equal(await admin.getByText('Detalhes técnicos (admin)').count(), ids.length);
  broken = true; const retry = await open({}, '/atualizacoes'); await retry.getByRole('alert').waitFor(); broken = false; await retry.getByRole('button', { name: 'Tentar de novo' }).click(); await retry.locator('.cc-release-note').first().waitFor();
  console.log('PASS novidades: aviso com um botão, uma vez por atualização, texto sob demanda, sessão, outra janela, temas, telas pequenas, falha e página completa');
} finally { await browser.close(); await new Promise(r => server.close(r)); }
