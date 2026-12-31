import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {buildRosterLegendFixture} from './lib/roster-legend-fixture.mjs';

const output=path.resolve(process.env.ROSTER_LIST_CLOCK_EVIDENCE||'artifacts/roster-list-clock-geometry');
const css=process.env.ROSTER_PRODUCTION_CSS;
assert(css&&fs.existsSync(css),'explicit compiled shipping CSS required');
fs.mkdirSync(output,{recursive:true});
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'roster-list-clock-'));
await buildRosterLegendFixture(path.join(dir,'app.js'));
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const shell='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/actual.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
const server=http.createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('content-type','text/html');res.end(shell);}
 else if(req.url==='/actual.css'){res.setHeader('content-type','text/css');res.end(fs.readFileSync(css));}
 else if(req.url==='/app.js'){res.setHeader('content-type','text/javascript');res.end(fs.readFileSync(path.join(dir,'app.js')));}
 else {res.writeHead(404).end();}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
const results=[];
const cases=[
 {id:'list-same-day',code:'QA9300',clock:'10:00 → 11:00',markers:0},
 {id:'list-one-next',code:'QA9301',clock:'23:00 → 01:00(+1)',markers:1},
 {id:'list-both-next',code:'QA9302',clock:'01:00(+1) → 02:00(+1)',markers:2},
 {id:'list-plain-next',code:'QA9303',clock:'01:30 +1 → 02:30 +1',markers:2}
];
const draw=async(page,row)=>{await row.scrollIntoViewIfNeeded();await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));};

try {
 for(const width of [320,390,430,431,600,601,768])for(const theme of ['light','dark'])for(const scale of [1,1.5,2]){
  const context=await browser.newContext({viewport:{width,height:900},timezoneId:'America/Sao_Paulo',serviceWorkers:'block'});
  let blocked=0;const errors=[];
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(blocked++,route.abort()));
  await context.addInitScript(({theme,scale})=>{
   const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2032-10-19T15:00:00Z']));}static now(){return RealDate.parse('2032-10-19T15:00:00Z');}};
   localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic-list-clock'}));
   localStorage.setItem('crewcheck_auth_token','synthetic-only');
   const apply=()=>{if(!document.documentElement)return false;document.documentElement.dataset.crewTheme=theme;document.documentElement.dataset.crewTextSize=String(scale*100);document.documentElement.style.setProperty('--cc-text-scale',String(scale));return true;};
   if(!apply())new MutationObserver((_,observer)=>{if(apply())observer.disconnect();}).observe(document,{childList:true});
  },{theme,scale});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
  await page.evaluate(()=>window.__setSurface('roster'));await page.locator('.cc-roster-premium-v1397').waitFor();
  await page.evaluate(()=>{
   const day='2032-10-19',next='2032-10-20',base=window.__initial.find(event=>event.id==='flight');
   window.__listClockFixture=[
    ['list-same-day','QA9300','10:00','11:00',day,day],
    ['list-one-next','QA9301','23:00','01:00(+1)',day,next],
    ['list-both-next','QA9302','01:00(+1)','02:00(+1)',next,next],
    ['list-plain-next','QA9303','01:30','02:30',next,next]
   ].map(([id,flightNumber,departure,arrival,startDay,endDay])=>{
    const event=structuredClone(base);
    Object.assign(event,{id,flightNumber,departure,arrival,presentation:'09:00',origin:'GRU',destination:'GIG',subtitle:'',date:new Date(day+'T15:00:00Z')});
    event.day={...event.day,date:day};
    event.canonical={...event.canonical,id,date:day,publishedDay:{...event.canonical.publishedDay,date:day},
     startDateTime:startDay+'T'+departure.slice(0,5)+':00-03:00',endDateTime:endDay+'T'+arrival.slice(0,5)+':00-03:00'};
    return event;
   });
   window.__listClockSource=JSON.stringify(window.__listClockFixture);window.__setEvents(window.__listClockFixture);
  });
  await page.getByRole('button',{name:'Exibir opções da escala',exact:true}).click();
  await page.locator('[data-roster-layout-choice="list"]').click();
  await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});
  const list=page.locator('.cc-roster-days-v1397[data-roster-layout="list"]');await list.waitFor();
  assert.equal(await list.locator('button[aria-haspopup="dialog"]').count(),cases.length);
  assert.equal(await list.locator('.cc-roster-flight-grid-v1397,.cc-roster-event-finance-v1397,.cc-roster-actions-v1397').count(),0);
  await page.evaluate(()=>document.fonts.ready);
  const geometry=[];
  for(const item of cases){
   const row=list.locator(`[data-roster-event-id="${item.id}"] button[aria-haspopup="dialog"]`);await draw(page,row);
   const clock=row.locator('.cc-roster-list-clock');
   assert.equal((await clock.innerText()).replace(/\s+/g,' '),item.clock);
   assert.equal(await clock.locator('abbr[aria-label="dia seguinte"]').count(),item.markers);
   const spoken=await row.getAttribute('aria-label');
   assert.equal((spoken.match(/dia seguinte/g)||[]).length,item.markers,'full next-day names remain exposed');
   assert.equal(await row.getAttribute('aria-expanded'),'false');
   const measured=await row.evaluate(button=>{
    const title=button.querySelector('.cc-roster-list-title');
    const code=title.querySelector('strong'),route=title.querySelector('span'),clock=button.querySelector('.cc-roster-list-clock');
    const chevron=button.querySelector(':scope > svg');
    const box=el=>el.getBoundingClientRect().toJSON();
    const glyphs=el=>{
     const result=[];const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
     for(let node;node=walker.nextNode();)for(let index=0;index<node.length;index++){
      const char=node.textContent[index];if(/\s/.test(char))continue;
      const range=document.createRange();range.setStart(node,index);range.setEnd(node,index+1);
      for(const rect of range.getClientRects())if(rect.width&&rect.height)result.push({char,...rect.toJSON()});
     }
     return result;
    };
    const inBounds=(rect,outer)=>rect.left>=outer.left-1&&rect.right<=outer.right+1&&rect.top>=outer.top-1&&rect.bottom<=outer.bottom+1;
    const lines=glyphs=>new Set(glyphs.map(r=>Math.round(r.top))).size;
    const rect=box(button),titleBox=box(title),clockBox=box(clock),codeGlyphs=glyphs(code),routeGlyphs=glyphs(route),clockGlyphs=glyphs(clock);
    // Check each numeric endpoint and each marker as a unit, not merely row width.
    // A line break between whole endpoint tokens is legitimate, one in a time or +1 is not.
    const endpointLines=[];
    for(const node of clock.childNodes){
     const text=node.nodeType===Node.TEXT_NODE?node.textContent:node.textContent;
     for(const match of text.matchAll(/\d{2}:\d{2}|\(\+1\)|\+1/g)){
      if(node.nodeType===Node.TEXT_NODE){
       const r=document.createRange();r.setStart(node,match.index);r.setEnd(node,match.index+match[0].length);
       endpointLines.push({value:match[0],lines:new Set([...r.getClientRects()].filter(b=>b.width&&b.height).map(b=>Math.round(b.top))).size});
      }else endpointLines.push({value:match[0],lines:lines(glyphs(node))});
     }
    }
    return {rect,title:titleBox,clock:clockBox,chevron:box(chevron),codeLines:lines(codeGlyphs),routeLines:lines(routeGlyphs),clockLines:lines(clockGlyphs),
     inside:[...codeGlyphs,...routeGlyphs].every(r=>inBounds(r,titleBox)&&inBounds(r,rect))&&clockGlyphs.every(r=>inBounds(r,clockBox)&&inBounds(r,rect)),
     codeGlyphs:codeGlyphs.length,routeGlyphs:routeGlyphs.length,clockGlyphs:clockGlyphs.length,endpointLines,
     scrollOverflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),font:parseFloat(getComputedStyle(code).fontSize),lineHeight:parseFloat(getComputedStyle(code).lineHeight)};
   });
   geometry.push({id:item.id,...measured});
   const why=JSON.stringify({width,theme,scale,item:item.id,...measured});
   assert.ok(measured.rect.height>=48&&measured.inside&&measured.scrollOverflow<=1,why);
   assert.ok(measured.codeGlyphs>=6&&measured.routeGlyphs>=7&&measured.clockGlyphs>=11,'actual title/route/clock glyphs must render: '+why);
   assert.equal(measured.codeLines,1,'flight identifier must not break vertically: '+why);
   assert.ok(measured.routeLines<=2,'route must not collapse into a narrow vertical column: '+why);
   assert.ok(measured.clockLines<=2&&measured.endpointLines.length===2+item.markers&&measured.endpointLines.every(x=>x.lines===1),'clock endpoints/markers stay intact: '+why);
   if(width<=600&&scale>=1.5)assert.ok(measured.clock.top>=measured.title.bottom-.5,'large mobile reading puts clock below title: '+why);
   if(width<=430&&item.markers>0)assert.ok(measured.clock.top>=measured.title.bottom-.5,'long next-day clocks do not squeeze the title at narrow phone widths: '+why);
   assert.ok(measured.rect.height<=measured.lineHeight*7+20,'compact row must not grow into a vertical stack: '+why);
  }
  const critical=list.locator('[data-roster-event-id="list-both-next"] button');await draw(page,critical);
  await page.keyboard.press('Tab');await critical.focus();
  const focus=await critical.evaluate(button=>({active:document.activeElement===button,style:getComputedStyle(button).outlineStyle,width:parseFloat(getComputedStyle(button).outlineWidth)}));
  assert.ok(focus.active&&focus.style!=='none'&&focus.width>=2,'keyboard focus remains visible');
  await page.keyboard.press('Enter');const dialog=page.getByRole('dialog',{name:'Detalhes do voo'});await dialog.waitFor();
  assert.equal(await dialog.locator('[data-roster-detail-id]').getAttribute('data-roster-detail-id'),'list-both-next');
  await dialog.getByRole('button',{name:'Voltar à escala'}).click();await dialog.waitFor({state:'detached'});
  assert.equal(await critical.evaluate(button=>document.activeElement===button),true,'focus returns to the same activity');
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__listClockFixture)),await page.evaluate(()=>window.__listClockSource),'source fixture is untouched');
  assert.deepEqual(errors,[]);assert.equal(blocked,0,'no remote requests');
  results.push({width,theme,scale,geometry,focus});
  await critical.screenshot({path:path.join(output,`${width}-${theme}-${scale*100}.png`)});
  await context.close();
  console.log('PASS compact list clocks',width,theme,scale*100);
 }
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({css,scope:'Actual list row, shipping CSS and offline fallback font; no physical device, no Inter acceptance',results},null,2));
 console.log('PASS compact next-day rows:',results.length,'viewports/themes/reading scales,',results.length*cases.length,'rows');
} finally {await browser.close();await new Promise(done=>server.close(done));fs.rmSync(dir,{recursive:true,force:true});}
