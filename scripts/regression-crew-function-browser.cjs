// Real app, synthetic account: "Minha função" with aircraft, and a trip paid in reais and euros.
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const dist=path.resolve('dist'),out=path.resolve(process.env.FINANCIAL_UI_EVIDENCE_DIR||'artifacts/crew-function');
fs.mkdirSync(out,{recursive:true});
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const file=path.join(dist,path.normalize(new URL(req.url,'http://localhost').pathname)),found=file.startsWith(dist)&&fs.existsSync(file)&&fs.statSync(file).isFile()?file:path.join(dist,'index.html');
 res.writeHead(200,{'content-type':types[path.extname(found)]||'application/octet-stream'});fs.createReadStream(found).pipe(res);
});
const off=date=>({date,dayOfWeek:'SYN',type:'DO',pairingCode:'DO',dutyReport:null,dutyDebrief:null,legs:[],dutyHours:0,flyingHours:0,isNextDay:false,hotel:null,base:'GRU',rawText:'SYNTHETIC ONLY'});
const days=Array.from({length:31},(_,i)=>off(String(i+1).padStart(2,'0')+'/12/2026'));
const leg=(flightNumber,origin,destination,departureTime,arrivalTime)=>({flightNumber,origin,destination,departureTime,arrivalTime,workType:'OP',aircraftType:'789'});
Object.assign(days[2],{type:'FLIGHT',pairingCode:'SYN1',dutyReport:'15:00',dutyDebrief:'04:30(+1)',dutyHours:13.5,legs:[leg('LA9001','GRU','FOR','16:00','19:30'),leg('LA9002','FOR','LIS','20:40','04:00(+1)')]});
Object.assign(days[5],{type:'FLIGHT',pairingCode:'SYN2',dutyReport:'07:30',dutyDebrief:'18:40',dutyHours:11,legs:[leg('LA9003','LIS','GRU','08:30','18:10')]});
const roster={crewName:'SYNTHETIC QA',crewId:'900001',base:'GRU',rank:'CCM',airline:'LA',month:12,year:2026,days,rawText:'Roster Report 01-Dec-2026 to 31-Dec-2026 SYNTHETIC QA | 900001 | JJCP789 | GRU | CP'};
function seed({theme,roster}){
 const NativeDate=Date,instant=Date.parse('2026-12-09T09:00:00Z');
 globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[instant]));}static now(){return instant;}};
 if(localStorage.getItem('synthetic-seeded'))return;
 const values={'synthetic-seeded':'1',crewcheck_auth_user:JSON.stringify({id:'function-qa',name:'SYNTHETIC QA',role:'user'}),crewcheck_auth_token:'synthetic-local-only',crewcheck_language:'pt','crewcheck:first-access-tour:v1434:disabled':'1',crewcheck_demo_mode_seen:'1',crewcheck_theme_mode:theme,'crewcheck:appearance:v1':theme,
  'crewcheck_roster_choice_v1_function-qa':JSON.stringify({owner:'function-qa',roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'Synthetic'})};
 for(const [key,value] of Object.entries(values))localStorage.setItem(key,value);
 sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
}
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
 try{for(const [width,theme] of [[360,'light'],[360,'dark']]){
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Sao_Paulo',serviceWorkers:'block'}),errors=[];
  await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin!==origin?route.abort():url.pathname.startsWith('/api/')?route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'}):route.continue();});
  await context.addInitScript(seed,{theme,roster});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const view=async name=>{await page.goto(origin+'/app');await page.locator('.cz-app').waitFor();await page.evaluate(detail=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail})),name);};
  const shot=(locator,name)=>locator.screenshot({path:path.join(out,`${name}-${width}-${theme}.png`)});
  await view('settings');const box=page.locator('.cc-cabin-function');await box.waitFor();
  const checked=name=>box.getByRole('radio',{name}).isChecked();
  // Filled in from the roster without any answer; a correction wins, survives a reload and can be undone.
  assert.equal(await box.getByRole('radio').count(),7);assert.equal(await checked('CP · Comandante'),true);assert.equal(await checked('Wide body'),true);assert.equal(await box.getByText('Veio da sua escala').count(),2);
  await shot(box,'funcao-da-escala');
  await box.getByRole('radio',{name:'FO · Copiloto'}).click();await box.getByRole('radio',{name:'A320'}).click();await view('settings');
  assert.equal(await checked('FO · Copiloto'),true);assert.equal(await checked('A320'),true);await shot(box,'funcao-corrigida');
  assert(await box.getByRole('button',{name:/Usar a escala/}).evaluateAll(items=>items.length===2&&items.every(item=>item.getBoundingClientRect().height>=44)));
  await box.getByRole('button',{name:'Usar a escala: CP · Comandante'}).click();await box.getByRole('button',{name:'Usar a escala: Wide body'}).click();assert.equal(await checked('CP · Comandante'),true);assert.equal(await checked('Wide body'),true);
  assert(await box.locator('label').evaluateAll(items=>items.every(item=>item.getBoundingClientRect().height>=44&&item.scrollWidth<=item.clientWidth+1)));
  await view('perdiem');await page.locator('.cc-forecast-currency-code').first().waitFor();
  await page.screenshot({path:path.join(out,`diarias-${width}-${theme}.png`),fullPage:true});
  fs.writeFileSync(path.join(out,'diarias.txt'),await page.locator('.cc-per-diem-content').innerText());
  const codes=await page.locator('.cc-forecast-currency-code').allInnerTexts();assert.deepEqual(codes,['BRL','EUR'],'one total per currency');
  await view('salary');await page.locator('.cc-salary-history').waitFor();await page.screenshot({path:path.join(out,`salario-${width}-${theme}.png`),fullPage:true});
  assert.deepEqual(errors,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await context.close();
 }
 console.log('PASS function and aircraft in the profile, one per diem total per currency');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
