// Year recap in the compiled app: node scripts/v139/apply.mjs && npx vite build first.
// Synthetic rosters only; every non-local request is aborted and every /api call is recorded.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadClientModules } from './lib/ts-module-harness.mjs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const comparison = loadClientModules({ files: ['client/src/lib/rosterComparison.ts'], prefix: 'year-recap-browser-' });
const { rosterFingerprint } = comparison.load('rosterComparison');
const dist = path.resolve('dist');
const out = path.resolve('artifacts/SYNTHETIC-year-recap');
fs.mkdirSync(out, { recursive: true });

const pad = (value) => String(value).padStart(2, '0');
const stations = ['REC', 'FOR', 'POA', 'REC', 'MAO', 'SSA', 'REC', 'FOR'];
function roster(month, year = 2026) {
  const days = [];
  for (let block = 0; block < 6; block += 1) {
    const station = stations[(block + month) % stations.length], first = 1 + block * 5;
    const day = (offset, legs) => ({ date: `${pad(first + offset)}/${pad(month)}/${year}`, dayOfWeek: '', type: legs.length ? 'VOO' : 'DO', pairingCode: legs.length ? 'SYN' : 'DO', dutyReport: legs.length ? '07:00' : null, dutyDebrief: legs.length ? '15:00' : null, legs, dutyHours: legs.length ? 8 : 0, flyingHours: 0, isNextDay: false, hotel: null, base: 'BSB', ...(month === 12 && block === 0 ? { clockBasis: 'brasilia', clockDocument: 'synthetic-december', dutyReportSource: 'published', dutyDebriefSource: 'published' } : {}) });
    const leg = (flightNumber, origin, destination, departureTime, arrivalTime, duration) => ({ flightNumber, origin, destination, departureTime, arrivalTime, duration, workType: 'OP', aircraftType: block % 3 ? 'A320' : 'A321', crew: [{ role: 'CC', name: `SYNTHETIC COLLEAGUE ${block % 3}`, order: 1 }] });
    days.push(day(0, [leg('LA3000', 'BSB', 'GRU', '08:00', '09:45', 1.75), leg(`LA31${pad(block)}`, 'GRU', station, '11:00', '14:00', 3)]),
      day(1, [leg(`LA32${pad(block)}`, station, 'BSB', '09:00', '11:30', 2.5)]), day(2, []));
  }
  return { crewName: 'SYNTHETIC OWNER', crewId: '99999999', base: 'BSB', rank: 'CC', month, year, days, rawText: '' };
}
const active = roster(12);
const operation=(date,type,pairingCode=type,extra={})=>({date,dayOfWeek:'',type,pairingCode,base:'BSB',legs:[],dutyReport:'08:00',dutyDebrief:'12:00',dutyReportSource:'published',dutyDebriefSource:'published',clockBasis:'brasilia',isNextDay:false,dutyHours:4,flyingHours:0,hotel:null,...extra});
active.days.push(operation('04/12/2026','CRM','CAF'),operation('04/12/2026','OTHER','CAF',{publishedWithoutClock:true,dutyReport:null,dutyDebrief:null}),operation('09/12/2026','ASB'),operation('14/12/2026','HSB'));
const groundOnly={...roster(12,2025),days:[operation('05/12/2025','CRM','CAF'),operation('05/12/2025','OTHER','CAF',{publishedWithoutClock:true,dutyReport:null,dutyDebrief:null}),operation('06/12/2025','ASB'),operation('07/12/2025','HSB'),operation('08/12/2025','DO')]};
async function pdfText(file) {
  const task=getDocument({data:new Uint8Array(fs.readFileSync(file)),useSystemFonts:true});
  try {
    const doc=await task.promise, pages=[];
    for(let i=1;i<=doc.numPages;i++){const content=await (await doc.getPage(i)).getTextContent();pages.push(content.items.map(item=>item.str||'').join(' '));}
    return pages.join(' ').replace(/\s+/g,' ').normalize('NFC');
  } finally { await task.destroy(); }
}
const summary = { id: 'synthetic-active', createdAt: '2026-11-25T10:00:00Z', crewName: active.crewName, crewId: active.crewId, base: 'BSB', rank: 'CC', year: 2026, month: 12, checksum: 'synthetic', isActive: true, alertsCount: 0, criticalAlertsCount: 0 };
// December as first published: one more duty, on the 3rd, than what was executed.
const published = structuredClone(active);
published.days[2] = { ...published.days[0], date: '03/12/2026' };
// One published day off became medical leave in the executed roster.
active.days[8] = { ...active.days[8], type: 'OTHER', pairingCode: 'DM' };
// A border day of January also changed: it belongs to January, not to this comparison.
published.days.push({ ...published.days[0], date: '01/01/2027' });
active.days.push({ ...active.days[5], date: '01/01/2027' });
const archive = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((month) => ({ sha256: `synthetic-${pad(month)}`, owner: 'synthetic-a', fileName: `synthetic-${pad(month)}.pdf`, size: 1, archivedAt: '2026-12-01T00:00:00Z', year: 2026, month, roster: roster(month), pdf: new ArrayBuffer(0) }));
archive.push({ ...archive[0], sha256:'synthetic-ground-only', year:2025,month:12,roster:groundOnly });
archive.push({ ...archive[0], sha256: 'synthetic-colleague', month: 11, roster: { ...roster(11), crewId: '11111111', crewName: 'SOMEONE ELSE' } });

const types = { '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const wanted = path.join(dist, path.normalize(pathname));
  const file = path.extname(pathname) ? wanted : path.join(dist, 'index.html');
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type', types[path.extname(file)] || 'text/html');
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'pt-BR', serviceWorkers: 'block', reducedMotion: 'reduce', deviceScaleFactor: 2 });
  const posts = [];
  const requests = [];
  const syntheticUser = { id:'SYNTHETIC-A', name:'SYNTHETIC OWNER', crewId:'99999999', email:'owner@example.invalid', emailVerified:true, role:'user' };
  await context.route('**/*', (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    requests.push({path:url.pathname, method:request.method()});
    if (url.pathname === '/api/auth/me') return route.fulfill({json:{ok:true,authenticated:true,user:syntheticUser,stayAlarmLease:{serverNow:0,sessionExpiresAt:600000}}});
    if (request.method() !== 'GET') posts.push({ path: url.pathname, body: request.postDataJSON?.() });
    if (url.pathname === '/api/rosters') return route.fulfill({ json: { ok: true, rosters: [summary] } });
    if (url.pathname === '/api/rosters/active') return route.fulfill({ json: { ok: true, roster: summary, data: { roster: active, compliance: { score: 100, alerts: [] }, gym: [] } } });
    if (url.pathname === '/api/rosters/synthetic-active') return route.fulfill({ json: { ok: true, data: { roster: active, compliance: { score: 100, alerts: [] }, gym: [] } } });
    if (['/api/telegram/link/status', '/api/telegram/send', '/api/email/share'].includes(url.pathname)) return route.abort();
    return route.fulfill({ status: 503, json: { ok: false, items: [], enabled: false } });
  });
  await context.addInitScript(({ data, planned }) => {
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'SYNTHETIC-A', name: 'SYNTHETIC OWNER', crewId: '99999999', email: 'owner@example.invalid', role: 'user' }));
    localStorage.setItem('crewcheck_auth_token', 'synthetic-a');
    localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1');
    localStorage.setItem('crewcheck_demo_mode_seen', '1');
    sessionStorage.setItem('crewcheck_roster', JSON.stringify(data));
    localStorage.setItem('crewcheck_planned_roster_snapshot_v2:SYNTHETIC-A', JSON.stringify(planned));
    localStorage.setItem('crewcheck_profile_rank', 'Comissário');
    const stay = (eventId, stayDate, airport, hotelName, room) => ({ eventId, signature: eventId, draft: { stayDate, airport, hotelName, room } });
    localStorage.setItem('crewcheck_stay_editor_v2:SYNTHETIC-A', JSON.stringify({ version: 2, accountId: 'SYNTHETIC-A', stays: { a: stay('a', '2026-12-01', '', 'Synthetic Inn', '512'), b: stay('b', '2026-12-06', '', 'Synthetic Inn', '8') } }));
    localStorage.setItem('crewcheck:life:account:v2:synthetic-a:crewcheck:life:gym-visits:v1', JSON.stringify([{ date: '2026-12-02', gym: 'Synthetic Gym' }, { date: '2026-11-02', gym: 'Synthetic Gym' }]));
  }, { data: active, planned: { version: 2, owner: 'SYNTHETIC-A', period: { year: 2026, month: 12 }, roster: published, source: 'synthetic.pdf', capturedAt: '2026-11-25T10:00:00Z', fingerprint: rosterFingerprint(published) } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-12-20T12:00:00Z'));
  await page.goto(`${origin}/app?view=recap`);
  await page.locator('.cz-app').waitFor();
  const open = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'recap' })));
  await open();
  await page.locator('.cc-recap').waitFor();
  assert.match(await page.locator('.cc-recap > .cc-recap-note').innerText(), /Sem escala de janeiro, fevereiro.*novembro/s);

  // Old rosters complete the year; another person's roster in the archive does not enter it.
  await page.evaluate((records) => new Promise((resolve, reject) => {
    const request = indexedDB.open(`crewcheck-roster-archive-v1:account:${encodeURIComponent('synthetic-a')}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('rosters', { keyPath: 'sha256' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { const tx = request.result.transaction('rosters', 'readwrite'); records.forEach((record) => tx.objectStore('rosters').put(record)); tx.oncomplete = () => { request.result.close(); resolve(); }; };
  }), archive);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'map' })));
  await page.getByRole('heading', { name: 'Mapa do mês' }).waitFor();
  const stored = await page.evaluate(() => sessionStorage.getItem('crewcheck_roster'));
  await open();
  await page.locator('.cc-recap > .cc-recap-note', { hasText: 'novembro' }).waitFor();
  assert.equal(await page.locator('.cc-recap > .cc-recap-note').innerText().then((text) => text.replace(/\s+/g, ' ')), 'Sem escala de novembro. Adicionar escalas');
  // 10 months x 6 blocks x 3 flights, plus the four December blocks already flown on the 20th.
  assert.equal(await page.locator('.cc-recap-hero strong').innerText(), '192');

  await page.locator('[data-card=changes]').waitFor();
  await page.locator('[data-card=hotels]').waitFor();
  const cards = await page.locator('.cc-recap-track > article').evaluateAll((nodes) => nodes.map((node) => node.dataset.card));
  assert.deepEqual(cards, ['total', 'milestones', 'map', 'operations', 'reserve', 'standby', 'operationCodes', 'stays', 'hotels', 'rooms', 'gyms', 'places', 'flights', 'routes', 'months', 'weekdays', 'aircraft', 'days', 'colleagues', 'records', 'absences', 'changes']);
  assert.match(await page.locator('[data-card=stays] li').first().innerText(), /Recife/);
  assert.match(await page.locator('[data-card=flights] li').first().innerText(), /LA3000[\s\S]*64 vezes/);
  await page.locator('[data-card=map] .cz-google-map-preview').waitFor();
  const flat = (id) => page.locator(`[data-card=${id}]`).innerText().then((value) => value.replace(/\s+/g, ' '));
  const milestones = await flat('milestones');
  assert.match(await flat('operations'),/CAFs \(combate à fadiga\) Pelo menos 1/);
  assert.match(await flat('reserve'),/Horas sem vínculo \(estimativa\) 4h00/);
  assert.match(await flat('reserve'),/Com acionamento \(confirmado\) A confirmar/);
  assert.match(await flat('reserve'),/Horas ociosas confirmadas Indisponível/);
  assert.match(await flat('standby'),/Sem acionamento \(confirmado\) A confirmar/);
  assert.match(milestones, /Distância calculada [\d.]+ km/);
  assert.match(milestones, /voltas na Terra/);
  assert.match(milestones, /distância média Terra–Lua/);
  assert.match(milestones, /Próximo marco/);
  assert.match(milestones, /Faltam [\d.]+ km/);
  assert.match(milestones, /tempo de voo equivalente · estimativa pela escala/);
  const progress = page.getByRole('progressbar', { name: 'Progresso acumulado até o próximo marco' });
  const int = (value) => Number(value.replace(/\./g, ''));
  const pct = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  const expectedTargets = [[40075, '1 volta na Terra'], [200375, '5 voltas na Terra'], [384400, 'Distância Terra–Lua'], [400750, '10 voltas na Terra'], [768800, 'Lua, ida e volta'], [1000000, '1 milhão de km'], [10000000, '10 milhões de km'], [54600000, 'Referência mínima Terra–Marte']];
  const verifyCumulative = async () => {
    const total = await flat('total'), magnitude = await flat('milestones');
    const km = int(total.match(/Distância em linha reta ([\d.]+) km/)[1]);
    assert.equal(int(magnitude.match(/Distância calculada ([\d.]+) km/)[1]), km, 'same selected recap total');
    const [target, label] = expectedTargets.find(([distance]) => distance > km);
    const expected = Math.min(99.9, Math.floor(km / target * 1000) / 10);
    assert.equal(await page.locator('.cc-recap-next-mark').innerText(), label);
    assert.equal(int(magnitude.match(/Faltam ([\d.]+) km/)[1]), target - km);
    assert.equal(Number(await progress.getAttribute('aria-valuenow')), expected);
    assert.equal(await progress.getAttribute('aria-valuetext'), `${pct.format(expected)}% da meta: ${label}`);
    assert.equal(await page.locator('.cc-recap-stage-label strong').innerText(), `${pct.format(expected)}% da meta`);
    assert.equal(await page.locator('.cc-recap-stage-fill').evaluate(node => Number.parseFloat(node.style.width)), expected);
    assert.doesNotMatch(magnitude, /% da etapa/);
    if (target === 384400) assert.equal(await page.locator('.cc-recap-equivalents > div').nth(1).locator('strong').innerText(), `${pct.format(expected)}%`);
    const [, hours, minutes] = total.match(/Horas de voo ([\d.]+)h(\d{2})/);
    const elapsed = await page.locator('.cc-recap-flight-equivalent strong').innerText();
    const asTime = (elapsed.match(/([\d.]+) dias?/) ? int(elapsed.match(/([\d.]+) dias?/)[1]) * 1440 : 0)
      + Number(elapsed.match(/(\d+)h/)?.[1] || 0) * 60 + Number(elapsed.match(/(\d+)min/)?.[1] || 0);
    assert.equal(asTime, int(hours) * 60 + Number(minutes), 'same elapsed flight time');
  };
  await verifyCumulative();
  assert.equal(await page.locator('.cc-recap-stage-fill').evaluate((node) => getComputedStyle(node).animationName), 'none', 'reduced motion is respected');
  assert.match(await flat('hotels'), /Synthetic Inn Manaus 1 pernoite 2 Synthetic Inn Salvador 1 pernoite/);
  assert.match(await flat('gyms'), /Synthetic Gym 2 treinos/);
  assert.match(await flat('absences'), /Licença médica 1 dia 1 vez Falta 0 dias/);
  assert.match(await flat('changes'), /Dias alterados 2 Folgas retiradas 1 Perdeu, estimado R\$ [\d.,]+/);
  console.log('changes card:', await flat('changes'));

  const theme = (value) => page.evaluate((mode) => {
    localStorage.setItem('crewcheck:appearance:v1', mode); localStorage.setItem('crewcheck_theme_mode', mode);
    window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_theme_mode' })); window.dispatchEvent(new CustomEvent('crewcheck:theme-change'));
  }, value);
  const next = page.getByRole('button', { name: 'Próximo' });
  for (const mode of ['light', 'dark']) {
    await theme(mode);
    await page.waitForTimeout(300);
    for (let index = 0; index < cards.length; index += 1) {
      assert.equal(await page.getByLabel(`Cartão ${index + 1} de ${cards.length}`).count(), 1);
      if (cards[index] === 'milestones') await verifyCumulative();
      if (['total', 'milestones', 'map', 'operations', 'reserve', 'standby', 'operationCodes', 'stays', 'hotels', 'rooms', 'colleagues', 'records', 'absences', 'changes'].includes(cards[index])) await page.screenshot({ path: path.join(out, `SYNTHETIC-${mode}-${pad(index)}-${cards[index]}.png`), fullPage: false });
      const overflow = await page.locator('.cc-recap-track > article').nth(index).evaluate((node) => node.scrollWidth > node.clientWidth + 1);
      assert.equal(overflow, false, `${mode} ${cards[index]}: horizontal overflow`);
      if (index < cards.length - 1) { await next.click(); await page.getByLabel(`Cartão ${index + 2} de ${cards.length}`).waitFor(); }
    }
    assert.equal(await next.isDisabled(), true);
    for (let index = cards.length - 1; index > 0; index -= 1) { await page.getByRole('button', { name: 'Anterior' }).click(); await page.getByLabel(`Cartão ${index} de ${cards.length}`).waitFor(); }
  }
  // Desktop, actual second card, and CSS motion preference: no ongoing animation or hidden statistic.
  await page.setViewportSize({ width: 1280, height: 900 });
  await next.click();
  await page.getByLabel(`Cartão 2 de ${cards.length}`).waitFor();
  const activeMagnitude = page.locator('.cc-recap-magnitude[data-active=true]');
  await activeMagnitude.waitFor();
  assert.equal(await activeMagnitude.locator('.cc-recap-stage-fill').evaluate((node) => getComputedStyle(node).animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await activeMagnitude.locator('.cc-recap-stage-fill').evaluate((node) => getComputedStyle(node).animationName), 'cc-recap-stage-once');
  assert.equal(await activeMagnitude.locator('.cc-recap-stage-fill').evaluate((node) => getComputedStyle(node).animationIterationCount), '1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await activeMagnitude.locator('.cc-recap-stage-fill').evaluate((node) => getComputedStyle(node).animationName), 'none');
  assert.equal(await page.locator('[data-card=milestones]').evaluate((node) => node.scrollWidth > node.clientWidth + 1), false);
  await page.locator('[data-card=milestones]').screenshot({ path: path.join(out, 'SYNTHETIC-desktop-milestones.png') });
  await page.getByRole('button', { name: 'Anterior' }).click();
  await page.getByLabel(`Cartão 1 de ${cards.length}`).waitFor();
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  for (const button of await page.locator('.cc-recap button').all()) assert.ok((await button.boundingBox()).height >= 44, 'touch target');

  // The month view: same cards for December alone.
  await page.getByRole('button', { name: 'Mês', exact: true }).click();
  await page.getByRole('heading', { name: 'Meu dezembro de 2026' }).waitFor();
  assert.equal(await page.locator('.cc-recap-hero strong').innerText(), '12');
  assert.notEqual(await flat('milestones'), milestones, 'magnitude reflects the chosen month, not the annual total');
  await verifyCumulative();
  assert.match(await flat('gyms'), /Synthetic Gym 1 treino/);
  assert.equal(await page.locator('[data-card=months]').count(), 0);
  await page.screenshot({ path: path.join(out, 'SYNTHETIC-month.png') });
  await page.getByLabel('Escolher o mês').selectOption('2026-10');
  await page.getByRole('heading', { name: 'Meu outubro de 2026' }).waitFor();
  assert.equal(await page.locator('.cc-recap-hero strong').innerText(), '18');
  await verifyCumulative();
  await page.getByLabel('Escolher o mês').selectOption('2025-12');
  await page.getByRole('heading',{name:'Meu dezembro de 2025'}).waitFor();
  assert.equal(await page.locator('.cc-recap-hero strong').innerText(),'0');
  assert.equal(await page.locator('[data-card=milestones]').count(),0);
  assert.equal(await page.locator('[data-card=map]').count(),0);
  assert.match(await flat('operations'),/Datas com publicação 4\/31/);
  assert.match(await flat('reserve'),/Horas sem vínculo \(estimativa\) 4h00/);
  assert.equal(await page.getByRole('button',{name:'PDF',exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Baixar arte Stories'}).isDisabled(),true);
  const privateButton=page.getByRole('button',{name:'PDF operacional privado'});
  assert.equal(await privateButton.isDisabled(),false);
  const [groundPdf]=await Promise.all([page.waitForEvent('download'),privateButton.click()]);
  assert.equal(groundPdf.suggestedFilename(),'CrewCheck_Retrospectiva_2025-12_Operacional_privado.pdf');
  const groundPath=path.join(out,'SYNTHETIC-no-flight-private.pdf');await groundPdf.saveAs(groundPath);
  const groundText=await pdfText(groundPath);
  assert.match(groundText,/OPERACIONAL PRIVADO/);
  assert.match(groundText,/CAFs \(combate à fadiga\).*Pelo menos 1/);
  assert.match(groundText,/Horas sem vínculo \(estimativa\).*4h00/);
  assert.match(groundText,/Horas ociosas confirmadas.*Indisponível/);
  assert.match(groundText,/Datas com publicação.*4\/31/);
  await page.getByRole('button', { name: 'Ano', exact: true }).click();
  await page.getByRole('heading', { name: 'Meu 2026' }).waitFor();

  // Both remote destinations are blocked, even with a confirmed session.
  posts.length = 0;
  requests.length = 0;
  const send = page.locator('.cc-recap-send');
  assert.equal(await send.getByRole('button', { name:'Telegram' }).isDisabled(),true);
  assert.equal(await send.getByRole('button', { name:'E-mail' }).isDisabled(),true);
  await page.getByText('Envio direto temporariamente indisponível.', {exact:false}).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), send.getByRole('button', { name: 'PDF' }).click()]);
  assert.equal(download.suggestedFilename(), 'CrewCheck_Retrospectiva_2026.pdf');
  const commonPath=path.join(out,'SYNTHETIC-recap.pdf');await download.saveAs(commonPath);
  const commonText=await pdfText(commonPath);
  assert.doesNotMatch(commonText,/OPERACIONAL PRIVADO|CAFs \(combate à fadiga\)|Horas ociosas confirmadas|Dispensa médica/);
  const [privateDownload]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'PDF operacional privado'}).click()]);
  assert.equal(privateDownload.suggestedFilename(),'CrewCheck_Retrospectiva_2026_Operacional_privado.pdf');
  const privatePath=path.join(out,'SYNTHETIC-recap-private.pdf');await privateDownload.saveAs(privatePath);
  const privateText=await pdfText(privatePath);
  assert.match(privateText,/OPERACIONAL PRIVADO/);
  assert.match(privateText,/CAFs \(combate à fadiga\).*Pelo menos 1/);
  assert.match(privateText,/Horas sem vínculo \(estimativa\).*4h00/);
  assert.match(privateText,/Horas ociosas confirmadas.*Indisponível/);

  const [png] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar arte Stories' }).click()]);
  const pngPath = path.join(out, 'SYNTHETIC-stories.png');
  await png.saveAs(pngPath);
  const image = fs.readFileSync(pngPath);
  assert.equal(image.subarray(1,4).toString(), 'PNG');
  assert.equal(image.readUInt32BE(16),1080);
  assert.equal(image.readUInt32BE(20),1920);
  assert.equal(posts.length, 0, 'local PDF and PNG never send the data');
  assert.ok(requests.some(r=>r.path==='/api/auth/me'));
  assert.deepEqual(requests.filter(r=>/telegram\/link\/status|telegram\/send|email\/share|api\/downloads/.test(r.path)),[]);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('crewcheck_roster')), stored, 'the active roster is untouched');
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('crewcheck:auth-will-change'));
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({id:'SYNTHETIC-B',crewId:'88888888',role:'user'}));
    localStorage.setItem('crewcheck_auth_token', 'synthetic-b');
    window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
  });
  await page.waitForFunction(() => [...document.querySelectorAll('.cc-recap-send button, .cc-recap-social button')].filter(button => ['PDF','Baixar arte Stories','PDF operacional privado'].includes(button.textContent.trim())).every(button => button.disabled));
  await page.waitForFunction(()=>!document.querySelector('.cc-recap-operations'));
  assert.deepEqual(posts.filter(post => /telegram\/send|email\/share|blob|download|retrospectiv/i.test(post.path)), [], 'no export/send after the account generation changes');
  assert.deepEqual(errors, []);
  console.log('PASS year recap in the app: archive, both themes, remote sends fail closed, local common/private PDFs + PNG dimensions, no-flight period, active roster untouched, account switch denied');
} finally {
  await browser?.close();
  server.close();
  comparison.cleanup();
}
