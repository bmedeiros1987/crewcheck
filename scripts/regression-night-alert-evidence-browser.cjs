const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),vm=require('node:vm'),ts=require('typescript');
const {createRequire}=require('node:module');const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const out=path.resolve('artifacts/night-alert-evidence');fs.mkdirSync(out,{recursive:true});
const ast=ts.createSourceFile('server.mjs',fs.readFileSync('server.mjs','utf8'),99,true,ts.ScriptKind.JS),responder=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='serveStatic');
const scope=vm.createContext({guardStaticHtml: require('../server/static-html-guard.mjs').guardStaticHtml,fs,path,Buffer,distDir:path.resolve('dist'),sendJson:(res,code,body)=>{res.writeHead(code);res.end(JSON.stringify(body));}});vm.runInContext(responder.getText(ast)+'\nglobalThis.respond=serveStatic;',scope);const server=http.createServer((req,res)=>scope.respond(req,res,new URL(req.url,'http://localhost')));
const seedSource=ts.createSourceFile('fixture.cjs',fs.readFileSync('scripts/regression-financial-ui-browser.cjs','utf8'),99,true,ts.ScriptKind.JS),seed=seedSource.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='seed'),fixtures=vm.createContext({});vm.runInContext(seed.getText(seedSource)+'\nglobalThis.seed=seed;',fixtures);
const night=(date,flight)=>({date,year:2032,month:Number(date.split('/')[1]),type:'VOO',pairingCode:flight,dutyReport:'02:10',dutyDebrief:'10:30',dutyReportSource:'published',dutyDebriefSource:'published',legs:[{flightNumber:flight,origin:'GRU',destination:'REC',departureTime:'02:50',arrivalTime:'10:00',presentationTime:'02:10',workType:'OP'}]});
const kind={year:2032,month:10,base:'GRU',rank:'CC',airline:'LA',crewName:'SYNTHETIC ONLY',days:[night('30/09/2032','LA9901'),night('01/10/2032','LA9902'),night('02/10/2032','LA9903')]};
function swap({owner,roster,returnBefore=false}) {
 if(returnBefore)Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Voltar ao alerta')?.click();
 window.dispatchEvent(new Event('crewcheck:auth-will-change'));
 localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:owner,name:'SYNTHETIC',role:'user'}));localStorage.setItem('crewcheck_auth_token','SYNTHETIC-'+owner);
 localStorage.setItem('crewcheck_roster_choice_v1_'+owner,JSON.stringify({owner,roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'SYNTHETIC ONLY'}));
 window.dispatchEvent(new Event('crewcheck:auth-changed'));
}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
 try {for(const timezoneId of ['UTC','America/Sao_Paulo','Pacific/Auckland']) {
  const context=await browser.newContext({viewport:{width:390,height:844},timezoneId,serviceWorkers:'block'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[]}'});return route.continue();});
  await context.addInitScript(fixtures.seed,{theme:'dark',kind,amount:0});
  await context.addInitScript(()=>{localStorage.setItem('crewcheck_language','pt-BR');window.Notification=class{static permission='denied';constructor(){throw Error('No real notification allowed')}};});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
  await page.goto(origin+'/app');await page.locator('.cz-app[data-version]').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));
  const card=page.locator('.cc-alert-card').filter({has:page.getByRole('heading',{name:/^(?:Jornadas consecutivas com trabalho de madrugada|Madrugadas seguidas acima do limite)/})});
  await card.waitFor();await card.locator('summary').click();assert.match(await card.innerText(),/Contagem comprovada: 3/);
  assert.equal(await card.getByRole('button',{name:/Abrir .* na escala/}).count(),3);
  for(const date of ['02/10/2032','30/09/2032','02/10/2032','01/10/2032']) {
   await card.getByRole('button',{name:'Abrir '+date+' na escala',exact:true}).click();
   await page.locator('.cc-roster-premium-v1397').getByRole('heading',{name:'Escala',exact:true}).waitFor();
   const iso=date.split('/').reverse().join('-');const group=page.locator('[data-roster-iso="'+iso+'"]').first();
   await group.waitFor();
   await page.waitForFunction(key=>{const box=document.querySelector('[data-roster-iso="'+key+'"]')?.getBoundingClientRect();return box&&box.top<innerHeight&&box.bottom>0},iso);
   assert.equal(await page.locator('input[aria-label="Dia da escala"]').inputValue(),iso);
   await page.getByRole('button',{name:'Voltar ao alerta',exact:true}).click();await card.waitFor();
   assert.equal(await card.getAttribute('data-alert-selected'),'true');assert.equal(await card.locator('details[open]').count(),1);
  }
  await card.getByRole('button',{name:'Abrir 02/10/2032 na escala',exact:true}).click();await page.getByRole('button',{name:'Fechar contexto do alerta',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Voltar ao alerta',exact:true}).count(),0);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));await card.locator('summary').click();
  await card.getByRole('button',{name:'Abrir 30/09/2032 na escala',exact:true}).click();
  const other={...kind,days:[{...night('20/10/2032','LA9999'),dutyReport:'12:00',dutyDebrief:'18:00',legs:[{flightNumber:'LA9999',origin:'GRU',destination:'REC',departureTime:'12:40',arrivalTime:'17:30',workType:'OP'}]}]};
  await page.evaluate(swap,{owner:'syn-b',roster:other});await page.locator('.cz-app[data-view="cockpit"]').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'roster'})));await page.locator('.cc-roster-premium-v1397').getByRole('heading',{name:'Escala',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Voltar ao alerta',exact:true}).count(),0);assert.equal(await page.locator('[data-roster-iso="2032-09-30"]').count(),0);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));assert.equal(await page.getByRole('button',{name:/Abrir .* na escala/}).count(),0);
  const pending={...kind,days:[{...night('01/10/2032','LA9904'),dutyDebrief:null,dutyDebriefSource:undefined},{date:'02/10/2032',year:2032,month:10,type:'CRM',pairingCode:'CRM',dutyReport:'08:00',dutyReportSource:'published',legs:[]}]};
  await page.evaluate(swap,{owner:'pending-qa',roster:pending});await page.locator('.cz-app[data-view="cockpit"]').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));
  const pendingDetails=page.locator('.cc-alert-center details').filter({has:page.locator('summary').filter({hasText:'Sequência de madrugadas indeterminada'})});
  await pendingDetails.waitFor();await pendingDetails.locator('summary').click();assert.match(await pendingDetails.innerText(),/Contagem comprovada: 1 jornada\(s\); possível: 2/);
  assert.equal(await page.locator('.cc-alert-card').filter({has:page.getByRole('heading',{name:/^(?:Jornadas consecutivas com trabalho de madrugada|Madrugadas seguidas acima do limite)/})}).count(),0,'possible sequence is not a confirmed three-night warning');
  for(const date of ['01/10/2032','02/10/2032']) {
   await pendingDetails.getByRole('button',{name:'Abrir '+date+' na escala',exact:true}).click();await page.getByRole('button',{name:'Voltar ao alerta',exact:true}).click();
   await pendingDetails.waitFor();assert.equal(await pendingDetails.getAttribute('data-alert-selected'),'true');assert.equal(await pendingDetails.getAttribute('open'),'');
   assert.equal(await page.getByText('Esta ocorrência mudou ou não está mais na escala selecionada.',{exact:true}).count(),0,'existing pending occurrence remains findable on return');
  }
  await pendingDetails.getByRole('button',{name:'Abrir 01/10/2032 na escala',exact:true}).click();
  await page.getByRole('button',{name:'Voltar ao alerta',exact:true}).waitFor();
  await page.evaluate(swap,{owner:'race-qa',roster:pending,returnBefore:true});await page.locator('.cz-app[data-view="cockpit"]').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));await page.locator('.cc-alert-center').waitFor();
  assert.equal(await page.locator('[data-alert-selected="true"]').count(),0,'return context cannot target the same identity in another account when the account changes before mount');
  // Anonymized reproduction of the midnight pattern from the engine regression.
  const overnight=(date,report,release,departure,arrival,origin,destination,flight)=>{
   const row=night(date,flight);
   return {...row,base:'GRU',pairingCode:'SYN',dutyReport:report,dutyDebrief:release,
    legs:[{...row.legs[0],origin,destination,departureTime:departure,arrivalTime:arrival,presentationTime:report}]};
  };
  const twoPairs={...kind,days:[
   overnight('22/10/2032','18:35','02:05','22:40','01:35','GRU','REC','LA9902'),
   overnight('24/10/2032','03:40','11:15','04:15','07:00','REC','GRU','LA9903'),
   overnight('25/10/2032','13:45','00:55','21:45','00:25','GRU','REC','LA9904'),
   overnight('26/10/2032','17:10','02:10','23:45','01:40','REC','GRU','LA9905'),
  ]};
  const open=async(owner,days)=>{
   await page.evaluate(swap,{owner,roster:{...kind,days}});await page.locator('.cz-app[data-view="cockpit"]').waitFor();
   await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));await page.locator('[data-night-monitor]').waitFor();
  };
  // Nights 23, 24 | 26, 27: the night of 25 was not worked, so the panel and the alerts both say two in a row.
  await open('civil-nights-qa',twoPairs.days);
  assert.equal(await page.locator('[data-night-meter="streak"]').getAttribute('data-night-level'),'limit');
  assert.match(await page.locator('[data-night-meter="streak"]').innerText(),/2 de 2/);
  assert.match(await page.locator('[data-night-meter="window"]').innerText(),/4 de 4/);
  assert.equal(await card.count(),0,'two pairs of nights are not four in a row');
  // Nights 23, 24, 25 in a row: panel and alert agree on three.
  await open('three-nights-qa',[...twoPairs.days.slice(0,2),overnight('25/10/2032','03:40','11:15','04:15','07:00','GRU','REC','LA9906')]);
  assert.equal(await page.locator('[data-night-meter="streak"]').getAttribute('data-night-level'),'over');
  await card.waitFor();
  const summary=await card.innerText();
  assert.match(summary,/3 jornadas seguidas de madrugada; o limite é 2/);
  for(const night of ['23/10/2032','24/10/2032','25/10/2032'])assert(summary.includes(night+' ('),night);
  await card.locator('summary').click();
  const details=await card.innerText();
  assert.match(details,/3 jornadas seguidas tocaram a madrugada/);
  assert.match(details,/23\/10\/2032, 24\/10\/2032, 25\/10\/2032/);
  assert.equal(await card.getByRole('button',{name:/Abrir .* na escala/}).count(),3);
  await card.getByRole('button',{name:'Abrir 22/10/2032 na escala',exact:true}).click();
  await page.locator('.cc-roster-premium-v1397').getByRole('heading',{name:'Escala',exact:true}).waitFor();
  await page.locator('[data-roster-iso="2032-10-22"]').first().waitFor();
  assert.equal(await page.locator('input[aria-label="Dia da escala"]').inputValue(),'2032-10-22');
  await page.getByRole('button',{name:'Voltar ao alerta',exact:true}).click();
  await card.waitFor();
  assert.equal(await card.getAttribute('data-alert-selected'),'true');
  console.log('PASS civil-night pattern '+timezoneId+': two pairs are 2 in a row and 4 in 168h, three adjacent nights warn, overnight link opens published duty date');
  assert.deepEqual(errors,[]);await context.close();console.log('PASS actual compiled app '+timezoneId+': dates/evidence, repeated date opens and returns, offscreen dates, close, account switch, pending lower/upper count and return; synthetic, all APIs intercepted');
 }}finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
