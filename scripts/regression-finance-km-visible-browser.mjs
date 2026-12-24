// After prepare:v139 and a local Vite build, run with Node and Playwright.
// Set MENU_PLAYWRIGHT_PACKAGE to the Playwright installation's package.json,
// PLAYWRIGHT_CHROMIUM_EXECUTABLE to a local Chromium binary and TZ to a device zone.
// All rates and identities are synthetic. No backend or payment service runs.
// Local Vite build. Only PDF bytes enter through the import page. A simulated
// account and in-memory HTTP history keep tests independent from real services.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {jsPDF} from 'jspdf';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const server=await preview({configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:0,open:false},logLevel:'error'});
const origin='http://127.0.0.1:'+server.httpServer.address().port;
let browser;
async function launch(){
 return chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
 args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
}
const user={id:'synthetic-km',role:'user',email:'synthetic-km@example.invalid',name:'CREW QA TEST'};
const normalize=text=>text.replace(/\s+/g,' ').trim();
const read=async locator=>normalize(await locator.innerText());
const timezoneId=process.env.TZ||'America/Sao_Paulo';
async function expectText(locator,text){
 await locator.filter({hasText:text}).first().waitFor();
 const visible=await read(locator);
 assert(visible.includes(text), visible);
 return visible;
}
function pdf(month,year,days,base='FOR') {
 const doc=new jsPDF({unit:'pt'});doc.setFontSize(9);
 const tag=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][month-1];
 const n=new Date(Date.UTC(year,month,0)).getUTCDate(),suffix='-'+tag+'-'+year;
 const lines=['Roster Report Date 01'+suffix+' to '+n+suffix,
   'CREW QA TEST | 008881 | CCM | '+base+' | CC','Time Zone: LT',
   ...Array.from({length:n},(_,i)=>String(i+1).padStart(2,'0')+suffix+' '+(days[i+1]||'DO'))];
 lines.forEach((line,i)=>doc.text(line,25,32+20*i));
 return {name:'synthetic-'+tag+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(doc.output('arraybuffer'))};
}
async function exercise(date,settings,files,scenario){
 const context=await browser.newContext({serviceWorkers:'block',locale:'pt-BR',timezoneId,viewport:{width:390,height:900}});
 const records=new Map(),errors=[];
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(!path.startsWith('/api/'))return route.continue();
  const json=value=>route.fulfill({json:{ok:true,...value}});
  if(path==='/api/auth/me')return json({authenticated:true,user});
  if(req.method()==='POST'&&['/api/rosters','/api/platform/rosters/sync'].includes(path)){
   const body=req.postDataJSON(),roster=body.roster;
   const {year,month,crewId,crewName,days}=roster;
   const checksum=createHash('sha256').update(JSON.stringify({year,month,crewId,days})).digest('hex');
   const id='qa-'+year+'-'+month;
   for(const record of records.values())record.roster.isActive=false;
   const record={roster:{id,checksum,year,month,crewId,crewName,isActive:true,createdAt:date+'T10:00:00Z',sourceFileName:body.sourceFileName||body.sourceName},data:{roster,compliance:null,gym:[]}};
   records.set(id,record);
   return json({databasePrimary:true,roster:record.roster});
  }
  const all=[...records.values()];
  if(path==='/api/rosters')return json({rosters:all.map(r=>r.roster)});
  if(path==='/api/rosters/active')return json(all.find(r=>r.roster.isActive)||{roster:null});
  if(path.startsWith('/api/rosters/')){
   const record=records.get(url.searchParams.get('id')||path.split('/').pop());
   if(record)return json(record);
  }
  return route.fulfill({status:503,json:{ok:false,enabled:false,items:[],data:[]}});
 });
 await context.addInitScript(({settings,user})=>{
   localStorage.setItem('crewcheck_auth_user',JSON.stringify(user));
   localStorage.setItem('crewcheck_auth_token','synthetic-only');
   localStorage.setItem('crewcheck_language','pt');
   localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');
   sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
   localStorage.setItem('crewcheck_demo_mode_seen','1');
   const order=['summary','finance','next','limits','smart'];
   localStorage.setItem('crewcheck:home-layout:v1:'+user.id,JSON.stringify({version:1,mode:'standard',order,visible:order}));
   for (const [key,value] of Object.entries(settings))localStorage.setItem('crewcheck_financial_settings_v1:'+user.id+':crewcheck_'+key,value);
 },{settings,user});
 const page=await context.newPage();page.setDefaultTimeout(20000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.setFixedTime(new Date(date+'T15:00:00Z'));
 try{
  for(const file of files){
   await page.goto(origin+'/app?view=import');
   await page.locator('.cz-app > input[type=file][accept="application/pdf,.pdf"]').setInputFiles(file);
   await page.locator('#cc-import-confirm-summary').waitFor();
   await page.locator('.cc-import-confirm-activate').click();
   await page.locator('.cz-app[data-view=roster]').waitFor();
  }
  assert.equal(records.size,files.length);
  await page.goto(origin+'/app?view=cockpit');
  const home=page.locator('.cc-home-brl-estimate:visible');
  await home.waitFor();
  const reveal=async()=>{const hidden=page.locator('.cc-financial-privacy-toggle[aria-pressed=true]:visible');if(await hidden.count())await hidden.first().click();};
  await reveal();
  const open=async name=>{
   await page.locator('.cc-home-finance:visible button').filter({hasText:new RegExp('^'+name)}).first().click();
   await page.locator('.cc-payment-overview[data-financial-screen="overview"]:visible').waitFor();
   await reveal();
  };
  const statement=async()=>{
   await page.locator('.cc-payment-overview:visible').getByRole('button',{name:'Extrato',exact:true}).click();
   await page.locator('.cc-financial-range[data-financial-content-ready=true]:visible').waitFor();
  };
  const km=page.locator('[data-salary-km-estimate]:visible');
  await scenario({page,home,open,statement,km,items:page.locator('[data-salary-items]:visible .cz-finance-row')});
  assert.deepEqual(errors,[]);
 }catch(e){
  console.error('Failed synthetic case',date,timezoneId,errors);
  throw e;
 }finally{await context.close();}
}

async function interval(page,start,end) {
 await page.getByLabel('Filtro financeiro').selectOption('custom');
 await page.getByLabel('Início financeiro').fill(start);
 await page.getByLabel('Fim financeiro').fill(end);
 await page.locator('.cc-financial-range[data-financial-content-ready=true]:visible').waitFor();
}
try {
 browser=await launch();
 const pair='10:00 LA9901 OP GRU 11:00 POA 12:30 LA9902 OP POA 13:30 GRU 15:00 15:30';
 // Preserve the operational estimate for a month covered by the existing
 // reference, without manually seeding a domestic price in the account.
 const historical=pdf(11,2026,{9:pair,16:pair,17:'CRM 11:00 12:00 GRU'},'GRU');
 await exercise('2026-11-12',{},[historical],async({home,open,statement,page})=>{
  const card=await expectText(home,'R$ 109,44');
  assert.doesNotMatch(card,/Tarifa nacional pendente/);
  await open('Diárias');
  await expectText(page.locator('.cc-payment-hero:visible'),'R$ 109,44');
  await statement();
  await expectText(page.locator('.cc-statement-summary:visible'),'R$ 328,32');
  console.log('PASS',timezoneId,'unchanged November reference, cycle 109,44 / month 328,32');
 });
 const doc=pdf(12,2026,{9:pair,10:'08:00 LA9903 PS GRU 09:00 POA 10:00 10:30',16:pair,17:'CRM 11:00 12:00 GRU',18:'HSBE 08:00 11:00 GRU'},'GRU');
 for(const priced of [true,false]){
  await exercise('2026-12-17',priced?{perdiem_rate_domestic:'75'}:{},[doc],async({home,open,statement,page})=>{
   const pending='Tarifa nacional pendente';
   const card=await expectText(home,priced?'R$ 93,75':pending);
   assert.match(card,/09\/12\/2026 a 15\/12\/2026/);
   await open('Diárias');
   const payment=await expectText(page.locator('.cc-payment-hero:visible'),priced?'R$ 93,75':pending);
   await statement();
   const monthly=await expectText(page.locator('.cc-statement-summary:visible'),priced?'R$ 243,75':pending);
   if(priced)assert.match(monthly,/parcial/);
   else assert.doesNotMatch(card+payment+monthly,/R\$\s*\d|Crédito previsto/);
   console.log('PASS',timezoneId,'LT → FlightDeck → Diárias → Extrato',priced?'93,75 cycle / 243,75 partial month':'pending, no credit or zero');
  });
 }
 const fx=pdf(12,2026,{9:'CRM 11:00 12:00 MIA',11:'CRM 11:00 12:00 MIA'},'MIA');
 await exercise('2026-12-17',{perdiem_rate_north_america:'32'},[fx],async({home,open,statement,page})=>{
  const card=await expectText(home,'Câmbio pendente');
  assert.match(card,/US\$ 64,00/);
  assert.doesNotMatch(card,/R\$\s*\d/);
  await open('Diárias');await statement();
  const statementText=await expectText(page.locator('.cc-statement-summary:visible'),'US$ 64,00');
  assert.doesNotMatch(statementText,/R\$\s*\d/);
  console.log('PASS',timezoneId,'USD subtotal visible, BRL exchange unavailable');
 });
 const mixed=pdf(12,2026,{16:'20:24 LA8862 OP FOR 21:24 CWB 05:24 05:54'});
 const day={act_day_km_metric_brl:'0.1'},night={act_night_km_metric_brl:'0.2'};
 for(const [options,expected,missing] of [[day,'33,40','majorada'],[night,'467,80','base'],[{},null,null],[{...day,...night},'501,20',null]]){
  await exercise('2026-12-18',options,[mixed],async({open,statement,km,items,page})=>{
   await open('Salário');
   const check=async()=>{
    const text=await expectText(km,'2.673 km em linha reta');
    assert.match(text,/previsão parcial/);
    if(expected)assert(text.includes('R$ '+expected),text);
    else assert.doesNotMatch(text,/R\$\s*\d/);
    if(missing)assert.match(text,/Subtotal das faixas/);
   };
   await check();await statement();await check();
   assert.equal(await items.count(),1);
   await items.locator('summary').click();
   const line=await read(items);
   if(missing){
    assert(line.includes('KM parcial · R$ '+expected),line);
    assert(line.includes('tarifa '+missing+' pendente'),line);
    await page.locator('.cc-financial-privacy-toggle:visible').first().click();
    assert.doesNotMatch(await read(km)+await read(items),/R\$\s*\d|\d+ km/);
   } else if(!expected)assert.match(line,/Não calculável/);
   assert.doesNotMatch(line,/NaN|Infinity/);
   console.log('PASS',timezoneId,'2673 km',expected??'pending',missing??'');
  });
 }
 // Note the extra inbound leg. Its published sequence establishes that
 // 00:30 in the first PDF really is the first day of the next month.
 const jan=pdf(1,2026,{31:'20:30 LA8877 OP GRU 21:30 POA 23:30 LA8878 OP POA 00:30 GRU 01:30 02:00'},'GRU');
 const feb=pdf(2,2026,{1:'00:00 LA8878 OP POA 00:30 GRU 01:30 02:00'},'GRU');
 await exercise('2026-02-04',{},[jan,feb],async({open,statement,km,page,items})=>{
  await open('Salário');await statement();await interval(page,'2026-01-01','2026-02-28');
  const total=await expectText(km,'Saída repetida');
  assert.match(total,/1\.732 km em linha reta · 2 de 2 trechos/);
  assert.match(total,/R\$ 190,16/);
  assert.equal(await items.count(),2);
  const duplicate=items.filter({hasText:'LA8878'});
  assert.equal(await duplicate.count(),1);
  assert.match(await read(duplicate),/2026-01-31 \/ 2026-02-01/);
  assert.doesNotMatch(await read(page.locator('.cc-salary-history .cc-per-diem-summary:visible')),/R\$\s*\d/);
  await page.reload();await expectText(km,'Saída repetida');
  assert.equal(await items.count(),2);
  await page.getByLabel('Início financeiro').fill('2026-02-01');
  assert.match(await expectText(km,'1 de 1 trecho'),/866 km em linha reta/);
  assert.doesNotMatch(await read(km),/Saída repetida/);
  console.log('PASS',timezoneId,'2 legs / 1732 km / R$ 190,16, no double salary after reload');
 });
 const first=pdf(1,2026,{4:'11:00 LA8870 OP BSB 12:00 BVB 16:00 16:30'},'BSB');
 const second=pdf(2,2026,{2:'11:00 LA8871 OP IGU 12:00 REC 16:00 16:30'},'BSB');
 await exercise('2026-02-04',{},[first,second],async({open,statement,km,page,items})=>{
  await open('Salário');await statement();await interval(page,'2026-01-01','2026-02-28');
  const total=await expectText(km,'5.350 km em linha reta');
  assert.match(total,/R\$ 460,25/);
  assert.match(await read(items.first()),/294,03/);
  assert.match(await read(items.last()),/166,22/);
  console.log('PASS',timezoneId,'monthly components 294,03 + 166,22 = 460,25');
 });
 // The same departure spans two publication years without a current rate.
 const december=pdf(12,2026,{31:'20:30 LA8817 OP GRU 21:30 POA 23:30 LA8818 OP POA 00:30 GRU 01:30 02:00'},'GRU');
 const january=pdf(1,2027,{1:'00:00 LA8818 OP POA 00:30 GRU 01:30 02:00'},'GRU');
 await exercise('2027-01-04',{},[december,january],async({open,statement,km,page,items})=>{
  await open('Salário');await statement();await interval(page,'2026-12-01','2027-01-31');
  const total=await expectText(km,'Saída repetida');
  assert.match(total,/1\.732 km em linha reta · 2 de 2 trechos/);
  assert.doesNotMatch(total,/R\$\s*\d/);
  const duplicate=items.filter({hasText:'LA8818'});
  assert.equal(await duplicate.count(),1);
  await duplicate.locator('summary').click();
  const detail=await read(duplicate);
  assert.match(detail,/2026-12-31 \/ 2027-01-01/);
  assert.doesNotMatch(detail,/R\$\s*\d|NaN|Infinity/);
  assert.match(detail,/Tarifa de KM pendente/);
  assert.doesNotMatch(detail,/divergentes/);
  await page.reload();
  await expectText(km,'Saída repetida');
  assert.equal(await items.filter({hasText:'LA8818'}).count(),1);
  assert.doesNotMatch(await read(km),/R\$\s*\d/);
  console.log('PASS',timezoneId,'same departure across years, 1732 km and no invented rate');
 });
 // Two different departures with the same number fall on the same UTC day.
 // The nominal dates and the return in between prove both outbound legs.
 const turns=pdf(1,2026,{
  28:'21:00 LA8891 OP POA 22:00 GRU 23:00 23:30',
  29:'16:00 LA8892 OP GRU 17:00 POA 18:00 LA8891 OP POA 19:00 GRU 20:00 20:30',
 },'POA');
 await exercise('2026-01-30',{},[turns],async({open,statement,km,items})=>{
  await open('Salário');await statement();
  const text=await expectText(km,'km em linha reta');
  assert.match(text,/2\.598 km em linha reta · 3 de 3 trechos/);
  assert.equal(await items.filter({hasText:'LA8891'}).count(),2);
  assert.equal(await items.filter({hasText:'LA8892'}).count(),1);
  console.log('PASS',timezoneId,'two legitimate departures and a return, 2598 km');
 });
}finally{await browser?.close();await server.close();}
