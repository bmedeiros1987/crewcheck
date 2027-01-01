import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const {captureRosterGeometry}=createRequire(import.meta.url)('./lib/roster-geometry-diagnostics.cjs');

// Full prepared app, built-in fictional demo, fixture APIs; no real account/API.
const require = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url);
const { chromium } = require('playwright');
const dist = path.resolve('dist');
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/fixture-peer.html') return res.end('<title>Storage fixture</title>');
  const file = path.resolve(dist, '.' + (pathname === '/app' ? '/index.html' : pathname));
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
const results = [];

// Fixture positioning is separate from the arrow gate: one instant request,
// exact destination and unchanged geometry, bounded by Node's real clock.
// It neither reads nor waits for the arrow, and never scrolls a second time.
async function prepareRosterScroll(page, target) {
  let timer,expired=false;
  const live=()=>{if(expired)throw Error('Roster scroll preparation exceeded 2000ms');};
  const operation = async () => {
    const initial = await page.evaluate(target => {
      const root = document.scrollingElement;
      return { max: root.scrollHeight - root.clientHeight, motion: matchMedia('(prefers-reduced-motion: reduce)').matches, behavior: getComputedStyle(root).scrollBehavior, target };
    }, target);
    assert.equal(initial.motion, true, 'reduced-motion preparation must be applied');
    assert.equal(initial.behavior, 'auto', 'effective reduced-motion scroll style must be applied');
    assert.ok(initial.max >= target, 'fixture cannot reach requested scroll destination '+JSON.stringify(initial));
    const read = phase => {live();return page.evaluate(phase => {
      const root = document.scrollingElement, header = document.querySelector('.cz-app > .cz-global-header'), host = header?.closest('.cz-app');
      const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width, r.height]; };
      return { phase, focus: document.activeElement?.tagName+':'+(document.activeElement?.getAttribute('aria-label')||''), dialogOpen: Boolean(document.querySelector('dialog[open], [aria-modal="true"]')), x: scrollX, y: scrollY, rootTop: root.scrollTop, max: root.scrollHeight-root.clientHeight, doc: root.scrollHeight, host: host?.getBoundingClientRect().height,
        anchors: [header, document.querySelector('.cc-roster-options-trigger'), document.querySelector('[data-roster-iso]')].map(box),
        ancestors: header ? [...function*(el) { while(el) { yield el; el=el.parentElement; } }(header.parentElement)].map(el=>[el.tagName,el.scrollLeft,el.scrollTop,el.scrollHeight,el.clientHeight]) : [] };
    }, phase);};
    // Finish prior UI focus/scroll work BEFORE positioning. This polls
    // geometry, never the arrow, and never repeats a positioning command.
    let previous=await read('settling'),stable=0,settlingSamples=0;
    const observedPositions=[previous.y];
    while(stable<5){
      live();await new Promise(resolve=>setTimeout(resolve,50));
      const current=await read('settling');live();settlingSamples+=1;
      if(current.y!==observedPositions.at(-1))observedPositions.push(current.y);
      stable=JSON.stringify(current)===JSON.stringify(previous)?stable+1:0;previous=current;
    }
    live();await page.evaluate(target => scrollTo({ left: 0, top: target, behavior: 'instant' }), target);
    live();const baseline = await read('positioned');
    assert.equal(baseline.x, 0, 'fixture horizontal scroll is zero');
    assert.equal(baseline.y, target, 'single preparation request must reach its destination');
    assert.equal(baseline.rootTop, target, 'document is the actual fixture scroller');
    for (let sample=0; sample<4; sample+=1) {
      live();await new Promise(resolve=>setTimeout(resolve,25));
      live();assert.deepEqual(await read('positioned'),baseline,'fixture scroll/layout changed during preparation');
    }
    return {...baseline,settlingSamples,observedPositions};
  };
  try { return await Promise.race([operation(),new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('Roster scroll preparation exceeded 2000ms'));},2000);})]); }
  finally { expired=true;clearTimeout(timer); }
}

// Measurement starts after top preparation, before the single normalized80
// stimulus. No further scrolling/settling is allowed; observed excursions fail
// even after returning to baseline. Sampling does not prove unobserved states.
function beginRosterArrowWindow({target}={}) {
  const root=document.scrollingElement,header=document.querySelector('.cz-app > .cz-global-header'),host=header.closest('.cz-app');
  const anchors=[...host.children].filter(el=>!el.classList.contains('cc-back-to-top'));
  const box=el=>{const r=el.getBoundingClientRect();return r.width||r.height?[r.left+scrollX,r.top+scrollY,r.width,r.height]:[0,0,0,0];};
  const read=()=>({scroll:[scrollX,scrollY,root.scrollTop],extent:[root.scrollHeight,host.getBoundingClientRect().height,host.scrollHeight],anchors:anchors.map(box),
    ancestors:[...function*(el){while(el){yield el;el=el.parentElement;}}(header.parentElement)].map(el=>[el.tagName,el.scrollLeft,el.scrollTop,el.scrollHeight,el.clientHeight])});
  const baseline=read();
  // Normalize ONLY the deliberate document stimulus, keeping content geometry
  // from BEFORE it. Arrow-induced shifts cannot become an accepted baseline.
  if(target!==undefined){
    if(root.scrollHeight-root.clientHeight<target)throw Error('Arrow stimulus cannot reach requested destination');
    baseline.scroll=[0,target,target];
    const ancestors=[...function*(el){while(el){yield el;el=el.parentElement;}}(header.parentElement)];
    baseline.ancestors=baseline.ancestors.map((row,index)=>ancestors[index]===root?[row[0],0,target,row[3],row[4]]:row);
  }
  let violation=null,samples=0,frames=0,frame=0,active=true;
  const check=()=>{samples+=1;const current=read();if(JSON.stringify(current)!==JSON.stringify(baseline)&&!violation)violation={baseline,current};};
  const tick=()=>{if(!active)return;frames+=1;check();frame=requestAnimationFrame(tick);};
  document.addEventListener('scroll',check,true);frame=requestAnimationFrame(tick);
  window.__rosterArrowWindow={read:()=>({baseline,current:read(),violation,samples,frames}),finish:()=>{check();active=false;cancelAnimationFrame(frame);document.removeEventListener('scroll',check,true);return {violation,samples,frames};}};
  if(target!==undefined)scrollTo({left:0,top:target,behavior:'instant'});
  check();return window.__rosterArrowWindow.read();
}
// Real browser, synthetic documents: these counterproofs run in the same engine
// as the app gate, not in a mock scroll implementation used to claim success.
async function verifyRosterScrollPreparation(browser) {
  const fixture = async (short=false,reduce=true) => {
    const page=await browser.newPage({viewport:{width:320,height:640}});
    await page.clock.install({time:new Date('2034-01-14T15:00:00Z')});
    await page.setContent(`<!doctype html><style>html{scroll-behavior:smooth}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}</style><main class="cz-app"><header class="cz-global-header"><button class="cc-roster-options-trigger">SYNTHETIC</button></header><article data-roster-iso="2034-01-15" style="height:${short?100:5000}px">SYNTHETIC</article></main>`);
    assert.equal(await page.evaluate(()=>document.compatMode),'CSS1Compat','preparation counterproof uses the app standards-mode document');
    await page.emulateMedia({reducedMotion:reduce?'reduce':'no-preference'});
    await page.evaluate(()=>{window.__preparationRequests=0;const original=scrollTo;window.scrollTo=function(...args){window.__preparationRequests+=1;return original.apply(this,args);};});
    return page;
  };
  let page=await fixture(false,false);
  try {
    await page.evaluate(()=>scrollTo({top:600,behavior:'instant'}));
    const old=await page.evaluate(()=>{scrollTo(0,0);return {y:scrollY,behavior:getComputedStyle(document.scrollingElement).scrollBehavior};});
    assert.equal(old.behavior,'smooth');assert.notEqual(old.y,0,'old smooth positioning returns before its destination');
    await page.emulateMedia({reducedMotion:'reduce'});
    await prepareRosterScroll(page,0);await prepareRosterScroll(page,80);await prepareRosterScroll(page,0);await prepareRosterScroll(page,80);
    assert.equal(await page.evaluate(()=>window.__preparationRequests),6,'four preparations issue exactly four requests on first/repeated iterations');
  } finally { await page.close(); }
  page=await fixture();
  try {
    let moved=false;
    const pendingScroll={evaluate:async(fn,arg)=>{const value=await page.evaluate(fn,arg);if(value?.phase==='settling'&&!moved){moved=true;await page.evaluate(()=>scrollTo({top:27,behavior:'instant'}));}return value;}};
    const prepared=await prepareRosterScroll(pendingScroll,0);
    assert.deepEqual(prepared.observedPositions,[0,27]);assert.equal(prepared.y,0);
    assert.equal(await page.evaluate(()=>window.__preparationRequests),2,'one injected pending move and one preparation request');
  } finally { await page.close(); }
  page=await fixture();
  try {
    let samples=0,positioned=0;const pending=new Set();
    const neverSettles={evaluate:(fn,arg)=>{
      const task=(async()=>{const value=await page.evaluate(fn,arg);if(value?.phase==='settling'){samples+=1;await page.evaluate(top=>scrollTo({top,behavior:'instant'}),samples%2?27:28);}if(value?.phase==='positioned')positioned+=1;return value;})();
      pending.add(task);return task.finally(()=>pending.delete(task));
    }};
    await assert.rejects(()=>prepareRosterScroll(neverSettles,0),/preparation exceeded 2000ms/);
    // A dispatched browser read cannot be recalled. Drain only that work, then
    // prove the expired preparation schedules no new reads or positioning.
    await Promise.allSettled([...pending]);const stoppedAt=samples;
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(samples,stoppedAt,'expired preparation stops polling');assert.equal(positioned,0,'expired preparation never positions later');
    assert.equal(await page.evaluate(()=>scrollY===27||scrollY===28),true);
  } finally { await page.close(); }
  page=await fixture(true);
  try { await assert.rejects(()=>prepareRosterScroll(page,80),/fixture cannot reach/);assert.equal(await page.evaluate(()=>window.__preparationRequests),0); }
  finally { await page.close(); }
  page=await fixture();
  try {
    await page.evaluate(()=>{window.scrollTo=()=>{window.__preparationRequests+=1;};});
    await assert.rejects(()=>prepareRosterScroll(page,80),/single preparation request must reach/);
    assert.equal(await page.evaluate(()=>window.__preparationRequests),1,'unreachable destination is not retried');
  } finally { await page.close(); }
  page=await fixture();
  try {
    let drifted=false;
    const externalDrift={evaluate:async(fn,arg)=>{const value=await page.evaluate(fn,arg);if(value?.phase==='positioned'&&!drifted){drifted=true;await page.evaluate(()=>scrollTo({top:81,behavior:'instant'}));}return value;}};
    await assert.rejects(()=>prepareRosterScroll(externalDrift,80),/changed during preparation/);
    assert.equal(await page.evaluate(()=>window.__preparationRequests),2,'one request plus injected external drift, no preparation retry');
  } finally { await page.close(); }
  page=await fixture();
  try {
    await prepareRosterScroll(page,80);await page.evaluate(beginRosterArrowWindow);
    await page.evaluate(()=>scrollTo({top:81,behavior:'instant'}));await new Promise(resolve=>setTimeout(resolve,50));
    await page.evaluate(()=>scrollTo({top:80,behavior:'instant'}));await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(await page.evaluate(()=>scrollY),80);
    const moved=await page.evaluate(()=>window.__rosterArrowWindow.finish());assert.ok(moved.violation,'strict window rejects movement even after return');
    await page.evaluate(beginRosterArrowWindow);await page.evaluate(()=>document.querySelector('.cz-app').style.paddingTop='1px');await new Promise(resolve=>setTimeout(resolve,50));
    await page.evaluate(()=>document.querySelector('.cz-app').style.paddingTop='');await new Promise(resolve=>setTimeout(resolve,50));
    const changed=await page.evaluate(()=>window.__rosterArrowWindow.finish());assert.ok(changed.violation,'strict window rejects layout changes even after restoration');
  } finally { await page.close(); }
  page=await fixture();
  try {
    await prepareRosterScroll(page,0);
    await page.evaluate(()=>{const original=scrollTo;window.scrollTo=function(...args){const result=original.apply(this,args);document.querySelector('.cz-app').style.transform='translateY(1px)';return result;};});
    const shifted=await page.evaluate(beginRosterArrowWindow,{target:80});
    assert.deepEqual(shifted.current.extent,shifted.baseline.extent,'transition counterproof deliberately preserves document/host heights');
    assert.ok(shifted.violation,'content shifted during arrow transition is rejected before it can enter the baseline');
    await page.evaluate(()=>window.__rosterArrowWindow.finish());
  } finally { await page.close(); }
  results.push('scroll preparation counterproofs: pending27 settles before one request; deadline stops unsettled work; insufficient extent/no-op/post-request1px and strict movement/layout rejection');
}

// Reuse this compiled-app browser job. Real published-clock proof and period modal
// layout are exercised with a synthetic overnight flight, not snapshots of a real account.
async function verifyFlightDeckLayoutBoundaries(browser, origin) {
  const ts = createRequire(import.meta.url)('typescript');
  const ast = ts.createSourceFile('fixture.cjs', fs.readFileSync('scripts/regression-financial-payment-preview.cjs', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const seed = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'seed');
  assert(seed, 'reuse the existing synthetic account/roster seed');
  const flight = (date, report, departure, arrival, finish, code, origin, destination, isNextDay = false) => ({
    date, year: 2032, month: Number(date.split('/')[1]), type: 'VOO', base: 'BSB', pairingCode: code,
    dutyReport: report, dutyDebrief: finish, dutyReportSource: 'published', dutyDebriefSource: 'published', isNextDay,
    legs: [{ flightNumber: code, origin, destination, departureTime: departure, arrivalTime: arrival, presentationTime: report, workType: 'OP', aircraftType: 'A320', isNextDay }],
    rawText: 'SYNTHETIC UI QA ONLY',
  });
  const kind = { year: 2032, month: 2, base: 'BSB', rank: 'CC', airline: 'LA', crewName: 'SYNTHETIC DESIGN', crewId: 'SYNTHETIC', rawText: 'SYNTHETIC UI QA ONLY', days: [
    flight('30/01/2032','02:10','02:50','07:30','08:00','QA9100','BSB','GRU'),
    flight('31/01/2032','02:10','02:50','07:30','08:00','QA9101','GRU','BSB'),
    flight('01/02/2032','02:10','02:50','07:30','08:00','QA9102','BSB','GRU'),
    flight('02/02/2032','20:30','22:00','00:30(+1)','01:00(+1)','QA9301','GRU','BSB',true),
    flight('04/02/2032','08:10','09:30','11:00','11:30','QA9302','BSB','REC'),
    { date:'05/02/2032', year:2032, month:2, type:'DO', pairingCode:'DO', base:'BSB', legs:[], rawText:'SYNTHETIC' },
    { date:'06/02/2032', year:2032, month:2, type:'DH', pairingCode:'DH', base:'BSB', legs:[], rawText:'SYNTHETIC' },
    flight('08/02/2032','09:00','10:00','11:30','12:00','QA9303','BSB','GRU'),
  ] };
  const settle = async page => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const animation of document.getAnimations()) if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) try { animation.finish(); } catch {}
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.waitForTimeout(120);
  };
  const navigate = async (page, view, selector) => {
    await page.evaluate(view => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: view })), view);
    await page.locator(selector).first().waitFor();
    await page.evaluate(() => scrollTo({ top: 0, left: 0, behavior: 'instant' }));
    await settle(page);
  };
  for (const [width,height,size] of [[390,844,100],[320,640,200]]) for (const theme of ['light','dark']) {
    const context = await browser.newContext({ viewport: {width,height}, locale:'pt-BR', timezoneId:'America/Sao_Paulo', serviceWorkers:'block', reducedMotion:'reduce' });
    try {
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.startsWith('/api/')) return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[],"enabled":false}'});
        return route.request().method()==='GET' ? route.continue() : route.abort();
      });
      await context.addInitScript({content:'('+seed.getText(ast)+')('+JSON.stringify({theme,kind,amount:100,history:[],salaryBase:2900,homeMode:'standard',language:'pt'})+');'});
      await context.addInitScript(() => { window.Notification=class{static permission='denied';constructor(){throw Error('Synthetic fixture forbids notification');}}; });
      const page=await context.newPage(), errors=[];
      page.on('pageerror', error=>errors.push(error.message)); await page.goto(origin+'/app');
      await page.locator('.cz-app').waitFor();
      if(size!==100){ await navigate(page,'settings','#cc-text-size'); await page.locator('#cc-text-size').selectOption(String(size)); }
      await navigate(page,'cockpit','.cc-flydeck-facts');
      assert.equal(await page.locator('.cc-flydeck-program h2').innerText(),'QA9301','hero shows the exact synthetic overnight flight');
      const facts=page.locator('.cc-flydeck-facts'); await facts.scrollIntoViewIfNeeded(); await settle(page);
      const clocks=await facts.evaluate(el=>({
        columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,
        rows:[...el.children].map(cell=>{
          const bounds=cell.getBoundingClientRect(), value=cell.querySelector('strong'), range=document.createRange();
          range.selectNodeContents(value);
          const marker=[...cell.querySelectorAll('abbr[aria-label="dia seguinte"]')].map(x=>x.textContent);
          const ink=[...range.getClientRects()].filter(r=>r.width&&r.height);
          return {value:value.innerText, text:cell.innerText, marker, lines:new Set(ink.map(r=>Math.round(r.top))).size,
            contained:ink.every(r=>r.left>=bounds.left-1&&r.right<=bounds.right+1&&r.top>=bounds.top-1&&r.bottom<=bounds.bottom+1)};
        }),
      }));
      const contextLabel=JSON.stringify({width,height,size,theme,clocks});
      assert.equal(clocks.columns,size===200?1:2,contextLabel);
      assert.deepEqual(clocks.rows.slice(0,3).map(row=>row.value),['20:30','22:00','00:30'],contextLabel);
      assert.deepEqual(clocks.rows.slice(0,3).map(row=>row.marker),[[],[],['+1']],contextLabel);
      assert(clocks.rows.slice(0,3).every(row=>row.lines===1&&row.contained),contextLabel);
      assert.match(clocks.rows[3].text,/Não confirmado/,'unknown gate stays legible and explicit');
      await navigate(page,'roster','.cc-roster-period-navigation');
      const trigger=page.locator('.cc-roster-period-label'), original=await trigger.getAttribute('data-roster-period-month');
      const modal=page.getByRole('dialog',{name:'Mês e ano',exact:true});
      await trigger.click();await modal.waitFor();await settle(page);
      const geometry=await modal.evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight,centerX:Math.abs((innerWidth-r.width)/2-r.x),centerY:Math.abs((innerHeight-r.height)/2-r.y),overflow:el.scrollWidth-el.clientWidth,focus:document.activeElement?.tagName};});
      assert(geometry.centerX<=1&&geometry.centerY<=1&&geometry.overflow<=1&&geometry.x>=0&&geometry.y>=0&&geometry.x+geometry.width<=width+1&&geometry.y+geometry.height<=height+1&&geometry.focus==='SELECT',JSON.stringify({width,height,size,theme,geometry}));
      const month=modal.getByRole('combobox',{name:'Mês',exact:true});
      const options=await month.locator('option').evaluateAll(items=>items.map(item=>item.value));
      const different=options.find(value=>value!==original);assert(different,'fixture actually offers a different month');
      await month.selectOption(different);assert.equal(await trigger.getAttribute('data-roster-period-month'),original,'draft selection is not applied');
      await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});assert.equal(await trigger.getAttribute('data-roster-period-month'),original);assert(await trigger.evaluate(el=>el===document.activeElement),'cancel restores focus');
      await trigger.click();await modal.waitFor();await modal.getByRole('combobox',{name:'Mês',exact:true}).selectOption(different);
      await modal.getByRole('button',{name:'Ver escala',exact:true}).click();await modal.waitFor({state:'hidden'});assert.equal(await trigger.getAttribute('data-roster-period-month'),different);assert(await trigger.evaluate(el=>el===document.activeElement),'confirmation restores focus');
      await page.getByRole('button',{name:'Hoje',exact:true}).click();await settle(page);
      assert.equal(await trigger.getAttribute('data-roster-period-month'),'2032-02','Hoje returns to the controlled current month');
      await page.evaluate(()=>scrollTo({top:360,left:0,behavior:'instant'}));await settle(page);
      const scroll=await page.evaluate(()=>({y:scrollY,headerBottom:document.querySelector('.cz-global-header').getBoundingClientRect().bottom,footerBottom:document.querySelector('body > nav.cz-bottom-nav').getBoundingClientRect().bottom,viewport:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth}));
      assert(scroll.y>100&&scroll.headerBottom<0&&scroll.footerBottom<=scroll.viewport+1&&scroll.overflow<=0,JSON.stringify({width,height,size,theme,scroll}));
      assert.deepEqual(errors,[]);
      results.push(`FlightDeck published +1 / whole clocks + centered period dialog / actual month / Hoje / focus / scroll: ${width}x${height}, ${theme}, ${size}%`);
    } finally { await context.close(); }
  }
}

try {
  await verifyFlightDeckLayoutBoundaries(browser, origin);
  await verifyRosterScrollPreparation(browser);
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'pt-BR' });
  let maintenanceRequests = 0;
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/maintenance/status') maintenanceRequests++;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, enabled: false, items: [], notices: [], data: [], user: null }) });
    }
    return route.continue();
  });
  const page = await context.newPage();
  // The demo roster starts tomorrow and spans five days in the month of its first
  // day; near month end its last day leaves the AIMS view. Pin a mid-month instant.
  await page.clock.install({ time: new Date('2034-01-14T12:00:00-03:00') });
  await page.addInitScript(() => {
    localStorage.setItem('crewcheck_demo_mode_seen', '1');
    localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1');
    sessionStorage.setItem('crewcheck_demo_active', '1');
    sessionStorage.setItem('crewcheck_initial_view', 'roster');
  });
  await page.goto(origin + '/app');
  if(process.env.ROSTER_FALLBACK_FONT){assert.equal(process.env.ROSTER_FALLBACK_FONT,'DejaVu Sans');await page.addStyleTag({content:'html body #root .cz-app[data-version] .cc-roster-flight-grid-v1397 small{font-family:"DejaVu Sans"!important}'});}
  // Direct controls retain the existing guest/account preference contract.
  const viewReady=async()=>{if(!await page.locator('.cc-roster-options-dialog').evaluate(d=>d.open))await page.getByRole('button',{name:'Exibir opções da escala',exact:true}).click();await page.locator('section.cc-roster-view-options').waitFor();};
  const pick=async value=>{await viewReady();await page.locator(`[data-roster-layout-choice="${value}"]`).click();};
  await viewReady();
  const peer = await context.newPage();
  await peer.goto(origin + '/fixture-peer.html');
  const sync = async () => { await page.waitForTimeout(100); };
  const expectLayout = async (expected, label) => {
    await page.waitForFunction(expected => document.querySelector(`[data-roster-layout-choice="${expected}"]`)?.getAttribute('aria-pressed') === 'true',expected);
    await viewReady();
    assert.equal(await page.locator(`[data-roster-layout-choice="${expected}"]`).getAttribute('aria-pressed'), 'true', label);
    results.push(label);
  };
  for (const layout of ['aims', 'calendar']) {
    await viewReady();
    await pick(layout);
    if (layout === 'aims') {
      // The single AIMS mode uses the document overview.
      const activities = page.locator('.cc-doc-token button');
      await activities.nth(8).waitFor();
      assert.equal(await activities.count(), 9, 'real demo AIMS activities');
    }
    await page.clock.fastForward(1500);
    await peer.evaluate(() => localStorage.setItem('fixture:unrelated-refresh', String(Date.now())));
    await expectLayout(layout, `guest ${layout}: unrelated cross-tab storage preserves selection`);
    const before = maintenanceRequests;
    await page.clock.fastForward(65_000);
    await expectLayout(layout, `guest ${layout}: retained across minute timers`);
    assert(maintenanceRequests > before, 'maintenance minute interval exercised');
    assert.match(await page.locator('.cc-roster-layout-status').innerText(), /nesta sessão/);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('crewcheck:roster-layout:')).length), 0, 'guest never persisted as an account');
    await viewReady();
    await page.getByRole('button', { name: 'Restaurar padrão', exact: true }).click();
    await expectLayout('cards', `guest ${layout}: explicit reset`);
  }
  const owner = async id => {
    await peer.evaluate(id => id ? localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id, name: id, email: `${id}@example.invalid` })) : localStorage.removeItem('crewcheck_auth_user'), id);
    await sync();
  };
  await owner('fixture-A');
  await expectLayout('cards', 'account A starts isolated');
  await viewReady();
  await pick('aims');
  await owner('fixture-B');
  await expectLayout('cards', 'account B does not inherit A');
  await viewReady();
  await pick('calendar');
  await page.clock.fastForward(65_000);
  await expectLayout('calendar', 'account B survives minute timers');
  await owner('fixture-A');
  await expectLayout('aims', 'account A restored');
  await peer.evaluate(() => localStorage.setItem('crewcheck:roster-layout:v1:fixture-A', JSON.stringify({ version: 1, layout: 'list', zoom: 'month' })));
  await expectLayout('list', 'same account preference sync');
  await peer.evaluate(() => localStorage.removeItem('crewcheck:roster-layout:v1:fixture-A'));
  await expectLayout('cards', 'same account storage reset');
  await owner('fixture-B');
  await expectLayout('calendar', 'account B preference untouched');
  await owner(null);
  await expectLayout('cards', 'logout does not inherit account B');
  await viewReady();
  await pick('calendar');
  await peer.evaluate(() => localStorage.clear());
  await expectLayout('cards', 'storage clear resets visitor');
  const clockLabelFonts=new Map();
  const screenshots=path.resolve(process.env.ROSTER_SESSION_EVIDENCE||'artifacts/roster-layout-session');fs.mkdirSync(screenshots,{recursive:true});
  for(const width of [320,390,1440])for(const height of [640,900])for(const theme of ['light','dark'])for(const scale of [1,2]){
    await page.setViewportSize({width,height});
    await page.evaluate(({theme,scale})=>{localStorage.setItem('crewcheck_theme_mode',theme);window.dispatchEvent(new StorageEvent('storage',{key:'crewcheck_theme_mode'}));document.documentElement.dataset.crewTextSize=String(scale*100);document.documentElement.style.setProperty('--cc-text-scale',String(scale));},{theme,scale});
    await page.waitForFunction(theme=>document.documentElement.dataset.crewTheme===theme&&document.documentElement.dataset.crewcheckTheme===theme,theme);
    const appearance=await page.getByRole('button',{name:'Exibir opções da escala',exact:true}).evaluate(e=>({effective:document.documentElement.dataset.crewTheme,legacy:document.documentElement.dataset.crewcheckTheme,color:getComputedStyle(e).color,background:getComputedStyle(e).backgroundColor}));
    assert.equal(appearance.effective,theme,'real theme runtime must apply requested appearance');assert.equal(appearance.legacy,theme,'theme aliases must agree before accepting visual evidence');
    const luminance=color=>{const channels=color.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return channels.reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);};
    const ink=luminance(appearance.color),surface=luminance(appearance.background),contrast=(Math.max(ink,surface)+.05)/(Math.min(ink,surface)+.05);assert.ok(contrast>=4.5,JSON.stringify({theme,scale,width,appearance,contrast}));

    const countAppearance=await page.locator('.cc-roster-period-count').evaluate(e=>{const st=getComputedStyle(e),panel=getComputedStyle(e.parentElement),base=getComputedStyle(document.querySelector('main.cz-app'));return {color:st.color,opacity:Number(st.opacity),panel:panel.backgroundColor,gradient:panel.backgroundImage,base:base.backgroundColor};});
    const channels=color=>color.match(/[\d.]+/g).map(Number);
    const blend=(foreground,background,opacity=1)=>{const a=channels(foreground),b=channels(background),alpha=(a[3]??1)*opacity;return `rgb(${a.slice(0,3).map((v,i)=>v*alpha+b[i]*(1-alpha)).join(',')})`;};
    const stops=[...countAppearance.gradient.matchAll(/rgba?\([^)]*\)/g)].map(m=>m[0]);assert.equal(stops.length,2,'review the period surface if its two-stop gradient changes');
    const countSurfaces=stops.map(stop=>blend(stop,blend(countAppearance.panel,countAppearance.base)));
    const countContrast=Math.min(...countSurfaces.map(bg=>{const fg=blend(countAppearance.color,bg,countAppearance.opacity),a=luminance(fg),b=luminance(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);}));assert.ok(countContrast>=4.5,JSON.stringify({theme,scale,width,countAppearance,countContrast}));
    const monthCaption=await page.locator('.cc-roster-period-label').evaluate(e=>({color:getComputedStyle(e).color,opacity:Number(getComputedStyle(e).opacity)}));
    const captionContrast=Math.min(...countSurfaces.map(bg=>{const fg=blend(monthCaption.color,bg,monthCaption.opacity),a=luminance(fg),b=luminance(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);}));assert.ok(captionContrast>=4.5,JSON.stringify({theme,scale,width,monthCaption,captionContrast}));
    const monthButton=page.locator('.cc-roster-period-label');
    const monthSelect=await monthButton.evaluate(e=>{const r=e.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(e);return {text:e.textContent,fit:e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1&&[...range.getClientRects()].every(t=>t.left>=r.left-1&&t.right<=r.right+1)};});
    if(!/janeiro.*2034/i.test(monthSelect.text)||!monthSelect.fit)await captureRosterGeometry({page,browser,selector:'.cc-roster-period-label',file:path.join(screenshots,`${width}-${height}-${theme}-${scale}-failure-geometry.json`),caseInfo:{width,height,theme,scale,monthSelect}}).catch(error=>console.error('ROSTER_GEOMETRY_DIAGNOSTIC_FAILED '+error.message));assert.match(monthSelect.text,/janeiro.*2034/i);assert.ok(monthSelect.fit,JSON.stringify({width,height,theme,scale,engine:browser.version(),monthSelect}));
    assert.equal(await page.locator('.cc-roster-premium-v1397 .cc139-head h1').innerText(),'Escala');
    if(width===320&&height===640&&theme==='light'&&scale===1)await captureRosterGeometry({page,browser,selector:'.cc-roster-premium-v1397 .cc139-head h1',file:path.join(screenshots,'rendered-font-evidence.json'),caseInfo:{candidate:'back-to-top',width,height,theme,scale}});
    const title=await page.locator('.cc-roster-premium-v1397 .cc139-head h1').evaluate(h=>({left:h.getBoundingClientRect().left,right:h.getBoundingClientRect().right,overflow:h.scrollWidth-h.clientWidth,color:getComputedStyle(h).color}));assert.ok(title.left>=0&&title.right<=width&&title.overflow<=1,JSON.stringify({width,height,theme,scale,title}));if(theme==='dark')assert.equal(title.color,'rgb(237, 244, 251)','dark heading keeps its reviewed high-contrast ink');
    await viewReady();const actions=page.locator('section.cc-roster-view-options');await actions.scrollIntoViewIfNeeded();
    const closeButton=page.getByRole('button',{name:'Fechar visualização',exact:true});const closeTarget=await closeButton.evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,hits:[4,r.width/2,r.width-4].map(dx=>document.elementFromPoint(r.x+dx,r.y+r.height/2)?.closest('button')===e)};});
    assert.ok(closeTarget.width>=48&&closeTarget.height>=48&&closeTarget.hits.every(Boolean),JSON.stringify({width,height,theme,scale,closeTarget}));
    await page.mouse.click(closeTarget.x+4,closeTarget.y+closeTarget.height/2);assert.equal(await page.locator('.cc-roster-options-dialog').evaluate(d=>d.open),false,'close target works near its edge');await viewReady();await closeButton.focus();await page.keyboard.press('Escape');assert.equal(await page.locator('.cc-roster-options-dialog').evaluate(d=>d.open),false,'Escape closes the modal');await viewReady();
    const geometry=await actions.evaluate(el=>({overflow:document.documentElement.scrollWidth>innerWidth+1,buttons:[...el.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect(),span=b.querySelector('span'),range=document.createRange();range.selectNodeContents(span);return {name:b.getAttribute('aria-label'),width:r.width,height:r.height,clipped:b.scrollWidth>b.clientWidth+1,labelLines:new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size,icon:Boolean(b.querySelector('svg'))};})}));
    assert.equal(geometry.overflow,false,JSON.stringify({width,theme,scale,...geometry}));assert.ok(geometry.buttons.length===7&&geometry.buttons.every(b=>b.width>=48&&b.height>=48&&!b.clipped&&b.labelLines===1&&b.icon&&b.name),JSON.stringify({width,theme,scale,...geometry}));
    await page.getByRole('button',{name:'Ver escala',exact:true}).click();await page.emulateMedia({reducedMotion:'reduce'});const preparedTop=await prepareRosterScroll(page,0);results.push('top preparation '+JSON.stringify({width,height,theme,scale,samples:preparedTop.settlingSamples,positions:preparedTop.observedPositions,destination:preparedTop.y}));
    const initial=await page.locator('[data-roster-iso]').first().boundingBox();assert.ok(initial,JSON.stringify({width,theme,scale,initial}));if(scale===1)assert.ok(initial.y<530,JSON.stringify({width,theme,scale,initial}));else results.push(`200% first content y=${initial.y}; small-height initial visibility remains a separate measured exception, not hidden text`);
    const firstTitle=await page.locator('.cc-roster-program-head-v1397').first().boundingBox(),nav=await page.locator('.cz-bottom-nav').boundingBox();assert.ok(firstTitle&&nav);if(scale===1)assert.ok(firstTitle.y>=0&&firstTitle.y+firstTitle.height<=nav.y,JSON.stringify({width,height,theme,scale,firstTitle,nav}));
    const cardReading=await page.locator('.cc-roster-program-head-v1397').first().evaluate(el=>{const h=el.querySelector('h3'),small=el.querySelector('small'),st=getComputedStyle(small),canvas=document.createElement('canvas').getContext('2d');canvas.font=st.font;const words=small.textContent.toUpperCase().split(/\s+/);return {titleColor:getComputedStyle(h).color,activityColor:st.color,activityWidth:small.getBoundingClientRect().width,widestWord:Math.max(...words.map(w=>canvas.measureText(w).width+Math.max(0,w.length-1)*(parseFloat(st.letterSpacing)||0))),icon:getComputedStyle(el.querySelector('.cc-roster-program-icon-v1397')).display};});if(theme==='dark'){assert.equal(cardReading.titleColor,'rgb(237, 244, 251)');assert.equal(cardReading.activityColor,'rgb(200, 214, 227)');}if(width<=600&&scale===2){assert.equal(cardReading.icon,'none','only the redundant decorative icon yields width at enlarged reading');assert.ok(cardReading.widestWord<=cardReading.activityWidth+1,JSON.stringify({width,height,theme,scale,cardReading}));}
    {const timeLabels=await page.locator('.cc-roster-flight-grid-v1397').first().evaluate(el=>[...el.querySelectorAll('small')].map(e=>{const st=getComputedStyle(e),c=document.createElement('canvas').getContext('2d');c.font=st.font;const text=st.textTransform==='uppercase'?e.textContent.toUpperCase():e.textContent;return {text,width:e.getBoundingClientRect().width,widest:Math.max(...text.split(/\s+/).map(w=>c.measureText(w).width+Math.max(0,w.length-1)*(parseFloat(st.letterSpacing)||0))),font:parseFloat(st.fontSize)};}));const key=`${width}:${height}:${theme}`;if(scale===1)clockLabelFonts.set(key,timeLabels.map(x=>x.font));else {const original=clockLabelFonts.get(key);assert.ok(original&&original.length===timeLabels.length);if(process.env.ROSTER_FALLBACK_FONT||!timeLabels.every(x=>x.widest<=x.width+1)){const report=await captureRosterGeometry({page,browser,selector:'.cc-roster-flight-grid-v1397 small',file:path.join(screenshots,`${width}-${height}-${theme}-${scale}-clock-font-evidence.json`),caseInfo:{width,height,theme,scale,timeLabels}});if(process.env.ROSTER_FALLBACK_FONT)assert.ok(report.platformFonts?.length&&report.platformFonts.every(fonts=>fonts.some(font=>/^DejaVu Sans/.test(font.familyName)&&font.glyphCount>0)),'requested installed fallback actually renders');}assert.ok(timeLabels.every((x,i)=>x.widest<=x.width+1&&x.font>=original[i]*2-.1),JSON.stringify({width,height,theme,scale,timeLabels,original}));}}
    await page.screenshot({path:path.join(screenshots,`${width}-${height}-${theme}-${scale}-full-app-fallback.png`),fullPage:false});
    const beforeArrow=await page.evaluate(()=>({doc:document.scrollingElement.scrollHeight,host:document.querySelector('.cz-app').getBoundingClientRect().height}));const stimulus=await page.evaluate(beginRosterArrowWindow,{target:80});assert.deepEqual(stimulus.current.scroll,[0,80,80],'single measured stimulus reaches document80');const top=page.getByRole('button',{name:'Voltar ao topo',exact:true});await top.waitFor().catch(async error=>{
      // Preserve the original timeout; diagnostics do not retry or scroll again.
      let timer;try {const after=await Promise.race([page.evaluate(()=>{const read=(includeControls=false)=>{const root=document.scrollingElement,header=document.querySelector('.cz-app > .cz-global-header'),arrow=document.querySelector('.cc-back-to-top'),nav=document.querySelector('body > nav.cz-bottom-nav[aria-label="Navegação principal"]'),active=document.activeElement;return {now:performance.now(),visibility:document.visibilityState,focused:document.hasFocus(),scroll:[scrollX,scrollY],root:{top:root.scrollTop,height:root.scrollHeight,client:root.clientHeight,scrollBehavior:getComputedStyle(root).scrollBehavior,overflow:getComputedStyle(root).overflowY},viewport:{width:innerWidth,height:innerHeight,visualTop:visualViewport?.offsetTop,visualHeight:visualViewport?.height},editing:Boolean(active?.matches('input, textarea, select, [contenteditable="true"]')),active:active?.tagName+':'+(active?.getAttribute('aria-label')||active?.textContent?.trim().slice(0,80)),blocked:[...document.querySelectorAll('dialog[open], [aria-modal="true"], .cz-menu-overlay, .cz-busy, .cc-play-update-notice')].map(el=>el.tagName+'.'+el.className),header:header?.getBoundingClientRect().toJSON(),nav:nav?.getBoundingClientRect().toJSON(),arrow:arrow?{box:arrow.getBoundingClientRect().toJSON(),position:getComputedStyle(arrow).position,display:getComputedStyle(arrow).display,visibility:getComputedStyle(arrow).visibility,opacity:getComputedStyle(arrow).opacity,last:arrow===arrow.parentElement.lastElementChild}:null,controls:includeControls?[...document.querySelectorAll('button, a, input, select, textarea, summary, [role=button], label[for]')].filter(el=>el!==arrow).map(el=>({name:el.getAttribute('aria-label')||el.textContent?.trim().slice(0,80),box:el.getBoundingClientRect().toJSON(),visibility:getComputedStyle(el).visibility,pointer:getComputedStyle(el).pointerEvents})).filter(x=>x.box.width>0&&x.box.height>0&&x.box.top<innerHeight&&x.box.bottom>0&&x.box.right>innerWidth-64):undefined,ancestors:header?[...function*(el){while(el){yield el;el=el.parentElement}}(header)].map(el=>({tag:el.tagName,class:el.className,top:el.scrollTop,height:el.scrollHeight,client:el.clientHeight,overflow:getComputedStyle(el).overflowY})):[]};}; return {...read(true), strictWindow: window.__rosterArrowWindow?.read()};}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('diagnostic read timeout')),2000)})]);console.log('SYNTHETIC_ARROW_TRACE '+JSON.stringify({outcome:'timeout',engine:browser.version(),width,height,theme,scale,baselineExtent:beforeArrow,requestedScroll:80,after}));}catch(diagnostic){console.log('SYNTHETIC_ARROW_TRACE '+JSON.stringify({outcome:'timeout',diagnostic:String(diagnostic)}));}finally{clearTimeout(timer)}throw error;
    });assert.deepEqual(await page.evaluate(()=>({doc:document.scrollingElement.scrollHeight,host:document.querySelector('.cz-app').getBoundingClientRect().height})),beforeArrow,'floating arrow never changes document extent');await page.screenshot({path:path.join(screenshots,`${width}-${height}-${theme}-${scale}-arrow-80px.png`),fullPage:false});
    const topBox=await top.evaluate(b=>{const r=b.getBoundingClientRect(),nav=document.querySelector('.cz-bottom-nav').getBoundingClientRect();return {w:r.width,h:r.height,inside:r.top>=0&&r.bottom<=nav.top&&r.left>=0&&r.right<=innerWidth,pageEnd:b.parentElement.classList.contains('cz-app')&&b===b.parentElement.lastElementChild,position:getComputedStyle(b).position,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===b,controlOverlaps:[...document.querySelectorAll('button,a,input,select,textarea,summary,[role=button]')].filter(e=>e!==b&&!b.contains(e)).filter(e=>{const x=e.getBoundingClientRect();return x.width>0&&x.height>0&&x.left<r.right&&x.right>r.left&&x.top<r.bottom&&x.bottom>r.top&&getComputedStyle(e).visibility!=='hidden'}).map(e=>e.getAttribute('aria-label')||e.textContent?.trim().slice(0,60))};});assert.ok(topBox.w>=48&&topBox.h>=48&&topBox.inside&&topBox.pageEnd&&topBox.position==='fixed'&&topBox.hit&&topBox.controlOverlaps.length===0,JSON.stringify({width,height,theme,scale,topBox}));const measured=await page.evaluate(()=>window.__rosterArrowWindow.finish());assert.equal(measured.violation,null,JSON.stringify({width,height,theme,scale,measured}));assert.ok(measured.frames>0,'strict arrow window observed actual frames');await top.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>scrollY===0);await top.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('.cz-global-header .cz-brand-row button')),true,'activated arrow restores header focus');
    results.push(`theme ${theme}/${scale}: synchronized aliases; Exibir contrast=${contrast.toFixed(3)}:1; period summary >=${countContrast.toFixed(3)}:1; month caption >=${captionContrast.toFixed(3)}:1`);
    results.push(`full compiled app ${width}x${height}/${theme}/${scale}:direct48px actions and close hit-target, whole labels, no overflow; fallback-font evidence only`);
  }
  // A genuinely ineligible runtime must still fail the original visibility wait
  // even after a successful, stable 80px preparation. Never blur to make it pass.
  await page.evaluate(()=>{const input=document.createElement('input');input.id='qa-arrow-editing';input.setAttribute('aria-label','SYNTHETIC editing counterproof');input.style.position='fixed';document.body.append(input);input.focus({preventScroll:true});});
  await prepareRosterScroll(page,0);const hiddenStimulus=await page.evaluate(beginRosterArrowWindow,{target:80});assert.deepEqual(hiddenStimulus.current.scroll,[0,80,80]);
  await assert.rejects(()=>page.getByRole('button',{name:'Voltar ao topo',exact:true}).waitFor(),error=>error.name==='TimeoutError');
  assert.equal(await page.evaluate(()=>scrollY),80);
  assert.equal(await page.evaluate(()=>document.activeElement===document.getElementById('qa-arrow-editing')),true);
  const hiddenWindow=await page.evaluate(()=>window.__rosterArrowWindow.finish());assert.equal(hiddenWindow.violation,null);assert.ok(hiddenWindow.frames>0);
  results.push('runtime editing counterproof: stable80, original visibility timeout retained, no blur or forced click');
  console.log(JSON.stringify({ status: 'PASS', scope: 'full app, fictional demo, offline API fixtures, accelerated minute timers, synthetic account identities', results }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
