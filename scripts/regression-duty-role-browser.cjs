// Real app, synthetic account: the duty card on FlightDeck says "Chefe" in one tap,
// and the salary forecast reads the same answer.
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const dist=path.resolve('dist'),out=path.resolve(process.env.FINANCIAL_UI_EVIDENCE_DIR||'artifacts/duty-role');
fs.mkdirSync(out,{recursive:true});
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const file=path.join(dist,path.normalize(new URL(req.url,'http://localhost').pathname)),found=file.startsWith(dist)&&fs.existsSync(file)&&fs.statSync(file).isFile()?file:path.join(dist,'index.html');
 res.writeHead(200,{'content-type':types[path.extname(found)]||'application/octet-stream'});fs.createReadStream(found).pipe(res);
});
const off=date=>({date,dayOfWeek:'SYN',type:'DO',pairingCode:'DO',dutyReport:null,dutyDebrief:null,legs:[],dutyHours:0,flyingHours:0,isNextDay:false,hotel:null,base:'BSB',rawText:'SYNTHETIC ONLY'});
const days=Array.from({length:31},(_,i)=>off(String(i+1).padStart(2,'0')+'/12/2026'));
// Two duties, three legs: Dec 8 and 10 are ordinary weekdays.
const leg=(flightNumber,origin,destination,departureTime,arrivalTime)=>({flightNumber,origin,destination,departureTime,arrivalTime,workType:'OP',aircraftType:'320'});
Object.assign(days[7],{type:'FLIGHT',pairingCode:'SYN1',dutyReport:'07:00',dutyDebrief:'13:15',dutyHours:6.25,legs:[leg('LA9001','BSB','GRU','08:00','09:45'),leg('LA9002','GRU','BSB','11:00','12:45')]});
Object.assign(days[9],{type:'FLIGHT',pairingCode:'SYN2',dutyReport:'07:00',dutyDebrief:'10:15',dutyHours:3.25,legs:[leg('LA9003','BSB','GRU','08:00','09:45')]});
const roster={crewName:'SYNTHETIC QA',crewId:'900001',base:'BSB',rank:'CC',airline:'LA',month:12,year:2026,days,rawText:'SYNTHETIC — NO REAL ROSTER'};
function seed({theme,roster}){
 const NativeDate=Date,instant=Date.parse('2026-12-08T09:00:00Z');
 globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[instant]));}static now(){return instant;}};
 if(localStorage.getItem('synthetic-seeded'))return;
 const values={'synthetic-seeded':'1',crewcheck_auth_user:JSON.stringify({id:'chief-qa',name:'SYNTHETIC QA',role:'user'}),crewcheck_auth_token:'synthetic-local-only',crewcheck_language:'pt','crewcheck:first-access-tour:v1434:disabled':'1',crewcheck_demo_mode_seen:'1',crewcheck_theme_mode:theme,'crewcheck:appearance:v1':theme,
  'crewcheck_roster_choice_v1_chief-qa':JSON.stringify({owner:'chief-qa',roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'Synthetic'})};
 for(const [key,value] of Object.entries(values))localStorage.setItem(key,value);
 sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
}
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
 try{for(const [width,theme] of [[360,'light'],[360,'dark'],[1200,'light']]){
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Sao_Paulo',serviceWorkers:'block'}),errors=[];
  await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin!==origin?route.abort():url.pathname.startsWith('/api/')?route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'}):route.continue();});
  await context.addInitScript(seed,{theme,roster});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const role=page.locator('.cc-duty-role'),main=role.getByRole('button',{name:/^Chefe nesta jornada/});
  const open=async()=>{await page.goto(origin+'/app');await main.waitFor();};
  const pressed=value=>page.waitForFunction(value=>document.querySelector('.cc-duty-role-main').getAttribute('aria-pressed')===value,value);
  const shot=name=>page.locator('.cc-home-roster').screenshot({path:path.join(out,`${name}-${width}-${theme}.png`)});
  await open();
  assert.equal(await role.count(),1,'one control for the two flights of the duty');assert.equal(await role.getByRole('button').count(),1,'no per-flight buttons before use');
  await pressed('false');await shot('antes');
  await main.click();await pressed('true');await shot('chefe');
  await role.getByRole('button',{name:'Chefe no voo LA9002'}).click();await pressed('mixed');assert.match(await main.innerText(),/1 de 2 voos/);await shot('um-voo');
  assert(await role.getByRole('button').evaluateAll(items=>items.every(item=>item.getBoundingClientRect().height>=44&&item.getBoundingClientRect().width>=44)),'touch targets');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow');
  await open();await pressed('mixed');
  // The statement reads the same answer, with no month switch.
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'salary'})));
  await page.getByRole('button',{name:'Detalhes do pagamento',exact:true}).click();
  await page.waitForFunction(()=>/Estimativa de 1 voo como chefe/.test(document.querySelector('.cc-next-payment-lines')?.innerText||''));
  await open();await main.click();await pressed('true');await main.click();await pressed('false');
  // Whoever looks for it in the Menu is taken to the same place.
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'salary'})));await main.waitFor({state:'detached'});
  await page.evaluate(()=>window.dispatchEvent(new Event('crewcheck:open-menu')));await page.locator('.cc-menu-search input').fill('chefe');
  await page.getByRole('button',{name:/Marcar jornada como Chefe/}).click();await main.waitFor();
  // Another day keeps its own answer.
  await page.locator('.cc-home-roster-days button').nth(2).click();await main.waitFor();await main.click();await pressed('true');
  assert.equal(await role.getByRole('button').count(),1,'a single flight needs no list');
  await page.locator('.cc-home-roster-days button').nth(0).click();await pressed('false');
  // CCM in the profile: every flight counts, and the button marks the exception.
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'settings'})));
  const profile=page.locator('.cc-cabin-function');await profile.waitFor();assert.equal(await profile.getByRole('radio',{name:/CMS/}).isChecked(),true);
  await profile.getByRole('radio',{name:/CCM/}).click();assert.equal(await profile.getByRole('radio',{name:/CCM/}).isChecked(),true);
  await profile.screenshot({path:path.join(out,`perfil-${width}-${theme}.png`)});
  await page.goto(origin+'/app');const not=role.getByRole('button',{name:/^Não voei de chefe/}).first();await not.waitFor();assert.equal(await main.count(),0);
  // The duty of day 8 was answered above: undo it so only the profile speaks.
  await page.evaluate(()=>{for(const key of Object.keys(localStorage))if(key.endsWith(':crewcheck_act_chief_legs'))localStorage.removeItem(key);});
  await page.goto(origin+'/app');await not.waitFor();await pressed('false');await shot('ccm');
  const chiefs=async count=>{await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'salary'})));await page.getByRole('button',{name:'Detalhes do pagamento',exact:true}).click();await page.waitForFunction(text=>(document.querySelector('.cc-next-payment-lines')?.innerText||'').includes(text),`Estimativa de ${count} voo${count===1?'':'s'} como chefe`);};
  await chiefs(3);await page.locator('.cc-payment-line').filter({hasText:'Chefe'}).first().locator('summary').click();assert.equal(await page.getByRole('button',{name:/Sou chefe em/}).count(),0,'no month switch for CCM');
  await page.goto(origin+'/app');await not.click();await pressed('true');await shot('ccm-excecao');await chiefs(1);
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log('PASS chief from the duty card: one tap, exception per flight, kept after reload, same answer in the forecast');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
