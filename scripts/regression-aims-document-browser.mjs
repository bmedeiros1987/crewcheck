import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import ts from 'typescript';
const labelModule = ts.transpileModule(fs.readFileSync('client/src/components/v1391/rosterActivityLabel.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
const {rosterActivityLabel}=await import('data:text/javascript,'+encodeURIComponent(labelModule));
for(const label of ['Descanso entre jornadas','DESCANSO BASE ENTRE JORNADAS','DESCANSO_BASE_CONTINUIDADE','Descanso entre jornadas na base · BSB','Descanso na base']) assert.equal(rosterActivityLabel(label),'Descanso');
for(const label of ['PERNOITE','PERNOITE ENTRE JORNADAS','Pernoite em GRU']) assert.equal(rosterActivityLabel(label),'Pernoite');
for(const code of ['DO','QA1001','DR','ASB','Descanso publicado']) assert.equal(rosterActivityLabel(code),code);
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const output = path.resolve(process.env.AIMS_EVIDENCE_DIR || 'artifacts/aims-document');
const dist = path.resolve(process.env.AIMS_CSS_DIST || 'dist');
fs.mkdirSync(output, { recursive: true });
const home = ts.createSourceFile('Home.tsx', fs.readFileSync('client/src/pages/Home.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const shellProps = { className: 'cz-app', 'data-view': 'roster' };
let rootTag;
function readShell(node) {
 if(ts.isVariableDeclaration(node) && node.name.getText(home)==='DEFAULT_VERSION' && node.initializer && ts.isStringLiteral(node.initializer)) shellProps['data-version']=node.initializer.text;
 if((ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)) && node.attributes.properties.some(a=>ts.isJsxAttribute(a)&&a.name.text==='data-ipad-layout-v14394')) {
  rootTag=node.tagName.getText(home);
  for(const a of node.attributes.properties) if(ts.isJsxAttribute(a)&&a.name.text.startsWith('data-')&&a.initializer&&ts.isStringLiteral(a.initializer))shellProps[a.name.text]=a.initializer.text;
 }
 ts.forEachChild(node,readShell);
}
readShell(home);
assert.equal(rootTag,'main');assert.ok(shellProps['data-version']);assert.equal(shellProps['data-ipad-layout-v14394'],'contained');

// Synthetic events only. Render the actual component, publication runtime, and
// shipping stylesheet. The harness supplies props, never replaces renderer logic.
const entry = `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import RosterLaunchView from ${JSON.stringify(path.resolve('client/src/components/v1391/RosterLaunchView.tsx'))};
import {AimsDocumentView} from ${JSON.stringify(path.resolve('client/src/components/v1391/AimsDocumentView.tsx'))};
import {setCrewCheckThemePreference} from ${JSON.stringify(path.resolve('client/src/lib/themeRuntime.ts'))};window.setAimsTheme=setCrewCheckThemePreference;
const flight=(id,code,date)=>({id,kind:'flight',flightNumber:code,day:{date},origin:'AAA',destination:'BBB',operationalTimeZone:'America/Sao_Paulo',presentation:'21:45',departure:'23:30',arrival:'01:15(+1)',subtitle:'Detalhe sintético '+code,canonical:{kind:'flight',date,startDateTime:date+'T23:30:00-03:00',endDateTime:date+'T23:59:00-03:00'}});
const activity=(id,type,date,kind='duty')=>({id,kind,title:type,day:{date,type,startTime:'08:00',endTime:'16:00'},canonical:{kind,date}});
const comparable=(id,code,date,origin,destination,presentation,departure,arrival)=>({...flight(id,code,date),origin,destination,presentation,departure,arrival,canonical:{kind:'flight',date,startDateTime:date+'T'+departure+':00-03:00',endDateTime:date+'T'+arrival+':00-03:00'}});
const fixtures=[flight('first','QA1001','2026-10-01'),flight('duplicate','QA1002','2026-10-01'),flight('duplicate','QA1003','2026-10-01'),{...activity('day-stay','PERNOITE','2026-10-01','stay'),origin:'BBB',destination:'BBB'},comparable('oct2-a','QA3280','2026-10-02','BSB','VCP','08:35','09:23','11:09'),comparable('oct2-b','QA3281','2026-10-02','VCP','BSB','Conexão/Solo','11:47','13:16'),comparable('oct2-c','QA3794','2026-10-02','BSB','CWB','Conexão/Solo','14:00','15:20'),activity('reserve','RES','2026-10-08'),comparable('oct3-a','QA3283','2026-10-03','CWB','GRU','06:35','06:58','08:28'),{...activity('oct3-stay','PERNOITE','2026-10-03','stay'),origin:'GRU',destination:'GRU',canonical:{kind:'stay',date:'2026-10-03',startDateTime:'2026-10-03T08:58:00-03:00',endDateTime:'2026-10-03T21:53:00-03:00'},day:{date:'2026-10-03',type:'PERNOITE',startTime:'08:58',endTime:'21:53'}},comparable('oct3-b','QA4001','2026-10-03','GRU','AAA','21:53','22:40','23:50'),activity('standby','HSB','2026-10-09'),activity('off','DO','2026-10-04','rest'),activity('stay','PERNOITE','2026-10-05','stay'),activity('training','SIM','2026-10-06'),{...flight('extra','QA2001','2026-10-07'),leg:{workType:'PS'}},flight('last','QA9001','2026-10-31'),{id:'unknown',kind:'duty',title:'Sem data',day:{date:'2026-02-31'},canonical:{date:'2026-02-31'}}];
localStorage.setItem('crewcheck_auth_token','synthetic-local-only');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'doc-test-a'}));
function App(){const [testMonth,setTestMonth]=useState('');window.docMonth=setTestMonth;const [events,setEvents]=useState(fixtures);const [revision,setRevision]=useState(0);window.docRerender=()=>setRevision(value=>value+1);window.docRestFixture=()=>{setTestMonth('');setEvents([{...activity('base-rest','DESCANSO_BASE_CONTINUIDADE','2026-10-12'),day:{date:'2026-10-12',type:'DESCANSO_BASE_CONTINUIDADE',pairingCode:'DESCANSO BASE ENTRE JORNADAS',dutyReport:'12:30',dutyDebrief:'08:30(+1)'},canonical:{date:'2026-10-12',kind:'rest'}},activity('overnight','PERNOITE','2026-10-12','stay')]);};window.docFixture=mode=>setEvents(mode==='empty'?[]:mode==='other'?[flight('other','QA7000','2026-10-12')]:fixtures);return <main {...${JSON.stringify(shellProps)}}><div style={{maxWidth:1100,margin:'0 auto',padding:12}}>{testMonth?<AimsDocumentView month={testMonth} events={[flight('month-end','QA9999',testMonth+'-'+String(new Date(Date.UTC(Number(testMonth.slice(0,4)),Number(testMonth.slice(5)),0)).getUTCDate()))]} describe={()=>({mode:'operating',label:'Voo tripulando'})}/>:<RosterLaunchView events={[...events]} setView={()=>{}}/>}</div></main>};createRoot(document.getElementById('root')).render(<App/>);
`;
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',format:'iife',outfile:path.join(output,'app.js'),tsconfig:'tsconfig.json',define:{'process.env.NODE_ENV':'"production"'},logLevel:'error'});
const index = fs.readFileSync(path.join(dist,'index.html'),'utf8');
const links = [...index.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/g)].map(m=>m[0]).filter(tag=>!tag.includes('https://')).join('\n');
fs.writeFileSync(path.join(output,'index.html'),`<!doctype html><html lang="pt-BR" data-crew-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${links}<link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>`);
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;const base=pathname.startsWith('/assets/')?dist:output;const file=path.resolve(base,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(base+path.sep)||!fs.existsSync(file))return res.writeHead(404).end();res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':file.endsWith('.woff2')?'font/woff2':'text/html');res.end(fs.readFileSync(file));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;const results=[];const failures=[];
// Format and zoom sit under the collapsed "Exibição" expander of the roster.
const {openRosterViewOptions:openView,closeRosterViewOptions:closeView,chooseRosterFormat,assertRosterFormat}=createRequire(import.meta.url)('./lib/roster-format-controls.cjs');
try{
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
 const page=await browser.newPage({timezoneId:'Pacific/Auckland'});page.on('pageerror',e=>failures.push(e.message));
 await page.clock.install({time:new Date('2026-10-21T02:59:59Z')});
 await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await page.goto(origin);await openView(page);await page.getByRole('group',{name:'Formato da escala',exact:true}).waitFor();

 await chooseRosterFormat(page,'aims');await page.locator('.cc-doc-sheet').waitFor();
 // Navigation may legitimately take longer than the one-second midnight fixture.
 // Start the clock contract after preparation; keep both boundary assertions exact.
 await page.clock.setSystemTime(new Date('2026-10-21T02:59:58Z'));
 await page.clock.pauseAt(new Date('2026-10-21T02:59:59Z'));
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await page.clock.runFor(0);
 const currentDay=()=>page.locator('.cc-doc-day h3[aria-current="date"] time');
 assert.equal(await currentDay().getAttribute('datetime'),'2026-10-20','today uses roster UTC-03, not UTC/device date');
 await page.clock.runFor(2100);
 assert.equal(await currentDay().getAttribute('datetime'),'2026-10-21','midnight updates while open');
 await page.clock.setSystemTime(new Date('2026-10-23T12:00:00Z'));
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await page.waitForFunction(()=>document.querySelector('h3[aria-current="date"] time')?.getAttribute('datetime')==='2026-10-23');
 await page.clock.setSystemTime(new Date('2026-10-21T12:00:00Z'));
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await page.waitForFunction(()=>document.querySelector('h3[aria-current="date"] time')?.getAttribute('datetime')==='2026-10-21');
 await page.clock.resume();
 const sourceIds=await page.locator('.cc-doc-token button').evaluateAll(es=>es.map(e=>e.dataset.rosterEventId));assert.deepEqual(sourceIds,['first','duplicate','duplicate','day-stay','oct2-a','oct2-b','oct2-c','oct3-a','oct3-stay','oct3-b','off','stay','training','extra','reserve','standby','last']);
 for(const iso of ['2026-10-02','2026-10-03']){
  const column=page.locator('.cc-doc-day[data-roster-iso="'+iso+'"]');
  const visible=await column.evaluate(el=>{const frame=el.closest('.cc-doc-viewport').getBoundingClientRect();return [...el.querySelectorAll('button')].every(b=>{const r=b.getBoundingClientRect();return r.top>=frame.top&&r.bottom<=frame.bottom;});});assert.ok(visible,'all activities fit vertically '+iso);
  assert.equal(await column.locator('button').count(),3);
 }
 const stayCard=page.locator('.cc-doc-token button[data-roster-event-id="oct3-stay"]');assert.match(await stayCard.innerText(),/Pernoite/);assert.match(await stayCard.innerText(),/08:58–21:53/);assert.match(await stayCard.innerText(),/GRU/);assert.doesNotMatch(await stayCard.innerText(),/APZ|GRU → GRU/);
 assert.doesNotMatch(await page.locator('.cc-doc-token button[data-roster-event-id="oct2-b"]').innerText(),/APZ/);assert.match(await page.locator('.cc-doc-token button[data-roster-event-id="oct2-b"]').innerText(),/Conexão\/Solo/);
 const concise=page.locator('.cc-doc-token button[data-roster-event-id="oct2-a"]');assert.equal(await concise.innerText(),'QA3280\nAPZ 08:35\n09:23–11:09\nBSB → VCP');assert.doesNotMatch(await page.locator('.cc-doc-viewport').innerText(),/Voo tripulando|Apresentação|Ver detalhes|Folga ou descanso publicado/);
 const intact=await page.locator('.cc-doc-token button').evaluateAll(es=>es.every(el=>getComputedStyle(el).whiteSpace==='nowrap'&&[...el.children].every(child=>getComputedStyle(child).whiteSpace==='nowrap')));assert.ok(intact,'operational codes and clocks never break into arbitrary fragments');
 await page.locator('.cc-doc-viewport').screenshot({path:path.join(output,'comparison-overview-synthetic.png')});
 assert.equal(await page.locator('.cc-doc-day').count(),31);assert.match(await page.locator('.cc-doc-day').last().innerText(),/31\/10[\s\S]*QA9001/);assert.match(await page.locator('.cc-doc-token button').first().innerText(),/01:15\(\+1\)/);
 assert.equal(await page.locator('.cc-roster-unconfirmed [data-roster-event-id="unknown"]').count(),1,'unknown date retained outside document');
 for(const theme of ['dark','light']){
  await page.setViewportSize({width:390,height:844});await page.evaluate(theme=>window.setAimsTheme(theme),theme);
  await currentDay().scrollIntoViewIfNeeded();
  const contrast=await currentDay().locator('..').evaluate(el=>{
   const s=getComputedStyle(el),lum=value=>{const c=value.match(/\d+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
   const b=lum(s.backgroundColor);return Math.min(...[el,...el.querySelectorAll('time,small')].map(node=>{const a=lum(getComputedStyle(node).color);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);}));
  });assert(contrast>=4.5,'today header contrast '+theme+': '+contrast);
  await page.locator('.cc-doc-viewport').screenshot({path:path.join(output,'today-'+theme+'.png')});
 }
 const viewport=page.locator('.cc-doc-viewport');
 const zoomLabel=page.locator('.cc-doc-toolbar output');
 const smaller=page.getByRole('button',{name:'Diminuir escala',exact:true});
 const larger=page.getByRole('button',{name:'Ampliar escala',exact:true});
 const resetZoom=page.getByRole('button',{name:'100%',exact:true});
 const painted=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 async function minimumZoom() {
  await smaller.click();
  await painted();
  assert.equal(await zoomLabel.innerText(),'90%');
  assert.ok(await smaller.isDisabled());
  assert.ok(await resetZoom.isEnabled());
 }
 for(const width of [320,390,844,1440])for(const theme of ['dark','light'])for(const font of [16,32]){
  await page.setViewportSize({width,height:844});await page.evaluate(({theme,font})=>{window.setAimsTheme(theme);document.documentElement.style.setProperty('font-size',font+'px','important');},{theme,font});await page.waitForTimeout(80);
  await minimumZoom();
  // Measure the actual transformed cards. The layout font size alone does not
  // reveal that a month's contents have been squeezed into a single viewport.
  const reading=await viewport.evaluate(frame=>{
   const sheet=frame.querySelector('.cc-doc-sheet');
   const scale=new DOMMatrixReadOnly(getComputedStyle(sheet).transform).a;
   const minimum=(selector,measure)=>Math.min(...[...sheet.querySelectorAll(selector)].map(measure));
   const clockSize=selector=>{
    const clocks=[...sheet.querySelectorAll(selector+' button > span')].filter(span=>/\d{2}:\d{2}/.test(span.textContent));
    return clocks.length ? Math.min(...clocks.map(span=>parseFloat(getComputedStyle(span).fontSize)*scale)) : 0;
   };
   return {
    scale, frameWidth:frame.clientWidth, canvas:frame.scrollWidth,
    strips:sheet.querySelectorAll('.cc-doc-strip').length,
    columns:getComputedStyle(sheet.querySelector('.cc-doc-strip')).gridTemplateColumns.split(' ').length,
    flightText:clockSize('.cc-doc-token[data-mode="operating"]'),
    stayText:clockSize('.cc-doc-token[data-mode="stay"]'),
    cardHeight:minimum('.cc-doc-token:not([data-mode="stay"]) button',b=>b.getBoundingClientRect().height),
    stayHeight:minimum('.cc-doc-token[data-mode="stay"] button',b=>b.getBoundingClientRect().height),
    targetWidth:minimum('.cc-doc-token button',b=>b.getBoundingClientRect().width),
   };
  });
  results.push({kind:'minimum-zoom',width,theme,font,...reading});
  const context=JSON.stringify({width,theme,font,reading});
  assert.equal(reading.scale,.9,context);
  assert.ok(reading.canvas>reading.frameWidth,context);
  assert.equal(reading.strips,1);
  assert.equal(reading.columns,31);
  assert.ok(reading.flightText>=12 && reading.stayText>=12,context);
  assert.ok(reading.cardHeight>=44 && reading.stayHeight>=24 && reading.targetWidth>=44,context);
  await page.screenshot({path:path.join(output,`overview-${width}-${theme}-${font}.png`)});
  await currentDay().evaluate(el=>el.scrollIntoView({inline:'center',block:'nearest',behavior:'instant'}));
  await painted();
  await resetZoom.click();
  await painted();
  const centered=await currentDay().evaluate(el=>{
   const frame=el.closest('.cc-doc-viewport'),day=el.closest('.cc-doc-day').getBoundingClientRect();
   const center=frame.getBoundingClientRect().left+frame.clientLeft+frame.clientWidth/2;
   return day.left<=center && day.right>=center;
  });
  assert.ok(centered,'100% keeps the day at the center of the viewport '+context);
  const todayStyle=await currentDay().locator('..').evaluate(el=>{const c=getComputedStyle(el);return {background:c.backgroundColor,color:c.color,border:c.borderTopWidth,children:[...el.querySelectorAll('time,small')].map(n=>getComputedStyle(n).color)};});results.push({kind:'today-colors',width,theme,font,...todayStyle});assert.notEqual(todayStyle.background,'rgb(165, 243, 252)');assert.equal(todayStyle.border,'2px');assert.ok(todayStyle.children.every(c=>c===todayStyle.color));await currentDay().scrollIntoViewIfNeeded();await page.locator('.cc-doc-viewport').screenshot({path:path.join(output,`neutral-today-${width}-${theme}-${font}.png`)});
  const dims=await page.locator('.cc-doc-viewport').evaluate(root=>({bodyOverflow:document.documentElement.scrollWidth>innerWidth+1,zoom:Number(document.querySelector('.cc-doc-toolbar output').textContent.replace('%',''))/100,touchSizes:[...root.querySelectorAll('.cc-doc-token button')].map(e=>({w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})),touch:[...root.querySelectorAll('.cc-doc-token button')].every(e=>e.getBoundingClientRect().height>=(e.closest('[data-mode]').dataset.mode==='stay'?24:44)&&e.getBoundingClientRect().width>=44),days:root.querySelectorAll('.cc-doc-day').length,scrollWidth:root.scrollWidth,clientWidth:root.clientWidth}));assert.equal(dims.bodyOverflow,false,JSON.stringify({width,theme,font,dims}));assert.equal(dims.touch,true,JSON.stringify({width,theme,font,dims}));assert.equal(dims.days,31);assert.equal(dims.zoom,1);const textSizes=await page.locator('.cc-doc-token button').first().evaluate(el=>({clock:parseFloat(getComputedStyle(el.querySelector('span')).fontSize),code:parseFloat(getComputedStyle(el.querySelector('strong')).fontSize)}));assert.ok(textSizes.clock>=font*.875-.1,JSON.stringify({font,textSizes}));const colors=await page.locator('.cc-doc-token').evaluateAll(tokens=>tokens.map(token=>{const dot=document.querySelector('.cc-roster-filter [data-roster-mode=\"'+token.dataset.mode+'\"] svg'),button=token.querySelector('button');return {mode:token.dataset.mode,actual:getComputedStyle(button).borderLeftColor,official:dot?getComputedStyle(dot).color:null,label:button.getAttribute('aria-label')};}));assert.ok(colors.every(item=>item.official&&item.actual===item.official&&item.label),'Document colors must equal the existing official legend and keep text labels: '+JSON.stringify(colors));await page.locator('.cc-doc-viewport').evaluate(el=>el.scrollLeft=0);await page.locator('.cc-doc-overview').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,`${width}-${theme}-${font}.png`)});await page.locator('.cc-doc-viewport').screenshot({path:path.join(output,`cards-${width}-${theme}-${font}.png`)});results.push({width,theme,font,...dims});
 }
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>document.documentElement.style.fontSize='16px');await page.getByRole('button',{name:'100%',exact:true}).click();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await viewport.focus();await page.keyboard.press('End');assert.ok(await viewport.evaluate(e=>e.scrollLeft>500));await page.keyboard.press('Home');assert.equal(await viewport.evaluate(e=>e.scrollLeft),0);
 const snapshot=()=>page.evaluate(()=>({x:scrollX,y:scrollY,left:document.querySelector('.cc-doc-viewport').scrollLeft,top:document.querySelector('.cc-doc-viewport').scrollTop,zoom:document.querySelector('.cc-doc-toolbar output').textContent}));
 await page.getByRole('button',{name:'Ampliar escala',exact:true}).click();
 // Zoom keeps the current day in view, so the first card may be partly
 // outside the viewport. Finish positioning it before recording the baseline.
 const firstCard=page.locator('.cc-doc-token button').first();
 await firstCard.evaluate(el=>el.scrollIntoView({inline:'center',block:'center',behavior:'instant'}));
 await painted();
 const before=await snapshot();
 const dayStay=page.locator('.cc-doc-detail .cc-aims-activity[data-roster-event-id="day-stay"][data-roster-mode="stay"]');
 const stayToggle=dayStay.locator('.cc-aims-activity-toggle');
 for(let repeat=0;repeat<3;repeat++){
   await page.locator('.cc-doc-token button').first().click();
   await page.waitForFunction(()=>document.querySelector('.cc-doc-detail')===document.activeElement);
   const text=await page.locator('.cc-doc-detail').innerText();for(const code of ['QA1001','QA1002','QA1003'])assert.ok(text.includes(code),'complete day '+code);
   assert.equal(await stayToggle.getAttribute('aria-expanded'),'false');
   assert.match(await stayToggle.locator('.cc-roster-card-heading').innerText(),/^Pernoite(?: · .+)?$/,'complete day includes the stay');
   assert.equal(await dayStay.locator('.cc-aims-source-details, .cc-aims-published-code').count(),0);
   assert.doesNotMatch(await dayStay.innerText(),/Dados da fonte|PERNOITE/);
   assert.match(text,/01:15\(\+1\)/,'expanded day keeps published next-day suffix');
   assert.equal(await page.locator('.cc-doc-overview').isVisible(),false);
   await page.screenshot({path:path.join(output,'expanded-day-'+repeat+'.png')});
   await page.getByRole('button',{name:'← Voltar à escala inteira',exact:true}).click();
   await page.waitForFunction(()=>!document.querySelector('.cc-doc-detail'));
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const after=await snapshot(), positions=JSON.stringify({before,after,repeat});
   assert.equal(after.zoom,before.zoom);
   assert.ok(Math.abs(after.left-before.left)<=1,positions);
   assert.ok(Math.abs(after.top-before.top)<=1,positions);
   assert.ok(Math.abs(after.y-before.y)<=1,positions);
 }
 // The literal published code belongs to the expanded stay, not the adjacent flight.
 await firstCard.click();
 await page.waitForFunction(()=>document.querySelector('.cc-doc-detail')===document.activeElement);
 await stayToggle.press('Enter');
 assert.equal(await stayToggle.getAttribute('aria-expanded'),'true');
 assert.equal(await dayStay.locator('.cc-aims-activity-detail .cc-aims-published-code').innerText(),'Código publicado: PERNOITE');
 await page.keyboard.press('Escape');
 await page.waitForFunction(()=>document.querySelector('.cc-doc-token button')===document.activeElement);
 await page.getByRole('button',{name:'100%',exact:true}).click();
 const duplicates=page.locator('.cc-doc-token button[data-roster-event-id="duplicate"]');await duplicates.nth(1).click();await page.waitForFunction(()=>document.querySelector('.cc-doc-detail')===document.activeElement);assert.match(await page.locator('.cc-doc-detail').innerText(),/QA1003/);assert.equal(await page.locator('.cc-doc-detail button[aria-expanded="true"] strong').innerText(),'QA1003','duplicate IDs focus exact array position');assert.match(await page.locator('.cc-doc-detail').innerText(),/QA1002/,'all legs of the selected day remain available');assert.equal(await page.locator('.cc-doc-detail').evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelectorAll('.cc-doc-token button[data-roster-event-id="duplicate"]')[1]===document.activeElement);assert.equal(await page.locator('.cc-doc-detail').count(),0);assert.equal(await duplicates.nth(1).evaluate(e=>e===document.activeElement),true);
 await page.keyboard.press('Enter');assert.match(await page.locator('.cc-doc-detail').innerText(),/QA1003/);await page.getByRole('button',{name:'← Voltar à escala inteira',exact:true}).click();
 await viewport.evaluate(el=>el.scrollLeft=0);await page.locator('.cc-doc-token button').first().scrollIntoViewIfNeeded();const b=await viewport.boundingBox(), first=await page.locator('.cc-doc-token button').first().boundingBox();const dragY=Math.max(20,Math.min(800,first.y+40));await page.mouse.move(b.x+Math.min(280,b.width-20),dragY);await page.mouse.down();await page.mouse.move(b.x+20,dragY,{steps:5});await page.mouse.up();assert.ok(await viewport.evaluate(e=>e.scrollLeft>100));assert.equal(await page.locator('.cc-doc-detail').count(),0,'drag must not open event');
 await page.waitForTimeout(400);await page.getByRole('button',{name:'Ampliar escala',exact:true}).click();assert.equal(await page.locator('.cc-doc-toolbar output').innerText(),'125%');await page.evaluate(()=>window.docRerender());await page.waitForTimeout(80);assert.equal(await page.locator('.cc-doc-toolbar output').innerText(),'125%','parent rerender does not reset document zoom');await page.getByRole('button',{name:'Diminuir escala',exact:true}).click();assert.equal(await page.locator('.cc-doc-toolbar output').innerText(),'100%');
 await page.locator('select[aria-label="Abrir programação publicada"]').selectOption('2');await page.waitForFunction(()=>document.querySelector('.cc-doc-detail')===document.activeElement);assert.match(await page.locator('.cc-doc-detail').innerText(),/QA1003/);await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement?.matches('select[aria-label="Abrir programação publicada"]'));
 // Pinching beyond either bound must use the same limits as the toolbar.
 for(const target of [125,150,175,200]){
  await larger.click();
  assert.equal(await zoomLabel.innerText(),target+'%');
 }
 assert.ok(await larger.isDisabled());
 await resetZoom.click();
 for(const [distance,expected,disabled] of [[280,'200%',larger],[10,'90%',smaller]]){
  await viewport.evaluate((el,distance)=>{
   const box=el.getBoundingClientRect();
   const t=(id,x)=>new Touch({identifier:id,target:el,clientX:box.x+x,clientY:box.y+40});
   const gesture=(name,touches)=>el.dispatchEvent(new TouchEvent(name,{bubbles:true,cancelable:true,touches}));
   gesture('touchstart',[t(1,100),t(2,200)]);
   gesture('touchmove',[t(1,150-distance/2),t(2,150+distance/2)]);
   gesture('touchend',[]);
   el.querySelector('button').click();
  },distance);
  await painted();
  assert.equal(await zoomLabel.innerText(),expected);
  assert.ok(await disabled.isDisabled());
  assert.equal(await page.locator('.cc-doc-detail').count(),0,'pinch must not click');
 }
 await page.getByRole('button',{name:'100%',exact:true}).click();await page.waitForTimeout(400);await page.locator('.cc-doc-token button').first().click();await page.evaluate(()=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'doc-test-b'}));window.dispatchEvent(new StorageEvent('storage',{key:'crewcheck_auth_user'}));window.docFixture('other');});await page.waitForFunction(()=>!document.querySelector('.cc-doc-detail'));await assertRosterFormat(page,'cards');
 await openView(page);await chooseRosterFormat(page,'aims',{close:false});await page.getByRole('button',{name:'Dia ampliado',exact:true}).click();await page.getByLabel('Dia da escala',{exact:true}).fill('2026-10-12');await closeView(page);assert.equal(await currentDay().count(),0,'selected historical day is not today');assert.equal(await page.locator('.cc-doc-day').count(),1,'day filter must not claim absent data for excluded month days');assert.match(await page.locator('.cc-doc-day').innerText(),/12\/10[\s\S]*QA7000/);
 for(const width of [320,390]){
  await page.setViewportSize({width,height:844});
  await painted();
  const note=viewport.locator('.cc-doc-date-note');
  assert.equal(await note.innerText(),'Virada de dia indicada; datas a confirmar');
  assert.ok(await note.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1));
  assert.ok(await larger.isEnabled(),'overnight note leaves room to zoom at '+width);
  await larger.click();
  await painted();
  assert.ok(parseInt(await zoomLabel.innerText(),10)>100);
  assert.ok(await viewport.evaluate(frame=>frame.scrollWidth<=frame.clientWidth+1),'single-day zoom fits a standard card');
  assert.match(await viewport.innerText(),/23:30–01:15\(\+1\)/);
  if(width===320)await resetZoom.click();
 }
 await page.locator('.cc-doc-token button').first().click();
 await page.getByRole('button',{name:'← Voltar à escala inteira',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('.cc-doc-day').length===31);
 await painted();
 assert.equal(await zoomLabel.innerText(),'100%');
 assert.ok(await viewport.evaluate(el=>{
   const x=el.getBoundingClientRect().left+el.clientLeft+el.clientWidth/2;
   const day=el.querySelector('[data-roster-iso="2026-10-12"]').getBoundingClientRect();
   return day.left<=x && day.right>=x;
 }),'return from the day filter keeps its date in view');
 await openView(page);await page.getByRole('button',{name:'Mês completo',exact:true}).click();await closeView(page);assert.equal(await page.locator('.cc-doc-day').count(),31);await page.evaluate(()=>window.docFixture('empty'));await page.getByRole('status').filter({hasText:'Nenhuma programação informada'}).waitFor();assert.equal(await page.locator('.cc-doc-token button').count(),0);
 for(const width of [320,390])for(const [month,count] of [['2031-02',28],['2032-02',29],['2032-04',30],['2032-10',31]]){
  await page.setViewportSize({width,height:844});
  await page.evaluate(month=>window.docMonth(month),month);
  await page.waitForFunction(count=>document.querySelectorAll('.cc-doc-day').length===count,count);
  await painted();
  assert.equal(await zoomLabel.innerText(),'100%','each new month opens at normal zoom');
  assert.equal(await viewport.locator('.cc-doc-strip').count(),1);
  await minimumZoom();
  await viewport.focus();
  await page.keyboard.press('End');
  await painted();
  // Check before clicking. Playwright would otherwise scroll an unreachable
  // final card back into view, masking a blank tail from the unscaled sheet.
  const gap=await viewport.evaluate(el=>{
   const last=el.querySelector('.cc-doc-day:last-child').getBoundingClientRect();
   return el.getBoundingClientRect().left+el.clientLeft+el.clientWidth-last.right;
  });
  assert.ok(gap>=-1 && gap<=5,JSON.stringify({month,width,gap}));
  await page.locator('.cc-doc-token button').filter({hasText:'QA9999'}).click();
  await page.waitForFunction(()=>document.querySelector('.cc-doc-detail')===document.activeElement);
  assert.match(await page.locator('.cc-doc-detail').innerText(),/QA9999/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.activeElement?.matches('.cc-doc-token button'));
  assert.equal(await zoomLabel.innerText(),'90%','return from details preserves the bounded zoom');
 }
 await page.evaluate(()=>window.docRestFixture());await page.locator('.cc-doc-token button[data-roster-event-id="base-rest"]').waitFor();const rest=page.locator('.cc-doc-token button[data-roster-event-id="base-rest"]');assert.equal(await rest.locator('strong').innerText(),'Descanso na base');assert.match(await rest.innerText(),/12:30–08:30\(\+1\)/);assert.doesNotMatch(await rest.innerText(),/BASE|ENTRE JORNADAS/);assert.match(await page.locator('.cc-doc-token button[data-roster-event-id="overnight"]').getAttribute('aria-label'),/Pernoite/);await rest.click();assert.equal(await page.locator('.cc-doc-detail [data-roster-event-id="base-rest"] button strong').innerText(),'Descanso na base');await page.locator('.cc-doc-detail').screenshot({path:path.join(output,'rest-label-light-200.png')});await page.keyboard.press('Escape');
 assert.deepEqual(failures,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({head:process.env.AIMS_TEST_HEAD || createRequire(import.meta.url)('node:child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),results,checks:['today UTC-03 and midnight','pageshow and visibility return','today header contrast both themes','selected day is not today','Oct02 three flights fit','Oct03 flight/stay/new journey fit','stay short stripe','APZ separate from connection','timezone visible','month31/last day reachable','published (+1) intact','all seven official activity modes','unknown dates retained','duplicate IDs complete day','all legs + overnight','three repeat returns preserve position/zoom','keyboard/focus/Escape','drag/pinch suppress clicks','button and pinch limits/12px clocks/44px activity cards/24px stay stripe/centered reset/month reset/last column','rotation/theme/font200%','owner reset and empty data'],realAPIRequests:0,failures},null,2));console.log('PASS document mode:16 viewport/theme/font cases + zoom/pan/exact detail/owner/empty');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
// Keep generated continuity labels covered by the existing AIMS CI entry point.
await import('./regression-generated-rest-label-browser.mjs');
