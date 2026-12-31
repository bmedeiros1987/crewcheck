const {openRosterViewOptions,closeRosterViewOptions}=require('./lib/roster-format-controls.cjs');
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || __filename)('playwright');
const assert=require('node:assert/strict'),fs=require('fs');
const path=require('node:path'),http=require('node:http');
const out=path.resolve(process.env.SHARE_EVIDENCE_DIR || 'artifacts/share-discovery');fs.mkdirSync(out,{recursive:true});
const dist=path.resolve('dist');let origin;
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;const file=pathname.startsWith('/assets/')?path.join(dist,pathname):path.join(dist,'index.html');if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));});
(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;const b=await chromium.launch({...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']}); const results=[];
try {for(const theme of ['dark','light']) {const c=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});const sent=[],errors=[],writes=[];
const mockRoute=async r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(!u.pathname.startsWith('/api/'))return r.continue();const method=r.request().method();if(!['GET','HEAD'].includes(method))writes.push({path:u.pathname,method});let status=200,body={ok:true,items:[],data:[]};
if(u.pathname==='/api/platform/profile')body={ok:true,profile:{publicId:'CC-TEST-0001',displayName:'Conta sintética',timezone:'America/Sao_Paulo'},billing:{}};
else if(u.pathname==='/api/platform/connections'){if(method==='POST')sent.push(r.request().postDataJSON());body={ok:true,connections:sent.length?[{id:'synthetic',direction:'outgoing',status:'pending',person:{displayName:'Colega sintético',publicId:'CC-TEST-0002'}}]:[]};}
else if(u.pathname==='/api/platform/shares')body={ok:true,shares:[{id:'revoked',kind:'roster',revoked_at:'2026-01-01',expires_at:'2099-01-01'},{id:'expired',kind:'roster',revoked_at:null,expires_at:'2020-01-01'}]};
else if(u.pathname==='/api/platform/visitors')body={ok:true,visitors:[]};
else {status=503;body={ok:false,items:[],data:[],enabled:false};}
return r.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});}; await c.route('**/*',mockRoute);
const syntheticRoster={crewName:'CONTA SINTETICA QA',crewId:'900001',base:'BSB',month:10,year:2032,days:[{date:'10/10/2032',dayOfWeek:'DOM',code:'FOLGA',flights:[],dutyHours:0,flightHours:0}]};
const seedState=({theme,roster,rosterOwner})=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'share-QA',name:'Conta sintética',role:'user'}));localStorage.setItem('crewcheck_auth_token','synthetic');localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');localStorage.setItem('crewcheck_demo_mode_seen','1');sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');localStorage.setItem('crewcheck_theme_mode',theme);localStorage.setItem('crewcheck:appearance:v1',theme);if(roster)localStorage.setItem('crewcheck_roster_choice_v1_share-qa',JSON.stringify({owner:rosterOwner,roster,compliance:{score:777,summary:'Legacy synthetic cache without metrics'},selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'Synthetic sharing QA'}));};
// No owner roster: the startup gate must retain the empty state, including
// when a foreign-owner payload is placed under this account's cache key.
const empty=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
await empty.route('**/*',mockRoute);
await empty.addInitScript(seedState,{theme,roster:syntheticRoster,rosterOwner:'foreign-synthetic-owner'});
const emptyPage=await empty.newPage();await emptyPage.goto(origin+'/app');await emptyPage.waitForTimeout(700);
await emptyPage.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'roster'})));
await emptyPage.getByRole('heading',{name:'Não foi possível carregar o histórico',exact:true}).waitFor();
assert.equal(await emptyPage.getByRole('button',{name:'Compartilhar escala',exact:true}).count(),0);
assert.equal(await emptyPage.getByRole('button',{name:'Compartilhar escala',exact:true,includeHidden:true}).count(),0,'foreign cache must not expose a latent sharing action in a closed modal');
assert.equal(await emptyPage.getByText('CONTA SINTETICA QA',{exact:true}).count(),0);
await emptyPage.evaluate(()=>window.dispatchEvent(new Event('crewcheck:open-menu')));
await emptyPage.getByRole('textbox',{name:'Buscar função',exact:true}).fill('colega');
await emptyPage.getByRole('button',{name:/Adicionar colega ou amigo/}).click();
await emptyPage.getByText('Nenhuma conexão ainda.',{exact:true}).waitFor();
assert.equal(await emptyPage.getByRole('button',{name:'Comparar',exact:true}).count(),0);
assert.equal(sent.length,0);await emptyPage.screenshot({path:out+'/'+theme+'-owner-empty.png'});await empty.close();
// The roster shortcut belongs to a loaded, authenticated owner roster.
await c.addInitScript(seedState,{theme,roster:syntheticRoster,rosterOwner:'share-qa'});
const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(origin+'/app');await p.waitForTimeout(700);assert.equal(await p.locator('html').getAttribute('data-theme'),theme);
await p.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'roster'})));
const opener=p.getByRole('button',{name:'Exibir opções da escala',exact:true});assert.equal(await opener.isVisible(),true);assert.equal(await opener.isEnabled(),true);
assert.equal(await p.getByRole('button',{name:'Compartilhar escala',exact:true}).count(),0,'secondary action is hidden while the dialog is closed');
assert.equal(await p.getByRole('button',{name:'Compartilhar escala',exact:true,includeHidden:true}).count(),1,'loaded owner has exactly one sharing entry');
const sourceBefore=await p.evaluate(()=>{const c=JSON.parse(localStorage.getItem('crewcheck_roster_choice_v1_share-qa'));return {owner:c.owner,roster:c.roster,sourceFileName:c.sourceFileName};});
const monthBefore=await p.locator('.cc-roster-period-label').getAttribute('data-roster-period-month');
await opener.focus();await p.keyboard.press('Enter');let dialog=await openRosterViewOptions(p);
let share=dialog.getByRole('button',{name:'Compartilhar escala',exact:true});assert.equal(await share.isEnabled(),true);await share.focus();assert.equal(await share.evaluate(e=>document.activeElement===e),true);
const shareBox=await share.boundingBox();assert.ok(shareBox&&shareBox.width>=48&&shareBox.height>=48,'sharing retains its dialog touch target');
await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(await opener.evaluate(e=>document.activeElement===e),true,'Escape restores focus to the discovery control');
dialog=await openRosterViewOptions(p);share=dialog.getByRole('button',{name:'Compartilhar escala',exact:true});await share.focus();await p.keyboard.press('Enter');await p.getByRole('heading',{name:'Compartilhar escala',exact:true}).waitFor();await p.getByRole('heading',{name:'QR e link temporário'}).waitFor({state:'visible'});assert.ok(await p.getByRole('heading',{name:'QR e link temporário'}).isVisible());await p.getByText('Revogado',{exact:true}).waitFor({state:'visible'});await p.getByText('Expirado',{exact:true}).waitFor({state:'visible'});assert.equal(await p.locator('.cp-share-result').count(),0);await p.screenshot({path:out+'/'+theme+'-share-empty.png'});
const permissionBefore=await p.locator('.cp-permissions input[type="checkbox"]').evaluateAll(nodes=>nodes.map(e=>({text:e.closest('label').querySelector('strong').textContent,checked:e.checked})));assert.ok(permissionBefore.length>0,'existing consent choices remain available');
assert.equal(writes.filter(x=>x.path==='/api/platform/shares').length,0,'discovery must not create or revoke a share');
await p.locator('.cp-page-head').getByRole('button',{name:'Voltar',exact:true}).click();await p.locator('.cz-app[data-view="roster"] .cc-roster-premium-v1397').waitFor();
assert.equal(await p.locator('.cc-roster-options-dialog').evaluate(d=>d.open),false,'return restores the collapsed secondary controls');
assert.equal(await p.locator('.cc-roster-period-label').getAttribute('data-roster-period-month'),monthBefore,'return keeps the selected publication month');
assert.deepEqual(await p.evaluate(()=>{const c=JSON.parse(localStorage.getItem('crewcheck_roster_choice_v1_share-qa'));return {owner:c.owner,roster:c.roster,sourceFileName:c.sourceFileName};}),sourceBefore,'discovery never rewrites the owner roster or its source');
dialog=await openRosterViewOptions(p);await dialog.getByRole('button',{name:'Compartilhar escala',exact:true}).waitFor();await closeRosterViewOptions(p);
assert.equal(await opener.evaluate(e=>document.activeElement===e),true,'closing the returned dialog preserves reachable focus');
for(const query of ['compartilhar','colega','amigo','pessoas','visitantes','adicionar','escalas compartilhadas']) {await p.evaluate(()=>window.dispatchEvent(new Event('crewcheck:open-menu')));const input=p.getByRole('textbox',{name:'Buscar função',exact:true});await input.fill(query);const nested=p.locator('.cc-menu-nested-results button');assert.ok(await nested.count()>0,query);if(query==='colega'){await p.screenshot({path:out+'/'+theme+'-search-colega.png'});await p.getByRole('button',{name:/Adicionar colega ou amigo/}).click();await p.getByText('Nenhuma conexão ainda.',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Comparar',exact:true}).count(),0);await p.getByRole('textbox',{name:'ID ou e-mail do colega'}).fill('colega@example.invalid');await p.getByRole('button',{name:'Conectar',exact:true}).click();await p.getByText('Colega sintético',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Comparar',exact:true}).count(),0);await p.screenshot({path:out+'/'+theme+'-invitation.png'});} else if(query==='escalas compartilhadas'){await p.getByRole('button',{name:/Comparar escalas de colegas/}).click();await p.getByText('Colega sintético',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Comparar',exact:true}).count(),0);assert.ok(await p.getByText(/comparação não abre a escala completa/).isVisible());} else await p.keyboard.press('Escape');}
assert.equal(writes.filter(x=>x.path==='/api/platform/shares').length,0,'no share is created without explicit confirmation');assert.equal(sent.length,1);assert.deepEqual(sent[0],{email:'colega@example.invalid',chat:true});assert.deepEqual(errors,[]);results.push({theme,queries:7,simulatedInvitations:sent,realAPIRequests:0,emptyOwnerRejectedForeignCache:true,emptyOwnerCanDiscoverPeople:true,loadedOwnerShortcut:true,legacyComplianceWithoutMetrics:true,discoveryViaAccessibleDialog:true,shareTarget:shareBox,permissionBefore,writes,errors});await c.close();}fs.writeFileSync(out+'/report.json',JSON.stringify(results,null,2));console.log('PASS discovery mobile, existing tabs, synthetic invitation, return-to-roster, empty state, both themes');}finally{await b.close();await new Promise(resolve=>server.close(resolve));}})().catch(e=>{console.error(e);process.exit(1)});
