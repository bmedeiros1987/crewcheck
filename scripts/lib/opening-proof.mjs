// Compiled /app, local assets and a synthetic returning crew member only.
// No artificial waits in the three unrecorded time samples.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const viewport = {width:412, height:916};
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function measure(browser,origin,entry,out,record=false,theme='light') {
  const context = await browser.newContext({
    viewport, colorScheme:theme, isMobile:true, hasTouch:true, deviceScaleFactor:1,
    serviceWorkers:'block', ...(record?{recordVideo:{dir:out,size:viewport}}:{})
  });
  await context.addInitScript(theme=>{
    const user=id=>({id,email:id+'@example.invalid',name:'SYNTHETIC '+id,role:'user'});
    localStorage.setItem('crewcheck_auth_user',JSON.stringify(user('boot-a')));localStorage.setItem('crewcheck_auth_token','boot-a');
    localStorage.setItem('crewcheck_theme_mode',theme);localStorage.setItem('crewcheck_language','pt-BR');localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
    const now=new Date(),date=`${String(now.getDate()).padStart(2,'0')}/${String(now.getMonth()+1).padStart(2,'0')}/${now.getFullYear()}`;
    for(const id of ['boot-a']){
      const roster={crewName:'SYNTHETIC ROSTER '+id,crewId:id==='boot-a'?'900101':'900102',base:'BSB',rank:'CMS',airline:'LA',month:now.getMonth()+1,year:now.getFullYear(),rawText:'SYNTHETIC ONLY',days:[{date,dayOfWeek:'SYN',type:'CRM',pairingCode:'CRM',dutyReport:'08:00',dutyDebrief:'12:00',dutyReportSource:'published',dutyDebriefSource:'published',legs:[],dutyHours:4,flyingHours:0,isNextDay:false,hotel:null,base:'BSB'}]};
      localStorage.setItem('crewcheck_roster_choice_v1_'+id,JSON.stringify({owner:id,roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'SYNTHETIC'}));
    }
    const times=window.__times={lifts:0};
    document.addEventListener('animationstart',event=>{
      if(event.animationName==='cc-window-lift')times.lifts++;
    });
    const observer=new MutationObserver(()=>{
      if(!times.shell&&document.querySelector('#cc-pre-react-shell'))times.shell=Math.round(performance.now());
      if(!times.home&&document.querySelector('.cz-app')){
        times.home=Math.round(performance.now());
        observer.disconnect();
      }
    });
    observer.observe(document,{subtree:true,childList:true});
  },theme);
  const page=await context.newPage(), video=page.video();
  const stem='CrewCheck-'+theme;
  // The module is held for the entry frame. document.fonts.ready can itself
  // depend on that module, so read the actual compositor without waiting.
  const cdp=record?await context.newCDPSession(page):null;
  const capture=async label=>{
    const shot=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true});
    fs.writeFileSync(path.join(out,stem+'-'+label+'.png'),Buffer.from(shot.data,'base64'));
    const jpeg=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:58,fromSurface:true});
    console.log('Boot '+theme+label+' (JPEG): '+jpeg.data);
  };
  const responses={
    '/api/auth/me':{ok:true,authenticated:true,user:{id:'boot-a',email:'boot-a@example.invalid',name:'SYNTHETIC boot-a',role:'user'}},
    '/api/platform/terms/current':{ok:true,terms:{id:'syn',version:7,title:'Termos SYNTHETIC',body:'SYNTHETIC ONLY',contentHash:'syn',accepted:true}},
    '/api/partner/demo-profile':{ok:true,partner:false,demoRosterEnabled:false},
  };
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    const key=url.pathname;
    if(record&&key===entry){
      await wait(290);
      await capture('Entry');
    }
    if(!key.startsWith('/api/'))return route.continue().catch(()=>{});
    if(record&&key==='/api/auth/me'){
      await wait(440);
      await capture('Auth');
    }
    if(record&&key==='/api/platform/terms/current'){
      await wait(340);
      await capture('Terms');
    }
    return route.fulfill({status:responses[key]?200:503,json:responses[key]||{ok:false}}).catch(()=>{});
  });
  let result;
  try {
    await page.clock.setFixedTime(new Date('2026-12-31T15:00:00Z'));
    await page.goto(origin+'/app?app=1',{waitUntil:'commit'});
    await page.locator('.cz-app').waitFor({timeout:20000});
    result=await page.evaluate(()=>({...window.__times,
      paints:performance.getEntriesByType('paint').map(x=>[x.name,Math.round(x.startTime)])}));
    assert.ok(result.shell&&result.home>=result.shell);
    assert.equal(await page.locator('#cc-pre-react-shell,.cc-startup-shell').count(),0);
    const menu=page.locator('body > nav.cz-bottom-nav');
    await menu.waitFor({timeout:10000});
    await menu.getByRole('button',{name:'FlightDeck',exact:true}).waitFor({timeout:10000});
    if(record){
      assert.equal(result.lifts,1,'only one opening per recording');
      await page.locator('.cz-app[data-view="cockpit"]').waitFor({timeout:10000});
      await page.waitForTimeout(650);
      await page.screenshot({path:path.join(out,stem+'-FlightDeck.png')});
      await menu.getByRole('button',{name:'Escala',exact:true}).click({timeout:5000});
      await page.locator('.cz-app[data-view="roster"]').waitFor({timeout:5000});
    }
  } finally { await context.close(); }
  if(video){
    const file=path.join(out,stem+'.webm');
    await video.saveAs(file);
    await video.delete();
    assert.ok(fs.statSync(file).size>10000);
  }
  return result;
}

export async function openingProof(browser,origin,dist,out) {
  const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
  const entry=html.match(/<script[^>]+type="module"[^>]+src="([^"\s]+)"/)?.[1];
  assert.ok(entry);
  fs.mkdirSync(out,{recursive:true});
  const raw=[];
  for(let k=0;k<3;k++)raw.push(await measure(browser,origin,entry,out));
  const medianHomeMs=raw.map(s=>s.home).sort((a,b)=>a-b)[1];
  console.log('Local cold boot',JSON.stringify({raw,medianHomeMs}));
  const recordings={};
  for(const theme of ['light','dark'])recordings[theme]=await measure(browser,origin,entry,out,true,theme);
  fs.writeFileSync(path.join(out,'startup.json'),JSON.stringify({viewport,raw,medianHomeMs,recordings},null,2));
  console.log('Recorded startup',JSON.stringify(recordings));
}
