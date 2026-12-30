// Synthetic real prepared app. No accounts, provider calls or network outside localhost.
import assert from 'node:assert/strict';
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
async function contextFor({choice=true,holdEntry=false,partner=false}={}){
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.addInitScript(({choice})=>{
    if(sessionStorage.getItem('boot-synthetic-seeded'))return;
    sessionStorage.setItem('boot-synthetic-seeded','1');
    const user=id=>({id,email:id+'@example.invalid',name:'SYNTHETIC '+id,role:'user'});
    localStorage.setItem('crewcheck_auth_user',JSON.stringify(user('boot-a')));localStorage.setItem('crewcheck_auth_token','boot-a');
    localStorage.setItem('crewcheck_language','pt-BR');localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
    const now=new Date(),date=`${String(now.getDate()).padStart(2,'0')}/${String(now.getMonth()+1).padStart(2,'0')}/${now.getFullYear()}`;
    if(choice)for(const id of ['boot-a','boot-b']){
      const roster={crewName:'SYNTHETIC ROSTER '+id,crewId:id==='boot-a'?'900101':'900102',base:'BSB',rank:'CMS',airline:'LA',month:now.getMonth()+1,year:now.getFullYear(),rawText:'SYNTHETIC ONLY',days:[{date,dayOfWeek:'SYN',type:'CRM',pairingCode:'CRM',dutyReport:'08:00',dutyDebrief:'12:00',dutyReportSource:'published',dutyDebriefSource:'published',legs:[],dutyHours:4,flyingHours:0,isNextDay:false,hotel:null,base:'BSB'}]};
      localStorage.setItem('crewcheck_roster_choice_v1_'+id,JSON.stringify({owner:id,roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'SYNTHETIC'}));
    }
    window.__startupMarks={};new MutationObserver(()=>{
      if(document.querySelector('#cc-pre-react-shell')&&!window.__startupMarks.shell)window.__startupMarks.shell=performance.now();
      if(document.querySelector('.cz-app')&&!window.__startupMarks.home)window.__startupMarks.home=performance.now();
    }).observe(document,{subtree:true,childList:true});
  },{choice});
  let releaseEntry;
  const entryBarrier=holdEntry?new Promise(resolve=>{releaseEntry=resolve;}):Promise.resolve();
  const calls=[],pending=[];
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname===entry){await entryBarrier;return route.continue();}
    if(!url.pathname.startsWith('/api/'))return route.continue();
    calls.push({path:url.pathname,auth:req.headers().authorization});
    if(['/api/auth/me','/api/partner/demo-profile','/api/platform/terms/current'].includes(url.pathname)){
      pending.push({path:url.pathname,auth:req.headers().authorization,reply:(status,body)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}).catch(()=>undefined)});return;
    }
    return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"code":"SYNTHETIC_UNAVAILABLE"}'});
  });
  const page=await context.newPage();
  const waitRequest=async(path,auth)=>{const start=Date.now();while(Date.now()-start<15000){const i=pending.findIndex(x=>x.path===path&&(!auth||x.auth===auth));if(i>=0)return pending.splice(i,1)[0];await delay(20);}throw Error('missing intercepted '+path+' '+auth);};
  return {context,page,calls,pending,releaseEntry,waitRequest,partner};
}
const me=id=>({ok:true,authenticated:true,user:user(id)});
const terms=accepted=>({ok:true,terms:{id:'syn',version:7,title:'Termos SYNTHETIC',body:'SYNTHETIC ONLY',contentHash:'syn',accepted}});
const profile=partner=>({ok:true,partner,demoRosterEnabled:partner,partnerName:'SYNTHETIC PARTNER'});
const boot=async f=>f.page.goto(`${origin}/app`,{waitUntil:'commit'});
try{
  // Returning real roster: show static neutral shell before module execution;
  // admission still waits for getMe and terms, not the obsolete demo lookup.
  const w=await contextFor({holdEntry:true});await boot(w);await w.page.waitForTimeout(650);
  const shell=await w.page.locator('#cc-pre-react-shell').isVisible();check(shell,'pre-React neutral shell is visible with entry held');
  check(await w.page.locator('.cz-app').count()===0,'no private shell while JS or auth is pending');
  w.releaseEntry();const request=await w.waitRequest('/api/auth/me','Bearer boot-a');
  check(await w.page.locator('.cz-app').count()===0,'private Home stays closed until auth');
  const answered=Date.now();await request.reply(200,me('boot-a'));
  const driver=(async()=>{const t=Date.now();while(Date.now()-t<6000){const i=w.pending.findIndex(x=>x.path==='/api/partner/demo-profile');if(i>=0){const p=w.pending.splice(i,1)[0];await delay(3800);await p.reply(200,profile(false));return;}if(w.pending.some(x=>x.path==='/api/platform/terms/current'))return;await delay(20);}})();
  const term=await w.waitRequest('/api/platform/terms/current');const termDelay=Date.now()-answered;
  check(await w.page.locator('.cz-app').count()===0,'terms verification still gates private Home');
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
  await s.page.getByRole('dialog',{name:'Termos SYNTHETIC'}).waitFor({timeout:15000});check(await s.page.locator('button').filter({hasText:'Aceitar e continuar'}).isDisabled(),'terms remain explicit consent, not auto-accepted');await s.context.close();

  const expired=await contextFor();await boot(expired);const invalid=await expired.waitRequest('/api/auth/me','Bearer boot-a');await invalid.reply(401,{ok:false,code:'AUTH_REQUIRED'});await expired.page.waitForURL('**/login',{timeout:15000});
  check(await expired.page.evaluate(()=>localStorage.getItem('crewcheck_auth_token')===null),'confirmed expiry removes credential');check(await expired.page.locator('.cz-app').count()===0,'expired account never mounts protected Home');await expired.context.close();
  console.log(JSON.stringify({metrics,failures},null,2));assert.deepEqual(failures,[],'startup shell and gating acceptance');
  console.log('PASS fast startup shell: owned choice, new partner, stale A, B terms, expired session; synthetic browser only');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
