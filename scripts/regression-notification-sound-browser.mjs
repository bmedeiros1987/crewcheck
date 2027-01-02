import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = path.resolve(process.env.SOUND_EVIDENCE_DIR || 'artifacts/notification-sound');
fs.mkdirSync(out, { recursive: true });
const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Setting from '${path.resolve('client/src/components/pulse/NotificationSoundSetting.tsx')}';
import {publishCrewCheckNotice,clearCrewCheckPulse} from '${path.resolve('client/src/components/pulse/pulseRuntime.ts')}';
import {getCrewCheckNotificationSound} from '${path.resolve('client/src/components/pulse/pulseSound.ts')}';
window.__notice=()=>publishCrewCheckNotice({id:'fixture-'+Date.now(),title:'Aviso sintético',systemNotification:'never'});window.__sound=getCrewCheckNotificationSound;window.__clear=clearCrewCheckPulse;
function App(){const[open,setOpen]=useState(true);return <main className="cz-app" data-view="settings"><section className="cz-settings"><h1>Notificações e concierge</h1>{open&&<Setting/>}<button onClick={()=>setOpen(!open)}>{open?'Sair das configurações':'Voltar às configurações'}</button></section></main>};createRoot(document.getElementById('root')).render(<App/>);`;
await build({stdin:{contents:entry,resolveDir:path.resolve('.'),loader:'tsx'},bundle:true,jsx:'automatic',format:'iife',outfile:path.join(out,'app.js'),define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
// Focused component QA with the repository's base CSS, rather than a second UI implementation.
fs.writeFileSync(path.join(out,'base.css'),fs.readFileSync('client/src/index.css','utf8').replace(/@import\s+[^;]+;/g,''));
const server = http.createServer((req,res)=>{
  const url = new URL(req.url,'http://localhost');
  if(url.pathname==='/') {res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/app.css"><style>body{margin:0}.cz-app{max-width:980px;margin:auto;padding:20px}.cz-settings{min-width:0}.cc-notification-sound select{max-width:100%}</style><div id="root"></div><script src="/app.js"></script>');return;}
  const p = url.pathname.startsWith('/assets/') ? path.join('client/public',url.pathname) : path.join(out,url.pathname);
  if(!fs.existsSync(p)||!fs.statSync(p).isFile()){res.statusCode=404;res.end();return;}
  res.setHeader('content-type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.mp3')?'audio/mpeg':'application/octet-stream');
  const bytes = fs.readFileSync(p);
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (p.endsWith('.mp3') && range) {
    const start = Number(range[1]), end = range[2] ? Number(range[2]) : bytes.length - 1;
    res.writeHead(206, {'Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${end}/${bytes.length}`,'Content-Length':end-start+1});
    res.end(bytes.subarray(start,end+1));
  } else res.end(bytes);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const page=await browser.newPage({viewport:{width:390,height:844}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{
  window.__audio=[];window.__permissionCalls=0;
  localStorage.setItem('crewcheck_auth_token','synthetic-token');localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'sound-owner'}));localStorage.setItem('crewcheck:notification-preferences:v1:sound-owner',JSON.stringify({ownerId:'sound-owner',preferences:{settings:{crewcheck_pulse_enabled:true}}}));
  const Original=window.Audio;
  window.Audio=function(src){const a=new Original(src);window.__audio.push(a);return a;};
  if(window.Notification) Notification.requestPermission=()=>{window.__permissionCalls++;return Promise.resolve('denied');};
});
try {
  await page.goto(base);
  const select=page.getByRole('combobox',{name:'Som de notificação',exact:true});
  await select.waitFor();assert.equal(await select.inputValue(),'off');assert.equal(await page.evaluate(()=>window.__audio.length),0);
  assert(await page.getByRole('button',{name:'Ouvir prévia',exact:true}).isDisabled());
  await select.selectOption('a320-interphone');assert.equal(await page.evaluate(()=>window.__audio.length),0);
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();
  await page.getByRole('button',{name:'Parar prévia',exact:true}).waitFor();
  await page.waitForFunction(()=>window.__audio.at(-1)?.currentTime>0);
  const meta=await page.evaluate(()=>{const a=window.__audio.at(-1);return{duration:a.duration,volume:a.volume,readyState:a.readyState,src:a.src};});
  assert(meta.duration>4&&meta.duration<5);assert.equal(meta.volume,.35);assert(meta.readyState>=2);
  await page.getByRole('button',{name:'Parar prévia',exact:true}).click();assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();await select.selectOption('off');assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await select.selectOption('a320-interphone');await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();
  await page.getByRole('button',{name:'Sair das configurações',exact:true}).click();assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await page.getByRole('button',{name:'Voltar às configurações',exact:true}).click();assert.equal(await select.inputValue(),'a320-interphone');
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();await page.evaluate(()=>dispatchEvent(new PopStateEvent('popstate')));assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();await page.evaluate(()=>dispatchEvent(new Event('crewcheck:set-view')));assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await page.reload();await select.waitFor();assert.equal(await select.inputValue(),'a320-interphone');assert.equal(await page.evaluate(()=>window.__audio.length),0,'reload must not autoplay');
  await page.evaluate(()=>{window.__notice();});await page.waitForFunction(()=>window.__audio.length===1);
  const afterNotice=await page.evaluate(()=>window.__audio.length);await page.evaluate(()=>window.__notice());assert.equal(await page.evaluate(()=>window.__audio.length),afterNotice);
  await page.evaluate(()=>window.__clear());assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  await page.evaluate(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'}));
  // Failure is contained and retryable, with no permission prompts.
  await page.evaluate(()=>{window.__originalPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=()=>Promise.reject(new DOMException('blocked','NotAllowedError'));});
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();await page.getByRole('status').filter({hasText:'Não foi possível tocar o som'}).waitFor();
  await page.evaluate(()=>HTMLMediaElement.prototype.play=window.__originalPlay);
  await page.getByRole('button',{name:'Ouvir prévia',exact:true}).click();await page.getByRole('button',{name:'Parar prévia',exact:true}).click();
  const buttonNamed = name => page.getByRole('button',{name,exact:true});
  const summary = page.locator('.cc-sound-library summary');
  await select.selectOption('off');
  const beforeLibrary = await page.evaluate(()=>window.__audio.length);
  await summary.click();
  assert.equal(await page.evaluate(()=>window.__audio.length),beforeLibrary);
  const clips = {
    confirmacao:'Confirmação', atualizacao:'Atualização', portao:'Portão', saida:'Saída', atencao:'Atenção',
    assinatura:'Assinatura', aurora_acorde:'Aurora · Acorde', aurora_resposta:'Aurora · Resposta',
  };
  const tracks = { rota:'Rota', despertar:'Despertar', chamada:'Chamada', aurora:'Aurora', horizonte:'Horizonte' };
  const durations = {};
  for (const [key,title] of Object.entries({...clips,...tracks})) {
    await buttonNamed('Ouvir '+title).click();
    await page.waitForFunction(key=>{
      const a=window.__audio.at(-1);
      return a.src.endsWith('/'+key+'.mp3') && a.readyState>=2 && a.currentTime>0;
    },key,{timeout:5000});
    assert(await page.evaluate(()=>window.__audio.slice(0,-1).every(a=>a.paused)), 'only one preview plays');
    durations[key]=await page.evaluate(()=>window.__audio.at(-1).duration);
    if (key in clips) { assert(durations[key]>0 && durations[key]<6,key); continue; }
    assert(durations[key]>6 && durations[key]<300,key);
    await buttonNamed('Pausar '+title).click();
    assert(await page.evaluate(()=>window.__audio.at(-1).paused));
    const slider=page.getByRole('slider',{name:'Posição de '+title});
    await slider.press('Home');
    await slider.press('ArrowRight');
    await page.waitForFunction(()=>Math.abs(window.__audio.at(-1).currentTime-.1)<.01,null,{timeout:3000});
    await buttonNamed('Continuar '+title).click();
    await page.waitForFunction(()=>window.__audio.at(-1).currentTime>.1,null,{timeout:3000});
    await buttonNamed('Parar '+title).click();
    assert(await page.evaluate(()=>window.__audio.at(-1).paused));
  }
  assert.equal(await select.inputValue(),'off','auditioning never opts into notification audio');
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'Baixar toque de chamada'}).click()]);
  assert.equal(download.suggestedFilename(),'CrewCheck-Chamada.mp3');
  assert.deepEqual(fs.readFileSync(await download.path()),fs.readFileSync('client/public/assets/sounds/crewcheck/chamada.mp3'));
  await buttonNamed('Ouvir Rota').click();
  await summary.click();
  await page.waitForFunction(()=>window.__audio.at(-1).paused);
  await select.selectOption('crewcheck');
  await summary.click();
  await buttonNamed('Ouvir Aurora').click();
  await buttonNamed('Pausar Aurora').click();
  for(const theme of ['dark','light']) for(const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:900});await page.evaluate(theme=>{document.documentElement.dataset.crewTheme=theme;document.documentElement.style.colorScheme=theme;document.documentElement.classList.toggle('dark',theme==='dark');},theme);
    await page.screenshot({path:path.join(out,`settings-${theme}-${width}.png`),fullPage:true});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
    assert(await page.locator('.cc-sound-library :is(button,a)').evaluateAll(els=>els.every(el=>el.getBoundingClientRect().height>=44)), 'sound library touch targets');
    const button=await page.getByRole('button',{name:'Ouvir prévia',exact:true}).boundingBox();assert(button.height>=44,'touch target');
  }
  assert.equal(await page.evaluate(()=>window.__permissionCalls),0);
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({ok:true,metadata:meta,durations,cases:['silent default','no play on select','real MP3 decode/play','stop','mute','unmount','back event','app navigation','reload preference/no autoplay','Pulse integration and burst','hidden cleanup','blocked playback and retry','13 CrewCheck MP3s, exclusive library, pause, seek, resume, stop, download and 8 responsive/theme screenshots','no permissions or page errors'],scope:'Actual settings component and actual Pulse runtime in synthetic local harness; not live delivery'},null,2));
  console.log('PASS browser notification sound: actual MP3, UI flows, interruptions, failure handling, 13 CrewCheck assets, transport, download and eight responsive/theme screenshots');
} catch (error) {
  await page.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});
  fs.writeFileSync(path.join(out,'failure.html'),await page.content().catch(()=>''));
  fs.writeFileSync(path.join(out,'failure.json'),JSON.stringify({error:String(error),pageErrors:errors},null,2));
  throw error;
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
