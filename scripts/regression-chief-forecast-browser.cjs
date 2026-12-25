// Real app, synthetic account: the forecast itself asks for what the chief
// gratification needs and shows it, with no roster of the payroll month.
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const dist=path.resolve('dist'),out=path.resolve(process.env.FINANCIAL_UI_EVIDENCE_DIR||'artifacts/chief-forecast');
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
 const NativeDate=Date,instant=Date.parse('2026-12-25T15:00:00Z');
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
 try{for(const [width,theme] of [[360,'light'],[360,'dark'],[1200,'dark']]){
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Sao_Paulo',serviceWorkers:'block'}),errors=[];
  await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin!==origin?route.abort():url.pathname.startsWith('/api/')?route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'}):route.continue();});
  await context.addInitScript(seed,{theme,roster});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const open=async()=>{await page.goto(origin+'/app');await page.locator('.cz-app').waitFor();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'salary'})));await page.getByRole('button',{name:'Detalhes do pagamento',exact:true}).click();await page.locator('.cc-next-payment-lines').waitFor();};
  const line=label=>page.locator('.cc-payment-line').filter({has:page.locator('strong',{hasText:new RegExp('^'+label+'$')})}),amount=async label=>(await line(label).locator('summary b').innerText()).replace(/\s+/g,' ');
  const shot=name=>page.locator('.cc-next-payment-lines').screenshot({path:path.join(out,`${name}-${width}-${theme}.png`)});
  const money=text=>Number(text.replace(/[^\d,]/g,'').replace(',','.'));
  await open();
  assert.match(await page.locator('.cc-next-payment-lines h3').innerText(),/Extrato previsto do próximo ciclo/);
  assert.equal(await amount('Chefe'),'Falta marcar');assert.equal(await amount('Reserva'),'Sem ocorrência');assert.equal(await amount('Instrução'),'Nenhum voo');
  assert.equal(money(await amount('Salário-base')),3227.09,'ACT salary of the function, with no January roster');
  assert.match(await line('Salário-base').innerText(),/Valor da ACT para a sua função.*Reajuste de dezembro estimado.*primeiros 90 dias/s);
  assert.doesNotMatch(await page.locator('.cc-next-payment-lines').innerText(),/Rubrica|instrutoria|inventário|comprovad|competência\/origem|salary-estimate/i);
  await shot('antes');
  await line('Chefe').getByRole('button',{name:'Sou chefe em 12/2026'}).click();
  // 40% of the salary over 30 on each of the two duties, plus 10% of the KM pay.
  const chief=async(base,message)=>{const text=await amount('Chefe');assert(Math.abs(money(text)-(base*.4/30*2+money(await amount('Produção'))*.1))<=0.011,message+': '+text);};
  const reads=pattern=>page.waitForFunction(source=>new RegExp(source).test(document.querySelector('.cc-next-payment-lines').innerText),pattern);
  await reads('Estimativa de 3 voos como chefe');await chief(3227.09,'only the mark was needed');
  await shot('depois');
  const input=line('Salário-base').getByLabel('Seu salário-base (R$)'),save=line('Salário-base').getByRole('button',{name:'Salvar'});
  await line('Salário-base').locator('summary').click();
  assert((await input.boundingBox()).width>=140,'the amount field is wide enough to type in');
  await input.fill('três mil');await save.click();assert.match(await line('Salário-base').getByRole('alert').innerText(),/Digite só o valor/);
  await input.fill('3.000,00');await save.click();await reads('3\\.000,00');await chief(3000,'the typed salary wins');
  assert.doesNotMatch(await line('Salário-base').locator('summary').innerText(),/Valor da ACT/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow');
  await open();assert.equal(money(await amount('Salário-base')),3000,'kept after reload');
  await line('Salário-base').locator('summary').click();await input.fill('');await save.click();await reads('3\\.227,09');await chief(3227.09,'clearing it returns to the ACT');
  await line('Chefe').locator('summary').click();await line('Chefe').getByRole('button',{name:'Sou chefe em 12/2026'}).click();await reads('Nenhum voo de 12/2026 está marcado como chefe');
  await line('Chefe').getByRole('button',{name:'Escolher voo a voo'}).click();
  // One list, two roles: chief starts marked and instruction starts empty.
  const list=page.locator('.cc-flight-roles'),box=name=>list.getByRole('checkbox',{name}),footer=()=>list.locator('tfoot').innerText();
  await list.waitFor();assert.equal(await list.getByRole('checkbox').count(),0,'no list for who is neither');
  await list.getByRole('button',{name:'Sou chefe em 12/2026'}).click();await list.getByRole('button',{name:'Dei instrução'}).click();
  await box(/^Instrução no voo/).first().waitFor();
  const states=async name=>box(name).evaluateAll(items=>items.map(item=>item.checked));
  assert.deepEqual(await states(/^Chefe no voo/),[true,true,true]);assert.deepEqual(await states(/^Instrução no voo/),[false,false,false]);
  await box('Instrução no voo LA9001 de 08/12').check();await box('Instrução no voo LA9002 de 08/12').check();
  assert.match(await footer(),/Instrução: 2 voos · R\$\s21,51/,'two legs of one duty are one share');
  await box('Instrução no voo LA9003 de 10/12').check();assert.match(await footer(),/Instrução: 3 voos · R\$\s43,03/);
  await box('Chefe no voo LA9003 de 10/12').uncheck();
  assert.match(await footer(),/Chefe: 2 voos/);assert.deepEqual(await states(/^Chefe no voo/),[true,true,false]);
  assert.equal(await box('Chefe em todos os voos').evaluate(item=>item.indeterminate),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow in the list');
  assert(await list.locator('tbody label').evaluateAll(items=>items.every(item=>item.getBoundingClientRect().height>=44&&item.getBoundingClientRect().width>=44)),'touch targets');
  await list.screenshot({path:path.join(out,`lista-${width}-${theme}.png`)});
  await open();assert.equal(money(await amount('Instrução')),43.03,'kept after reload');
  await line('Instrução').locator('summary').click();await line('Instrução').getByRole('button',{name:'Marcar voos'}).click();
  await list.getByRole('button',{name:'Dei instrução'}).click();await box(/^Instrução no voo/).first().waitFor({state:'detached'});
  await open();assert.equal(await amount('Instrução'),'Nenhum voo','switched off, nothing is paid');
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log('PASS chief gratification in the forecast: one tap with the ACT salary, the typed salary wins and can be cleared, light/dark/mobile/desktop');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
