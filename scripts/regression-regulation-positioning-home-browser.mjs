// Run against a freshly prepared Vite build. Exercise the real /app shell,
// today's Home card and the menu, with every browser request intercepted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
const dist=path.resolve('dist');
assert.ok(fs.existsSync(path.join(dist,'index.html')), 'Prepare the app and run vite build before this test');
const origin='https://synthetic-regulation.invalid';

function seed({workType,overnight,unknownRelease,unknownReport}){
  const id='regulation-qa';
  // Release differs from arrival plus 30 minutes and from the B.1 comparison.
  const day={
    date:'20/10/2032',year:2032,month:10,type:'VOO',pairingCode:'QA',base:'BSB',
    dutyReport:'06:10',dutyReportSource:'published',dutyDebrief:'09:45',dutyDebriefSource:'published',
    legs:[{
      flightNumber:'QA1234',origin:'BSB',destination:'GRU',departureTime:'07:30',arrivalTime:'09:00',
      presentationTime:'06:10',workType,aircraftType:workType==='OP'?'A320':''
    }]
  };
  if(workType==='OP+PS'){
    day.legs=[
      {...day.legs[0],destination:'CNF',departureTime:'07:00',arrivalTime:'07:50',workType:'OP',aircraftType:'A320'},
      {flightNumber:'QA1235',origin:'CNF',destination:'GRU',departureTime:'08:10',arrivalTime:'09:00',workType:'PS'}
    ];
  }
  if(overnight){
    day.dutyReport='21:10';
    // Retain the same raw release clock even when its provenance is unknown.
    day.dutyDebrief='00:45';
    day.dutyDebriefSource=unknownRelease?'unknown':'published';
    day.legs[0]={...day.legs[0],presentationTime:'21:10',departureTime:'22:30',arrivalTime:'00:10',isNextDay:true};
  }
  if(unknownReport){
    day.dutyReportSource='unknown';
    day.dutyReport=day.legs[0].presentationTime=day.legs[0].departureTime;
  }
  const roster={year:2032,month:10,base:'BSB',days:[day],rank:'CC',crewName:'SYNTHETIC'};
  localStorage.setItem('crewcheck_auth_user',JSON.stringify({id,name:'SYNTHETIC',role:'user'}));
  localStorage.setItem('crewcheck_auth_token','synthetic-offline-only');
  localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');
  localStorage.setItem('crewcheck_demo_mode_seen','1');
  localStorage.setItem('crewcheck_roster_choice_v1_'+id,JSON.stringify({
    owner:id,roster,selection:'explicit',cacheSchema:'p0-operational-date-anchor-v2',sourceFileName:'SYNTHETIC'
  }));
}

async function offline(route){
  const url=new URL(route.request().url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,json:{ok:false,items:[],data:[]}});
  const file=path.join(dist,url.pathname==='/app'?'index.html':url.pathname);
  if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
  return route.fulfill({path:file});
}

async function check(page,{workType,overnight,unknownRelease,unknownReport},viaMenu){
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const result=field('Resultado automático condicional');
  const capture=async name=>{
    const dir=process.env.REGULATION_EVIDENCE_DIR;
    if(!dir||viaMenu)return;
    await result.evaluate(async card=>{
      await document.fonts.ready;
      card.scrollIntoView({block:'start',behavior:'instant'});
      let last,stable=0;
      for(let i=0;i<100&&stable<6;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        stable=last===window.scrollY?stable+1:0;
        last=window.scrollY;
      }
    });
    const variant=unknownReport?'unknown-report-':unknownRelease?'unknown-release-':overnight?'overnight-':'';
    await page.screenshot({path:path.join(dir,'synthetic-'+variant+workType.toLowerCase().replace('+','-')+'-'+name+'.png'),animations:'disabled'});
  };
  const deadlines=()=>result.locator('.cc-reg-deadlines strong').allTextContents();
  const unrecognized=['DH','EXTRA','PASSE'].includes(workType);
  const finalPS=workType==='PS'||workType==='OP+PS';
  const pending=async()=>{
    const cut=finalPS?'Não aplicável':unrecognized?'A confirmar':'-';
    assert.deepEqual(await deadlines(),[cut,'Não confirmado']);
    assert.equal(await result.locator('.cc-reg-margin').count(),0);
  };
  await page.clock.setFixedTime(new Date(overnight?'2032-10-20T23:00:00Z':'2032-10-20T08:00:00Z'));
  await page.goto(origin+'/app');
  await page.locator('.cz-app[data-view="cockpit"]').waitFor();
  if(viaMenu){
    await button('Menu').click();
    await page.locator('.cc-menu-destination[data-menu-label="Regulamentação"]').click();
  }else{
    await button('Simular regulamentação desta jornada').click();
  }
  await result.waitFor();
  await pending();
  assert.match(await result.innerText(),/Faltam regime e composição/);
  if(finalPS)assert.match(await result.innerText(),/Última etapa não operada/);
  const forecast=result.locator('.cc-reg-forecast');
  if(overnight){
    const expected=workType==='OP'?['05:40','06:10']:['Não aplicável','06:10'];
    const release=field('Encerramento programado da jornada');
    const checkForecast=async delayed=>{
      if(unknownRelease){
        assert.match(await result.innerText(),/Sem liberação publicada/);
        assert.equal(await forecast.count(),0,'An unverified release clock cannot establish a PS forecast');
        assert.equal(await result.locator('.cc-reg-margin').count(),0);
        return;
      }
      assert.equal(await forecast.locator('b').innerText(),delayed?'2032-10-21 · 01:00':'2032-10-21 · 00:45');
      const source=await forecast.locator('small').first().textContent();
      assert.match(source,/Liberação publicada/);
      assert.match(source,/UTC[-−]03:00/);
      if(delayed)assert.match(source,/2032-10-21 · 00:45 \+ 15 min de atraso manual/);
      else assert.doesNotMatch(source,/atraso manual/);
    };
    await checkForecast(false);
    await capture('initial');
    await button('Ajustar dados').click();
    const activity=field('Atividade da etapa 1');
    assert.equal(await activity.inputValue(),workType);
    assert.equal(await field('Apresentação da jornada').inputValue(),'2032-10-20T21:10');
    assert.equal(await field('Deslocamento UTC').inputValue(),'-03:00');
    assert.equal(await release.inputValue(),unknownRelease?'':'2032-10-21T00:45');
    if(workType==='PS')await activity.selectOption('EXTRA');
    await pending();
    await button('Simular B.1 simples').click();
    assert.match(await result.innerText(),/HIPÓTESE/);
    assert.deepEqual(await deadlines(),expected);
    const dates=result.locator('.cc-reg-deadlines>div small');
    assert.equal(await dates.last().innerText(),'2032-10-21');
    if(workType==='OP')assert.equal(await dates.first().innerText(),'2032-10-21');
    await checkForecast(false);
    await field('Atraso previsto em minutos').fill('15');
    await checkForecast(true);
    assert.equal(await release.inputValue(),unknownRelease?'':'2032-10-21T00:45');
    assert.deepEqual(await deadlines(),expected,'Delay cannot change either reference deadline');
    await capture('delayed');
    if(unknownRelease){
      await release.fill('2032-10-21T00:45');
      assert.match(await forecast.innerText(),/Encerramento editado/);
      assert.doesNotMatch(await forecast.innerText(),/Liberação publicada/);
      assert.equal(await forecast.locator('b').innerText(),'2032-10-21 · 01:00');
      assert.deepEqual(await deadlines(),expected);
      await capture('edited');
    }
    return;
  }
  assert.match(await forecast.innerText(),/09:45/);
  assert.match(await result.innerText(),/Liberação publicada/i);
  assert.match(await result.innerText(),/UTC[-−]03:00/);
  await capture('initial');
  await button('Ajustar dados').click();
  const activity=field('Atividade da etapa 1');
  const firstType=workType==='OP+PS'?'OP':workType;
  assert.equal(await activity.inputValue(),firstType);
  assert.equal(await field('Encerramento programado da jornada').inputValue(),'2032-10-20T09:45');
  if(unknownReport){
    const report=field('Apresentação da jornada');
    assert.deepEqual({
      presentation:await report.inputValue(),
      comparisons:await button('Simular B.1 simples').count(),
    },{presentation:'',comparisons:0},'Departure duplicated in unknown report fields is not published APZ');
    await report.fill('2032-10-20T06:10');
    await pending();
    await button('Simular B.1 simples').click();
    assert.deepEqual(await deadlines(),['16:40','17:10']);
    assert.match(await forecast.innerText(),/09:45/);
    assert.match(await forecast.innerText(),/Liberação publicada/i);
    return;
  }
  assert.equal(await field('Apresentação da jornada').inputValue(),'2032-10-20T06:10');
  assert.equal(await field('Equipamento da etapa 1').inputValue(),firstType==='OP'?'A320':'');
  if(unrecognized){
    assert.equal(await activity.locator('option:checked').innerText(),'Classificação a confirmar');
    assert.doesNotMatch(await result.innerText(),/extra a serviço integra|Passe livre pessoal fora/);
    assert.ok(await activity.isDisabled(),'Unrecognized role cannot be promoted to OP');
    assert.equal(await button('Simular B.1 simples').and(page.locator(':enabled')).count(),0);
    await field('Composição da tripulação').selectOption('simple');
    await pending();
    await button('Simulação manual').click();
    await button('Confirmar dados do limite').click();
    assert.ok(await field('Limite normal de encerramento').isDisabled());
    assert.equal(await field('Limite normal de encerramento').inputValue(),'');
    return;
  }
  if(workType==='OP+PS'){
    const last=field('Atividade da etapa 2');
    assert.equal(await last.inputValue(),'PS');
    await last.selectOption('EXTRA');
    await pending();
    for(const name of ['Simular só OP · 1 etapa','Simular com extra · 2 etapas']){
      await button(name).click();
      assert.match(await result.innerText(),/HIPÓTESE/);
      assert.match(await result.innerText(),/Última etapa não operada/);
      assert.deepEqual(await deadlines(),['Não aplicável','17:10'],'A trailing PS never gives an operating cut deadline');
      assert.match(await forecast.innerText(),/09:45/);
    }
    await capture('comparison');
    return;
  }
  if(workType==='PS'){
    await activity.selectOption('EXTRA');
    await pending();
    await capture('extra');
    await field('Composição da tripulação').selectOption('simple');
    await pending();
  }
  await button('Simular B.1 simples').click();
  assert.match(await result.innerText(),/HIPÓTESE/);
  const comparison=[workType==='OP'?'16:40':'Não aplicável','17:10'];
  assert.deepEqual(await deadlines(),comparison);
  await capture('comparison');
  // The app shell can override emphasis colors on the dark result card.
  const contrast=await result.evaluate(card=>{
    const luminance=css=>{
      const [r,g,b]=css.match(/[0-9.]+/g).map(value=>Number(value)/255)
        .map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
      return r*0.2126+g*0.7152+b*0.0722;
    };
    const bg=luminance(getComputedStyle(card).backgroundColor);
    return ['.cc-reg-forecast b','.cc-reg-margin b'].map(selector=>{
      const text=luminance(getComputedStyle(card.querySelector(selector)).color);
      return (Math.max(bg,text)+0.05)/(Math.min(bg,text)+0.05);
    });
  });
  assert.ok(contrast.every(ratio=>ratio>=4.5),'Forecast and margin contrast '+contrast);
  await field('Atraso previsto em minutos').fill('15');
  assert.match(await forecast.innerText(),/10:00/);
  assert.deepEqual(await deadlines(),comparison,'Delay affects the forecast only');
  if(workType==='PS'){
    await activity.selectOption('PASSE');
    await pending();
    assert.equal(await button('Simular B.1 simples').and(page.locator(':enabled')).count(),0);
    await activity.selectOption('EXTRA');
    await pending();
  }
  await button('Restaurar dados da escala').click();
  await pending();
  assert.equal(await activity.inputValue(),workType);
  assert.match(await forecast.innerText(),/09:45/);
  await button('Simulação manual').click();
  await button('Confirmar dados do limite').click();
  const limit=field('Limite normal de encerramento');
  assert.equal(await limit.inputValue(),'','Manual must not silently reuse B.1');
  assert.equal(await field('Encerramento programado da jornada').inputValue(),'2032-10-20T09:45');
  if(workType==='PS'){
    const purpose=field('Finalidade dos trechos PS');
    assert.ok(await limit.isDisabled());
    await purpose.selectOption('service');
    assert.equal(await field('Regime aplicável').locator('option[value="rbac117-b1"]').count(),0);
    await field('Regime aplicável').selectOption('operator-reviewed');
    await limit.fill('2032-10-20T15:00');
    await purpose.selectOption('personal');
    assert.ok(await limit.isDisabled());
    assert.equal(await limit.inputValue(),'');
  }
}

const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
try{
  for(const timezoneId of ['America/Sao_Paulo','Asia/Tokyo']){
    for(const scenario of [
      {workType:'OP',unknownReport:true},
      {workType:'PS'},{workType:'OP'},{workType:'OP+PS'},{workType:'DH'},{workType:'EXTRA'},{workType:'PASSE'},
      {workType:'PS',overnight:true},{workType:'OP',overnight:true},
      {workType:'PS',overnight:true,unknownRelease:true},
    ]){
      const {workType,overnight,unknownRelease,unknownReport}=scenario;
      const context=await browser.newContext({serviceWorkers:'block',locale:'pt-BR',viewport:{width:390,height:844},colorScheme:timezoneId==='Asia/Tokyo'?'dark':'light',timezoneId});
      await context.route('**/*',offline);
      await context.addInitScript(seed,scenario);
      const page=await context.newPage(), errors=[];
      page.setDefaultTimeout(6000);
      page.on('pageerror',err=>errors.push(err.message));
      const viaMenu=(timezoneId==='America/Sao_Paulo')===(workType==='OP');
      await check(page,scenario,viaMenu);
      assert.deepEqual(errors,[]);
      console.log('PASS',timezoneId,workType,unknownReport?'unknown report':unknownRelease?'overnight unknown release':overnight?'overnight':'day',viaMenu?'menu':'Home card','→ Regulamentação');
      await context.close();
    }
  }
}finally{await browser.close();}
