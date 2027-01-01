// Integrated proof on the actual compiled app (real Home, BottomNav portal, AlertCenter and shipping
// CSS): device English without a saved choice, then Portuguese chosen in the same session, then the
// account-settings values (en-US/pt-BR). The reported mixed screen was the real BottomNav staying in
// English ("Alerts"/"Roster") after Portuguese. Synthetic roster, every API intercepted, no network.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),vm=require('node:vm'),ts=require('typescript');
const {createRequire}=require('node:module');const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const out=path.resolve('artifacts/alerts-language-integrated');fs.mkdirSync(out,{recursive:true});
const ast=ts.createSourceFile('server.mjs',fs.readFileSync('server.mjs','utf8'),99,true,ts.ScriptKind.JS),responder=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='serveStatic');
const scope=vm.createContext({guardStaticHtml:require('../server/static-html-guard.mjs').guardStaticHtml,fs,path,Buffer,distDir:path.resolve('dist'),sendJson:(res,code,body)=>{res.writeHead(code);res.end(JSON.stringify(body));}});vm.runInContext(responder.getText(ast)+'\nglobalThis.respond=serveStatic;',scope);const server=http.createServer((req,res)=>scope.respond(req,res,new URL(req.url,'http://localhost')));
const seedSource=ts.createSourceFile('fixture.cjs',fs.readFileSync('scripts/regression-financial-ui-browser.cjs','utf8'),99,true,ts.ScriptKind.JS),seed=seedSource.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='seed'),fixtures=vm.createContext({});vm.runInContext(seed.getText(seedSource)+'\nglobalThis.seed=seed;',fixtures);
const night=(date,flight)=>({date,year:2032,month:Number(date.split('/')[1]),type:'VOO',pairingCode:flight,dutyReport:'02:10',dutyDebrief:'10:30',dutyReportSource:'published',dutyDebriefSource:'published',legs:[{flightNumber:flight,origin:'GRU',destination:'REC',departureTime:'02:50',arrivalTime:'10:00',presentationTime:'02:10',workType:'OP'}]});
const kind={year:2032,month:10,base:'GRU',rank:'CC',airline:'LA',crewName:'SYNTHETIC ONLY',days:[night('30/09/2032','LA9901'),night('01/10/2032','LA9902'),night('02/10/2032','LA9903')]};
const states={
 en:{nav:['FlightDeck','Roster','Depart','Alerts','Menu'],heading:'Alerts',dates:/^Days to review: Sep 30 to Oct 2$/},
 pt:{nav:['FlightDeck','Escala','Saída','Alertas','Menu'],heading:'Alertas',dates:/^Dias a revisar: do dia 30\/09 ao dia 02\/10$/},
};
async function settle(page){await page.evaluate(async()=>{await document.fonts.ready;for(const a of document.getAnimations())if(Number.isFinite(a.effect?.getComputedTiming().endTime))try{a.finish();}catch{}await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); await new Promise(r=>setTimeout(r,120));});}
async function check(page,state,label){
 const want=states[state];await page.locator('body > nav.cz-bottom-nav').waitFor();
 await page.waitForFunction(nav=>JSON.stringify([...document.querySelectorAll('body > nav.cz-bottom-nav > button span')].map(s=>s.textContent))===nav,JSON.stringify(want.nav),{timeout:4000}).catch(()=>{});
 const nav=await page.locator('body > nav.cz-bottom-nav > button span').allTextContents();
 assert.deepEqual(nav,want.nav,`${label}: real BottomNav`);
 // Every label fits whole inside its button (200 % text): a cut-off label is a layout failure.
 const fit=await page.locator('body > nav.cz-bottom-nav').evaluate(el=>[...el.querySelectorAll('button')].map(button=>{const span=button.querySelector('span'),range=document.createRange();range.selectNodeContents(span);const b=button.getBoundingClientRect();const g=[...range.getClientRects()];return{text:span.textContent,fits:g.length===1&&g.every(r=>r.x>=b.x-1&&r.right<=b.right+1&&r.y>=b.y-1&&r.bottom<=b.bottom+1)&&span.scrollWidth<=span.clientWidth+1};}));
 assert.deepEqual(fit.filter(row=>!row.fits),[],`${label}: whole labels inside the real BottomNav`);
 assert.equal((await page.locator('.cc-alert-center h1').innerText()).trim(),want.heading,`${label}: alerts heading`);
 const card=page.locator('.cc-alert-card').filter({has:page.locator('[data-alert-dates="review"]')});
 assert.match((await card.locator('[data-alert-dates="review"]').innerText()).replace(/\s+/g,' ').trim(),want.dates,`${label}: proven days`);
}
// Deliberately collide with two entries of the legacy text map. Run in the
// same init script as the synthetic seed so the stores exist before app boot.
function seedFixedLabels() {
  const update = (key, changes) => {
    const current = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({...current, ...changes}));
  };
  update('crewcheck_auth_user', {name:'Escala'});
  update('crewcheck_roster_choice_v1_financial-ui-qa', {sourceFileName:'E-mail'});
  localStorage.setItem('crewcheck:menu-favorites:v1:financial-ui-qa', JSON.stringify(['database','routine','settings','alerts','support']));
}

async function checkFixedLabels(page, theme, results) {
  const evidence = [];
  const values = selector => page.locator(selector).evaluateAll(nodes => nodes.map(el => el.textContent.trim()));
  const stableData = () => page.evaluate(() => [
    localStorage.getItem('crewcheck_roster_choice_v1_financial-ui-qa'),
    localStorage.getItem('crewcheck_auth_user'),
    localStorage.getItem('crewcheck:menu-favorites:v1:financial-ui-qa'),
    localStorage.getItem('crewcheck_timezone'),
  ]);
  const before = await stableData();
  assert.equal(JSON.parse(before[0]).sourceFileName, 'E-mail');
  assert.equal(JSON.parse(before[1]).name, 'Escala');
  const favoriteLabels = {
    pt: ['Histórico','Rotina','Configurações','Irregularidades','Suporte'],
    en: ['History','Routine','Settings','Irregularities','Support'],
    es: ['Historial','Rutina','Ajustes','Irregularidades','Soporte'],
  };
  async function cycle(view, selector, checkCopy) {
    if (view === 'menu') {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:open-menu', {detail:{personalize:true}})));
      await page.locator('#cc-menu-personalization[open]').waitFor({state:'attached'});
      await page.locator('#cc-menu-personalization > details').evaluate(el => { el.open = true; });
      await page.locator('#cc-menu-personalization .cc-fixed-catalog > label').first().waitFor();
    } else {
      await page.evaluate(detail => window.dispatchEvent(new CustomEvent('crewcheck:set-view', {detail})), view);
      await page.locator('.cz-app[data-view="' + view + '"]').waitFor();
    }
    await page.locator(selector).first().waitFor({state:'attached'});
    await settle(page);
    for (const [step, code] of ['pt','en','es','pt'].entries()) {
      await page.evaluate(language => {
        localStorage.setItem('crewcheck_language', language);
        window.dispatchEvent(new CustomEvent('crewcheck:language-change', {detail:{language}}));
      }, code);
      await settle(page);
      assert.equal(await page.locator('html').getAttribute('lang'), code === 'pt' ? 'pt-BR' : code);
      const copy = await checkCopy(code);
      assert.deepEqual(await stableData(), before, view + ' ' + code + ': account, roster, favorites, zone');
      evidence.push({view, step, code, copy});
    }
    console.log('PASS compiled ' + view + ' PT -> EN -> ES -> PT', theme, JSON.stringify(evidence.slice(-4).map(row => row.copy)));
  }

  const quick = '.cz-feature-grid + section.cz-toolbox > .cz-tool-actions';
  await cycle('features', quick, async code => {
    const email = code === 'pt' ? 'E-mail' : 'Email';
    const button = page.locator(quick).getByRole('button', { name: email, exact: true });
    assert.equal(await button.count(), 1, 'Ações rápidas: ' + email);
    assert.equal(await button.textContent(), email);
    assert.equal(await button.isVisible(), true);
    const actions = await values(quick + ' > button');
    assert(!actions.includes(code === 'pt' ? 'Email' : 'E-mail'));
    const titles = await values('.cz-feature-grid > button > strong');
    const features = favoriteLabels[code].slice(0, 4);
    for (const label of features) assert(titles.includes(label), label);
    assert.equal((await page.locator('.cz-feature-grid ~ .cz-mini-status > p').first().textContent()).trim(), 'Fonte: E-mail');
    await button.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    await settle(page);
    const name = 'quick-actions-' + evidence.length + '-' + code + '-' + theme + '.png';
    await page.screenshot({path:path.join(out, name)});
    results.push(name);
    return [email, ...features];
  });

  await cycle('settings', '.cz-settings > .cz-profile', async code => {
    assert.deepEqual(await values('.cz-settings > .cz-profile h2'), ['Escala']);
    const profile = {pt:'Perfil', en:'Profile', es:'Perfil'}[code];
    const save = {pt:'Salvar perfil', en:'Save profile', es:'Guardar perfil'}[code];
    const language = code === 'en' ? 'Language' : 'Idioma';
    assert((await values('.cz-settings > h3')).includes(profile));
    assert((await values('.cz-settings-actions > button')).includes(save));
    assert((await values('.cz-settings .cz-form-grid > label > span:first-child')).includes(language));
    return [profile, save, language];
  });

  let summary;
  await cycle('reports', '.cz-report-grid', async code => {
    const titles = await values('.cz-report-grid > article > h2');
    assert.deepEqual(titles, {
      pt: ['Conformidade','Carga','Alertas'], en: ['Compliance','Carga','Alerts'], es: ['Conformidad','Carga','Alertas'],
    }[code]);
    const [analysis, intensity] = await values('.cz-report-grid > article > p');
    summary ??= analysis;
    assert.equal(analysis, summary, 'preserve the computed summary');
    assert.match(intensity, code === 'en' ? /^(Roster intensity index|Partial index|Undetermined index)/ : /^Índice /);
    return [titles[0],titles[2],intensity];
  });

  const chief = '.crewcheck-chief-page';
  await cycle('crew', chief, async code => {
    const open = {pt:'Abrir escala', en:'Open roster', es:'Abrir escala'}[code];
    const email = code === 'pt' ? 'E-mail' : 'Email';
    const settings = favoriteLabels[code][2];
    const buttons = await values(chief + ' button');
    assert((await values(chief + ' button > b')).includes(open));
    for (const label of [settings, email]) assert(buttons.includes(label), 'Relatórios de Bordo: ' + label);
    return [open, settings, email];
  });

  let layouts;
  await cycle('roster', '.cc-roster-heading h1', async code => {
    const heading = code === 'en' ? 'Roster' : 'Escala';
    assert.deepEqual(await values('.cc-roster-heading h1'), [heading]);
    assert.equal((await values('body > nav.cz-bottom-nav > button > span'))[1], heading);
    const current = await page.locator('button[data-roster-quick-layout]').evaluateAll(nodes =>
      nodes.map(el => [el.dataset.rosterQuickLayout, el.getAttribute('aria-pressed')]));
    assert.equal(current.length, 4);
    assert.equal(current.filter(([, pressed]) => pressed === 'true').length, 1);
    layouts ??= current;
    assert.deepEqual(current, layouts, 'keep the active layout and order');
    return [heading, current.find(([, pressed]) => pressed === 'true')[0]];
  });

  const home = '.cc-home-shortcuts > div > button > span';
  await cycle('cockpit', home, async code => {
    const titles = await values(home);
    assert.deepEqual(titles, favoriteLabels[code]);
    return titles;
  });
  const editor = '#cc-menu-personalization';
  await cycle('menu', editor + ' .cc-fixed-label', async code => {
    const titles = await values(editor + ' .cc-fixed-label > strong');
    assert.deepEqual(titles, favoriteLabels[code]);
    const catalog = await values(editor + ' .cc-fixed-catalog > label');
    for (const title of titles) assert(catalog.includes(title), 'catalog: ' + title);
    return titles;
  });
  fs.writeFileSync(path.join(out, 'fixed-labels-' + theme + '.json'), JSON.stringify(evidence, null, 2));
}

(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});const results=[];
 try{
  const {testRosterLanguage}=await import('./regression-i18n-catalogs.mjs');
  await testRosterLanguage(browser);
  for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width:320,height:740},locale:'en-US',hasTouch:true,isMobile:true,timezoneId:'Pacific/Auckland',serviceWorkers:'block'});
  const external=[];await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin){external.push(url.origin+url.pathname);return route.abort();}if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[],"enabled":false}'});return route.request().method()==='GET'?route.continue():route.abort();});
  await context.addInitScript({content: `(${fixtures.seed})(${JSON.stringify({theme,kind,amount:0})}); (${seedFixedLabels})();`});
  // Device English and no saved language: the first access follows the device.
  await context.addInitScript(()=>{localStorage.removeItem('crewcheck_language');localStorage.setItem('crewcheck_timezone','America/Sao_Paulo');window.Notification=class{static permission='denied';constructor(){throw Error('No real notification allowed')}};});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
  await page.goto(origin+'/app');await page.locator('.cz-app[data-version]').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'settings'})));
  await page.locator('#cc-text-size').selectOption('200');await settle(page);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'alerts'})));
  await page.locator('.cc-alert-center .cc-alert-card').first().waitFor();await settle(page);
  const shot=async name=>{
   await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await settle(page);
   await page.screenshot({path:path.join(out,`${name}-${theme}-320-200-top.png`),fullPage:false});
   // Second capture: the proven-days line centred, visibly clear of the real bottom navigation.
   await page.locator('[data-alert-dates="review"]').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await settle(page);
   const clear=await page.locator('[data-alert-dates="review"]').evaluate(el=>{const r=el.getBoundingClientRect(),n=document.querySelector('body > nav.cz-bottom-nav').getBoundingClientRect();return r.bottom<=n.top&&r.top>=0;});
   assert(clear,`${name}: proven days visible above the navigation`);
   await page.screenshot({path:path.join(out,`${name}-${theme}-320-200-dates.png`),fullPage:false});
   results.push(`${name}-${theme}-320-200-top.png`,`${name}-${theme}-320-200-dates.png`);
  };
  await check(page,'en','device en-US');await shot('1-device-en');
  // Language menu path (saveCrewLanguage): stores the short code and announces crewcheck:language-change.
  await page.evaluate(()=>{localStorage.setItem('crewcheck_language','pt');window.dispatchEvent(new CustomEvent('crewcheck:language-change',{detail:{language:'pt'}}));});await settle(page);
  await check(page,'pt','after choosing Portuguese');await shot('2-chosen-pt');
  // Account settings path: stores en-US/pt-BR and announces crewcheck:locale-change.
  await page.evaluate(()=>{localStorage.setItem('crewcheck_language','en-US');window.dispatchEvent(new CustomEvent('crewcheck:locale-change',{detail:{locale:'en-US'}}));});await settle(page);
  await check(page,'en','settings en-US');await shot('3-settings-en');
  await page.evaluate(()=>{localStorage.setItem('crewcheck_language','pt-BR');window.dispatchEvent(new CustomEvent('crewcheck:locale-change',{detail:{locale:'pt-BR'}}));});await settle(page);
  await check(page,'pt','settings pt-BR');await shot('4-settings-pt');
  // In the compiled app, exercise the existing device preference channel. The
  // server profile supports only PT/EN/ES, so do not submit FR/DE to the server.
  const timezone = 'America/Sao_Paulo';
  const navigation = {
    pt: states.pt.nav,
    fr: ['FlightDeck','Planning','Départ','Alertes','Menu'],
    de: ['FlightDeck','Dienstplan','Abfahrt','Warnungen','Menu'],
    it: ['FlightDeck','Turnazione','Uscita','Avvisi','Menu'],
    es: ['FlightDeck','Escala','Salida','Alertas','Menu'],
  };
  for (const [code, roster, heading, dates] of [
    ['pt','Escala','Alertas','Dias a revisar'],
    ['fr','Planning','Alertes','Jours à examiner'],
    ['de','Dienstplan','Hinweise','Zu prüfende Tage'],
    ['pt','Escala','Alertas','Dias a revisar'],
    ['it','Turnazione','Avvisi','Giorni da verificare'],
    ['es','Escala','Alertas','Días a revisar'],
    ['pt','Escala','Alertas','Dias a revisar'],
  ]) {
    await page.evaluate(language => {
      localStorage.setItem('crewcheck_language', language);
      window.dispatchEvent(new CustomEvent('crewcheck:language-change', {detail:{language}}));
    }, code);
    await settle(page);
    await page.waitForFunction(([roster,heading,dates]) =>
      document.querySelector('body > nav.cz-bottom-nav > button:nth-child(2) span')?.textContent === roster &&
      document.querySelector('.cc-alert-center h1')?.textContent.trim() === heading &&
      document.querySelector('[data-alert-dates="review"]')?.textContent.includes(dates),
    [roster, heading, dates]);
    assert.equal(await page.evaluate(() => localStorage.getItem('crewcheck_timezone')), timezone);
    assert.deepEqual(await page.locator('body > nav.cz-bottom-nav > button span').allTextContents(), navigation[code]);
    const dateLine = await page.locator('[data-alert-dates="review"]').first().innerText();
    const datesByCode = {
      pt: /do dia 30\/09 ao dia 02\/10/,
      fr: /du 30 sept\.? au 2 oct\.?/i,
      de: /30\. Sept?\.? bis 2\. Okt\.?/i,
      it: /dal 30 set\.? al 2 ott\.?/i,
      es: /del 30 sept?\.? al 2 oct\.?/i,
    };
    assert.match(dateLine.replace(/\s+/g, ' '), datesByCode[code]);
    const metrics = await page.evaluate(() => {
      const root = document.documentElement;
      const cropped = [...document.querySelectorAll('body > nav.cz-bottom-nav > button')].filter(button => {
        const span = button.querySelector('span'), bounds = button.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(span);
        const rects = [...range.getClientRects()];
        if (bounds.width < 44 || bounds.height < 44 || bounds.left < -1 || bounds.right > innerWidth + 1 ||
            bounds.top < -1 || bounds.bottom > innerHeight + 1) return true;
        return rects.length !== 1 || rects.some(rect => rect.left < bounds.left - 1 || rect.right > bounds.right + 1 ||
          rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) ||
          span.scrollHeight > span.clientHeight + 1 || span.scrollWidth > span.clientWidth + 1;
      }).map(button => button.textContent.trim());
      return [root.dataset.crewTextSize, root.style.getPropertyValue('--cc-text-scale'), cropped,
        root.scrollWidth <= root.clientWidth + 1];
    });
    assert.deepEqual(metrics, ['200', '2', [], true], code + ' labels fit at 320 px with 200% preference');
    if (code !== 'pt') await shot('device-' + code);
  }
  console.log('PASS compiled /app device events PT -> FR -> DE -> PT -> IT -> ES -> PT: navigation, AlertCenter, dates and unchanged zone', theme);
  // The navigation is part of the layout: the five targets stay usable and inside the viewport.
  const nav=await page.locator('body > nav.cz-bottom-nav').evaluate(el=>{const r=el.getBoundingClientRect();return{inside:r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,buttons:[...el.querySelectorAll('button')].map(b=>{const x=b.getBoundingClientRect();return x.width>=44&&x.height>=44;})};});
  assert(nav.inside&&nav.buttons.every(Boolean),'real BottomNav inside the viewport with usable targets');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=0,true,'no horizontal overflow');
  await checkFixedLabels(page, theme, results);
  // External requests are aborted; only the shipping web font stylesheet is attempted by the app.
  assert.deepEqual([...new Set(external)].filter(url=>!/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url)),[],'no other external request');
  assert.deepEqual(errors,[]);await context.close();
 }}finally{await browser.close();server.close();}
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({scope:'Actual compiled app (Home, real BottomNav portal, AlertCenter, fixed labels and favorites, shipping CSS) at 320 px / 200 % text, synthetic roster, every API intercepted.',screenshots:results},null,2));
 console.log('PASS integrated compiled app: real BottomNav and AlertCenter follow device English, then Portuguese (language menu), en-US and pt-BR (account settings) with no label left in the previous language; proven days localized; light and dark at 320 px / 200 %');
})().catch(error=>{console.error(error);process.exitCode=1;});
