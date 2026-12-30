// Real AlertCenter with synthetic alert evidence, session fences and shipping CSS.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const output = path.resolve('artifacts/alerts-read');
fs.mkdirSync(output,{recursive:true});
await build({entryPoints:['scripts/fixtures/alerts-read-app.tsx'],bundle:true,jsx:'automatic',format:'iife',outfile:path.join(output,'app.js'),logLevel:'silent'});
const built=fs.readFileSync('dist/index.html','utf8');
const links=[...built.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\/[^"']+)["'][^>]*>/g)].map(match=>'<link rel="stylesheet" href="'+match[1]+'">').join('');
assert(links,'shipping CSS required');
fs.writeFileSync(path.join(output,'index.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+links+'<link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://local').pathname;
  const file=pathname==='/'?path.join(output,'index.html'):pathname==='/fixture.js'?path.join(output,'app.js'):pathname==='/fixture.css'?path.join(output,'app.css'):path.join(process.cwd(),'dist',pathname);
  if (!file.startsWith(process.cwd())||!fs.existsSync(file)){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html; charset=utf-8');res.end(fs.readFileSync(file));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.env.CREWCHECK_TEST_CHROMIUM?{executablePath:process.env.CREWCHECK_TEST_CHROMIUM}: {})});
const results=[];
try {
  for(const [width,theme,scale] of [[320,'light',2],[390,'dark',1],[1440,'light',1]]) {
    const context=await browser.newContext({viewport:{width,height:850},locale:'pt-BR',serviceWorkers:'block'});
    const errors=[];let blocked=0;
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(blocked++,route.abort()));
    await context.addInitScript(({theme,scale})=>{
      localStorage.setItem('crewcheck_language','pt');
      const apply=()=>{document.documentElement.dataset.crewTheme=theme;document.documentElement.style.setProperty('--cc-text-scale',String(scale));};
      if(document.documentElement)apply();else new MutationObserver((_,o)=>{if(document.documentElement){o.disconnect();apply();}}).observe(document,{childList:true});
    },{theme,scale});
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin,{waitUntil:'networkidle'});
    const cards=page.locator('article[data-alert-read]');
    const pending=page.locator('.cc-alert-pending-read');
    const group=page.locator('.cc-alert-mail-controls');
    const assertCount=async expected=>{
      await page.waitForFunction(value=>document.querySelector('.cc-alert-mail-summary strong')?.textContent===value,expected);
      assert.equal(await group.locator('.cc-alert-mail-summary strong').innerText(),expected);
    };
    const readState=()=>page.locator('[data-alert-read="true"]').count();
    const check=label=>page.getByRole('checkbox',{name:'Selecionar alerta: '+label,exact:true});
    const mark=()=>page.getByRole('button',{name:'Marcar como lido',exact:true});
    const all=()=>page.getByRole('button',{name:'Marcar todos como lidos',exact:true});
    await group.waitFor();await assertCount('3 Não lidos');
    assert.equal(await cards.count(),2);assert.equal(await pending.count(),1);
    const checkbox=check('Aviso sintético crítico');await checkbox.focus();await page.keyboard.press('Space');assert.equal(await checkbox.isChecked(),true);
    assert.equal(await group.locator('.cc-alert-mail-count').innerText(),'1 selecionado(s)');
    await mark().click();await assertCount('2 Não lidos');assert.equal(await readState(),1);
    assert.equal(await cards.count(),2);assert.equal(await pending.count(),1);
    assert.equal(await page.getByRole('button',{name:'Marcar como revisado',exact:true}).count(),2,'Regulatory review remains independent');
    assert.deepEqual(await page.evaluate(()=>window.inbox.reviews()),[]);
    // Multi-selection of pending and actionable notices without collapsing their details.
    await check('Aviso sintético futuro').check();await check('Dados sintéticos pendentes').check();
    assert.equal(await group.locator('.cc-alert-mail-count').innerText(),'2 selecionado(s)');
    await mark().click();await assertCount('0 Não lidos');
    assert.equal(await readState(),3);assert.equal(await pending.count(),1);
    assert.equal(await pending.locator('details').count(),1);
    assert.deepEqual(await page.evaluate(()=>window.inbox.reviews()),[]);
    // Reload, same session. Receipts remain, but no title/date/credential or regulatory record was written.
    await page.reload({waitUntil:'networkidle'});await group.waitFor();await assertCount('0 Não lidos');
    const receipt=await page.evaluate(()=>({data:sessionStorage.getItem('crewcheck:alert-read:v1'),local:localStorage.getItem('crewcheck:alert-read:v1')}));
    assert.equal(receipt.local,null);const parsed=JSON.parse(receipt.data);assert.deepEqual(Object.keys(parsed).sort(),['keys','owner']);assert.equal(parsed.keys.length,3);
    assert.ok(parsed.keys.every(key=>/^[0-9a-f]{16}:[0-9a-f]{16}$/.test(key)));
    assert.doesNotMatch(receipt.data,/sintético|2020|2099|synthetic-session/i);
    await page.evaluate(()=>window.inbox.revise());await assertCount('1 Não lidos');
    await all().click();await assertCount('0 Não lidos');
    // Select all (including a read row) and clear by toolbar; no writes.
    await page.getByRole('button',{name:'Selecionar todos',exact:true}).click();
    assert.equal(await page.locator('.cc-alert-select input:checked').count(),3);
    await page.getByRole('button',{name:'Limpar seleção',exact:true}).first().click();
    assert.equal(await page.locator('.cc-alert-select input:checked').count(),0);
    await page.evaluate(()=>{window.stale=window.inbox.stale();window.inbox.switch('synthetic-b');});
    await assertCount('3 Não lidos');assert.equal(await page.evaluate(()=>window.stale()),false);
    await page.evaluate(()=>window.inbox.switch('synthetic-a'));await assertCount('3 Não lidos');
    // Blocked receipt storage fails closed; neither content nor review changes.
    await page.evaluate(()=>{const original=Storage.prototype.setItem;window.restoreSet=()=>{Storage.prototype.setItem=original;};Storage.prototype.setItem=function(key,value){if(key==='crewcheck:alert-read:v1')throw Error('synthetic blocked');return original.call(this,key,value);};});
    await all().click();await assertCount('3 Não lidos');assert.match(await page.locator('.cc-alert-center').innerText(),/Não foi possível salvar/);
    await page.evaluate(()=>window.restoreSet());
    await all().click();await assertCount('0 Não lidos');assert.equal(await cards.count(),2);assert.equal(await pending.count(),1);
    assert.deepEqual(await page.evaluate(()=>window.inbox.reviews()),[]);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
    assert.ok(overflow<=0,'No horizontal overflow '+overflow);
    await group.screenshot({path:path.join(output,width+'-'+theme+'.png')});
    await page.evaluate(()=>{window.inbox.clear();});await group.waitFor({state:'detached'});assert.equal(await group.count(),0);assert.equal(await page.locator('.cc-alert-card[data-alert-read]').count(),0);
    assert.deepEqual(errors,[]);assert.equal(blocked,0);
    results.push({width,theme,scale,passed:true});await context.close();
  }
} finally {await browser.close();server.close();}
console.log('PASS alert reading, individual/selection/all, pending and critical remain, version, same-session reload, account fence, storage failure, layout '+JSON.stringify(results));
