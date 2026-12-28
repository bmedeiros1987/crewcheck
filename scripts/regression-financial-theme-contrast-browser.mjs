// Real compiled Financeiro routes, synthetic financial fixture and blocked upstream.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import vm from 'node:vm';import ts from 'typescript';import {createRequire} from 'node:module';
const root=process.cwd(),dist=path.resolve(process.env.FINANCE_THEME_DIST||'dist');const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');
const f=fs.readFileSync(path.join(root,'scripts/regression-financial-payment-preview.cjs'),'utf8'),ast=ts.createSourceFile('fixture.cjs',f,99,true,ts.ScriptKind.JS);const decl=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['seed','roster'].includes(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)==='day'));const fixture=vm.createContext({});vm.runInContext(decl.map(n=>n.getText(ast)).join('\n')+'\nglobalThis.kind=roster("domestic");',fixture);const seed=decl.find(n=>ts.isFunctionDeclaration(n)&&n.name.text==='seed').getText(ast);
const server=http.createServer((req,res)=>{let file=path.join(dist,new URL(req.url,'http://localhost').pathname);if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||fs.statSync(file).isDirectory())file=path.join(dist,'index.html');const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'};res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
let browser;const records=[];
try{
 browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
 for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});const errors=[];
  await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();if(!u.pathname.startsWith('/api/'))return route.continue();return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"items":[],"data":[],"enabled":false}'});});await context.addInitScript({content:'('+seed+')('+JSON.stringify({theme,kind:fixture.kind,amount:100,history:[],salaryBase:2900,homeMode:'standard'})+');'});
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/app');await page.locator('.cz-app').waitFor({timeout:20000});
  assert.equal(await page.locator('html').getAttribute('data-crew-theme'),theme);
  const measure=async(label,selector)=>{const card=page.locator(selector).first();await card.waitFor();await page.waitForTimeout(250);
   const result=await card.evaluate(el=>{
    const rgb=x=>x.match(/[\d.]+/g)?.map(Number);const lum=([r,g,b])=>[r,g,b].map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
    const alpha=(v,b,a)=>v.map((n,i)=>n*a+b[i]*(1-a));const background=n=>{const c=rgb(getComputedStyle(n).backgroundColor);if(!c)return [255,255,255];if((c[3]??1)===1)return c.slice(0,3);return alpha(c.slice(0,3),n.parentElement?background(n.parentElement):[255,255,255],c[3]);};
    const rows=[...el.querySelectorAll('h1,h2,h3,strong,b,span,p,small,button,summary,li,dd,dt')].filter(n=>n.getBoundingClientRect().width&&n.getBoundingClientRect().height&&getComputedStyle(n).visibility==='visible'&&(!n.closest('details:not([open])')||n.closest('summary'))&&Array.from(n.childNodes).some(x=>x.nodeType===3&&x.textContent.trim())).map(n=>{const style=getComputedStyle(n),bg=background(n),fg=rgb(style.color);if(!fg)return null;const color=alpha(fg.slice(0,3),bg,(fg[3]??1)*Number(style.opacity));const a=lum(bg),b=lum(color);return {text:n.textContent.trim().slice(0,80),fg:style.color,bg,ratio:Math.round((Math.max(a,b)+.05)/(Math.min(a,b)+.05)*100)/100};}).filter(Boolean);
    return {surface:getComputedStyle(el).backgroundColor,overflow:el.scrollWidth>el.clientWidth,rows};
   });records.push({theme,label,...result});console.log(JSON.stringify({theme,label,...result}));if(process.env.FINANCE_THEME_SCREENSHOTS)await card.screenshot({path:path.join(process.env.FINANCE_THEME_SCREENSHOTS,theme+'-'+label+'.png')});
  };
  await measure('home','.cc-home-finance');
  for(const view of ['perdiem','salary']){
   await page.evaluate(v=>window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:v})),view);const hero=page.locator('.cc-payment-hero');await hero.waitFor();await measure(view+'-overview','.cc-payment-hero');const before=await hero.innerText();
   // Already available accessible info disclosure; keep source visible on demand.
   const summary=hero.locator('summary[aria-label="Entender esta previsão"]');await summary.focus();await page.keyboard.press('Enter');assert.equal(await summary.evaluate(n=>n.parentElement.open),true);await measure(view+'-help','.cc-payment-help>div');await page.keyboard.press('Enter');assert.equal(await summary.evaluate(n=>n.parentElement.open),false);
   assert.equal(await hero.innerText(),before,'closing explanation restores compact card');
   await page.getByRole('button',{name:'Detalhes do pagamento',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.cc-payment-overview')?.dataset.financialScreen==='payment');await measure(view+'-payment','.cc-payment-hero');
   if(view==='salary'){const composition=hero.locator('.cc-salary-estimate details>summary');if(await composition.count()){await composition.focus();await page.keyboard.press('Enter');assert.equal(await composition.evaluate(n=>n.parentElement.open),true);await measure(view+'-composition','.cc-payment-hero');await page.keyboard.press('Enter');}}
   const privacy=hero.getByRole('button',{name:/^(Ocultar|Mostrar) valores financeiros$/});const pressed=await privacy.getAttribute('aria-pressed');await privacy.click();assert.notEqual(await privacy.getAttribute('aria-pressed'),pressed);await privacy.click();
  }
  assert.deepEqual(errors,[]);await context.close();
 }
 const failures=records.flatMap(s=>s.rows.filter(r=>r.ratio<4.5).map(r=>({theme:s.theme,label:s.label,...r})));assert.deepEqual(failures,[],'financial card text contrast >=4.5:1');
 const light=records.find(s=>s.theme==='light'&&s.label==='perdiem-overview'),dark=records.find(s=>s.theme==='dark'&&s.label==='perdiem-overview');assert.notEqual(light.surface,dark.surface,'overview follows selected theme');assert(records.every(s=>!s.overflow));
 console.log('PASS actual compiled Financeiro theme contrast and info/privacidade controls, 390px, synthetic only');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
