import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {createRequire} from 'node:module';import {build} from 'esbuild';
const root=process.cwd(),require=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url),{chromium}=require('playwright');
const entry=`import React,{startTransition} from 'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';import{captureAuthSession}from './client/src/lib/authClient';import Vacation from './client/src/components/finance/VacationForecast';import Thirteenth from './client/src/components/finance/ThirteenthForecast';
const sourceGuard=captureAuthSession();
// Reading the days is what costs: every computation of the hints goes through this getter.
window.rosterReads=0;const publishedRoster=half=>({year:2031,month:7,get days(){window.rosterReads+=1;return[{date:half===1?'10/07/2031':'16/07/2031',type:'DO',pairingCode:'VC',legs:[]}];}});
const sourceOf=(ownerId,isCurrent,half)=>({ownerId,competence:'2031-07',isCurrent,roster:publishedRoster(half)});
let rosterSources=[sourceOf('fiction-A',sourceGuard.isCurrent,2)];
window.publishRoster=(owner,half)=>{rosterSources=[sourceOf(owner,captureAuthSession().isCurrent,half)];flushSync(render);};
// Same publication in new wrapper objects, as the Salary screen makes on every render.
window.renderAgain=times=>{for(let i=0;i<times;i++){rosterSources=rosterSources.map(source=>({...source}));rosterRange={...rosterRange};flushSync(render);}return window.rosterReads;};
let rosterRange={start:'2031-07-01',end:'2031-07-31',valid:true,kind:'month'};
const root=createRoot(document.getElementById('root'));const render=()=>root.render(<><Vacation rosterRange={rosterRange} rosterSources={rosterSources}/><Thirteenth/></>);flushSync(render);
window.selectVacationRange=range=>{rosterRange=range;flushSync(render);};
const switchTo=(owner,token)=>{if(token)localStorage.setItem('crewcheck_auth_token',token);else localStorage.removeItem('crewcheck_auth_token');if(owner)localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:owner,role:'user'}));else localStorage.removeItem('crewcheck_auth_user');dispatchEvent(new Event('crewcheck:auth-changed'));};
const frame=()=>({vacation:document.querySelector('[data-vacation-forecast] input[type=date]')?.value??null,thirteenth:document.querySelector('[data-thirteenth-forecast] input[type=number]')?.value??null,vacationAmount:document.querySelector('[data-vacation-forecast] input[inputmode=decimal]')?.value??null,thirteenthAmount:document.querySelector('[data-thirteenth-forecast] input[inputmode=decimal]')?.value??null,checked:document.querySelectorAll('input[type=checkbox]:checked').length});
window.transitionFrames=(steps)=>steps.map(([owner,token])=>{startTransition(()=>switchTo(owner,token));flushSync(render);return frame();});
window.signal=(name)=>{startTransition(()=>dispatchEvent(name==='storage'?new StorageEvent('storage',{key:'crewcheck_auth_token'}):new Event(name)));flushSync(render);return frame();};`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:path.join(os.tmpdir(),'financial-session-bundle'),format:'iife',jsx:'automatic',alias:{'@':path.join(root,'client/src')},define:{'process.env.NODE_ENV':'"test"'},loader:{'.woff2':'empty','.png':'empty','.svg':'empty'}});
const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'';
const server=http.createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'text/javascript':'text/html');res.end(req.url==='/fixture.js'?js:`<style>${css}</style><div id="root"></div><script src="/fixture.js"></script>`);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});let external=0;
try{for(const timezoneId of ['UTC','America/Sao_Paulo','Pacific/Auckland']){
 const context=await browser.newContext({timezoneId});await context.addInitScript(()=>{localStorage.setItem('crewcheck_auth_token','fiction-A');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'fiction-A',role:'user'}));for(const id of ['fiction-A','fiction-B'])localStorage.setItem('crewcheck:financial-privacy:v2:'+id,'shown');});
 await context.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():(external++,r.abort()));const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);
 assert.equal(await page.evaluate(()=>window.renderAgain(5)),0,'a closed block never reads the roster');
 for(const selector of ['[data-vacation-forecast] > summary','[data-thirteenth-forecast] > summary'])await page.locator(selector).click();
 const fill=async()=>{const vacationSetup=page.locator('[data-vacation-setup]');if(!await vacationSetup.evaluate(el=>el.open))await vacationSetup.locator(':scope > summary').click();const setup=page.locator('[data-thirteenth-setup]');if(!await setup.evaluate(el=>el.open))await setup.locator(':scope > summary').click();await page.getByLabel('Início do período aquisitivo',{exact:true}).fill('2030-02-01');await page.getByLabel('Ano do 13º',{exact:true}).fill('2032');for(const label of ['Valores e revisão','Valores e revisão do 13º']){const summary=page.getByText(label,{exact:true});if(!await summary.evaluate(e=>e.parentElement.open))await summary.click();}await page.getByLabel('Remuneração média mensal para o gozo 1 (R$)',{exact:true}).fill('6000');await page.getByLabel('Remuneração revisada do 13º (R$)',{exact:true}).fill('1000');await page.getByLabel('Fonte revisada (referência do recibo/demonstrativo)',{exact:true}).fill('fiction-reference');await page.getByLabel('Fonte revisada do 13º',{exact:true}).fill('fiction-reference');await page.getByLabel('Conferi a fonte, o período aquisitivo e a base escolhida',{exact:true}).check();await page.getByLabel('Conferi ano, avos, período, base e valores na fonte',{exact:true}).check();};
 const setup=page.locator('[data-vacation-setup]');await page.waitForTimeout(50);
 assert.equal(await page.evaluate(()=>window.renderAgain(3)),0,'nor with only the outer block open');
 await setup.locator(':scope > summary').click();
 const hints=setup.locator('[data-vacation-roster-hints]'),start=setup.getByLabel('Início do gozo 1 · 30 dias',{exact:true});
 await hints.getByText('2ª quinzena de julho de 2031',{exact:true}).waitFor();
 assert.equal(await start.inputValue(),'','a published half-month never produces a start date');
 const firstReads=await page.evaluate(()=>window.rosterReads);assert(firstReads>0);
 assert.equal(await page.evaluate(()=>window.renderAgain(5)),firstReads,'unchanged renders reuse the hints');
 for(const open of [false,true]){await setup.locator(':scope > summary').click();await page.waitForFunction(open=>Boolean(document.querySelector('[data-vacation-roster-hints]'))===open,open);}
 assert.equal(await page.evaluate(()=>window.rosterReads),firstReads,'closing and opening again reuses them too');
 await start.fill('2031-08-21');
 assert.equal(await hints.count(),0,'the manual start takes precedence over the suggestion');
 await page.evaluate(()=>window.selectVacationRange({start:'2031-08-01',end:'2031-08-31',valid:true,kind:'month'}));
 assert.equal(await start.inputValue(),'2031-08-21','changing evidence never overwrites the manual choice');
 await start.fill('');
 await page.evaluate(()=>window.selectVacationRange({start:'2031-07-01',end:'2031-07-31',valid:true,kind:'month'}));
 await hints.getByText('2ª quinzena de julho de 2031',{exact:true}).waitFor();
 const empty={vacation:'',thirteenth:'',vacationAmount:'',thirteenthAmount:'',checked:0};await fill();
 assert.deepEqual(await page.evaluate(()=>window.transitionFrames([['fiction-B','fiction-B'],['fiction-A','fiction-A']])),[empty,empty],'deferred React resets must not resurrect A state after a synchronous B/A render');
 assert.doesNotMatch(await setup.textContent(),/2ª quinzena de julho de 2031/,'a prior-generation publication stays fenced after A/B/A');
 await fill();assert.deepEqual(await page.evaluate(()=>window.transitionFrames([['fiction-A','rotated-A'],['fiction-A','fiction-A']])),[empty,empty],'same-owner token replacement and return discard scenarios');
 await fill();assert.deepEqual(await page.evaluate(()=>window.signal('storage')),empty,'cross-tab auth storage event discards both scenarios');
 await fill();assert.deepEqual(await page.evaluate(()=>window.signal('crewcheck:auth-will-change')),empty,'pre-change invalidation is synchronous across priority lanes');
 await fill();assert.deepEqual(await page.evaluate(()=>window.transitionFrames([[null,null],['fiction-A','fiction-A']])),[{vacation:null,thirteenth:null,vacationAmount:null,thirteenthAmount:null,checked:0},empty],'logout and same-token return cannot restore old drafts');
 // Another account, then a return to the first one: nothing computed for the earlier session is shown again.
 const reads=()=>page.evaluate(()=>window.rosterReads),steps=[['fiction-B',1,'1ª quinzena de julho de 2031'],['fiction-A',2,'2ª quinzena de julho de 2031'],['fiction-A',1,'1ª quinzena de julho de 2031']];
 for(const [owner,half,text] of steps){
  await page.evaluate(owner=>window.transitionFrames([[owner,owner]]),owner);
  const before=await reads();assert.doesNotMatch(await setup.textContent(),/ª quinzena de julho/,'no hint outlives its session');
  await page.evaluate(([owner,half])=>window.publishRoster(owner,half),[owner,half]);
  assert.match(await setup.textContent(),new RegExp(text));assert.doesNotMatch(await setup.textContent(),new RegExp(half===1?'2ª quinzena de':'1ª quinzena de'));
  const after=await reads();assert(after>before,'a new session computes its own hints');
  assert.equal(await page.evaluate(()=>window.renderAgain(3)),after);
 }
 assert.equal(await page.evaluate(()=>[localStorage,sessionStorage].some(store=>Object.values({...store}).some(value=>/quinzena|"half"/.test(value)))),false,'the hints are never stored');
 assert.deepEqual(errors,[]);await context.close();console.log('PASS actual vacation/thirteenth components with deferred resets + synchronous renders',timezoneId);
}assert.equal(external,0);}finally{await browser.close();await new Promise(r=>server.close(r));}
