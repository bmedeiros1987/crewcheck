// Actual compiled /app, entirely synthetic and isolated from providers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)(process.env.MENU_PLAYWRIGHT_PACKAGE ? 'playwright-core' : 'playwright');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const dist=path.resolve('dist');
assert.ok(fs.existsSync(path.join(dist,'index.html')),'Build actual candidate first');
const server=http.createServer((req,res)=>{
  const route=new URL(req.url,'http://local').pathname;
  const file=path.join(dist, route.includes('.') ? route : 'index.html');
  if (!file.startsWith(dist+path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
  const mime={'.css':'text/css','.js':'text/javascript','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'}[path.extname(file)];
  if(mime)res.setHeader('content-type',mime);
  res.end(fs.readFileSync(file));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const leg=(dep,arr,origin,destination,presentationTime,flightNumber='LA1234')=>({departureTime:dep,arrivalTime:arr,origin,destination,flightNumber,workType:'OP',presentationTime});
const day=(n,legs,debrief)=>({date:String(n).padStart(2,'0')+'/12/2026',dayNumber:n,month:12,year:2026,type:'VOO',pairingCode:'PAIR',base:'BSB',legs,dutyReport:null,dutyDebrief:debrief||null,dutyDebriefSource:debrief?'published':'absent',hotel:null});
const roster={crewName:'SYNTHETIC WIDGET',crewId:'900001',rank:'CCM',base:'BSB',month:12,year:2026,rawText:'SYNTHETIC Timezone -3 : Brasília',days:[
  day(3,[leg('15:40','18:20','BSB','REC','13:50')],'18:50'),
  day(4,[leg('09:00','11:40','REC','BSB','08:10'),leg('13:00','14:30','BSB','GRU',undefined,'LA4321')]),
  {...day(20,[]),type:'DO',pairingCode:'VC'},
  {...day(21,[]),type:'DO',pairingCode:'VC'},
  day(25,[leg('15:40','18:20','BSB','REC','13:50','LA1225')],'18:50'),
]};
const seeds=({roster,theme,today='2026-12-03T15:00:00Z'})=>{
  if (!sessionStorage.getItem('synthetic-seeded')) {
    localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic-fd-a',name:'SYNTHETIC UI QA',role:'user'}));
    localStorage.setItem('crewcheck_auth_token','synthetic-local-only');
    localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');
    sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
    localStorage.setItem('crewcheck_demo_mode_seen','1');
    localStorage.setItem('crewcheck_theme_mode',theme);
    localStorage.setItem('crewcheck:appearance:v1',theme);
    localStorage.setItem('crewcheck_language','pt-BR');
    localStorage.setItem('crewcheck_roster_choice_v1_synthetic-fd-a',JSON.stringify({owner:'synthetic-fd-a',roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'Synthetic FlightDeck UI QA'}));
    sessionStorage.setItem('synthetic-seeded','1');
  }
  const Native=Date, now=Date.parse(today);
  globalThis.Date=class extends Native {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
};
let browser;
try {
  browser=await chromium.launch({headless:true, ...(executablePath?{executablePath,args:['--no-sandbox','--disable-dev-shm-usage','--no-zygote']}: {})});
  for (const [theme,width,timezoneId] of [['dark',320,'Asia/Tokyo'],['light',390,'America/Sao_Paulo']]) {
    const context=await browser.newContext({viewport:{width,height:845},timezoneId,serviceWorkers:'block'});
    await context.route('**/*',route=>{
      const u=new URL(route.request().url()); if(u.origin!==origin)return route.abort();
      if(u.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'});
      return route.continue();
    });
    await context.addInitScript(seeds,{roster,theme});
    const page=await context.newPage();page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/app');await page.locator('.cc-home-layout[data-home-mode="roster-mixed"]').first().waitFor();
    await page.getByRole('button',{name:'Personalizar início',exact:true}).first().click();
    const mode=page.getByRole('radio',{name:/Escala detalhada/});await mode.waitFor();await mode.click();
    await page.getByRole('button',{name:'Salvar',exact:true}).click();
    const detailed=page.locator('.cc-flightdeck-detailed');await detailed.waitFor();
    await page.reload();await detailed.waitFor();
    assert.match(await detailed.locator('header').innerText(),/3 de dezembro/);
    const evidence=process.env.FLIGHTDECK_EVIDENCE_DIR;
    if(evidence) {fs.mkdirSync(evidence,{recursive:true});await detailed.screenshot({path:path.join(evidence,theme+'-escala.png')});}
    const first=detailed.getByRole('button',{name:/Voo LA1234.*BSB → REC/});
    await first.click();
    const detail=page.getByRole('dialog');await detail.getByRole('heading',{name:'Detalhes do voo',exact:true}).waitFor();
    assert.match(await detail.innerText(),/15h40/);assert.match(await detail.innerText(),/13h50/);
    if(evidence)await detail.screenshot({path:path.join(evidence,theme+'-voo.png')});
    const back=detail.getByRole('button',{name:'Voltar à escala do dia'});assert(await back.evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Escape');await detail.waitFor({state:'hidden'});assert(await first.evaluate(el=>el===document.activeElement));
    const rest=detailed.getByRole('button',{name:/Descanso previsto/});await rest.click();
    await detail.getByText('13h20',{exact:true}).waitFor();assert.match(await detail.innerText(),/18h50/);assert.match(await detail.innerText(),/08h10/);await back.click();
    await detailed.getByRole('button',{name:/Pernoite · Recife/}).click();
    await detail.getByRole('heading',{name:'Pernoite e descanso',exact:true}).waitFor();
    assert.match(await detail.innerText(),/Ainda não confirmado/);
    if(evidence)await detail.screenshot({path:path.join(evidence,theme+'-pernoite.png')});
    await back.click();
    await detailed.getByRole('button',{name:/4 de dezembro/}).click();
    const second=detailed.getByRole('button',{name:/Voo LA1234.*REC → BSB/});await second.click();
    assert.match(await detail.innerText(),/09h00/);assert.doesNotMatch(await detail.innerText(),/15h40/);await back.click();
    assert.equal(await detailed.getByRole('button',{name:/Voo LA4321.*BSB → GRU/}).count(),1);
    assert.equal(await detailed.getByRole('button',{name:/4 de dezembro/}).getAttribute('aria-pressed'),'true');
    await detailed.getByRole('button',{name:/Voo LA4321.*BSB → GRU/}).click();
    const overflow=await detail.evaluate(el=>({d:el.scrollWidth-el.clientWidth,page:document.documentElement.scrollWidth-innerWidth}));assert.deepEqual(overflow,{d:0,page:0});
    await page.evaluate(()=>window.dispatchEvent(new Event('crewcheck:auth-will-change')));
    await page.evaluate(()=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic-fd-b',role:'user'}));localStorage.setItem('crewcheck_auth_token','other-synthetic-only');window.dispatchEvent(new Event('crewcheck:auth-changed'));});
    await page.waitForFunction(()=>!document.querySelector('.cc-flightdeck-detail-dialog[open]'));
    assert.deepEqual(errors,[]);
    await context.close();
  }
  const evidence=process.env.FLIGHTDECK_EVIDENCE_DIR;
  async function openSeasonal({theme='dark', width=390,today='2026-12-24T23:30:00Z',roster:fixtures=roster}={}) {
    const context=await browser.newContext({viewport:{width,height:845},timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
    await context.route('**/*',route=>{
      const u=new URL(route.request().url()); if(u.origin!==origin)return route.abort();
      if(u.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'});
      return route.continue();
    });
    await context.addInitScript(seeds,{roster:fixtures,theme,today});
    const page=await context.newPage();page.setDefaultTimeout(12000);
    await page.goto(origin+'/app');await page.locator('.cc-home-layout').first().waitFor();
    const personalize=()=>page.getByRole('button',{name:'Personalizar início',exact:true}).first().click();
    const save=async()=>{await page.getByRole('button',{name:'Salvar',exact:true}).click();await page.reload();await page.getByRole('group',{name:'Dia da escala'}).waitFor();};
    await personalize();
    const mode=page.getByRole('radio',{name:/Escala detalhada/});await mode.waitFor();await mode.click();
    const toggle=page.getByRole('switch',{name:/Artes sazonais/});
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    await save();
    return {context,page,day:page.getByRole('group',{name:'Dia da escala'}),personalize,save,toggle};
  }
  const ready=async image=>{await image.waitFor();await image.evaluate(img=>img.decode());assert.ok(await image.evaluate(img=>img.naturalWidth)>0);};
  const festive=await openSeasonal();
  const subcard=festive.page.getByRole('complementary',{name:'Feriado nacional'});
  const eve=festive.page.getByRole('complementary',{name:'Data festiva'});
  const holidayDays=festive.day;
  assert.equal(await subcard.count(),0,'24/12 is not a nationwide civil holiday');
  await eve.getByText(/Véspera, não é feriado nacional/).waitFor();
  await ready(eve.locator('img'));
  await holidayDays.getByRole('button',{name:/25 de dezembro/}).click();
  await subcard.getByText('Feliz Natal',{exact:true}).waitFor();
  await ready(subcard.locator('img'));
  const festiveFlight=festive.page.getByRole('button',{name:/Voo LA1225.*BSB → REC/});
  await festiveFlight.click();
  await festive.page.getByRole('dialog').getByRole('heading',{name:'Detalhes do voo'}).waitFor();
  await festive.page.getByRole('button',{name:'Voltar à escala do dia'}).click();
  if(evidence) await festive.page.locator('.cc-flightdeck-detailed').screenshot({path:path.join(evidence,'natal.png')});
  await holidayDays.getByRole('button',{name:/28 de dezembro/}).click();
  await holidayDays.getByRole('button',{name:/31 de dezembro/}).click();
  assert.equal(await subcard.count(),0,'31/12 is not a nationwide civil holiday');
  await eve.getByText('Feliz Ano Novo',{exact:true}).waitFor();
  await ready(eve.locator('img'));
  if(evidence) await festive.page.locator('.cc-flightdeck-detailed').screenshot({path:path.join(evidence,'reveillon.png')});
  await holidayDays.getByRole('button',{name:/1 de janeiro/}).click();
  await subcard.getByText('Feliz Ano Novo',{exact:true}).waitFor();
  await ready(subcard.locator('img'));
  await festive.personalize();
  await festive.toggle.click();
  assert.equal(await festive.toggle.getAttribute('aria-checked'),'false');
  await festive.save();
  assert.equal(await eve.count(),0);
  await holidayDays.getByRole('button',{name:/25 de dezembro/}).click();
  await subcard.getByText('Natal',{exact:true}).waitFor();
  assert.equal(await subcard.locator('img').count(),0,'turning art off keeps national-holiday data');
  assert.equal(await festiveFlight.count(),1,'turning art off keeps flight');
  await festive.personalize();assert.equal(await festive.toggle.getAttribute('aria-checked'),'false','toggle persisted after reload');
  await festive.context.close();

  const vacation=await openSeasonal({theme:'light',width:320,today:'2026-12-20T15:00:00Z'});
  await vacation.page.getByRole('heading',{name:'Modo Férias',exact:true}).waitFor();
  const vacationCard=vacation.page.locator('.cc-flightdeck-detail-vacation');
  await ready(vacationCard.locator('img'));
  assert.match(await vacationCard.innerText(),/20 de dez a 21 de dez/);
  assert.equal(await vacationCard.evaluate(el=>el.scrollWidth-el.clientWidth),0);
  if(evidence)await vacation.page.locator('.cc-flightdeck-detailed').screenshot({path:path.join(evidence,'ferias.png')});
  await vacationCard.click();
  await vacation.page.getByRole('dialog').getByText('Férias',{exact:true}).waitFor();
  await vacation.context.close();

  const bereaved=await openSeasonal({today:'2026-12-25T18:00:00Z',roster:{...roster,days:[...roster.days.filter(d=>d.dayNumber!==25),{...day(25,[]),type:'DO',pairingCode:'DMO'}]}});
  const plain=bereaved.page.getByRole('complementary',{name:'Feriado nacional'});
  await plain.getByText('Natal',{exact:true}).waitFor();
  assert.equal(await plain.locator('img').count(),0,'no festive art on published bereavement');
  await bereaved.context.close();
  console.log('PASS actual /app in isolated Chromium: mobile 320/390, dark/light, preference selection/reload/account boundary, dated flight identity, modal focus/return, proved rest, stay, layout overflow, selected-day holiday vs eve across years, art decode, holiday-flight coexistence, opt-out after reload, vacation and bereavement');
} finally {
  await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
