// Símbolos, abertura em hoje e botões do Radar: app compilado, escala fictícia e nenhuma chamada externa.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');

const root = path.resolve('dist'), TODAY = '2026-12-24', TODAY_FLIGHT = 'LA8201';
const flights = { 20: 'LA8130', 21: 'LA4774', 24: TODAY_FLIGHT, 25: 'LA8202', 28: 'LA3310' };
function pdf(){const lines=['SYNTHETIC QA','Tripulante: TESTE SINTETICO BP: 900001 Base: BSB 01/12/2026','TESTE SINTETICO | 900001 | A320 | BSB | CCM'];for(let d=1;d<=31;d++){lines.push(`${String(d).padStart(2,'0')}-Dec-2026 ${flights[d]?'VOO':'DO'}`);if(flights[d])lines.push(`${flights[d]} BSB 20:00 AJU 22:00 OP`);}
const c=lines.map((s,i)=>`BT /F1 10 Tf 35 ${800-i*19} Td (${s}) Tj ET`).join('\n');const o=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(c)} >>\nstream\n${c}\nendstream`];let t='%PDF-1.4\n',f=[0];o.forEach((s,i)=>{f.push(Buffer.byteLength(t));t+=`${i+1} 0 obj\n${s}\nendobj\n`});const st=Buffer.byteLength(t);t+=`xref\n0 6\n0000000000 65535 f \n`+f.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${st}\n%%EOF\n`;return Buffer.from(t);}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://local').pathname; let file = path.join(root, pathname);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
  res.setHeader('content-type', { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'text/html');
  res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] });

async function open(width, height, theme) {
  let saved = null;
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url()), json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/rosters' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      saved = { summary: { id: 's1', crewId: body.roster.crewId, crewName: body.roster.crewName, month: 12, year: 2026, isActive: true, createdAt: '2026-12-20T12:00:00Z' }, data: body };
      return json({ ok: true, roster: saved.summary });
    }
    if (url.pathname === '/api/rosters') return json({ ok: true, rosters: saved ? [saved.summary] : [] });
    if (url.pathname === '/api/rosters/active') return json({ ok: true, roster: saved?.summary || null, data: saved?.data });
    if (saved && url.pathname === '/api/rosters/s1') return json({ ok: true, roster: saved.summary, data: saved.data });
    return route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' });
  });
  await context.addInitScript(theme => {
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'qa', email: 'qa@example.invalid', name: 'QA', role: 'user' }));
    localStorage.setItem('crewcheck_auth_token', 'synthetic'); localStorage.setItem('crewcheck_theme_mode', theme);
    localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1'); localStorage.setItem('crewcheck_demo_mode_seen', '1');
  }, theme);
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(TODAY + 'T18:00:00Z'));
  await page.goto(origin + '/app?view=roster'); await page.locator('.cz-app').waitFor();
  await page.locator('input[hidden][accept="application/pdf,.pdf"]').setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: pdf() });
  await page.getByRole('button', { name: 'Ativar escala', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.cc-import-confirm-overlay'));
  return { page, errors };
}
const go = async (page, view) => { await page.evaluate(view => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: view })), view); await page.locator(`.cz-app[data-view="${view}"]`).waitFor(); };

try {
  await Promise.all([[320,740,'light'],[320,740,'dark'],[390,844,'light'],[390,844,'dark'],[430,900,'light'],[430,900,'dark'],[1280,860,'light']].map(async ([width, height, theme]) => {
    const { page, errors } = await open(width, height, theme), label = `${width}/${theme}: `;
    const days = () => page.locator('.cc-roster-day-v1397').evaluateAll(list => list.map(day => day.dataset.rosterIso));
    const footer = page.locator('.cz-bottom-nav button').nth(1), count = page.locator('.cc-roster-period-count');

    await go(page, 'cockpit');
    assert.equal(await footer.locator('.cc-today-calendar').textContent(), '24', label + 'rodapé mostra o dia real');
    const today = page.getByRole('button', { name: /^Escala completa/ });
    assert.equal(await today.innerText(), '24', label + 'botão só com o calendário de hoje');
    await today.click(); await count.filter({ hasText: 'em 24/12/2026' }).waitFor();
    assert.deepEqual(await days(), [TODAY], label + 'calendário do início abre só hoje');
    await page.locator('.cc-roster-day-v1397').scrollIntoViewIfNeeded();
    await page.locator('.cc-roster-day-v1397').getByText(TODAY_FLIGHT,{exact:false}).first().waitFor();
    assert.match(await page.locator('.cc-roster-day-v1397').innerText(), new RegExp(TODAY_FLIGHT));
    assert.equal(await page.locator('.cz-global-header [data-back-to]').getAttribute('data-back-to'), 'cockpit', label + 'voltar mostra o FlightDeck');
    const cockpitButton=page.locator('.cz-bottom-nav button').first(), headerButton=page.locator('.cz-global-header button:has([data-back-to="cockpit"])');
    assert.equal(await cockpitButton.locator('svg.cc-flightdeck-icon').count(),1,label+'rodapé com cockpit');
    assert.equal(await headerButton.locator('svg').count(),1,label+'cabeçalho sem seta');
    assert.equal(await headerButton.locator('svg.cc-flightdeck-icon').count(),1,label+'mesmo símbolo no cabeçalho');
    const geometry=button=>button.locator('svg.cc-flightdeck-icon').evaluate(svg=>({
      viewBox:svg.getAttribute('viewBox'), hidden:svg.getAttribute('aria-hidden'),
      stroke:svg.getAttribute('stroke'), fill:svg.getAttribute('fill'),
      paintedWidth:parseFloat(getComputedStyle(svg).strokeWidth),
      width:svg.getAttribute('stroke-width'), cap:svg.getAttribute('stroke-linecap'),
      join:svg.getAttribute('stroke-linejoin'), paths:[...svg.children].map(p=>p.getAttribute('d')),
      inherits:getComputedStyle(svg).color===getComputedStyle(svg).stroke
    }));
    const cockpit=await geometry(cockpitButton);
    assert.deepEqual(await geometry(headerButton),cockpit,label+'mesmo vetor completo e acessível');
    assert.deepEqual(cockpit,{
      viewBox:'0 0 24 24',hidden:'true',stroke:'currentColor',fill:'none',width:'1.65',paintedWidth:1.65,
      cap:'round',join:'round',inherits:true,paths:[
        'M4 12 1.46 4.48Q1.03 3.15 2.46 3.33L10.9 4.38Q12 4.52 13.1 4.38L21.54 3.33Q22.97 3.15 22.54 4.48L20 12M5.04 3.65 7.46 11.33M12 4.45V11M18.96 3.65 16.54 11.33',
        'M8.95 18.5H2.4Q1 18.5 1.6 17.24L4 12Q12 10 20 12L22.4 17.24Q23 18.5 21.6 18.5H15.05',
        'M8.36 20.9 10.2 14.52H13.8L15.64 20.9Z',
        'M5.16 15.1H7.13M16.87 15.1H18.84M12 17.76V20.6',
      ]
    },label+'geometria do cockpit');
    await headerButton.focus(); await page.keyboard.press('Enter');await page.locator('.cz-app[data-view="cockpit"]').waitFor();
    await footer.click();await count.filter({hasText:'no mês'}).waitFor();
    await cockpitButton.click();await page.locator('.cz-app[data-view="cockpit"]').waitFor();
    await today.click();await count.filter({hasText:'em 24/12/2026'}).waitFor();

    await footer.click(); await count.filter({ hasText: 'no mês' }).waitFor();
    assert.equal((await days()).length, 31, label + 'rodapé abre o mês mesmo com a escala aberta em hoje');
    await go(page, 'cockpit'); await footer.click(); await count.filter({ hasText: 'no mês' }).waitFor();
    assert.equal((await days()).length, 31, label + 'rodapé abre o mês a partir do início');
    assert.equal(await page.evaluate(() => scrollY), 0, label + 'escala completa começa no topo');
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('roster-layout'))), [], label + 'preferência de leitura não muda');

    await go(page, 'radar');
    for (const button of await page.locator('[aria-label="Ações do Radar"] .cz-tool-actions button:visible').all()) {
      const before = await button.boundingBox(); await button.hover(); await page.waitForTimeout(250); const after = await button.boundingBox();
      const row = await button.evaluate(element => getComputedStyle(element.parentElement).overflow);
      assert.equal(row, 'visible', label + 'linha não corta o botão'); assert(Math.abs(after.height - before.height) <= 1, label + 'botão não muda de tamanho');
      assert.equal(await button.evaluate(element => getComputedStyle(element).transform), 'none', label + 'botão não se move no hover');
      assert(after.x >= 0 && after.x + after.width <= width, label + 'botão dentro da tela');
    }
    const panel = page.locator('[data-followed-flights]'), add = panel.getByRole('button', { name: /^Acompanhar / });
    const [button, empty] = await Promise.all([add.boundingBox(), panel.getByText('Nenhum voo selecionado').boundingBox()]);
    assert(empty.y - (button.y + button.height) >= 8, label + 'texto separado do botão Acompanhar');

    await go(page, 'cockpit'); await page.getByRole('button', { name: 'Personalizar início', exact: true }).click();
    const box = name => page.locator('.cc-home-editor-actions').getByRole('button', { name, exact: true }).boundingBox();
    const [save, cancel, restore] = [await box('Salvar'), await box('Cancelar'), await box('Restaurar padrão')];
    assert(Math.abs(save.y - cancel.y) < 2 && cancel.x > save.x && restore.y >= save.y + save.height, label + 'Salvar, Cancelar e Restaurar padrão embaixo');
    assert.deepEqual(errors, [], label + 'sem erros na página');
  }));
  console.log('PASS símbolos: dia real, hoje x mês completo, voltar, Radar sem corte e editor ordenado, em 7 contextos de tema/tamanho');
} finally { await browser.close(); server.close(); }
