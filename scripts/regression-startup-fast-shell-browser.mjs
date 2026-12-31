// Synthetic real prepared app. No accounts, provider calls or network outside localhost.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const dist=path.resolve(process.env.CREWCHECK_STARTUP_DIST||'dist');
const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
const entry=html.match(/<script[^>]+type="module"[^>]+src="([^"\s]+)"/)?.[1];
assert(entry,'prepared entry asset');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.json':'application/json'};
const server=http.createServer((req,res)=>{let file=path.join(dist,new URL(req.url,'http://localhost').pathname);if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||fs.statSync(file).isDirectory())file=path.join(dist,'index.html');res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
const failures=[],metrics=[];
const check=(actual,label)=>{if(!actual)failures.push(label);};
const user=id=>({id,email:id+'@example.invalid',name:'SYNTHETIC '+id,role:'user'});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function contextFor({choice=true,holdEntry=false,partner=false,theme='light',width=390,height=844,reducedMotion='no-preference',holdLogo=false,logoFailure=false,holdDecode=false,rejectDecode=false,scale=1}={}){
  const context=await browser.newContext({viewport:{width,height},colorScheme:theme,reducedMotion,serviceWorkers:'block'});
  await context.addInitScript(({choice,theme,holdDecode,rejectDecode,scale})=>{
    window.lifts=0;
    document.addEventListener('animationstart',e=>{if(e.animationName==='cc-window-lift')window.lifts++;});
    if(rejectDecode){
      const decode=HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode=function(){
        if(!this.classList.contains('cc1270-loader-brand'))return decode.call(this);
        return decode.call(this).then(()=>{window.decodeRejected=true;throw new DOMException('Synthetic decode failure','EncodingError');});
      };
    }
    if(scale===2)localStorage.setItem('crewcheck:text-size:v1:boot-a','200');
    // Delay the real decode promise only for the boot logo to prove its paint
    // gate. All other assets and app work retain their ordinary behavior.
    if(holdDecode){
      const decode=HTMLImageElement.prototype.decode;
      const barrier=new Promise(resolve=>{window.__releaseStartupLogoDecode=resolve;});
      HTMLImageElement.prototype.decode=function(){
        const decoded=decode.call(this);
        return this.classList.contains('cc1270-loader-brand')?decoded.then(()=>barrier):decoded;
      };
    }
    window.__startupMarks={};new MutationObserver(()=>{
      if(!window.originalPane)window.originalPane=document.querySelector('#cc-pre-react-shell .cc-pane');
      if(document.querySelector('#cc-pre-react-shell')&&!window.__startupMarks.shell)window.__startupMarks.shell=performance.now();
      if(document.querySelector('.cz-app')&&!window.__startupMarks.home)window.__startupMarks.home=performance.now();
    }).observe(document,{subtree:true,childList:true});
    if(sessionStorage.getItem('boot-synthetic-seeded'))return;
    sessionStorage.setItem('boot-synthetic-seeded','1');
    const user=id=>({id,email:id+'@example.invalid',name:'SYNTHETIC '+id,role:'user'});
    localStorage.setItem('crewcheck_auth_user',JSON.stringify(user('boot-a')));localStorage.setItem('crewcheck_auth_token','boot-a');
    localStorage.setItem('crewcheck_theme_mode',theme);localStorage.setItem('crewcheck_language','pt-BR');localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
    const now=new Date(),date=`${String(now.getDate()).padStart(2,'0')}/${String(now.getMonth()+1).padStart(2,'0')}/${now.getFullYear()}`;
    if(choice)for(const id of ['boot-a','boot-b']){
      const roster={crewName:'SYNTHETIC ROSTER '+id,crewId:id==='boot-a'?'900101':'900102',base:'BSB',rank:'CMS',airline:'LA',month:now.getMonth()+1,year:now.getFullYear(),rawText:'SYNTHETIC ONLY',days:[{date,dayOfWeek:'SYN',type:'CRM',pairingCode:'CRM',dutyReport:'08:00',dutyDebrief:'12:00',dutyReportSource:'published',dutyDebriefSource:'published',legs:[],dutyHours:4,flyingHours:0,isNextDay:false,hotel:null,base:'BSB'}]};
      localStorage.setItem('crewcheck_roster_choice_v1_'+id,JSON.stringify({owner:id,roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'SYNTHETIC'}));
    }
  },{choice,theme,holdDecode,rejectDecode,scale});
  let releaseEntry;
  const entryBarrier=holdEntry?new Promise(resolve=>{releaseEntry=resolve;}):Promise.resolve();
  let releaseLogo;
  const logoBarrier=holdLogo?new Promise(resolve=>{releaseLogo=resolve;}):Promise.resolve();
  const calls=[],pending=[];
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname===entry){await entryBarrier;return route.continue().catch(()=>undefined);}
    if(url.pathname==='/icons/crewcheck-icon-v2.png'){
      await logoBarrier;
      if(logoFailure)return route.fulfill({status:404,body:'SYNTHETIC missing logo'}).catch(()=>undefined);
      return route.continue().catch(()=>undefined);
    }
    if(!url.pathname.startsWith('/api/'))return route.continue();
    calls.push({path:url.pathname,auth:req.headers().authorization});
    if(['/api/auth/me','/api/partner/demo-profile','/api/platform/terms/current'].includes(url.pathname)){
      pending.push({path:url.pathname,auth:req.headers().authorization,reply:(status,body)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}).catch(()=>undefined)});return;
    }
    return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"code":"SYNTHETIC_UNAVAILABLE"}'});
  });
  const page=await context.newPage();
  const waitRequest=async(path,auth)=>{const start=Date.now();while(Date.now()-start<15000){const i=pending.findIndex(x=>x.path===path&&(!auth||x.auth===auth));if(i>=0)return pending.splice(i,1)[0];await delay(20);}throw Error('missing intercepted '+path+' '+auth);};
  return {context,page,calls,pending,releaseEntry,releaseLogo,waitRequest,partner};
}
const me=id=>({ok:true,authenticated:true,user:user(id)});
const terms=accepted=>({ok:true,terms:{id:'syn',version:7,title:'Termos SYNTHETIC',body:'SYNTHETIC ONLY',contentHash:'syn',accepted}});
const profile=partner=>({ok:true,partner,demoRosterEnabled:partner,partnerName:'SYNTHETIC PARTNER'});
const boot=async(f,native=false)=>f.page.goto(`${origin}/app${native?'?app=1':''}`,{waitUntil:'commit'});
const brandSelector='.cc1270-loader.cc-startup-shell .cc1270-loader-brand';
const brandMetrics=page=>page.locator(brandSelector).evaluate(image=>{
  const css=getComputedStyle(image), rect=image.getBoundingClientRect();
  const preload=document.querySelector('link[rel="preload"][as="image"][href*="crewcheck-icon-v2.png"]');
  return {visibility:css.visibility,animation:css.animationName,opacity:Number(css.opacity),transform:css.transform,
    pixels:rect.width-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight),fit:css.objectFit,
    width:rect.width,height:rect.height,left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,
    fits:rect.left>=0&&rect.top>=0&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1,
    complete:image.complete,naturalWidth:image.naturalWidth,naturalHeight:image.naturalHeight,
    src:image.src,preload:preload?.href,theme:document.documentElement.dataset.crewTheme};
});
const snapshotBrand=async(f,label,visible,theme)=>{
  const visual=await brandMetrics(f.page);
  const pane=await f.page.locator('.cc-startup-shell .cc-cabin').evaluate(el=>{
    const port=el.querySelector('.cc-pane'), area=port.getBoundingClientRect();
    const mark=el.querySelector('.cc-window-mark').getBoundingClientRect();
    const surface=getComputedStyle(el.closest('.cc1270-loader-card'));
    const glass=port.querySelector('.cc-horizon').getBoundingClientRect();
    const clouds=[...port.querySelectorAll('svg')].map(svg=>{
      const b=svg.getBoundingClientRect();
      return b.left<=glass.left&&b.right>=glass.right;
    });
    const animations=el.getAnimations({subtree:true});
    return {clouds,count:el.querySelectorAll('img').length, original:port===window.originalPane, lifts:window.lifts,
      ratio:area.width/innerWidth,
      widePhone:innerHeight>700&&innerWidth>=360&&innerWidth<460,
      fits:area.width>0&&area.left>=-1&&area.top>=-1&&area.right<=innerWidth+1&&area.bottom<=innerHeight+1,
      separate:mark.top>=area.bottom-1||mark.left>=area.right-1,
      clear:surface.boxShadow==='none'&&surface.borderTopWidth==='0px',
      animations:animations.map(a=>a.animationName),
      finite:animations.every(a=>a.effect.getComputedTiming().endTime<=9000),
      reduced:matchMedia('(prefers-reduced-motion:reduce)').matches};
  });
  check(pane.count===1&&pane.fits&&pane.separate&&pane.clear,label+': full window, mark outside, no card '+JSON.stringify(pane));
  check(pane.clouds.length===2&&pane.clouds.every(Boolean),label+': no clipped cloud banks');
  check(pane.original,label+': original physical pane retained');
  if(pane.widePhone)check(pane.ratio>=.65&&pane.ratio<=.8,label+': phone window size');
  const allowed=['cc-window-lift','cc-high-cloud','cc-low-cloud','cc-sky-light','cc-mark-type','cc-mark-light',
    'cc-distant-gold','cc-first-light','cc-prism','cc-starlight'];
  check(pane.lifts<=1&&pane.finite&&pane.animations.every(name=>allowed.includes(name)),label+': single lift and finite effects');
  if(pane.reduced)check(!pane.animations.length,label+': static reduced motion');
  metrics.push({case:label,...visual});
  check(visual.animation==='none'&&visual.opacity===1&&visual.transform==='none',label+': no truncated fade or scale animation');
  check(visual.visibility===(visible?'visible':'hidden'),label+': logo paint waits for complete decode, not the app');
  check(visual.width===96&&visual.height===96&&visual.fits,label+': entire square is inside the viewport');
  check(visual.pixels===64&&visual.fit==='contain',label+': 64px mark, unchanged reserved box, no crop');
  check(visual.src===visual.preload,label+': same exact approved preloaded URL');
  check(visual.theme===theme,label+': correct theme');
  if(visible)check(visual.complete&&visual.naturalWidth===512&&visual.naturalHeight===512,label+': original full-resolution image');
  const dir=process.env.CREWCHECK_STARTUP_EVIDENCE_DIR;
  if(dir){fs.mkdirSync(dir,{recursive:true});await f.page.screenshot({path:path.join(dir,label+'.png')});}
};
const waitBrandAttached=f=>f.page.locator(brandSelector).waitFor({state:'attached'});
const waitBrandLoaded=f=>f.page.waitForFunction(selector=>{
  const image=document.querySelector(selector);return image?.complete&&image.naturalWidth>0;
},brandSelector,{timeout:15000});
const waitBrandVisible=f=>f.page.locator(brandSelector).waitFor({state:'visible',timeout:15000});
try{
  // Power and visibility changes cannot replay the shade, even before React.
  for(const mode of ['background','data','motion']){
    const test=await contextFor({holdEntry:true});
    if(mode==='data')await test.page.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{saveData:true}}));
    await boot(test);
    await test.page.locator('#cc-pre-react-shell .cc-pane').waitFor();
    if(mode==='background')await test.page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      Reflect.deleteProperty(document,'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    if(mode==='motion'){
      await test.page.emulateMedia({reducedMotion:'reduce'});
      await test.page.locator('.cc-cabin[data-lift]').waitFor({state:'detached'});
      await test.page.emulateMedia({reducedMotion:'no-preference'});
    }
    check(await test.page.locator('.cc-cabin').evaluate(el=>!el.dataset.lift&&!el.getAnimations({subtree:true}).length),mode+': no replay');
    test.releaseEntry();
    await test.context.close();
  }
  // Returning real roster: check the first physical pane before module execution;
  // admission still waits for getMe and terms, not the obsolete demo lookup.
  const w=await contextFor({holdEntry:true});await boot(w);await w.page.waitForTimeout(650);
  const shell=await w.page.locator('#cc-pre-react-shell').isVisible();check(shell,'pre-React neutral shell is visible with entry held');
  check(await w.page.locator('.cz-app').count()===0,'no private shell while JS or auth is pending');
  await waitBrandVisible(w);
  await snapshotBrand(w,'pre-module',true,'light');
  check(await w.page.evaluate(()=>window.lifts===1),'shade starts before React');
  w.releaseEntry();const request=await w.waitRequest('/api/auth/me','Bearer boot-a');
  check(await w.page.locator('.cz-app').count()===0,'private Home stays closed until auth');
  const answered=Date.now();await request.reply(200,me('boot-a'));
  const driver=(async()=>{const t=Date.now();while(Date.now()-t<6000){const i=w.pending.findIndex(x=>x.path==='/api/partner/demo-profile');if(i>=0){const p=w.pending.splice(i,1)[0];await delay(3800);await p.reply(200,profile(false));return;}if(w.pending.some(x=>x.path==='/api/platform/terms/current'))return;await delay(20);}})();
  const term=await w.waitRequest('/api/platform/terms/current');const termDelay=Date.now()-answered;
  check(await w.page.locator('.cz-app').count()===0,'terms verification still gates private Home');
  await snapshotBrand(w,'terms-same-pane',true,'light');
  await term.reply(200,terms(true));await w.page.locator('.cz-app').waitFor({timeout:15000});await driver;
  const marks=await w.page.evaluate(()=>({marks:window.__startupMarks,paint:performance.getEntriesByType('paint').map(x=>({name:x.name,ms:Math.round(x.startTime)}))}));
  metrics.push({case:'returning-owned-choice',staticShellBeforeJs:shell,authToTermsMs:termDelay,authToHomeMs:Date.now()-answered,partnerRequests:w.calls.filter(x=>x.path==='/api/partner/demo-profile').length,...marks});
  check(!w.calls.some(x=>x.path==='/api/partner/demo-profile'),'an owned roster choice does not wait or query partner profile');
  check(await w.page.locator('#cc-pre-react-shell').count()===0,'static shell removed after React mounts');await w.context.close();

  // Unknown/new owner: original positive partner flow must still work; the genuine
  // optional response cannot be assumed false or replaced by a synthetic demo.
  const cold=await contextFor({choice:false});await boot(cold);
  const coldAuth=await cold.waitRequest('/api/auth/me','Bearer boot-a');await coldAuth.reply(200,me('boot-a'));
  const partnerReq=await cold.waitRequest('/api/partner/demo-profile');check(await cold.page.locator('.cz-app').count()===0,'unknown new partner still waits for profile');
  await partnerReq.reply(200,profile(true));const coldTerms=await cold.waitRequest('/api/platform/terms/current');await coldTerms.reply(200,terms(true));await cold.page.locator('.cz-app').waitFor({timeout:15000});
  check(await cold.page.evaluate(()=>sessionStorage.getItem('crewcheck_demo_active')==='1'&&localStorage.getItem('crewcheck_partner_demo_account')==='boot-a'),'verified partner demo preserved');await cold.context.close();

  // Switch A→B while A getMe is pending; a delayed A response cannot release B.
  const s=await contextFor();await boot(s);const a=await s.waitRequest('/api/auth/me','Bearer boot-a');
  await s.page.evaluate(()=>{window.dispatchEvent(new Event('crewcheck:auth-will-change'));localStorage.setItem('crewcheck_auth_token','boot-b');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'boot-b',email:'boot-b@example.invalid',name:'SYNTHETIC boot-b',role:'user'}));window.dispatchEvent(new Event('crewcheck:auth-changed'));});
  const b=await s.waitRequest('/api/auth/me','Bearer boot-b');await a.reply(200,me('boot-a'));await s.page.waitForTimeout(100);
  check(await s.page.locator('.cz-app').count()===0,'late A never opens B before B auth');check(await s.page.evaluate(()=>JSON.parse(localStorage.getItem('crewcheck_auth_user')).id==='boot-b'),'late A cannot restore previous identity');
  await b.reply(200,me('boot-b'));
  const switchedDriver=(async()=>{const t=Date.now();while(Date.now()-t<6000){const i=s.pending.findIndex(x=>x.path==='/api/partner/demo-profile');if(i>=0){const p=s.pending.splice(i,1)[0];return p.reply(200,profile(false));}if(s.pending.some(x=>x.path==='/api/platform/terms/current'))return;await delay(20);}})();
  const bTerms=await s.waitRequest('/api/platform/terms/current');await bTerms.reply(200,terms(false));await switchedDriver;
  await s.page.getByRole('dialog',{name:'Termos SYNTHETIC'}).waitFor({timeout:15000});check(await s.page.locator('button').filter({hasText:'Aceitar e continuar'}).isDisabled(),'terms remain explicit consent, not auto-accepted');
  check(await s.page.locator('.cc-startup-shell').count()===0,'explicit terms never covered');
  await s.context.close();

  const expired=await contextFor();await boot(expired);const invalid=await expired.waitRequest('/api/auth/me','Bearer boot-a');await invalid.reply(401,{ok:false,code:'AUTH_REQUIRED'});await expired.page.waitForURL('**/login',{timeout:15000});
  check(await expired.page.evaluate(()=>localStorage.getItem('crewcheck_auth_token')===null),'confirmed expiry removes credential');check(await expired.page.locator('.cz-app').count()===0,'expired account never mounts protected Home');
  await expired.page.locator('.cc-startup-shell').waitFor({state:'detached'});
  await expired.context.close();
  // A useful public screen or an actual ErrorBoundary must replace admission,
  // including when the user profile request has not resolved.
  for(const error of [false,true]){
    const test=await contextFor();
    await test.page.route(origin+'/api/maintenance/status*',route=>route.fulfill({json:{
      enabled:true,title:error?{invalid:'synthetic'}:'Synthetic maintenance'
    }}));
    await boot(test);
    await test.page.locator(error?'#root [role="alert"] code':'.cc1267-maintenance-page h1').first().waitFor({timeout:15000});
    check(await test.page.locator('.cc-startup-shell,.cz-app').count()===0,(error?'error':'maintenance')+': no cover or private home');
    await test.context.close();
  }
  // Cold phone launch: hold the actual image request and then its real decode.
  // The auth and terms stages must both reserve a whole logo without a fade.
  const visual=await contextFor({width:320,height:568,theme:'light',holdLogo:true,holdDecode:true});
  await boot(visual,true);const visualAuth=await visual.waitRequest('/api/auth/me','Bearer boot-a');await waitBrandAttached(visual);
  await snapshotBrand(visual,'light-cold-download',false,'light');
  check(await visual.page.locator('.cz-app').count()===0,'visual download does not bypass auth');
  visual.releaseLogo();await waitBrandLoaded(visual);
  await snapshotBrand(visual,'light-cold-decode',false,'light');
  await visual.page.evaluate(()=>window.__releaseStartupLogoDecode());await waitBrandVisible(visual);
  await snapshotBrand(visual,'light-session-complete',true,'light');
  await visualAuth.reply(200,me('boot-a'));const visualTerms=await visual.waitRequest('/api/platform/terms/current');
  await waitBrandVisible(visual);await snapshotBrand(visual,'light-terms-complete',true,'light');
  check(await visual.page.evaluate(()=>window.lifts===1),'no second lift at TermsGate');
  check(await visual.page.locator('.cz-app').count()===0,'visual paint does not bypass terms');
  await visualTerms.reply(200,terms(true));await visual.page.locator('.cz-app').waitFor({timeout:15000});
  // Warm navigation from the same synthetic session uses unchanged authorization
  // and the same approved preloaded image. Releasing decode is visual only.
  await visual.page.reload({waitUntil:'commit'});const warmAuth=await visual.waitRequest('/api/auth/me','Bearer boot-a');
  await waitBrandAttached(visual);await waitBrandLoaded(visual);
  await visual.page.evaluate(()=>window.__releaseStartupLogoDecode());await waitBrandVisible(visual);
  await snapshotBrand(visual,'light-warm-session',true,'light');
  await warmAuth.reply(200,me('boot-a'));const warmTerms=await visual.waitRequest('/api/platform/terms/current');
  await waitBrandVisible(visual);await snapshotBrand(visual,'light-warm-terms',true,'light');
  await warmTerms.reply(200,terms(true));await visual.page.locator('.cz-app').waitFor({timeout:15000});
  check(await visual.page.evaluate(()=>window.lifts<=1&&!document.querySelector('.cc-cabin')),'warm shell removed with no replay');
  await visual.context.close();

  // Short landscape, dark theme and reduced motion. Keep all current terms
  // gates; a failed image must never show a broken glyph or block the launch.
  const missing=await contextFor({width:430,height:280,theme:'dark',reducedMotion:'reduce',holdLogo:true,logoFailure:true});
  await boot(missing,true);const missingAuth=await missing.waitRequest('/api/auth/me','Bearer boot-a');await waitBrandAttached(missing);
  await snapshotBrand(missing,'dark-landscape-download',false,'dark');missing.releaseLogo();
  await missing.page.waitForFunction(selector=>document.querySelector(selector)?.complete===true,brandSelector,{timeout:15000});
  await snapshotBrand(missing,'dark-landscape-missing',false,'dark');
  check(await missing.page.locator('.cc-startup-progress [role="status"]').isVisible(),'missing image still has startup status');
  await missingAuth.reply(200,me('boot-a'));const missingTerms=await missing.waitRequest('/api/platform/terms/current');
  await waitBrandAttached(missing);await snapshotBrand(missing,'dark-landscape-terms-missing',false,'dark');
  await missingTerms.reply(200,terms(true));await missing.page.locator('.cz-app').waitFor({timeout:15000});await missing.context.close();

  // Verify the fully decoded logo in the ordinary dark phone layout, not just
  // the failed-asset fallback. Reduced-motion preference stays honored.
  const dark=await contextFor({width:390,height:844,theme:'dark',reducedMotion:'reduce'});
  await boot(dark,true);const darkAuth=await dark.waitRequest('/api/auth/me','Bearer boot-a');
  await waitBrandVisible(dark);await snapshotBrand(dark,'dark-session-complete',true,'dark');
  await darkAuth.reply(200,me('boot-a'));const darkTerms=await dark.waitRequest('/api/platform/terms/current');
  await waitBrandVisible(dark);await snapshotBrand(dark,'dark-terms-complete',true,'dark');
  await darkTerms.reply(200,terms(true));await dark.page.locator('.cz-app').waitFor({timeout:15000});await dark.context.close();

  const failure=await contextFor({width:360,height:660,rejectDecode:true,scale:2});
  await boot(failure,true);const owner=await failure.waitRequest('/api/auth/me','Bearer boot-a');
  await failure.page.waitForFunction(()=>window.decodeRejected);
  await snapshotBrand(failure,'decode-rejected',false,'light');
  await failure.page.evaluate(()=>{
    Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
    window.dispatchEvent(new Event('offline'));
  });
  const notice=failure.page.locator('body > #crewcheck-offline-status');
  await notice.waitFor({state:'attached'});
  check(!await notice.isVisible(),'no roster provenance visible above opening');
  const retry=failure.page.getByRole('button',{name:'Tentar novamente'});
  await retry.scrollIntoViewIfNeeded();
  check(await retry.isVisible()&&await failure.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector(".cc-startup-shell").scrollWidth<=innerWidth+1),'offline retry accessible');
  await failure.page.evaluate(()=>{
    Reflect.deleteProperty(navigator,'onLine');
    window.dispatchEvent(new Event('online'));
  });
  await owner.reply(200,me('boot-a'));
  const afterFailure=await failure.waitRequest('/api/platform/terms/current');
  await afterFailure.reply(200,terms(true));await failure.page.locator('.cz-app').waitFor({timeout:15000});
  check(await failure.page.locator('.cc-cabin').count()===0,'failed decode cannot hold shell');
  await failure.context.close();

  // Effective 200% zoom of the smallest 320x568 portrait, including the
  // fixed surface's own scroll area (documentElement alone can miss it).
  const zoom=await contextFor({width:160,height:284});
  await boot(zoom,true);
  const zoomAuth=await zoom.waitRequest('/api/auth/me','Bearer boot-a');
  await waitBrandVisible(zoom);
  await snapshotBrand(zoom,'portrait-zoom',true,'light');
  check(await zoom.page.locator('.cc-startup-shell').evaluate(shell=>{
    const visible=el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;};
    return shell.scrollWidth<=shell.clientWidth+1&&visible(shell.querySelector('[role="status"]'))&&visible(shell.querySelector('.cc-startup-track'));
  }),'zoomed opening shows the complete status and track without horizontal scrolling');
  await zoomAuth.reply(200,me('boot-a'));
  const zoomTerms=await zoom.waitRequest('/api/platform/terms/current');
  await zoomTerms.reply(200,terms(true));
  await zoom.page.locator('.cz-app').waitFor({timeout:15000});
  await zoom.context.close();

  // A genuinely unavailable/slow brand must not add a gate to useful first paint.
  const slowBrand=await contextFor({width:390,height:844,theme:'dark',holdLogo:true});
  await boot(slowBrand,true);const slowBrandAuth=await slowBrand.waitRequest('/api/auth/me','Bearer boot-a');await waitBrandAttached(slowBrand);
  await snapshotBrand(slowBrand,'dark-slow-session',false,'dark');
  await slowBrandAuth.reply(200,me('boot-a'));const slowBrandTerms=await slowBrand.waitRequest('/api/platform/terms/current');await waitBrandAttached(slowBrand);
  await snapshotBrand(slowBrand,'dark-slow-terms',false,'dark');
  await slowBrandTerms.reply(200,terms(true));await slowBrand.page.locator('.cz-app').waitFor({timeout:15000});
  check(await slowBrand.page.locator(brandSelector).count()===0,'Home opens while logo is still held');
  slowBrand.releaseLogo();await slowBrand.context.close();

  // A paused CSS clock cannot hold admission, even indefinitely.
  const fast=await contextFor({width:430,height:780,theme:'dark'});
  await fast.page.addInitScript(()=>document.addEventListener('animationstart',event=>{
    if(event.animationName==='cc-window-lift'){
      event.target.getAnimations().forEach(a=>a.pause());
      window.liftPaused=true;
    }
  }));
  await boot(fast);const fastAuth=await fast.waitRequest('/api/auth/me','Bearer boot-a');
  await fast.page.waitForFunction(()=>window.liftPaused);
  await fastAuth.reply(200,me('boot-a'));const fastTerms=await fast.waitRequest('/api/platform/terms/current');
  await fastTerms.reply(200,terms(true));await fast.page.locator('.cz-app').waitFor({timeout:15000});
  check(await fast.page.evaluate(()=>window.lifts===1&&!document.querySelector('.cc-cabin')),'no admission gate or residual window');
  await fast.context.close();
  console.log('PASS boot window: no replay, stalled motion, offline help, rejected decode, dark and reduced');
  console.log(JSON.stringify({metrics,failures},null,2));assert.deepEqual(failures,[],'startup shell and gating acceptance');
  console.log('PASS fast startup shell and complete logo: owned choice, new partner, stale A, B terms, expired session, cold/warm, slow/failed image and light/dark; synthetic browser only');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}

// The same prepared dist is warmed by its real worker. Reopen it with the
// server stopped, then verify identity changes and the offline login screen.
execFileSync(process.execPath,['scripts/audit-pwa-offline-cold-browser.mjs'],{stdio:'inherit',timeout:120000});
