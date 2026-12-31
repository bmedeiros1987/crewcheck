const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm'),http=require('node:http');
const {chooseRosterFormat,assertRosterFormat}=require('./lib/roster-format-controls.cjs');
const {createRequire}=require('node:module'),ts=require('typescript');
const {stabilizeAimsPreAction}=require('./lib/aims-preaction-stability.cjs');
const {installAimsScrollProbe,waitForAimsScrollAffordance}=require('./lib/aims-scroll-affordance.cjs');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const out=path.resolve('artifacts/aims-document-app');fs.mkdirSync(out,{recursive:true});
const source=fs.readFileSync('server.mjs','utf8'),ast=ts.createSourceFile('server.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const responder=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='serveStatic');assert.equal(responder.length,1);
const scope=vm.createContext({guardStaticHtml: require('../server/static-html-guard.mjs').guardStaticHtml,fs,path,Buffer,distDir:path.resolve('dist'),sendJson:(res,status,body)=>{res.writeHead(status);res.end(JSON.stringify(body));}});
vm.runInContext(responder[0].getText(ast)+'\nglobalThis.respond=serveStatic;',scope);
const seedSource=fs.readFileSync('scripts/regression-financial-ui-browser.cjs','utf8'),seedAst=ts.createSourceFile('seed.cjs',seedSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const seed=seedAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='seed');assert.equal(seed.length,1);const seedScope=vm.createContext({});vm.runInContext(seed[0].getText(seedAst)+'\nglobalThis.seed=seed;',seedScope);
const day=(date,flight)=>({date,dayOfWeek:'SYN',type:'FLIGHT',pairingCode:'SYN',dutyReport:'05:00',dutyDebrief:'21:00',legs:[{flightNumber:flight,origin:'BSB',destination:'GRU',departureTime:'08:00',arrivalTime:'09:45',workType:'OP',duration:105,aircraftType:'SYNTHETIC'}],dutyHours:16,flyingHours:1.75,isNextDay:false,hotel:null,base:'BSB',rawText:'SYNTHETIC QA ONLY'});
const roster={crewName:'SYNTHETIC AIMS QA',crewId:'900001',base:'BSB',rank:'CC',airline:'LA',year:2032,month:2,days:[day('01/02/2032','QA1001'),day('29/02/2032','QA9029'),day('16/03/2032','QA3016'),day('31/03/2032','QA3031')],rawText:'SYNTHETIC; NO USER PDF OR TARIFF'};
// Exercise real multi-touch routing in Chromium. Synthetic DOM TouchEvents
// alone cannot detect the browser pinch taking over or an accidental double zoom.
async function checkMobileZoom(page, width, size) {
  const frame = page.locator('.cc-doc-viewport');
  const toolbar = page.locator('.cc-doc-toolbar');
  const reset = toolbar.getByRole('button',{name:'100%',exact:true});
  const output = toolbar.locator('output');
  const painted = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
  const middle = () => frame.evaluate(el => {
    const x = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth/2;
    return [...el.querySelectorAll('.cc-doc-day')].find(day => day.getBoundingClientRect().right > x)?.dataset.rosterIso;
  });
  async function gesture(from, to) {
    await frame.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    await painted();
    const rect = await frame.boundingBox();
    const y = Math.round(rect.y + rect.height/2);
    for(let step=0; step<=6; step++) {
      const points = from.map((origin,id) => ({
        id: id+1, y, x: Math.round(rect.x + rect.width/2 + origin + (to[id]-origin)*step/6),
      }));
      await touch(step ? 'touchMove' : 'touchStart', points);
      await painted();
    }
    await touch('touchEnd',[]);
    await painted();
    assert.equal(await page.evaluate(() => visualViewport.scale),1);
    assert.equal(await page.locator('.cc-doc-detail').count(),0);
  }

  await toolbar.getByRole('button',{name:'Diminuir escala'}).tap();
  await page.locator('.cc-roster-period-label').click();
  await page.getByRole('dialog',{name:'Mês e ano',exact:true}).getByRole('combobox',{name:'Mês',exact:true}).selectOption('2032-03');
  await page.getByRole('dialog',{name:'Mês e ano',exact:true}).getByRole('button',{name:'Ver escala',exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.cc-doc-day').length === 31);
  assert.equal(await output.innerText(),'100%');
  assert.equal(await frame.evaluate(el => el.scrollLeft),0);
  await frame.focus();
  await page.keyboard.press('End');
  for (const viewport of [{width:844,height:width},{width,height:844}]) {
    await page.setViewportSize(viewport);
    await painted();
    assert.ok(await frame.evaluate(el => el.scrollWidth-el.clientWidth-el.scrollLeft<=1),'last day remains reachable on rotation');
  }
  await frame.locator('[data-roster-iso="2032-03-16"]').evaluate(el => el.scrollIntoView({inline:'center',block:'center',behavior:'instant'}));
  await gesture([-32,32],[-120,120]);
  const maximum = parseInt(await output.innerText(),10);
  assert.ok(maximum>100 && maximum<=200);
  assert.equal(size===100,maximum===200);
  assert.ok(await toolbar.getByRole('button',{name:'Ampliar escala'}).isDisabled());
  assert.equal(await middle(),'2032-03-16');
  const geometry = await frame.evaluate(el => ({
    viewport:el.clientWidth, column:el.querySelector('.cc-doc-day').getBoundingClientRect().width,
    controls:[...document.querySelectorAll('.cc-doc-toolbar button')].map(b => b.getBoundingClientRect().toJSON()),
  }));
  assert.ok(geometry.column <= geometry.viewport);
  assert.ok(geometry.controls.every(r => r.width>=44 && r.height>=44 && r.left>=0 && r.right<=width));
  await page.setViewportSize({width:844,height:width});
  await painted();
  assert.equal(await middle(),'2032-03-16');
  await page.setViewportSize({width,height:844});
  await painted();
  assert.equal(await middle(),'2032-03-16');
  await gesture([-120,120],[-20,20]);
  assert.equal(await output.innerText(),'90%');
  assert.ok(await toolbar.getByRole('button',{name:'Diminuir escala'}).isDisabled());
  await frame.evaluate(el => window.scrollBy({top:el.getBoundingClientRect().top-20,behavior:'instant'}));
  await painted();
  await reset.evaluate(el => el.focus({preventScroll:true}));
  assert.ok(await reset.evaluate(el => {
    const bounds=el.getBoundingClientRect();
    return el===document.activeElement && el.tabIndex>=0 && !el.closest('.cc-doc-scaled,.cc-doc-viewport') &&
      el.contains(document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2));
  }),'100% is keyboard accessible and unobscured outside the zoom surface');
  const rect = await reset.boundingBox();
  assert.ok(rect.y>=0 && rect.y+rect.height<844,'reset remains on screen as the page scrolls');
  await reset.tap();
  await painted();
  assert.equal(await output.innerText(),'100%');
  assert.equal(await middle(),'2032-03-16');
  const before = await frame.evaluate(el => el.scrollLeft);
  await gesture([90],[-90]);
  assert.ok(await frame.evaluate(el => el.scrollLeft)>before+80,'native pan advances the month');
  assert.equal(await output.innerText(),'100%');
  await cdp.detach();
  return {maximum,...geometry};
}

const server=http.createServer((req,res)=>scope.respond(req,res,new URL(req.url,'http://localhost')));
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});const cases=[],errors=[];
try{for(const theme of ['light','dark'])for(const size of [100,200])for(const width of [320,390]){
const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'America/Sao_Paulo'});
await context.route('**/*',r=>{const url=new URL(r.request().url());return url.origin!==origin?r.abort():url.pathname.startsWith('/api/')?r.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[]}'}):r.continue();});
await context.addInitScript(installAimsScrollProbe);await context.addInitScript(seedScope.seed,{theme,kind:roster,amount:100,language:'pt'});await context.addInitScript(size=>localStorage.setItem('crewcheck:text-size:v1:financial-ui-qa',String(size)),size);
// A legacy format can be restored, but the persisted zoom is a period
// (day/month). An out-of-range number must never become a canvas transform.
const legacy=theme==='light';
if(legacy)await context.addInitScript(zoom=>localStorage.setItem('crewcheck:roster-layout:v1:financial-ui-qa',JSON.stringify({version:1,layout:'document',zoom})),width === 320 ? 0.09 : 9);
const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/app');await page.locator('.cz-app').waitFor();await page.evaluate(()=>{document.documentElement.style.setProperty('--cc-safe-area-top','24px');window.dispatchEvent(new Event('resize'));});
const viewportMeta=page.locator('meta[name="viewport"]');
const originalViewport=await viewportMeta.getAttribute('content');
const nav=page.locator('body > nav.cz-bottom-nav');
await nav.getByRole('button',{name:'Escala',exact:true}).tap();
const frame=page.locator('.cc-doc-viewport'),toolbar=page.locator('.cc-doc-toolbar');
if(legacy){
  await frame.waitFor();
  assert.equal(await toolbar.locator('output').innerText(),'100%');
  assert.equal(await frame.locator('.cc-doc-sheet').evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).a),1);
  assert.equal(await page.locator('.cc-doc-day').count(),29);
}
await chooseRosterFormat(page,'aims');await page.locator('.cc-doc-sheet').waitFor();assert.equal(await page.locator('.cc-doc-day').count(),29);
const readingViewport = await viewportMeta.getAttribute('content');
assert.doesNotMatch(readingViewport, /maximum-scale\s*=\s*1(?:\.0+)?\s*(?:,|$)/i);
await page.locator('.cc-doc-viewport').scrollIntoViewIfNeeded();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const canvasClearance=await page.locator('.cc-doc-viewport').evaluate(el=>{const r=el.getBoundingClientRect(),h=document.querySelector('.cz-global-header').getBoundingClientRect(),f=document.querySelector('body > nav.cz-bottom-nav').getBoundingClientRect();return {top:r.top,bottom:r.bottom,headerBottom:h.bottom,footerTop:f.top};});assert.ok(canvasClearance.top>=canvasClearance.headerBottom-1&&canvasClearance.bottom<=canvasClearance.footerTop+1,JSON.stringify({theme,size,width,canvasClearance}));
await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));const head=await page.locator('.cz-global-header').boundingBox();assert.equal(await page.locator('.cz-global-header .cz-logo').isVisible(),true);assert.equal(await page.locator('.cz-global-header .cz-brand-lockup small').isVisible(),size===100,'Decorative tagline is omitted at enlarged mobile font; core logo stays visible');
const focusBounds=[];for(const zoomLabel of ['Diminuir escala','100%']){await page.getByRole('button',{name:zoomLabel,exact:true}).click();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));if(zoomLabel==='100%'){await page.locator('.cc-doc-viewport').focus();await page.keyboard.press('End');assert.ok(await page.locator('.cc-doc-viewport').evaluate(e=>e.scrollLeft>2000));}
// Read-only native event evidence: retain the pre-action baseline and 1px assertions.
await page.evaluate(()=>{if(window.__aimsNativeTraceInstalled){window.__aimsNativeTrace=[];return;}window.__aimsNativeTraceInstalled=true;window.__aimsNativeTrace=[];for(const name of ['pointerdown','mousedown','focus','focusin','pointerup','mouseup','click','scroll'])document.addEventListener(name,event=>{const frame=document.querySelector('.cc-doc-viewport'),target=event.target;window.__aimsNativeTrace.push({event:name,y:scrollY,left:frame?.scrollLeft,top:frame?.scrollTop,active:document.activeElement?.getAttribute('data-roster-event-id')||document.activeElement?.className||document.activeElement?.tagName,target:target?.getAttribute?.('data-roster-event-id')||target?.className||target?.tagName,at:performance.now()});},{capture:true,passive:true});});
await page.locator('.cc-doc-token button').filter({hasText:'QA9029'}).scrollIntoViewIfNeeded();
// Complete the initiated native scroll before requiring a frozen position. The
// existing bounded stabilizer rejects layout/zoom shifts and perpetual motion.
const preparation=await page.evaluate(stabilizeAimsPreAction);
console.log('AIMS stable preparation',JSON.stringify({theme,size,width,zoomLabel,...preparation}));
// The floating arrow has zero flow contribution. Its observable update must now
// complete without any further layout/scroll movement, before the strict baseline.
const affordance=await page.evaluate(waitForAimsScrollAffordance);console.log('AIMS observable scroll affordance',JSON.stringify({theme,size,width,zoomLabel,...affordance}));
const preparedBeforePointerAction=await page.evaluate(()=>({y:scrollY,left:document.querySelector('.cc-doc-viewport').scrollLeft,top:document.querySelector('.cc-doc-viewport').scrollTop,zoom:document.querySelector('.cc-doc-toolbar output').textContent}));
await page.locator('.cc-doc-token button').filter({hasText:'QA9029'}).evaluate(el=>{window.__qaAimsActivationPosition=null;el.addEventListener('click',()=>{window.__qaAimsActivationPosition={y:scrollY,left:document.querySelector('.cc-doc-viewport').scrollLeft,top:document.querySelector('.cc-doc-viewport').scrollTop,zoom:document.querySelector('.cc-doc-toolbar output').textContent};},{capture:true,once:true});});
await page.locator('.cc-doc-token button').filter({hasText:'QA9029'}).click();
const activated=await page.evaluate(()=>window.__qaAimsActivationPosition);assert.ok(activated,'native activation snapshot must precede the real open handler');const before=preparedBeforePointerAction;
assert.ok(Math.abs(activated.y-before.y)<=1,'real click must not move the prepared window baseline');
assert.ok(Math.abs(activated.left-before.left)<=1,'real click must not move prepared horizontal pan');
assert.ok(Math.abs(activated.top-before.top)<=1,'real click must not move prepared vertical pan');
assert.equal(activated.zoom,before.zoom,'real click must preserve prepared zoom');
console.log('AIMS activation snapshot',JSON.stringify({theme,size,width,zoomLabel,preparedBeforePointerAction,activated}));await page.locator('.cc-doc-detail').waitFor();await page.waitForFunction(()=>document.querySelector('.cc-doc-detail')===document.activeElement);assert.match(await page.locator('.cc-doc-detail').innerText(),/QA9029/);
const detail=await page.locator('.cc-doc-detail').boundingBox(),pinned=await page.locator('.cz-global-header').boundingBox();assert.ok(detail.y>=pinned.y+pinned.height-1,'selected details start below visible header content and safe area');assert.equal(await page.locator('.cc-doc-detail').evaluate(el=>el===document.activeElement),true);
// Exercise late ancestor movement too: exact scroll/zoom must survive animation completion.
const movingAncestor=width===320&&size===200&&theme==='light';
if(movingAncestor)await page.locator('.cc-doc-viewport').evaluate(el=>el.animate([{transform:'translateY(0)'},{transform:'translateY(-20px)'}],{duration:120,fill:'forwards'}));
await page.keyboard.press('Escape');
if(movingAncestor)await page.locator('.cc-doc-viewport').evaluate(el=>Promise.allSettled(el.getAnimations().map(a=>a.finished)));
await page.waitForFunction(()=>document.activeElement?.matches('.cc-doc-token button')&&document.activeElement.textContent.includes('QA9029'));assert.equal(await page.locator('.cc-doc-detail').count(),0);
await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const nativeTrace=await page.evaluate(()=>window.__aimsNativeTrace);console.log('AIMS native event trace',JSON.stringify({theme,size,width,zoomLabel,preparedBeforePointerAction,activated,nativeTrace}));fs.appendFileSync(path.join(out,'native-event-trace.jsonl'),JSON.stringify({theme,size,width,zoomLabel,preparedBeforePointerAction,activated,nativeTrace})+'\n');
const after=await page.evaluate(()=>({y:scrollY,left:document.querySelector('.cc-doc-viewport').scrollLeft,top:document.querySelector('.cc-doc-viewport').scrollTop,zoom:document.querySelector('.cc-doc-toolbar output').textContent}));assert.ok(Math.abs(after.y-before.y)<=1,JSON.stringify({theme,size,width,zoomLabel,before,activated,after}));assert.ok(Math.abs(after.left-before.left)<=1);assert.ok(Math.abs(after.top-before.top)<=1);assert.equal(after.zoom,before.zoom);
const openerBounds=await page.locator('.cc-doc-token button').filter({hasText:'QA9029'}).evaluate(el=>{const r=el.getBoundingClientRect(),h=document.querySelector('.cz-global-header').getBoundingClientRect(),f=document.querySelector('body > nav.cz-bottom-nav').getBoundingClientRect();return {top:r.top,bottom:r.bottom,safeTop:Math.max(0,h.bottom),safeBottom:Math.min(innerHeight,f.top),headerTop:h.top,headerDocumentY:h.top+scrollY,headerPosition:getComputedStyle(document.querySelector('.cz-global-header')).position};});
if(movingAncestor){assert.ok(openerBounds.top>=openerBounds.safeTop+12-1&&openerBounds.bottom<=openerBounds.safeBottom-12+1,'returned focused opener stays visible after ancestor animation');assert.equal(openerBounds.headerPosition,'relative','global header follows normal document flow');assert.ok(Math.abs(openerBounds.headerDocumentY-head.y)<=1,'ancestor animation must preserve the header document position while the page scrolls');}
const bounds={preparedBeforePointerAction,before,activated,after,movingAncestor,openerBounds};focusBounds.push({zoomLabel,...bounds});
}
await page.locator('body > nav.cz-bottom-nav > button').last().click();await page.locator('.cz-menu-overlay').waitFor();await page.keyboard.press('Escape');await page.locator('.cz-menu-overlay').waitFor({state:'detached'});await assertRosterFormat(page,'aims');
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.screenshot({path:path.join(out,theme+'-'+size+'-'+width+'.png'),fullPage:true});const gestures=theme==='dark' ? await checkMobileZoom(page,width,size) : null;
// Leaving AIMS must restore the shell exactly, both within Escala and on
// navigation to another screen. Also exercise a fresh mount after the switch.
await chooseRosterFormat(page,'cards');
await frame.waitFor({state:'detached'});
assert.equal(await viewportMeta.getAttribute('content'),originalViewport);
await chooseRosterFormat(page,'aims');
await frame.waitFor();
assert.equal(await viewportMeta.getAttribute('content'),readingViewport);
assert.equal(await toolbar.locator('output').innerText(),'100%');
await nav.getByRole('button',{name:'FlightDeck',exact:true}).tap();
await frame.waitFor({state:'detached'});
assert.equal(await viewportMeta.getAttribute('content'),originalViewport);
cases.push({theme,size,width,legacy,gestures,viewportRestored:true,canvasClearance,focusBounds,monthDays:29,exactLastEvent:true,header:head,detailBelowHeader:true,menuRecovery:true,synthetic:true});await context.close();
}assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({head:require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),cases,errors,scope:'Compiled real app, original header/menu/canonical engine; synthetic roster/account only; Chromium emulation, not physical Android'},null,2));console.log('PASS real app document:8 viewport/theme/font cases, leap-month last event, safe-area/header clearance, exact position/zoom return, menu recovery, legacy zoom, pinch, pan, rotation and viewport restoration');
}finally{await browser.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
