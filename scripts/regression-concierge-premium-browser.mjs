import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'concierge-premium-ui-'));
const code=`import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{ConciergeFlightDashboard}from'@/components/concierge/ConciergeFlightDashboard';
const leg=(flightNumber,origin,destination,departureTime,arrivalTime,gate)=>({flightNumber,origin,destination,departureTime,arrivalTime,gate});
const roster={days:[{date:'20/12/2032',year:2032,month:12,dayNumber:20,type:'VOO',pairingCode:'VOO',dutyReport:'13:15',dutyDebrief:'20:00',dutyReportSource:'published',dutyDebriefSource:'published',legs:[leg('LA1234','BSB','JPA','14:00','16:00','11'),leg('LA2345','JPA','BSB','16:50','18:55','')]},{date:'21/12/2032',year:2032,month:12,dayNumber:21,type:'VOO',legs:[leg('LA1234','BSB','GRU','00:20','01:45','12'),leg('LA9999','BSB','GRU','14:00','15:45','9')]}]};
window.calls=[];
function Demo(){const [answer,setAnswer]=useState('');return <ConciergeFlightDashboard roster={roster} linked={true} rosterStatus="Cópia disponível" rosterDetail="A escala ativa não está confirmada." busy={false} onAsk={cmd=>{window.calls.push(cmd);setAnswer('Resposta simulada: '+cmd)}} onRefresh={()=>window.calls.push('refresh')} asking={false} answerSlot={<div role="status">{answer}</div>}/>}
createRoot(document.getElementById('root')).render(<Demo/>);`;
let browser,server;
try{
 await build({stdin:{contents:code,loader:'tsx',resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',jsx:'automatic',outfile:path.join(tmp,'app.js'),define:{'import.meta.env':'{}'}});
 server=http.createServer((req,res)=>{res.setHeader('content-type',req.url==='/app.js'?'text/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.css'?fs.readFileSync(path.join(tmp,'app.css')):req.url==='/app.js'?fs.readFileSync(path.join(tmp,'app.js')):'<link rel="stylesheet" href="/app.css"><meta name="viewport" content="width=device-width, initial-scale=1"><style>:root{--cc-readable-text:#172c3f;--cc-readable-surface:#fff;--cc-readable-primary:#126e69;--cc-readable-primary-contrast:#fff;--cc-readable-border:#d9e3e9;--cc-readable-focus:#147d78}body{background:#f2f6f8;font:16px system-ui,sans-serif;margin:14px}#root{max-width:840px;margin:auto}html[data-theme=dark]{--cc-readable-text:#edf2f6;--cc-readable-surface:#182734;--cc-readable-primary:#7fdbc9;--cc-readable-primary-contrast:#142c30;--cc-readable-border:#355063}html[data-theme=dark] body{background:#0e1c29}</style><div id="root"></div><script src="/app.js"></script>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port, require=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url);
 browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Pacific/Honolulu',serviceWorkers:'block'});let external=0;await context.route('**/*',route=>{if(new URL(route.request().url()).origin===url)return route.continue();external++;return route.abort()});
 await context.addInitScript(()=>{const NativeDate=Date;window.testNow='2032-12-20T12:00:00Z';window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[window.testNow]))}static now(){return NativeDate.parse(window.testNow)}}});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url);
 await page.getByRole('button',{name:/LA1234/}).waitFor();assert.equal(await page.getByText('LA9999').count(),0);assert.deepEqual(await page.evaluate(()=>window.calls),[]);
 for(const width of [320,390,768]){await page.setViewportSize({width,height:844});for(const theme of ['light','dark']){await page.evaluate(x=>document.documentElement.dataset.theme=x,theme);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow');if(width===390&&theme==='light'&&process.env.CONCIERGE_PREMIUM_SCREEN)await page.screenshot({path:process.env.CONCIERGE_PREMIUM_SCREEN,fullPage:true});}}
 await page.getByRole('button',{name:/LA1234/}).click();assert.deepEqual(await page.evaluate(()=>window.calls),['/portao LA1234']);
 await page.getByLabel('Outro voo').fill('AA1234');await page.getByRole('button',{name:'Consultar voo'}).click();assert.match(await page.getByRole('link',{name:'Abrir consulta pública'}).getAttribute('href'),/AA1234/);assert.deepEqual(await page.evaluate(()=>window.calls),['/portao LA1234']);
 await page.getByLabel('Outro voo').fill('LA2345');await page.getByRole('button',{name:'Consultar voo'}).click();assert.deepEqual(await page.evaluate(()=>window.calls),['/portao LA1234','/portao LA2345']);
 // User-supplied origin/date cannot be silently discarded into a same-number lookup.
 await page.getByLabel('Outro voo').fill('LA1234 JPA 27/12');await page.getByRole('button',{name:'Consultar voo'}).click();
 assert.match(decodeURIComponent(await page.getByRole('link',{name:'Abrir consulta pública'}).getAttribute('href')),/LA1234 JPA 27\/12/);
 assert.deepEqual(await page.evaluate(()=>window.calls),['/portao LA1234','/portao LA2345']);
 await page.getByLabel('Outro voo').fill('LA1234 BSB 20/12/2032');await page.getByRole('button',{name:'Consultar voo'}).click();
 assert.deepEqual(await page.evaluate(()=>window.calls),['/portao LA1234','/portao LA2345','/portao LA1234 BSB 20/12/2032']);
 await page.getByLabel('Outro voo').fill('not flight');assert(await page.getByRole('button',{name:'Consultar voo'}).isDisabled());
 await page.getByRole('button',{name:'Atualizar status'}).click();assert.equal((await page.evaluate(()=>window.calls)).at(-1),'refresh');
 // Keep the *same roster object and mounted component*. Before React can tick,
 // click the old number after midnight at the departure airport (not browser TZ).
 const before=await page.evaluate(()=>window.calls.slice());
 await page.evaluate(()=>{const old=[...document.querySelectorAll('.cc-ops-flight-list button')].find(el=>el.textContent.includes('LA1234')&&el.textContent.includes('JPA'));if(!old)throw Error('old choice missing');window.testNow='2032-12-21T03:05:00Z';old.click();});
 await page.getByRole('status').filter({hasText:'Essa ocorrência não está mais disponível'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),before,'stale click never asks new leg');
 await page.getByRole('button',{name:/LA1234.*BSB.*GRU/}).waitFor();
 assert.equal(await page.getByRole('button',{name:/LA1234.*BSB.*JPA/}).count(),0);
 await page.getByRole('button',{name:/LA1234.*BSB.*GRU/}).click();
 assert.deepEqual(await page.evaluate(()=>window.calls),[...before,'/portao LA1234']);
 // A second midnight arrives with the same roster. Returning focus must
 // update the list locally, without a refresh call or any external network.
 const after=await page.evaluate(()=>window.calls.slice());
 await page.evaluate(()=>{window.testNow='2032-12-22T03:05:00Z';window.dispatchEvent(new Event('focus'));});
 await page.getByText('Nenhum voo de hoje com ocorrência confirmada.',{exact:false}).waitFor();
 assert.equal(await page.locator('.cc-ops-flight-list button').count(),0);assert.deepEqual(await page.evaluate(()=>window.calls),after);
 assert.equal(external,0);assert.deepEqual(errors,[]);
 console.log('PASS actual React dashboard: mobile/light/dark, today picker/manual, origin midnight and focus, no external calls');
}finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(tmp,{recursive:true,force:true})}
