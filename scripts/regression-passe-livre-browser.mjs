// Run after scripts/stay-screenshot-assets.mjs. Only loopback and synthetic user data.
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const { chromium } = createRequire(process.env.DEPARTURE_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const { outputFiles } = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents:
    "import {createRoot} from 'react-dom/client'; import {PasseLivreRadar} from './client/src/components/radar/PasseLivreRadar'; createRoot(document.querySelector('main')).render(<PasseLivreRadar/>);" },
  alias: { '@shared':resolve('shared'), '@':resolve('client/src') }, jsx:'automatic',
  define: { 'process.env.NODE_ENV':'"production"' }, bundle:true, outfile:'passe.js', write:false,
});
const files = new Map(outputFiles.map(f => [f.path.endsWith('.js')?'/app.js':'/app.css',f.contents]));
const server = createServer((req,res) => {
  const key = req.url;
  if (key === '/') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:16px;background:#f0f3f9;color:#141d31;font-family:system-ui}</style><link rel=stylesheet href=/app.css><main class=cz-app data-view=radar></main><script src=/app.js></script>');
    return;
  }
  res.setHeader('Content-Type',key.endsWith('.js')?'application/javascript':key.endsWith('.css')?'text/css':'application/gzip');
  if(files.has(key)) return res.end(files.get(key));
  if(/^\/ocr\/v7\/[a-zA-Z0-9.-]+\.(js|gz)$/.test(key)) {
    try { return res.end(readFileSync('client/public'+key)); } catch { /* missing build input */ }
  }
  res.writeHead(404); res.end();
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser = await chromium.launch(process.env.DEPARTURE_CHROMIUM_EXECUTABLE ? { executablePath:process.env.DEPARTURE_CHROMIUM_EXECUTABLE } : {});
  const context = await browser.newContext({ viewport:{width:360,height:800}, locale:'pt-BR', timezoneId:'Asia/Tokyo', serviceWorkers:'block' });
  const unexpected = [], errors = [];
  await context.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url());
    if (url.origin !== origin || req.method()!=='GET' || (!['/','/app.css','/app.js','/favicon.ico'].includes(url.pathname) && !url.pathname.startsWith('/ocr/v7/'))) {
      unexpected.push(url.href); return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem('crewcheck_auth_token','qa-only');
    localStorage.setItem('crewcheck_auth_user','{"id":"test_a"}');
    window.AndroidCrewCheckNative={openExternal(url){window.chosenURL=url;return true;}};
  });
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2030-02-10T10:00:00Z'));
  await page.goto(origin);
  const click = name => page.getByRole('button',{name,exact:typeof name==='string'}).click();
  const display = async () => assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'overflow');
  const flight = id => page.getByRole('article',{name:new RegExp(id)});
  const state = () => page.evaluate(()=>localStorage.getItem('crewcheck_passe_livre:v1:test_a'));
  const shot = async name => {
    await display();
    if (process.env.PASSE_QA_DIR) await page.screenshot({path:resolve(process.env.PASSE_QA_DIR,name+'.png'),fullPage:true});
  };
  await click(/^Passe Livre/);
  await click('Nova busca');
  await page.getByRole('link',{name:'Abrir Passe Livre'}).click();
  assert.equal(await page.evaluate(()=>window.chosenURL),'https://passelivre.appslatam.com/#/');
  await shot('buscar');
  await click('Colar texto');
  const header = 'BSB → JPA · 10/02/2030 Alterar busca\n2 voos   Voos com conexão';
  const early = '08:30 BSB -- JPA 11:00\nVoo direto · 2h 30m\nLA1234   9 assentos';
  const later = '10:15 BSB -- JPA 12:45\nVoo direto · 2h 30m\nLA2345   4 assentos';
  await page.locator('textarea').fill([header,early,later,'Localizador: ZZZ888'].join('\n'));
  await click('Conferir voos');
  assert.equal(await state(),null);
  assert.equal(await page.locator('fieldset').count(),2);
  await click('Editar dados do voo 1');
  await page.getByLabel('Assentos (opcional)').first().fill('8');
  await click('Recolher dados do voo 1');
  await page.getByRole('button',{name:'Definir como principal'}).first().click();
  await shot('revisar');
  await click('Salvar no Radar');
  assert(!(await state()).includes('ZZZ888'));
  await flight('LA1234').getByText('Principal',{exact:true}).waitFor();
  await flight('LA1234').getByText('8 assentos').waitFor();
  await flight('LA2345').getByText('4 assentos').waitFor();
  await flight('LA1234').getByText('Lotou').click();
  await flight('LA2345').getByText('Próxima opção salva').waitFor();
  await shot('alternativa');
  await flight('LA2345').getByText('Escolher').click();
  await click('Nova busca'); await click('Colar texto');
  await page.locator('textarea').fill([header,later.replace('4 assentos','3 assentos'),'Selecionado','IDA · LA2345 Prosseguir'].join('\n'));
  await click('Conferir voos');
  assert.equal(await page.locator('fieldset').count(),1);
  assert.equal(await page.getByRole('button',{name:'Principal no Radar'}).getAttribute('aria-pressed'),'true');
  assert.equal(JSON.parse(await state())[1].seats,4,'no update before review');
  await click('Salvar no Radar');
  await flight('LA2345').getByText('3 assentos').waitFor();
  const snapshot = JSON.parse(await state())[1].seatsReadAt;
  await page.clock.setFixedTime(new Date('2030-02-10T10:10:00Z'));
  await page.reload();
  await click(/^Passe Livre/);
  await flight('LA2345').getByText('Principal').waitFor();
  await click('Editar LA2345');
  await page.getByLabel('Portão (opcional)').fill('B12');
  await click('Salvar no Radar');
  await flight('LA2345').getByText(/B12 informado por você/).waitFor();
  await click('Meus Voos');
  const png = await page.evaluate(()=>{
    const canvas = document.createElement('canvas');canvas.width=1120;canvas.height=245;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,1120,245);ctx.fillStyle='black';ctx.font='42px sans-serif';
    ctx.fillText('Meus Voos',32,57);
    ctx.fillText('LA2345 BSB JPA 10/02/2030 10:15 12:45',32,130);
    ctx.fillText('Localizador: ZZZ888',32,201);
    return canvas.toDataURL().split(',')[1];
  });
  await page.locator('input[type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.locator('fieldset').waitFor({timeout:35000});
  await shot('ocr');
  assert.equal(await page.getByLabel('Voo',{exact:true}).inputValue(),'LA2345');
  await click('Salvar no Radar');
  await flight('LA2345').getByText(/Meus Voos/).waitFor();
  await flight('LA2345').getByText('3 assentos').waitFor();
  assert.equal(JSON.parse(await state())[1].seatsReadAt,snapshot);
  assert.equal(JSON.parse(await state()).length,2);
  assert(!(await state()).includes('ZZZ888'));
  await flight('LA2345').getByText('Principal').waitFor();
  const before = await state();
  await click('Meus Voos'); await click('Colar texto');
  await page.locator('textarea').fill([
    'Ativos 1 Cancelados 7 Histórico 3', 'Cód. reserva LA7777', 'BSB JPA 10:15 12:45',
    'Voo direto', 'LA2345 ATIVO', 'PARTIDA 10/02/2030 · 10:15', 'CHEGADA 10/02/2030 · 12:45',
    'TICKET 1234567890123', 'Trecho 1 - LA2345 (BSB→JPA)', '6 assentos 2 Stand by',
    'Web Check-in', 'Cancelar reserva'
  ].join('\n'));
  await click('Conferir voos');
  assert.equal(await page.locator('fieldset').count(),1);
  await page.getByText('6 assentos · 2 em stand by').waitFor();
  assert.equal(await state(),before);
  assert(!/LA7777|1234567890123/.test(await page.locator('body').innerText()));
  await shot('ativo');
  await click('Salvar no Radar');
  assert(!/LA7777|1234567890123/.test(await state()));
  assert.equal(JSON.parse(await state()).length,2);
  await flight('LA2345').getByText('6 assentos').waitFor();
  await flight('LA2345').getByText('2 em stand by').waitFor();
  await flight('LA2345').getByText(/B12 informado por você/).waitFor();
  await flight('LA1234').getByText('Marcado como lotado').waitFor();
  await shot('salvo');
  await page.reload();
  await click(/^Passe Livre/);
  await flight('LA2345').getByText('Principal').waitFor();
  await click('Editar LA2345');
  await page.getByLabel('Pessoas em stand by (opcional)').fill('0');
  await click('Salvar no Radar');
  await flight('LA2345').getByText('0 em stand by').waitFor();
  await click('Nova busca'); await click('Digitar voo');
  for (const [label, value] of [['Voo','LA6565'],['Data de saída','2030-02-11'],['Origem','JPA'],['Destino','BSB'],['Saída','14:15']]) {
    await page.getByLabel(label,{exact:true}).fill(value);
  }
  await click('Salvar no Radar');
  await page.getByLabel('Trecho e data').selectOption('JPA/BSB/2030-02-11');
  assert.equal(await page.getByRole('article').count(),1);
  await flight('LA6565').getByText('Escolher').click();
  assert.equal(JSON.parse(await state()).filter(x => x.selected).length,2);
  await click('Remover LA6565');
  await click('Retirar do Radar');
  await flight('LA2345').getByText('Principal').waitFor();
  await click('Remover LA1234');
  await click('Retirar do Radar');
  assert.equal(JSON.parse(await state()).length,1);
  await click('Nova busca'); await click('Digitar voo');
  assert(await page.getByRole('button',{name:'Salvar no Radar'}).isDisabled());
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('crewcheck:auth-will-change'));
    localStorage.setItem('crewcheck_auth_user','{"id":"test_b"}');
    window.dispatchEvent(new Event('crewcheck:auth-changed'));
  });
  await page.locator('fieldset').waitFor({state:'detached'});
  assert(!(await page.locator('body').innerText()).includes('LA2345'));
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  console.log('PASS browser: real local OCR, portal handoff, review, plan B, reload, edit, deduplication, removal, account isolation and no provider requests');
} finally {
  await browser?.close(); server.close();
}
