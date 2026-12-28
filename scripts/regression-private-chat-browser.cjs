// A chat message must reach the person shown on screen, once, and never take
// a different draft with it. Synthetic people, every request answered locally.
const assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path'),fs=require('node:fs');
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';
import PlatformCenter from './client/src/components/platform/PlatformCenter';import VisitorAccessPage from './client/src/pages/VisitorAccessPage';
if(location.pathname==='/visitante')createRoot(document.getElementById('root')).render(<VisitorAccessPage/>);
else{localStorage.setItem('crewcheck_auth_token','synthetic');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'titular',email:'titular@example.invalid'}));
createRoot(document.getElementById('root')).render(<PlatformCenter mode="community" rosterKey="2026-12" onBack={()=>{}}/>);}`;
(async()=>{
 const bundle=await require('esbuild').build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'out',jsx:'automatic',format:'iife',alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')},define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl'},logLevel:'error'});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).contents,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.contents||'';
 const names={ana:'Ana Sintética',bia:'Bia Sintética'},sent=[],held=[],threads={};
 let hold=()=>false,fail=()=>false;
 const thread=id=>({ok:true,person:{displayName:names[id]||'Titular'},messages:threads[id]||=[]});
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
  if(url.pathname==='/style.css'){res.setHeader('content-type','text/css');return res.end(css);}
  if(!url.pathname.startsWith('/api/')){res.setHeader('content-type','text/html; charset=utf-8');return res.end('<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');}
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):{},reply=(value,status=200)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(value));};
  const visitor=url.pathname.match(/^\/api\/platform\/visitors\/([^/]+)\/chat$/),isChat=visitor||/\/chat$/.test(url.pathname);
  if(isChat){
   const id=visitor?.[1]||body.publicId||url.searchParams.get('publicId')||'titular',call={method:req.method,id};
   if(fail(call))return reply({ok:false,message:'Falha sintética.'},500);
   if(req.method==='POST'){sent.push([id,body.message]);(threads[id]||=[]).push({id:String(sent.length),body:body.message,mine:true,createdAt:'2026-12-28T12:00:00Z'});}
   const answer=JSON.parse(JSON.stringify(thread(id)));
   if(hold(call))await new Promise(resolve=>held.push(resolve));
   return reply(answer);
  }
  if(url.pathname==='/api/platform/connections')return reply({ok:true,connections:Object.keys(names).map(id=>({id,status:'accepted',direction:'incoming',person:{publicId:id,displayName:names[id]}}))});
  if(url.pathname==='/api/platform/visitors')return reply({ok:true,visitors:Object.keys(names).map(id=>({id,display_name:names[id],email:id+'@example.invalid',status:'active',permissions:{chat:true}}))});
  if(url.pathname==='/api/platform/visitor/data')return reply({ok:true,visitor:{displayName:'Visitante',permissions:{chat:true}},owner:{display_name:'Titular'}});
  if(url.pathname==='/api/platform/profile')return reply({ok:true,profile:{email:'titular@example.invalid',publicId:'CC-TEST',displayName:'Titular',locale:'pt-BR',timezone:'UTC',plan:'free'},billing:{}});
  return reply({ok:true});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({args:['--no-sandbox']});
 const until=async(test,label)=>{for(let i=0;i<200;i++){if(test())return;await new Promise(r=>setTimeout(r,20));}throw new Error('timeout: '+label);};
 const reset=()=>{sent.length=0;held.length=0;for(const id of Object.keys(threads))delete threads[id];hold=()=>false;fail=()=>false;};
 const release=()=>{hold=()=>false;held.splice(0).forEach(resolve=>resolve());};
 const failures=[];
 const check=async(name,run)=>{reset();const context=await browser.newContext({viewport:{width:390,height:844},locale:'pt-BR',serviceWorkers:'block'});
  try{await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());const page=await context.newPage();page.setDefaultTimeout(8000);await run(page);console.log('PASS',name);}
  catch(error){failures.push(name);console.log('FAIL',name,'-',String(error.message).split('\n')[0]);}
  finally{release();await context.close();}};
 try{
  for(const [panel,tab] of [['colleague',/Colegas e chat/],['visitor',/Visitantes/]]){
   const start=async page=>{await page.goto(origin);await page.getByRole('button',{name:tab}).click();await page.getByRole('button',{name:'Chat',exact:true}).nth(1).waitFor();
    const box=page.locator('.cp-chat'),input=box.getByPlaceholder('Digite uma mensagem');
    return {box,input,open:index=>page.getByRole('button',{name:'Chat',exact:true}).nth(index).click(),title:name=>box.getByRole('heading',{name}).waitFor()};};
   await check(panel+': a message typed to one person never goes to the next one opened',async page=>{
    const chat=await start(page);await chat.open(0);await chat.title(names.ana);await chat.input.fill('só para Ana');
    hold=call=>call.id==='bia';await chat.open(1);await until(()=>held.length===1,'second conversation requested');
    // While the second conversation loads, the first one must not accept a send.
    if(await chat.input.count())await chat.input.press('Enter');
    await page.waitForTimeout(150);release();await chat.title(names.bia);
    assert.equal(await chat.input.inputValue(),'');assert.deepEqual(sent,[]);
    await chat.input.fill('para Bia');await chat.input.press('Enter');await chat.box.locator('.mine').waitFor();
    assert.deepEqual(sent,[['bia','para Bia']]);
    await chat.open(0);await chat.title(names.ana);assert.equal(await chat.input.inputValue(),'só para Ana');});
   await check(panel+': a conversation that fails to open leaves nobody on screen to write to',async page=>{
    const chat=await start(page);await chat.open(0);await chat.title(names.ana);await chat.input.fill('só para Ana');
    let refused=0;fail=call=>call.id==='bia'&&call.method==='GET'&&Boolean(++refused);await chat.open(1);await until(()=>refused===1,'refusal');await page.waitForTimeout(150);
    if(await chat.input.count())await chat.input.press('Enter');
    await page.waitForTimeout(150);assert.deepEqual(sent,[]);assert.equal(await chat.box.count(),0);});
   await check(panel+': a late answer does not replace the conversation opened after it',async page=>{
    const chat=await start(page);await chat.open(0);await chat.title(names.ana);await chat.input.fill('oi Ana');
    hold=call=>call.id==='ana'&&call.method==='POST';await chat.input.press('Enter');await until(()=>held.length===1,'send');
    await chat.open(1);await chat.title(names.bia);release();await page.waitForTimeout(250);
    await chat.title(names.bia);assert.equal(await chat.box.locator('.mine').count(),0);
    await chat.open(0);await chat.title(names.ana);assert.equal(await chat.input.inputValue(),'');assert.equal(await chat.box.locator('.mine').count(),1);});
   await check(panel+': one send at a time and text typed meanwhile stays',async page=>{
    const chat=await start(page);await chat.open(0);await chat.title(names.ana);await chat.input.fill('primeira');
    hold=call=>call.method==='POST';await chat.input.press('Enter');await chat.input.press('Enter');await until(()=>held.length>=1,'send');
    await chat.input.fill('segunda');await page.waitForTimeout(150);release();await chat.box.locator('.mine').first().waitFor();
    assert.deepEqual(sent,[['ana','primeira']]);assert.equal(await chat.input.inputValue(),'segunda');});
   await check(panel+': a refused send keeps the text',async page=>{
    const chat=await start(page);await chat.open(0);await chat.title(names.ana);await chat.input.fill('tentar de novo');
    fail=call=>call.method==='POST';await chat.input.press('Enter');await page.waitForTimeout(250);
    assert.equal(await chat.input.inputValue(),'tentar de novo');fail=()=>false;await chat.input.press('Enter');await chat.box.locator('.mine').waitFor();
    assert.deepEqual(sent,[['ana','tentar de novo']]);assert.equal(await chat.input.inputValue(),'');});
  }
  const openPortal=async page=>{await page.goto(origin+'/visitante');await page.getByRole('button',{name:'Chat',exact:true}).first().click();const input=page.getByPlaceholder('Mensagem',{exact:true});
   if(!await input.waitFor({timeout:1500}).then(()=>true,()=>false)){await page.getByRole('button',{name:/chat/i}).last().click();await input.waitFor();}return input;};
  await check('portal: one send at a time and text typed meanwhile stays',async page=>{
   const input=await openPortal(page);await input.fill('primeira');hold=call=>call.method==='POST';await input.press('Enter');await input.press('Enter');await until(()=>held.length>=1,'send');
   await input.fill('segunda');await page.waitForTimeout(150);release();await page.getByText('primeira',{exact:true}).waitFor();
   assert.deepEqual(sent,[['titular','primeira']]);assert.equal(await input.inputValue(),'segunda');});
  await check('portal: leaving clears the conversation for the next visitor',async page=>{
   const input=await openPortal(page);await input.fill('primeira');await input.press('Enter');await page.getByText('primeira',{exact:true}).waitFor();await input.fill('rascunho');
   await page.getByRole('button',{name:'Sair'}).click();await page.locator('input[type=email]').first().fill('outra@example.invalid');await page.locator('input[type=password]').first().fill('synthetic-password');
   delete threads.titular;hold=call=>call.method==='GET';await page.locator('form button[type=submit]').click();await page.locator('.cv-portal').waitFor();await page.waitForTimeout(150);
   assert.equal(await page.getByText('primeira',{exact:true}).count(),0);assert.equal(await page.locator('input').evaluateAll(all=>all.some(i=>i.value==='rascunho')),false);});
 }finally{await browser.close();server.close();}
 assert.deepEqual(failures,[],'private chat');
})().catch(error=>{console.error(error);process.exit(1);});
