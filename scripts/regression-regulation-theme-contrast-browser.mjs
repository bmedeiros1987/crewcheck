// QA for the real Regulation entry and production stylesheet; synthetic roster only.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {createRequire} from 'node:module';import {build} from 'esbuild';
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const css=process.env.REGULATION_PRODUCTION_CSS||path.join('dist/assets',fs.readdirSync('dist/assets').find(x=>/^index-.*\.css$/.test(x)));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reg-contrast-'));
const entry=`import React from 'react';import{createRoot}from'react-dom/client';
import View from '@/components/regulation/RegulationScenarioView';import{buildCanonicalRosterEvents}from '@/lib/canonicalRoster';import{regulationProgramDay}from '@shared/regulationScenarioPrefill.mjs';
const day={date:'20/10/2032',year:2032,month:10,type:'VOO',base:'BSB',dutyReport:'04:10',dutyReportSource:'published',dutyDebrief:'11:30',dutyDebriefSource:'published',legs:[{flightNumber:'QA1234',origin:'BSB',destination:'GRU',departureTime:'09:30',arrivalTime:'11:00',presentationTime:'04:10',workType:'OP',aircraftType:'A320'}]};
const events=buildCanonicalRosterEvents({days:[day],year:2032,month:10,base:'BSB'}).filter(e=>e.kind==='flight');const rows=events.map(c=>({id:c.id,kind:c.kind,canonical:c,day:c.publishedDay}));
createRoot(document.getElementById('mount')).render(<View scheduleDay={regulationProgramDay(rows,rows[0])} program={events[0]}/>);`;
let server,browser;
try{
 await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',format:'iife',outfile:path.join(dir,'app.js'),alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')},logLevel:'silent'});
 server=http.createServer((req,res)=>{const file=req.url==='/app.js'?path.join(dir,'app.js'):req.url==='/style.css'?css:null;res.setHeader('content-type',file?.endsWith('.js')?'text/javascript':file?'text/css':'text/html');res.end(file?fs.readFileSync(file):'<html data-crew-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"><main class="cz-app" data-version="synthetic" data-view="regulation"><div id="mount"></div></main></div><script src="/app.js"></script></body></html>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const samples=[];
 for(const theme of ['light','dark']){
  const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce',colorScheme:theme});const errors=[];
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await ctx.addInitScript(theme=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic-owner',email:'fixture@example.invalid',role:'user'}));localStorage.setItem('crewcheck_auth_token','synthetic-only');document.addEventListener('DOMContentLoaded',()=>{document.documentElement.dataset.crewTheme=theme;document.documentElement.classList.toggle('dark',theme==='dark');});},theme);
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);const card=page.getByLabel('Resultado automático condicional',{exact:true});await card.waitFor();
  const measure=async(state)=>{await page.waitForTimeout(250);const result=await card.evaluate(el=>{
   const rgb=x=>x.match(/[\d.]+/g)?.map(Number);const light=([r,g,b])=>[r,g,b].map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
   const bg=getComputedStyle(el).backgroundColor;const bgRGB=rgb(bg);const rows=[...el.querySelectorAll('h2,strong,p,span,small,b,em')].filter(n=>n.textContent.trim()&&n.getBoundingClientRect().width).map(n=>{const style=getComputedStyle(n),fg=rgb(style.color),opacity=Number(style.opacity);const mixed=fg.slice(0,3).map((v,i)=>v*opacity+bgRGB[i]*(1-opacity));const a=light(mixed),b=light(bgRGB);return {text:n.textContent.trim().slice(0,80),fg:style.color,ratio:Math.round((Math.max(a,b)+.05)/(Math.min(a,b)+.05)*100)/100};});return {bg,rows,overflow:el.scrollWidth>el.clientWidth};});
   samples.push({theme,state,...result});console.log(JSON.stringify({theme,state,...result}));if(process.env.REGULATION_CONTRAST_SCREENSHOTS)await card.screenshot({path:path.join(process.env.REGULATION_CONTRAST_SCREENSHOTS,theme+'-'+state+'.png')});
  };
  const delay=page.getByLabel('Atraso previsto em minutos',{exact:true});const margin=card.locator('.cc-reg-margin');assert.match(await margin.innerText(),/\+100 min|\+\d+ min/);const initial=Number((await margin.innerText()).match(/\+(\d+) min/)[1]);assert(initial>30);await measure('positive');
  await delay.fill(String(initial-15));assert.match(await margin.innerText(),/\+15 min/);await measure('low');
  await delay.fill(String(initial+5));assert.match(await margin.innerText(),/Além do limite/);assert.match(await margin.innerText(),/-5 min/);await measure('negative');
  await page.getByRole('button',{name:'Ajustar dados',exact:true}).click();await page.getByLabel('Composição da tripulação',{exact:true}).selectOption('augmented');assert.equal(await margin.count(),0);assert.equal(await card.locator('.cc-reg-deadlines strong').last().innerText(),'-');await measure('unknown');assert.deepEqual(errors,[]);await ctx.close();
 }
 // Normal text WCAG AA threshold, including labels and statuses (not only large numbers).
 const failures=samples.flatMap(s=>s.rows.filter(r=>r.ratio<4.5).map(r=>({theme:s.theme,state:s.state,...r})));assert.deepEqual(failures,[],'all visible card text must have contrast >=4.5:1');assert(samples.every(s=>!s.overflow),'no horizontal card overflow at 390px');
 for(const theme of ['light','dark']){const positive=samples.find(s=>s.theme===theme&&s.state==='positive'),negative=samples.find(s=>s.theme===theme&&s.state==='negative');assert.notEqual(positive.rows.find(r=>r.text==='+100 min').fg,negative.rows.find(r=>r.text==='-5 min').fg,'negative accent differs, with explicit - and label');}assert.notEqual(samples[0].bg,samples[4].bg,'result surface follows theme');
 console.log('PASS Regulation theme contrast: positive, low, excess and unknown; 390px; real component + production CSS; no external requests');
}finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
