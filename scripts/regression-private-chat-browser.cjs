// A chat message must reach the person shown on screen, once, and never take
// a different draft with it. Synthetic people, every request answered locally.
const assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path'),fs=require('node:fs');
const {createRequire}=require('node:module');
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||__filename)('playwright');
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {Toaster} from 'sonner';
import PlatformCenter from './client/src/components/platform/PlatformCenter';import VisitorAccessPage from './client/src/pages/VisitorAccessPage';
if(location.pathname==='/visitante')createRoot(document.getElementById('root')).render(<><Toaster/><VisitorAccessPage/></>);
else{localStorage.setItem('crewcheck_auth_token','synthetic');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'titular',email:'titular@example.invalid'}));
createRoot(document.getElementById('root')).render(<PlatformCenter mode="community" rosterKey="2026-12" onBack={()=>{}}/>);}`;
(async()=>{
 const bundle=await require('esbuild').build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'out',jsx:'automatic',format:'iife',alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')},define:{'import.meta.env':'{}'},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl'},logLevel:'error'});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).contents,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.contents||'';
 const names={ana:'Ana Sintética',bia:'Bia Sintética'},sent=[],held=[],threads={};
 let hold=()=>false,fail=()=>false,visitorNow='a',logoutHold=false,logoutFail=false,logoutHeld=[],beforeBound=()=>{},keyless=false,helped=[],sameName=false;
 const thread=id=>({ok:true,person:{displayName:names[id]||'Titular'},messages:threads[id]||=[]});
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
  if(url.pathname==='/style.css'){res.setHeader('content-type','text/css');return res.end(css);}
  if(!url.pathname.startsWith('/api/')){res.setHeader('content-type','text/html; charset=utf-8');return res.end('<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');}
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):{},reply=(value,status=200)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(value));};
  const visitor=url.pathname.match(/^\/api\/platform\/visitors\/([^/]+)\/chat$/),isChat=visitor||/\/chat$/.test(url.pathname);
  if(url.pathname.startsWith('/api/platform/visitor/')){
   if(url.pathname.endsWith('/login')){visitorNow=body.email.split('@')[0];return reply({ok:true});}
   if(url.pathname.endsWith('/logout')){if(logoutHold)await new Promise(resolve=>logoutHeld.push(resolve));if(logoutFail)return reply({ok:false,message:'Falha sintética.'},503);visitorNow='';return reply({ok:true});}
   const bound=/\/(chat|emergency)$/.test(url.pathname);if(bound)beforeBound();
   if(!visitorNow)return reply({ok:false,message:'Acesso de visitante expirado.'},401);
   if(!bound){if(!keyless)res.setHeader('x-crewcheck-visitor-access','key-'+visitorNow);}
   else if(req.headers['x-crewcheck-visitor-access']!=='key-'+visitorNow)return reply({ok:false,code:'VISITOR_ACCESS_CHANGED',message:'O acesso de visitante mudou neste aparelho. Nada foi enviado.'},409);
   if(url.pathname.endsWith('/emergency')){helped.push([visitorNow,body]);const who=visitorNow;if(hold({method:'POST',id:'ajuda-'+who}))await new Promise(resolve=>held.push(resolve));return reply({ok:true,message:'Pedido sintético de '+who});}
  }
  if(isChat){
   const id=visitor?.[1]||body.publicId||url.searchParams.get('publicId')||'visitante-'+visitorNow,call={method:req.method,id};
   if(fail(call))return reply({ok:false,message:'Falha sintética.'},500);
   if(req.method==='POST'){sent.push([id,body.message]);(threads[id]||=[]).push({id:String(sent.length),body:body.message,mine:true,createdAt:'2026-12-28T12:00:00Z'});}
   const answer=JSON.parse(JSON.stringify(thread(id)));
   if(hold(call))await new Promise(resolve=>held.push(resolve));
   return reply(answer);
  }
  if(url.pathname==='/api/platform/connections')return reply({ok:true,connections:Object.keys(names).map(id=>({id,status:'accepted',direction:'incoming',person:{publicId:id,displayName:names[id]}}))});
  if(url.pathname==='/api/platform/visitors')return reply({ok:true,visitors:Object.keys(names).map(id=>({id,display_name:names[id],email:id+'@example.invalid',status:'active',permissions:{chat:true}}))});
  if(url.pathname==='/api/platform/visitor/data')return reply({ok:true,visitor:{id:visitorNow,displayName:sameName?'Mesmo Nome':'Visitante '+visitorNow,permissions:{chat:true,emergency:true}},owner:{display_name:'Titular'}});
  if(url.pathname==='/api/platform/profile')return reply({ok:true,profile:{email:'titular@example.invalid',publicId:'CC-TEST',displayName:'Titular',locale:'pt-BR',timezone:'UTC',plan:'free'},billing:{}});
  return reply({ok:true});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({args:['--no-sandbox']});
 const until=async(test,label)=>{for(let i=0;i<200;i++){if(test())return;await new Promise(r=>setTimeout(r,20));}throw new Error('timeout: '+label);};
 const reset=()=>{sent.length=0;held.length=0;for(const id of Object.keys(threads))delete threads[id];hold=()=>false;fail=()=>false;visitorNow='a';logoutHold=logoutFail=keyless=sameName=false;logoutHeld.length=0;helped.length=0;beforeBound=()=>{};};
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
  const openPortal2=async page=>{await page.getByRole('button',{name:'Chat',exact:true}).first().click();const input=page.getByPlaceholder('Mensagem',{exact:true});await input.waitFor();return input;};
  await check('portal: one send at a time and text typed meanwhile stays',async page=>{
   const input=await openPortal(page);await input.fill('primeira');hold=call=>call.method==='POST';await input.press('Enter');await input.press('Enter');await until(()=>held.length>=1,'send');
   await input.fill('segunda');await page.waitForTimeout(150);release();await page.getByText('primeira',{exact:true}).waitFor();
   assert.deepEqual(sent,[['visitante-a','primeira']]);assert.equal(await input.inputValue(),'segunda');});
  const portal=page=>page.locator('.cv-portal'),leave=page=>page.getByRole('button',{name:'Sair'}).click();
  const enter=async(page,who)=>{await page.locator('input[type=email]').fill(who+'@example.invalid');await page.locator('#visitor-password').fill('synthetic-password');await page.locator('form button[type=submit]').click();await portal(page).getByText('Visitante '+who,{exact:true}).waitFor();};
  const clean=async(page,...texts)=>{for(const text of texts)assert.equal(await page.getByText(text,{exact:true}).count(),0,'text left on screen: '+text);
   assert.deepEqual(await page.locator('.cv-portal input,.cv-portal textarea').evaluateAll(all=>all.map(i=>i.value).filter(Boolean)),[],'draft left on screen');};
  const talk=async page=>{const input=await openPortal(page);await input.fill('mensagem de A');await input.press('Enter');await page.getByText('mensagem de A',{exact:true}).waitFor();await input.fill('rascunho de A');return input;};
  await check('portal: leaving clears the conversation for the next visitor',async page=>{
   await talk(page);await leave(page);await enter(page,'b');await clean(page,'mensagem de A');});
  await check('portal: an expired access asks for a new sign-in and leaves nothing behind',async page=>{
   const input=await talk(page);visitorNow='';await input.press('Enter');await page.getByText('Seu acesso de visitante expirou. Entre novamente.').waitFor();
   assert.equal(sent.length,1);await enter(page,'b');await clean(page,'mensagem de A');});
  await check('portal: late read and send answers of one visitor never reach the next',async page=>{
   const input=await talk(page);await input.fill('envio atrasado');hold=call=>call.id==='visitante-a';await input.press('Enter');await until(()=>held.length===1,'late send');
   await leave(page);await enter(page,'b');const next=await openPortal2(page);await next.fill('texto de B');
   // The unfinished send of A must not block B either.
   await next.press('Enter');await page.getByText('texto de B',{exact:true}).waitFor();await next.fill('rascunho de B');
   release();await page.waitForTimeout(250);assert.equal(await page.getByText('envio atrasado',{exact:true}).count(),0);assert.equal(await page.getByText('mensagem de A',{exact:true}).count(),0);
   assert.equal(await next.inputValue(),'rascunho de B');assert.deepEqual(sent.at(-1),['visitante-b','texto de B']);});
  await check('portal: a late read does not open the previous conversation',async page=>{
   threads['visitante-a']=[{id:'1',body:'lida tarde',mine:false,createdAt:'2026-12-28T12:00:00Z'}];hold=call=>call.id==='visitante-a';
   await page.goto(origin+'/visitante');await portal(page).waitFor();await page.getByRole('button',{name:'Chat',exact:true}).first().click();await until(()=>held.length===1,'late read');
   await leave(page);await enter(page,'b');release();await page.waitForTimeout(250);await clean(page,'lida tarde');});
  await check('portal: a slow sign-out hides everything at once and holds the next sign-in',async page=>{
   await talk(page);logoutHold=true;await leave(page);await page.locator('input[type=email]').waitFor({timeout:1500});await clean(page,'mensagem de A');
   await page.locator('input[type=email]').fill('b@example.invalid');await page.locator('#visitor-password').fill('synthetic-password');
   assert.equal(await page.locator('form button[type=submit]').isDisabled(),true);
   logoutHold=false;logoutHeld.splice(0).forEach(resolve=>resolve());await enter(page,'b');await clean(page,'mensagem de A');assert.equal(visitorNow,'b');});
  await check('portal: a refused sign-out is told and still leaves nothing on screen',async page=>{
   await talk(page);logoutFail=true;await leave(page);await page.getByText(/Não foi possível confirmar a saída/).waitFor();await enter(page,'b');await clean(page,'mensagem de A');});
  await check('portal: another visitor signed in from another tab never receives the text',async page=>{
   const input=await talk(page);visitorNow='b';await input.press('Enter');await portal(page).getByText('Visitante b',{exact:true}).waitFor();
   await page.waitForTimeout(150);assert.equal(sent.length,1);await clean(page,'mensagem de A');});
  const swap=()=>{beforeBound=()=>{beforeBound=()=>{};visitorNow='b';};};
  await check('portal: a cookie changed between the data and the message sends nothing',async page=>{
   sameName=true;const input=await talk(page);swap();await input.press('Enter');await page.getByText(/O acesso de visitante mudou/).waitFor();
   await portal(page).waitFor();await page.waitForTimeout(150);assert.deepEqual(sent,[['visitante-a','mensagem de A']]);await clean(page,'mensagem de A');});
  await check('portal: a cookie changed between the data and opening the chat shows nothing of the other access',async page=>{
   sameName=true;threads['visitante-b']=[{id:'1',body:'conversa de B',mine:false,createdAt:'2026-12-28T12:00:00Z'}];
   await page.goto(origin+'/visitante');await portal(page).waitFor();swap();await page.getByRole('button',{name:'Chat',exact:true}).first().click();
   await page.getByText(/O acesso de visitante mudou/).waitFor();await page.waitForTimeout(150);assert.equal(await page.getByText('conversa de B',{exact:true}).count(),0);});
  const askHelp=async page=>{page.on('dialog',dialog=>dialog.accept());await page.addInitScript(()=>Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition:done=>done({coords:{latitude:1,longitude:2}})}}));
   await page.goto(origin+'/visitante');await portal(page).waitFor();await page.getByRole('button',{name:'Pedir ajuda'}).first().click();await page.locator('.cv-emergency textarea').fill('ajuda de A');};
  await check('portal: a cookie changed before the help request sends no request and no place',async page=>{
   await askHelp(page);swap();await page.getByRole('button',{name:'Enviar pedido de ajuda'}).click();await page.getByText(/O acesso de visitante mudou/).waitFor();
   await page.waitForTimeout(150);assert.deepEqual(helped,[]);await clean(page,'ajuda de A');});
  await check('portal: the help request goes once to the access shown, and its late notice never reaches the next',async page=>{
   await askHelp(page);hold=call=>call.id==='ajuda-a';await page.getByRole('button',{name:'Enviar pedido de ajuda'}).click();await until(()=>held.length===1,'help');
   assert.deepEqual(helped,[['a',{message:'ajuda de A',latitude:1,longitude:2}]]);
   await leave(page);await enter(page,'b');release();await page.waitForTimeout(300);assert.equal(await page.getByText('Pedido sintético de a',{exact:true}).count(),0);});
  await check('portal: without the name of the access nothing leaves the page',async page=>{
   keyless=true;await askHelp(page);await page.getByRole('button',{name:'Enviar pedido de ajuda'}).click();await page.getByText(/Não foi possível confirmar este acesso/).waitFor();
   await page.getByRole('button',{name:'Chat',exact:true}).first().click();await page.waitForTimeout(200);assert.deepEqual([helped,sent],[[],[]]);assert.equal(await page.locator('.cv-chat-compose').count(),0);});
 }finally{await browser.close();server.close();}
 assert.deepEqual(failures,[],'private chat');
})().catch(error=>{console.error(error);process.exit(1);});
