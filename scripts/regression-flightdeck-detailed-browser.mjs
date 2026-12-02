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
  const festive=await browser.newContext({viewport:{width:390,height:845},timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
  await festive.route('**/*',route=>{
    const u=new URL(route.request().url()); if(u.origin!==origin)return route.abort();
    if(u.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'});
    return route.continue();
  });
  await festive.addInitScript(seeds,{roster,theme:'dark',today:'2026-12-24T23:30:00Z'});
  const festivePage=await festive.newPage();festivePage.setDefaultTimeout(12000);
  await festivePage.goto(origin+'/app');await festivePage.locator('.cc-home-layout').first().waitFor();
  await festivePage.getByRole('button',{name:'Personalizar início',exact:true}).first().click();
  const festiveMode=festivePage.getByRole('radio',{name:/Escala detalhada/});await festiveMode.waitFor();await festiveMode.click();
  await festivePage.getByRole('button',{name:'Salvar',exact:true}).click();
  await festivePage.reload();
  const subcard=festivePage.getByRole('complementary',{name:'Feriado nacional'});
  const holidayDays=festivePage.getByRole('group',{name:'Dia da escala'});
  await holidayDays.waitFor();
  assert.equal(await subcard.count(),0,'24/12 is not a nationwide civil holiday');
  await holidayDays.getByRole('button',{name:/25 de dezembro/}).click();
  await subcard.getByText('Natal',{exact:true}).waitFor();
  await holidayDays.getByRole('button',{name:/28 de dezembro/}).click();
  await holidayDays.getByRole('button',{name:/31 de dezembro/}).click();
  assert.equal(await subcard.count(),0,'31/12 is not a nationwide civil holiday');
  await holidayDays.getByRole('button',{name:/1 de janeiro/}).click();
  await subcard.getByText('Confraternização Universal',{exact:true}).waitFor();
  await festive.close();
  console.log('PASS actual /app in isolated Chromium: mobile 320/390, dark/light, preference selection/reload/account boundary, dated flight identity, modal focus/return, proved rest, stay, layout overflow, and selected-day nationwide holiday across years');
} finally {
  await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
