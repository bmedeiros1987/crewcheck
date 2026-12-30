// Real app, synthetic account: a medical day in the executed roster shows what it
// changed only inside Published x executed, closed, and lateness is told by hand.
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const dist=path.resolve('dist'),out=path.resolve(process.env.FINANCIAL_UI_EVIDENCE_DIR||'artifacts/absence-impact');
fs.mkdirSync(out,{recursive:true});
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const file=path.join(dist,path.normalize(new URL(req.url,'http://localhost').pathname)),found=file.startsWith(dist)&&fs.existsSync(file)&&fs.statSync(file).isFile()?file:path.join(dist,'index.html');
 res.writeHead(200,{'content-type':types[path.extname(found)]||'application/octet-stream'});fs.createReadStream(found).pipe(res);
});
const off=date=>({date,dayOfWeek:'SYN',type:'DO',pairingCode:'DO',dutyReport:null,dutyDebrief:null,legs:[],dutyHours:0,flyingHours:0,isNextDay:false,hotel:null,base:'BSB',rawText:'SYNTHETIC ONLY'});
const leg=(flightNumber,origin,destination,departureTime,arrivalTime)=>({flightNumber,origin,destination,departureTime,arrivalTime,workType:'OP',aircraftType:'320'});
// The absence comparison needs a proven starting key with a published APZ: a
// synthetic flight-number-only label would correctly leave breakfast pending.
const work={type:'VOO',dutyReport:'07:00',dutyDebrief:'13:15',dutyReportSource:'published',dutyDebriefSource:'published',dutyHours:6.25};
const month=changes=>({crewName:'SYNTHETIC QA',crewId:'900001',base:'BSB',rank:'CC',airline:'LA',month:12,year:2026,rawText:'SYNTHETIC — NO REAL ROSTER',days:Array.from({length:31},(_,i)=>({...off(String(i+1).padStart(2,'0')+'/12/2026'),...changes[i+1]}))});
const two=(a,b)=>[leg(a,'BSB','GRU','08:00','09:45'),leg(b,'GRU','BSB','11:00','12:45')];
const published=month({8:{...work,pairingCode:'LA9001/081226/SYN-P',legs:two('LA9001','LA9002')},10:{...work,pairingCode:'LA9003/101226/SYN-P',legs:two('LA9003','LA9004')},14:{...work,pairingCode:'LA9005/141226/SYN-P',legs:two('LA9005','LA9006')}});
const executed=month({8:{type:'OTHER',pairingCode:'DM'},14:{...work,pairingCode:'LA9005/141226/SYN-P',legs:two('LA9005','LA9006')}});
function seed({theme,roster}){
 const NativeDate=Date,instant=Date.parse('2026-12-25T15:00:00Z');
 globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[instant]));}static now(){return instant;}};
 if(localStorage.getItem('synthetic-seeded'))return;
 const values={'synthetic-seeded':'1',crewcheck_auth_user:JSON.stringify({id:'absence-qa',name:'SYNTHETIC QA',role:'user'}),crewcheck_auth_token:'synthetic-local-only',crewcheck_language:'pt','crewcheck:first-access-tour:v1434:disabled':'1',crewcheck_demo_mode_seen:'1','crewcheck_financial_settings_v1:absence-qa:crewcheck_salary_base_brl':'3000',crewcheck_theme_mode:theme,'crewcheck:appearance:v1':theme,
  'crewcheck_roster_choice_v1_absence-qa':JSON.stringify({owner:'absence-qa',roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'Synthetic'})};
 for(const [key,value] of Object.entries(values))localStorage.setItem(key,value);
 sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
}
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
 try{for(const [width,theme] of [[360,'light'],[360,'dark'],[1200,'dark']]){
  const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Sao_Paulo',serviceWorkers:'block'}),errors=[];
  await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin!==origin?route.abort():url.pathname.startsWith('/api/')?route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'}):route.continue();});
  await context.addInitScript(seed,{theme,roster:published});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const open=async()=>{await page.goto(origin+'/app');await page.locator('.cz-app').waitFor();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'compare'})));await page.getByRole('heading',{name:'Publicada x executada'}).waitFor();};
  const section=page.locator('.cc-absence-impact'),money=text=>Number(text.replace(/[^\d,]/g,'').replace(',','.'));
  await open();const mark=page.getByRole('button',{name:'Marcar atual como publicada'});if(await mark.count())await mark.click();
  await page.locator('.cz-compare-source').waitFor();assert.equal(await section.count(),0,'nothing changed, nothing shown');
  await page.evaluate(roster=>{const key='crewcheck_roster_choice_v1_absence-qa',choice=JSON.parse(localStorage.getItem(key));localStorage.setItem(key,JSON.stringify({...choice,roster,sourceFileName:'Executed'}));},executed);
  await open();await section.waitFor();
  assert.equal(await section.evaluate(item=>item.open),false,'closed until asked for');
  await section.locator('summary').click();
  const block=name=>section.locator('article').filter({has:page.getByLabel('Motivo em '+name)}),value=async(name,label)=>(await block(name).locator('dl>div').filter({hasText:label}).locator('dd').innerText()).replace(/\s+/g,' ');
  assert.equal(await block('08/12').locator('select').inputValue(),'medical');assert.equal(await block('10/12').locator('select').inputValue(),'company');
  assert.equal(await block('10/12').locator('dl').count(),0,'a company change is not a loss of the crew member');
  const variable=await value('08/12','Parte variável');assert.match(variable,/^-/);assert(money(variable)>0);
  const allowances=await value('08/12','Diárias');assert.match(allowances,/^-/);assert.equal(money(allowances),143.49,'missing day loses the known 114.79 lunch plus 28.70 breakfast, not an ambiguous figure');
  await block('10/12').locator('select').selectOption('missed');
  assert.equal(money(await value('10/12','Desconto do fixo')),100,'1/30 of the fixed pay given');assert.equal(money(await value('10/12','Parte variável')),money(variable),'same flights, same difference');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow');
  assert.doesNotMatch(await section.innerText(),/perdeu|prejuízo/i);
  await section.screenshot({path:path.join(out,`ausencia-${width}-${theme}.png`)});
  await block('10/12').locator('select').selectOption('late');await open();await section.locator('summary').click();
  assert.equal(await block('10/12').locator('select').inputValue(),'late','kept after reload');assert.equal(await block('10/12').getByText('Desconto do fixo').count(),0);
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log('PASS absence impact in Published x executed: closed, from the roster code or told by hand, light/dark/mobile/desktop');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
