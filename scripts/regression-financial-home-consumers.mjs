// Real HomeFinancialEstimateProvider with synthetic account and no upstream.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {createRequire} from 'node:module';import {build} from 'esbuild';
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'finance-home-consumers-')),file=path.join(dir,'app.js');
const entry=`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{HomeFinancialEstimateProvider,useHomeFinancialEstimate}from'${root}/client/src/components/finance/HomeFinancialEstimate';
const roster={year:2032,month:2,crewId:'900001',crewName:'SYNTHETIC',days:[{date:'02/02/2032',type:'DO',legs:[]}]};
let calls=0,empty=0;const calculate=(sources)=>{calls++;if(!sources.length){empty++;return null;}return {kind:'allowance',range:{start:'2032-02-01',end:'2032-02-29'},lines:[],issues:[],totals:{BRL:100}};};
function Read(){return <output data-context>{useHomeFinancialEstimate()?'available':'unavailable'}</output>;}
function Harness(){const[view,setView]=useState('salary');window.__financeTest={get calls(){return calls},get empty(){return empty},setView};return <HomeFinancialEstimateProvider accessKey={view} roster={roster} calculate={calculate}><p data-view>{view}</p><Read/></HomeFinancialEstimateProvider>;}
createRoot(document.getElementById('root')).render(<Harness/>);`;
let browser,server;
try{
 await build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',format:'iife',platform:'browser',outfile:file,alias:{'@':path.join(root,'client/src'),'@shared':path.join(root,'shared')},loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
 server=http.createServer((req,res)=>{res.setHeader('content-type',req.url==='/app.js'?'application/javascript':'text/html');res.end(req.url==='/app.js'?fs.readFileSync(file):'<!doctype html><div id="root"></div><script src="/app.js"></script>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const ctx=await browser.newContext({serviceWorkers:'block'}),routes=[];
 await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname.startsWith('/api/')){routes.push(u.pathname);return r.fulfill({status:503,contentType:'application/json',body:'{"ok":false}'});}return r.continue();});
 await ctx.addInitScript(()=>{localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic',email:'synthetic@example.invalid',role:'user'}));localStorage.setItem('crewcheck_auth_token','synthetic-token');});
 const page=await ctx.newPage();await page.goto(origin);const get=()=>page.evaluate(()=>window.__financeTest.calls);const change=async view=>{await page.evaluate(view=>window.__financeTest.setView(view),view);await page.locator('[data-view]').filter({hasText:view}).waitFor();};
 await page.locator('[data-context]').waitFor();assert.equal(await get(),0,'Salary route does not compute hidden Home card');
 for(const view of ['perdiem','radar','settings','roster']){await change(view);assert.equal(await get(),0,view+' route does not compute hidden Home card');assert.equal(await page.locator('[data-context]').innerText(),'unavailable');}
 await change('concierge');assert(await get()>0,'Concierge falls back to local estimate');assert.equal(await page.locator('[data-context]').innerText(),'available');
 await change('radar');let count=await get();await change('settings');assert.equal(await get(),count);
 await change('cockpit');assert(await get()>count,'FlightDeck still invokes estimate including pending sources');assert(await page.evaluate(()=>window.__financeTest.empty)>0);
 await ctx.close();console.log('PASS Home card route gating: salary/perdiem/radar/settings/roster skip; Concierge/FlightDeck retain estimate; all requests mocked',JSON.stringify(routes));
}finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
