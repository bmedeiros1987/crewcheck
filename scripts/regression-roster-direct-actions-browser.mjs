import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {createRequire} from 'node:module';import {buildRosterLegendFixture} from './lib/roster-legend-fixture.mjs';
import { buildSync } from 'esbuild';
// Days outside the viewport are drawn when scrolled near, on the next frame.
const drawn=async(page,locator)=>{await locator.scrollIntoViewIfNeeded();await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));};
const {captureRosterGeometry}=createRequire(import.meta.url)('./lib/roster-geometry-diagnostics.cjs');
// Use the production projection of a clockless ground day, including its
// canonical bounds. Those bounds are not published report/release times.
function publishedDutyFixture(dir) {
  const outfile = path.join(dir, 'published-duty.cjs');
  buildSync({
    stdin:{contents:`
      export { buildCanonicalRosterEvents } from './client/src/lib/canonicalRoster';
      export { rosterCardPresentation } from './client/src/lib/rosterPresentation';
      export { getRosterCodeDefinition } from './client/src/lib/rosterCodes';
    `, resolveDir:process.cwd()},
    platform:'node', format:'cjs', bundle:true, outfile, logLevel:'silent',
    alias:{'@':path.resolve('client/src')},
  });
  const {buildCanonicalRosterEvents, rosterCardPresentation:card, getRosterCodeDefinition} = createRequire(import.meta.url)(outfile);
  const marker = pairingCode => {
    const day = {date:'19/10/2032', year:2032, month:10, type:'OTHER', base:'BSB', pairingCode, legs:[], dutyHours:0, flyingHours:0};
    const source = {year:2032, month:10, airline:'SYNTHETIC', rank:'CC', base:'BSB', days:[day]};
    const before = JSON.stringify(source);
    const event = buildCanonicalRosterEvents(source).find(e => e.kind === 'duty' && e.publishedDay.pairingCode === pairingCode);
    assert.ok(event);
    assert.equal(JSON.stringify(source),before);
    return {...event, canonical:event, day:event.publishedDay, title:pairingCode};
  };
  const event = marker('SICK');
  const before = JSON.stringify(event);
  const display = card(event);
  assert.equal(getRosterCodeDefinition('SICK').category,'DAY_MARKER');
  assert.equal(display.title,'DM');
  assert.equal(display.code,'SICK');
  assert.equal(display.codeIsTitle,false);
  assert.equal(display.category,'PROGRAMACAO');
  assert.equal(display.mode,'duty');
  assert.deepEqual([display.start,display.end,display.durationKnown],['—','—',false]);
  const timedDay = {...event.day, dutyReport:'08:15', dutyDebrief:'09:45', dutyReportSource:'published', dutyDebriefSource:'published'};
  const timed = card({...event, day:timedDay, canonical:{...event.canonical, publishedDay:timedDay,
    startDateTime:'2032-10-19T08:15:00-03:00', endDateTime:'2032-10-19T09:45:00-03:00'}});
  assert.deepEqual([timed.title,timed.code,timed.start,timed.end,timed.durationKnown],['DM','SICK','08:15','09:45',true]);
  for (const code of ['SICA','SICK_CVD','DM']) {
    const other = card(marker(code));
    assert.equal(other.title,code);
    assert.equal(other.code,code);
  }
  for (const example of [
    {kind:'duty', title:'SICK', subtitle:'SICK'},
    {kind:'duty', flightNumber:'SICK'},
    {...event, canonical:{...event.canonical, code:'SICA'}},
    {...event, canonical:{...event.canonical, legs:[{flightNumber:'QA0001'}]}},
    {...event, day:{...event.day, type:'SICA'}},
    {...event, leg:{workType:'OP'}},
    {...event, day:{...event.day,legs:[{flightNumber:'QA0001'}]}},
    {...event, kind:'flight', canonical:{...event.canonical,kind:'flight',leg:{workType:'OP'}}},
    {...event, kind:'flight', canonical:{...event.canonical,kind:'flight',leg:{workType:'PS'}}},
  ]) assert.equal(card(example).title,'SICK','free text, conflicting codes and flights keep their existing titles');
  const flight = {...event, kind:'flight', flightNumber:'QA1234', canonical:{...event.canonical,kind:'flight',flightNumber:'QA1234'}};
  assert.equal(card(flight).title,'QA1234');
  assert.equal(JSON.stringify(event),before);
  return event;
}

async function verifyPublishedDuty(page, event, theme) {
  await page.evaluate(input => {
    window.__publishedDuty = input;
    window.__setEvents([input]);
  },event);
  const switchTo = layout => page.locator('[data-roster-quick-layout="'+layout+'"]').click();
  const source = async host => {
    await host.waitFor();
    assert.equal(await host.locator('.cc-roster-source-code,.cc-roster-published-code').count(),0);
    assert.doesNotMatch(await host.innerText(),/Dados da fonte|Código da fonte:/);
    assert.match(await host.innerText(),/DM/,'normalized medical dispensation title remains');
  };
  const row = page.locator('.cc-roster-days-v1397 [data-roster-event-id="'+event.id+'"]');
  await row.waitFor();
  assert.equal(await row.getAttribute('data-roster-mode'),'duty');
  assert.equal(await row.locator('.cc-roster-program-head-v1397 h3').textContent(),'DM');
  assert.deepEqual(await row.locator('.cc-roster-program-time-grid-v1397 b').allTextContents(),['—','—']);
  await source(row);
  await switchTo('list');
  assert.equal(await row.locator('.cc-roster-list-title > strong').textContent(),'DM');
  assert.equal(await row.locator('.cc-roster-list-clock').textContent(),'Sem horário');
  await row.locator('button[aria-haspopup="dialog"]').press('Enter');
  const panel = page.getByRole('dialog',{name:'Detalhes da programação',exact:true});
  await source(panel);
  await panel.getByRole('button',{name:'Voltar à escala'}).click();
  await panel.waitFor({state:'detached'});

  await switchTo('calendar');
  const entry = page.locator('.cc-calendar-day article[data-roster-event-id] > button');
  assert.equal(await entry.locator('.cc-roster-card-heading').textContent(),'DM');
  await entry.press('Enter');
  const dayEntry=page.locator('.cc-aims-activity').first();
  await dayEntry.waitFor();
  const publishedCode = '.cc-aims-activity-detail .cc-aims-published-code';
  assert.equal(await page.locator('.cc-aims-source-details,'+publishedCode).count(),0,'collapsed Agenda has no raw source row');
  await dayEntry.locator('.cc-aims-activity-toggle').press('Enter');
  assert.equal(await page.locator(publishedCode).textContent(),'Código publicado: SICK','explicitly expanded detail retains original code');
  await dayEntry.locator('.cc-aims-activity-toggle').press('Enter');
  assert.equal(await page.locator(publishedCode).count(),0);
  await page.locator('[data-roster-quick-month]').click();

  await switchTo('aims');
  const token = page.locator('.cc-doc-token > button[data-roster-event-id]');
  assert.equal(await token.locator('.cc-roster-card-heading').textContent(),'DM');
  assert.match(await token.getAttribute('aria-label'), /: DM, dia /);
  await page.locator('.cc-doc-picker select').selectOption('0');
  assert.equal(await page.locator('.cc-doc-detail .cc-aims-source-details').count(),0);
  const docEntry = page.locator('.cc-doc-detail .cc-aims-activity-toggle').first();
  await docEntry.waitFor();
  if (await docEntry.getAttribute('aria-expanded') !== 'true') await docEntry.press('Enter');
  assert.equal(await page.locator('.cc-doc-detail').locator(publishedCode).textContent(),'Código publicado: SICK');
  await switchTo('cards');
  await page.evaluate(() => window.__setSurface('home'));
  const home = page.locator('.cc-home-roster-list > button[data-roster-event-id]');
  assert.equal(await home.locator('.cc-home-roster-copy > strong').textContent(),'DM');
  assert.equal(await home.getAttribute('data-activity'),'PROGRAMACAO');
  assert.equal(await home.getAttribute('data-roster-mode'),'duty');
  const spoken = await home.getAttribute('aria-label');
  assert.match(spoken, /^Abrir DM em /);
  assert.doesNotMatch(spoken + ' ' + (await home.textContent()), /SICK|dispensa|médic/i);
  assert.deepEqual(await home.locator('.cc-home-roster-clock strong').allTextContents(),['—','—']);
  assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(window.__publishedDuty))),JSON.parse(JSON.stringify(event)));
  await page.evaluate(() => { window.__setEvents(window.__initial); window.__setSurface('roster'); });
  await page.locator('.cc-roster-days-v1397 [data-roster-event-id="flight"]').waitFor();
  console.log('PASS published SICK displayed as DM in cards, list, calendar, AIMS and FlightDeck with unchanged source',theme);
}

async function verifyQuickAccess(page, {width, theme, scale, out}) {
  const quick = value => page.locator(`button[data-roster-quick-layout="${value}"]`);
  const day = iso => page.locator(`button[data-roster-quick-day="${iso}"]`);
  const [today, tomorrow] = await page.evaluate(() => [window.__today, window.__nextDay]);
  const empty = '2032-10-31';
  const geometry = await page.locator('[data-roster-quick-layout]').evaluateAll(buttons => buttons.map(b => {
    const { width, height } = b.getBoundingClientRect();
    return { mode:b.dataset.rosterQuickLayout, width, height, visible:getComputedStyle(b).visibility === 'visible' && !b.closest('dialog') };
  }));
  assert.deepEqual(geometry.map(b => b.mode).sort(), ['aims','calendar','cards','list']);
  assert.ok(geometry.every(b => b.visible && b.width >= 48 && b.height >= 48), JSON.stringify(geometry));

  async function check(mode, date = null) {
    const actual = await page.evaluate(() => {
      const pressed = attr => [...document.querySelectorAll(`[${attr}][aria-pressed="true"]`)].map(b => b.getAttribute(attr));
      return {
        quick:pressed('data-roster-quick-layout'), dialog:pressed('data-roster-layout-choice'),
        date:document.querySelector('.cc-roster-direct-date input')?.value ?? null,
        opened:document.querySelector('.cc-roster-options-dialog').open,
        overflow:document.documentElement.scrollWidth > innerWidth + 1 || scrollX !== 0
      };
    });
    assert.deepEqual(actual, {quick:[mode], dialog:[mode], date, opened:false, overflow:false});
  }

  await check('cards');
  assert.equal(await page.locator('.cc-roster-period-label').getAttribute('data-roster-period-month'), today.slice(0,7));
  assert.equal(await day(today).getAttribute('aria-current'), 'date');
  assert.equal(await day(empty).locator('i').count(), 0, 'no inferred day off');
  const bar = page.locator('.cc-roster-shortcuts');
  const contrast = await bar.evaluate(node => {
    const lum = (color, factor = 1) => {
      const rgb = color.match(/[\d.]+/g).slice(0,3).map(x => Math.round(Number(x)*factor)/255)
        .map(x => x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
      return .2126*rgb[0] + .7152*rgb[1] + .0722*rgb[2];
    };
    const ratio = (a,b) => (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    const buttons = [...node.querySelectorAll('button')];
    const ink = buttons.map(button => {
      const s = getComputedStyle(button);
      const bg = s.backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(button.parentElement).backgroundColor : s.backgroundColor;
      return ratio(lum(s.color),lum(bg));
    });
    const marks = [...node.querySelectorAll('.cc-roster-quick-marks i')].map(mark => {
      const s = getComputedStyle(mark);
      const factor = Number(s.filter.match(/brightness\(([\d.]+)\)/)?.[1] ?? 1);
      return ratio(lum(s.backgroundColor, factor),lum(getComputedStyle(mark.closest('button')).backgroundColor));
    });
    return {text:Math.min(...ink), mark:Math.min(...marks), count:marks.length,
      clipped:buttons.filter(b => b.scrollWidth>b.clientWidth+1 || b.scrollHeight>b.clientHeight+1).map(b=>b.textContent)};
  });
  assert.ok(contrast.count > 0 && contrast.mark >= 3 && contrast.text >= 4.5 && !contrast.clipped.length,
    JSON.stringify({width,theme,scale,contrast}));
  await bar.screenshot({path:path.join(out,`shortcuts-${width}-${theme}-${scale}.png`)});
  if (width === 390 && scale === 1) {
    const position = top => bar.evaluate((node,y) => {
      scrollTo({top:y,behavior:'instant'});
      const box=node.getBoundingClientRect();
      return {y:scrollY,top:box.top,bottom:box.bottom,position:getComputedStyle(node).position};
    },top);
    const start=await position(0);
    const down=await position(650);
    assert.equal(start.position,'static');
    assert.ok(down.y>=600 && down.bottom<=0 && Math.abs(down.top+down.y-start.top)<=1,JSON.stringify({start,down}));
    assert.deepEqual(await position(0),start,'returning to the top restores the format row');
  }
  await quick('calendar').press('Enter');
  if (width === 390 && scale === 1) assert.equal(await page.evaluate(() => scrollY),0,'keyboard layout change leaves the visible shortcuts in place');
  await page.locator('.cc-calendar-roster').waitFor();
  await check('calendar');
  await quick('aims').click();
  await page.locator('.cc-doc-viewport').waitFor();
  await check('aims');
  await quick('list').click();
  await check('list');
  await day(today).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await day(tomorrow).evaluate(b => b === document.activeElement), true);
  await page.keyboard.press('Enter');
  await check('list', tomorrow);
  await quick('cards').click();
  await check('cards', tomorrow);
  await day(empty).click();
  await check('cards', empty);
  await page.locator('.cc-roster-days-v1397 .cc-roster-empty-v1397').waitFor();
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.locator('.cc-roster-period-today').click();
  await check('cards', today);
  assert.equal(await day(today).getAttribute('aria-pressed'), 'true');
  await page.waitForFunction(iso => {
    const row = document.querySelector('.cc-roster-days-v1397 [data-roster-iso="' + iso + '"]');
    return row && row.getBoundingClientRect().top < innerHeight;
  }, today);
  await page.locator('[data-roster-quick-month]').click();
  await check('cards');
  assert.equal(await page.locator('[data-roster-event-id="tomorrow"]').count(), 1);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__initial) === window.__before), true);
  return {width,theme,scale,contrast};
}


async function verifyClockLabels(page,{width,theme,scale,out,browser}) {
 await page.evaluate(()=>{
  const clone=id=>structuredClone(window.__initial.find(e=>e.id===id)),day='2032-10-31',next='2032-11-01',later='2032-11-02';
  const make=(id,base,start,end,startDay=day,endDay=next)=>{
   const e=clone(base);e.id=id;e.date=new Date(day+'T15:00:00Z');e.day={...e.day,date:day};
   e.departure=start;e.arrival=end;e.presentation='22:00';
   e.canonical={...e.canonical,id,date:day,publishedDay:{...e.canonical.publishedDay,date:day},startDateTime:startDay+'T'+start.slice(0,5)+':00-03:00',endDateTime:endDay+'T'+end.slice(0,5)+':00-03:00'};
   if(e.kind==='flight')e.subtitle=`Apres. ${e.presentation} · ${start} → ${end} · ${e.origin} → ${e.destination}`;
   return e;
  };
  const night=make('clock-night','flight','23:00','01:00(+1)');night.flightNumber='QA9101';
  const both=make('clock-both-next','extra','01:00(+1)','02:00(+1)',next,next);both.flightNumber='QA9102';
  const plain=make('clock-next-plain','flight','01:30','02:30',next,next);plain.flightNumber='QA9105';
  const dated=make('clock-full-date','flight','00:00(+2)','01:00(+2)',later,later);dated.flightNumber='QA9103';
  const reserve=make('clock-reserve','reserve','23:00','01:00(+1)');
  Object.assign(reserve.canonical.publishedDay,{dutyReport:'23:00',dutyDebrief:'01:00',dutyReportSource:'published',dutyDebriefSource:'published'});
  const stay=make('clock-stay','night','23:00','01:00(+1)');
  const unknown=clone('training');unknown.id='clock-unknown';unknown.date=new Date(day+'T15:00:00Z');unknown.day={...unknown.day,date:day};unknown.canonical={...unknown.canonical,id:unknown.id,date:day,publishedDay:{...unknown.canonical.publishedDay,date:day}};
  const conflict=make('clock-conflict','flight','23:00','01:00(+1)',day,day);conflict.flightNumber='QA9104';
  window.__clockVariants=[night,both,plain,dated,reserve,stay,unknown,conflict];window.__clockBefore=JSON.stringify(window.__clockVariants);window.__setEvents(window.__clockVariants);
 });
 const night=page.locator('[data-roster-event-id="clock-night"]');await night.waitFor();
 assert.equal(await page.locator('[data-roster-event-id^="clock-"]').count(),8,'all real operating/extra/ground/unknown variants rendered');
 const labels=await page.locator('[data-roster-event-id^="clock-"] .cc-roster-flight-grid-v1397 small').evaluateAll(nodes=>nodes.map(e=>{
  const r=e.getBoundingClientRect(),cell=e.parentElement.getBoundingClientRect(),value=e.parentElement.querySelector('b').getBoundingClientRect(),s=getComputedStyle(e),range=document.createRange();range.selectNodeContents(e);
  return {text:e.textContent,font:parseFloat(s.fontSize),whiteSpace:s.whiteSpace,width:r.width,height:r.height,rects:[...range.getClientRects()].map(x=>({left:x.left-r.left,right:x.right-r.left,top:x.top-r.top,bottom:x.bottom-r.top})),insideCell:r.left>=cell.left&&r.right<=cell.right+1&&r.bottom<=cell.bottom+1,valueBelow:value.top>=r.bottom-.5,client:e.clientHeight,scroll:e.scrollHeight};
 }));
 const texts=labels.map(x=>x.text);for(const expected of ['Apresentação','Decolagem · +1','Pouso previsto · +1','Decolagem · 2 de novembro de 2032','Pouso previsto · 2 de novembro de 2032','Início da reserva','Fim da reserva · +1','Detalhes da etapa'])assert.ok(texts.includes(expected),JSON.stringify({missing:expected,texts}));
 const gridFor=id=>page.locator('[data-roster-event-id="'+id+'"] .cc-roster-flight-grid-v1397');
 for(const [id,want] of [['clock-night',1],['clock-both-next',2],['clock-next-plain',2],['clock-reserve',1],['clock-full-date',0],['clock-conflict',0]]) {
   const grid=gridFor(id);assert.equal(await grid.getByRole('img',{name:'dia seguinte',exact:true}).count(),want,'a single accessible marker per proven next-day endpoint: '+id);assert.doesNotMatch(await grid.innerText(),/dia seguinte/,'long label must not be visible');
 }
 assert.match(await gridFor('clock-both-next').innerText(),/01:00\(\+1\)[\s\S]*02:00\(\+1\)/,'explicit source times remain verbatim');
 assert.equal(await gridFor('clock-both-next').locator('small abbr').count(),0,'no redundant label for a source suffix');
 assert.match(await gridFor('clock-conflict').innerText(),/01:00\(\+1\)/,'unconfirmed printed source is retained, not labeled as confirmed');
 await drawn(page,page.locator('[data-roster-event-id="clock-unknown"]').first());assert.equal(await page.locator('[data-roster-event-id="clock-unknown"] .cc-roster-flight-grid-v1397 b').first().innerText(),'—','unknown clock remains unknown');
 await drawn(page,page.locator('[data-roster-event-id="clock-conflict"]').first());assert.match(await page.locator('[data-roster-event-id="clock-conflict"]').innerText(),/Virada de dia indicada; datas a confirmar/,'conflicting source boundary remains explicit, never invented');
 const valid=x=>x.font>=(scale===1?10:28)&&x.insideCell&&x.valueBelow&&x.scroll<=x.client+1&&x.rects.every(r=>r.left>=-1&&r.right<=x.width+1&&r.top>=-1&&r.bottom<=x.height+1);
 await night.scrollIntoViewIfNeeded();await night.screenshot({path:path.join(out,`${width}-${theme}-${scale}-overnight.png`)});
 const selector='[data-roster-event-id="clock-night"] .cc-roster-flight-grid-v1397 small';
 if(process.env.ROSTER_FALLBACK_FONT||!labels.every(valid)){
  const report=await captureRosterGeometry({page,browser,selector,file:path.join(out,`${width}-${theme}-${scale}-clock-labels.json`),caseInfo:{width,theme,scale,labels}});
  if(process.env.ROSTER_FALLBACK_FONT)assert.ok(report.platformFonts?.length&&report.platformFonts.every(fonts=>fonts.some(f=>/^DejaVu Sans/.test(f.familyName)&&f.glyphCount>0)),'installed fallback really renders clock labels');
 }
 assert.ok(labels.every(valid),JSON.stringify({width,theme,scale,labels}));
 assert.equal(await page.evaluate(()=>JSON.stringify(window.__clockVariants)),await page.evaluate(()=>window.__clockBefore),'clock/source timestamps untouched');
 await page.evaluate(()=>window.__setEvents(window.__mutable));return labels;
}

async function verifyProgramDetails(page,openOptions,choice) {
 const flight=page.locator('.cc-roster-days-v1397 [data-roster-event-id="flight"]');
 await drawn(page,flight);
 const cardClocks=await flight.locator('.cc-roster-flight-grid-v1397 b').allTextContents();
 assert.ok(cardClocks.length>=2,'card exposes actual published clocks');
 await openOptions();await choice('list').click();await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});
 const compact=page.locator('.cc-roster-days-v1397');
 const row=flight.locator('button[aria-haspopup="dialog"]');
 await drawn(page,row);
 assert.equal(await compact.locator('.cc-roster-flight-grid-v1397,.cc-roster-event-finance-v1397,.cc-roster-actions-v1397').count(),0,'list remains compact');
 const listText=await compact.textContent();
 const baseline=await page.evaluate(()=>({y:scrollY,month:document.querySelector('.cc-roster-period-label')?.getAttribute('data-roster-period-month')}));
 assert.match(baseline.month,/^\d{4}-(0[1-9]|1[0-2])$/,'visible control identifies the applied month');
 await row.click();
 const dialog=page.getByRole('dialog',{name:'Detalhes do voo'});
 await dialog.waitFor();
 assert.equal(await dialog.locator('[data-roster-detail-id]').getAttribute('data-roster-detail-id'),'flight');
 assert.deepEqual(await dialog.locator('.cc-roster-flight-grid-v1397 b').allTextContents(),cardClocks,'same card details');
 assert.equal(await compact.textContent(),listText,'details not inserted into compact list');
 const geometry=await dialog.evaluate(el=>{const r=el.getBoundingClientRect(),body=el.querySelector('.cc-roster-detail-body');return {top:r.top,left:r.left,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight,bodyOverflow:body.scrollWidth>body.clientWidth+1};});
 assert.ok(geometry.top===0&&geometry.left===0&&Math.abs(geometry.width-geometry.viewportWidth)<=1&&Math.abs(geometry.height-geometry.viewportHeight)<=1&&!geometry.bodyOverflow,JSON.stringify(geometry));
 await dialog.getByRole('button',{name:'Voltar à escala'}).click();await dialog.waitFor({state:'detached'});
 await page.waitForFunction(y=>Math.abs(scrollY-y)<=2,baseline.y);
 assert.equal(await row.evaluate(el=>document.activeElement===el),true,'original row focused');
 assert.equal(await page.locator('.cc-roster-period-label').getAttribute('data-roster-period-month'),baseline.month);
 const other=page.locator('.cc-roster-days-v1397 [data-roster-event-id="off"] button[aria-haspopup="dialog"]');
 await drawn(page,other);await other.click();
 const rest=page.getByRole('dialog',{name:'Detalhes da programação'});await rest.waitFor();assert.equal(await rest.locator('[data-roster-detail-id]').getAttribute('data-roster-detail-id'),'off');
 await page.goBack();await rest.waitFor({state:'detached'});
 // A published DH end on the following civil date is a visual continuation,
 // not an independent DO, earning or operational activity.
 await page.evaluate(()=>{
   const event=structuredClone(window.__initial.find(e=>e.id==='off')),date='2032-10-19';
   const published={...event.day,date,type:'DO',pairingCode:'DH',publishedRestWindow:{start:'11:48',end:'11:47(+1)'}};
   Object.assign(event,{id:'detail-boundary-dh',date,day:published,kind:'rest',leg:undefined,canonical:{...event.canonical,id:'detail-boundary-dh',kind:'rest',date,publishedDay:published,startDateTime:undefined,endDateTime:undefined}});
   window.__setEvents([event]);
 });
 const dh=page.locator('[data-roster-event-id="detail-boundary-dh"] button[aria-haspopup="dialog"]');
 await drawn(page,dh);assert.match(await dh.innerText(),/11:48 → 11:47 \+1/);assert.match(await dh.getAttribute('aria-label'),/11:47 dia seguinte/);assert.doesNotMatch(await dh.innerText(),/dia seguinte/);
 await dh.click();await rest.waitFor();assert.match(await rest.innerText(),/Fim da folga · \+1/i);assert.equal(await rest.getByRole('img',{name:'dia seguinte',exact:true}).count(),1);
 await rest.getByRole('button',{name:'Voltar à escala'}).click();await rest.waitFor({state:'detached'});
 const continuation=page.locator('[data-roster-event-id="detail-boundary-dh:rest-continuation:2032-10-20"] button[aria-haspopup="dialog"]');
 await drawn(page,continuation);await continuation.click();await rest.waitFor();
 assert.match(await rest.innerText(),/Continuação · Folga Final de Ano/);
 assert.match(await rest.innerText(),/11:47/);
 assert.equal(await rest.locator('.cc-roster-event-finance-v1397, .cc-roster-actions-v1397 button').count(),0);
 await rest.getByRole('button',{name:'Voltar à escala'}).click();await rest.waitFor({state:'detached'});
 await page.evaluate(()=>window.__setEvents(window.__mutable));
 await drawn(page,row);await row.click();await dialog.waitFor();
 await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
 await drawn(page,row);await row.click();await dialog.waitFor();await page.evaluate(()=>window.__setOwner('synthetic-actions-B'));await dialog.waitFor({state:'detached'});
 await page.evaluate(()=>window.__setOwner('synthetic-actions-A'));
 await openOptions();await choice('cards').click();await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});
 return {cardDetails:true,compactUnchanged:true,restore:true,browserBack:true,escape:true,accountInvalidation:true};
}

async function verifyCivilRestDays(page,openOptions,choice){
 await page.evaluate(()=>{
  const clone=id=>structuredClone(window.__initial.find(e=>e.id===id));
  const dateAt=offset=>{const d=new Date(window.__today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);};
  const rest=(id,code,offset,partial=false)=>{
   const e=clone('off'),date=dateAt(offset),type=code==='VC'?'DO':code;
   const published={date,type,pairingCode:code,dutyReport:partial?'19:45':null,dutyDebrief:partial?'23:15':null,dutyReportSource:partial?'published':'absent',dutyDebriefSource:partial?'published':'absent',rawText:'SYNTHETIC ONLY'};
   return {...e,id,kind:'rest',date:undefined,day:published,departure:'00:00',arrival:'23:59',canonical:{...e.canonical,id,kind:'rest',code:type,date,publishedDay:published,startDateTime:undefined,endDateTime:undefined}};
  };
  const unknown=clone('training');unknown.id='civil-training';unknown.canonical={...unknown.canonical,startDateTime:undefined,endDateTime:undefined};unknown.date=undefined;
  const events=[clone('flight'),rest('civil-dr','DR',-1),rest('civil-off','OFF',0,true),rest('civil-vacation','VC',1),unknown];
  window.__civilCase=events;window.__civilBefore=JSON.stringify(events);window.__civilVacationDay=dateAt(1);window.__setEvents(events);
 });
 for(const format of ['cards','list']){
  await openOptions();await choice(format).click();await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});
  for(const [id,offset] of [['civil-dr',-1],['civil-off',0],['civil-vacation',1]]){
   const row=page.locator('.cc-roster-days-v1397 [data-roster-event-id="'+id+'"]');await row.waitFor();assert.equal(await row.count(),1);
   assert.equal(await row.evaluate((e,offset)=>{const d=new Date(window.__today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return e.closest('[data-roster-iso]')?.getAttribute('data-roster-iso')===d.toISOString().slice(0,10);},offset),true,'civil date determines placement without a synthetic instant');
   await drawn(page,row);
   assert.match(await row.innerText(),/Data publicada; ordem no dia não confirmada/);
  }
  await drawn(page,page.locator('[data-roster-event-id="civil-vacation"]').first());assert.match(await page.locator('[data-roster-event-id="civil-vacation"] h3').innerText(),/Férias/);
  // List rows carry the same clocks as the cards, on one line and without the card's grid around them.
  const list=format==='list',clock=list?'.cc-roster-list-clock':'.cc-roster-flight-grid-v1397 b';
  if(format==='list')assert.equal(await page.locator('.cc-roster-days-v1397 .cc-roster-list-row button[aria-expanded="false"]').count(),await page.locator('.cc-roster-days-v1397 [data-roster-event-id]').count(),'every list row starts closed');
  await drawn(page,page.locator('[data-roster-event-id="civil-dr"]').first());assert.equal(await page.locator('[data-roster-event-id="civil-dr"] '+clock).first().innerText(),list?'Sem horário':'—');
  await drawn(page,page.locator('[data-roster-event-id="civil-off"]').first());assert.equal(await page.locator('[data-roster-event-id="civil-off"] '+clock).first().innerText(),list?'19:45 → 23:15':'19:45');
  const pending=page.locator('section[aria-label="Programações sem instante confirmado"]');assert.equal(await pending.count(),1);await drawn(page,pending);assert.match(await pending.innerText(),/CRM/);assert.equal(await pending.locator('[data-roster-event-id^="civil-"]').filter({hasText:'Férias'}).count(),0);
  const dates=await page.locator('.cc-roster-days-v1397 > [data-roster-iso]').evaluateAll(es=>es.map(e=>e.dataset.rosterIso));assert.deepEqual(dates,[...dates].sort());
 }
 await openOptions();await page.getByRole('button',{name:'Dia ampliado',exact:true}).click();await page.getByLabel('Dia da escala',{exact:true}).fill(await page.evaluate(()=>window.__civilVacationDay));await page.getByRole('button',{name:'Ver escala',exact:true}).click();
 assert.equal(await page.locator('.cc-roster-days-v1397 [data-roster-event-id]').count(),1);assert.equal(await page.locator('[data-roster-event-id="civil-vacation"]').count(),1);
 await openOptions();await page.getByRole('button',{name:'Mês completo',exact:true}).click();await choice('cards').click();await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});
 await page.evaluate(()=>window.__setEvents(JSON.parse(window.__civilBefore)));await page.locator('[data-roster-event-id="civil-dr"]').waitFor();assert.equal(await page.locator('.cc-roster-days-v1397 [data-roster-mode="rest"]').count(),3);
 assert.equal(await page.evaluate(()=>JSON.stringify(window.__civilCase)),await page.evaluate(()=>window.__civilBefore),'view and repeated import never mutate input');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'no page overflow at ordinary/amplified text');
 await page.evaluate(()=>window.__setEvents(window.__mutable));
 return {cardsAndList:true,dayAndMonth:true,civilDateWithoutInstant:true,unknownGroundSeparate:true,repeatImport:true,sourceUnchanged:true};
}
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'roster-actions-'));const css=process.env.ROSTER_PRODUCTION_CSS;assert(css&&fs.existsSync(css),'explicit compiled shipping CSS required');await buildRosterLegendFixture(path.join(dir,'app.js'));
const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('content-type','application/javascript');res.end(fs.readFileSync(path.join(dir,'app.js')));}else if(req.url==='/style.css'){res.setHeader('content-type','text/css');res.end(fs.readFileSync(css));}else{res.setHeader('content-type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script>');}});let browser;const results=[];const out=path.resolve(process.env.ROSTER_ACTION_EVIDENCE||'artifacts/roster-direct-actions');fs.mkdirSync(out,{recursive:true});
try{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
const publishedDuty = publishedDutyFixture(dir);
const shortcutCases = [];
for(const width of [320,360,390,430,1440])for(const theme of ['light','dark'])for(const scale of (width===1440?[1,2]:[1,1.5,2])){const context=await browser.newContext({viewport:{width,height:900},timezoneId:width===320?'America/Los_Angeles':'UTC',serviceWorkers:'block'});let external=0;const errors=[];await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(external++,r.abort()));await context.addInitScript(({theme,scale})=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...a){super(...(a.length?a:['2032-10-19T15:00:00Z']));}static now(){return RealDate.parse('2032-10-19T15:00:00Z');}};localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'synthetic-actions-A'}));localStorage.setItem('crewcheck_auth_token','synthetic-only');const apply=()=>{if(!document.documentElement)return false;document.documentElement.dataset.crewTheme=theme;document.documentElement.dataset.crewTextSize=String(scale*100);document.documentElement.style.setProperty('--cc-text-scale',String(scale));return true;};if(!apply())new MutationObserver((_,o)=>{if(apply())o.disconnect();}).observe(document,{childList:true});},{theme,scale});const page=await context.newPage();page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);if(process.env.ROSTER_FALLBACK_FONT){assert.equal(process.env.ROSTER_FALLBACK_FONT,'DejaVu Sans');await page.addStyleTag({content:'html body #root .cz-app[data-version] .cc-roster-options-dialog .cc-roster-view-toolbar :is(button,span),html body #root .cz-app[data-version] .cc-roster-flight-grid-v1397 small{font-family:"DejaVu Sans"!important}'});}if(process.env.ROSTER_SCROLLBAR_GUTTER==='stable')await page.addStyleTag({content:'dialog.cc-roster-options-dialog{scrollbar-gutter:stable}'});await page.evaluate(()=>window.__setSurface('roster'));await page.locator('.cc-roster-premium-v1397').waitFor();const openOptions=async()=>{if(!await page.locator('.cc-roster-options-dialog').evaluate(d=>d.open))await page.getByRole('button',{name:'Exibir opções da escala',exact:true}).click();};
shortcutCases.push(await verifyQuickAccess(page,{width,theme,scale,out}));
if (width===390 && scale===1) await verifyPublishedDuty(page,publishedDuty,theme);
if (width===360 || width===430 || scale===1.5) {
  assert.deepEqual(errors,[]);assert.equal(external,0);await context.close();continue;
}
await openOptions();const toolbar=page.getByRole('region',{name:'Exibição da escala',exact:true});assert.equal(await toolbar.count(),1,'DIRECT_ACTIONS: view choices must be directly available, without opening Exibição');const formatGroup=toolbar.getByRole('group',{name:'Formato da escala',exact:true});assert.equal(await formatGroup.count(),1);assert.equal(await formatGroup.getByRole('button').count(),4);for(const [value,name]of Object.entries({cards:'Formato Completa',list:'Formato Simplificada',aims:'Formato AIMS · CrewCheck AIMS',calendar:'Formato Agenda · Calendário'})){const button=formatGroup.getByRole('button',{name,exact:true});assert.equal(await button.count(),1);assert.equal(await button.getAttribute('data-roster-layout-choice'),value);}assert.equal(await page.locator('details.cc-roster-view-options').count(),0);assert.equal(await page.locator('select[aria-label="Formato da escala"]').count(),0);const before=await page.evaluate(()=>JSON.stringify(window.__initial));
const choice=value=>page.locator(`[data-roster-layout-choice="${value}"]`);for(const [value,target]of [['list','.cc-roster-days-v1397'],['calendar','.cc-calendar-roster'],['aims','.cc-doc-viewport'],['cards','.cc-roster-days-v1397']]){await openOptions();await choice(value).focus();await page.keyboard.press('Enter');await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});await page.locator(target).waitFor();assert.equal(await choice(value).getAttribute('aria-pressed'),'true');assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('.cc-roster-options-trigger')),true,'native dialog restores focus');await openOptions();await choice(value).click();await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});assert.equal(await choice(value).getAttribute('aria-pressed'),'true','repeated choice remains idempotent');}
await openOptions();await toolbar.getByRole('button',{name:'Dia ampliado',exact:true}).click();await page.getByLabel('Dia da escala',{exact:true}).waitFor();assert.equal(await toolbar.getByRole('button',{name:'Dia ampliado',exact:true}).getAttribute('aria-pressed'),'true');await toolbar.getByRole('button',{name:'Mês completo',exact:true}).click();assert.equal(await page.getByLabel('Dia da escala',{exact:true}).count(),0);
await page.keyboard.press('Tab');await choice('list').focus();const focus=await choice('list').evaluate(e=>({style:getComputedStyle(e).outlineStyle,width:parseFloat(getComputedStyle(e).outlineWidth)}));assert.ok(focus.style!=='none'&&focus.width>=2);await page.keyboard.press('Enter');assert.equal(await choice('list').getAttribute('aria-pressed'),'true');await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});await openOptions();await toolbar.getByRole('button',{name:'Restaurar padrão',exact:true}).click();await page.locator('.cc-roster-options-dialog').waitFor({state:'hidden'});await openOptions();assert.equal(await choice('cards').getAttribute('aria-pressed'),'true');assert.equal(await toolbar.getByRole('button',{name:'Restaurar padrão',exact:true}).isDisabled(),true);
await page.getByRole('button',{name:'Ver escala',exact:true}).click();const flight=page.locator('[data-roster-event-id="flight"]');await drawn(page,flight);assert.equal(await flight.locator('h3').innerText(),'AAA → BBB','route leads the flight card');assert.match(await flight.locator('header').innerText(),/QA0001/);assert.equal((await flight.locator('header>div>small').textContent()).trim(),'QA0001 · Voo tripulando','group date is not repeated in each flight heading');assert.match(await flight.getAttribute('aria-label'),/19.*outubro/,'date remains in the accessible article name');assert.equal(await flight.locator('.cc-roster-flight-grid-v1397 .wide b').innerText(),'AAA → BBB','generated clocks are shown once while cities remain');assert.equal(await flight.locator('.cc-roster-source-code,.cc-roster-published-code').count(),0,'Complete no longer repeats source');assert.doesNotMatch(await flight.innerText(),/Dados da fonte/);const crewSummary=flight.locator('.cc-flight-crew>summary');const crewBox=await crewSummary.boundingBox();assert.ok(crewBox&&crewBox.height>=44,'remaining crew disclosure retains touch target');await crewSummary.focus();await page.keyboard.press('Enter');assert.equal(await flight.locator('.cc-flight-crew').evaluate(d=>d.open),true);await page.keyboard.press('Enter');assert.equal(await flight.locator('.cc-flight-crew').evaluate(d=>d.open),false);const legend=page.locator('.cc-roster-filter>details');await legend.locator('summary').click();assert.equal(await legend.evaluate(d=>d.open),true);await page.locator('[data-roster-filter="extra"]').click();assert.equal(await page.locator('[data-roster-filter="extra"]').getAttribute('aria-pressed'),'true');await page.evaluate(()=>window.__setOwner('synthetic-actions-B'));await page.waitForFunction(()=>document.querySelector('[data-roster-filter="all"]').getAttribute('aria-pressed')==='true');await page.evaluate(()=>window.__setOwner('synthetic-actions-A'));await page.waitForFunction(()=>document.querySelector('[data-roster-layout-choice="cards"]').getAttribute('aria-pressed')==='true');await legend.locator('summary').click();assert.equal(await legend.evaluate(d=>d.open),false);
await page.evaluate(()=>window.__setSurface('home'));await page.locator('.cc-home-roster').waitFor();assert.equal(await page.locator('[data-roster-layout-choice]').count(),0);await page.evaluate(()=>window.__setSurface('roster'));await openOptions();await toolbar.waitFor();assert.equal(await choice('cards').getAttribute('aria-pressed'),'true');await page.evaluate(()=>{window.__mutable=JSON.parse(window.__before);window.__mutable.find(e=>e.id==='flight').arrival='14:30';window.__setEvents(window.__mutable);});await openOptions();await toolbar.waitFor();assert.equal(await choice('cards').getAttribute('aria-pressed'),'true');
const geometry=await toolbar.evaluate(el=>({overflow:document.documentElement.scrollWidth>innerWidth+1,buttons:[...el.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return {label:b.getAttribute('aria-label')||b.textContent,font:getComputedStyle(b.querySelector('span')).font,fontFamily:getComputedStyle(b.querySelector('span')).fontFamily,whiteSpace:getComputedStyle(b.querySelector('span')).whiteSpace,width:r.width,height:r.height,svg:Boolean(b.querySelector('svg')),text:b.textContent.trim(),clipped:b.scrollWidth>b.clientWidth+1,labelLines:(()=>{const span=b.querySelector('span'),range=document.createRange();range.selectNodeContents(span);return new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size;})()};})}));if(geometry.overflow||!geometry.buttons.every(b=>b.width>=48&&b.height>=48&&b.svg&&b.text&&!b.clipped&&b.labelLines===1))await captureRosterGeometry({page,browser,selector:'.cc-roster-view-toolbar button span',file:path.join(out,`${width}-${theme}-${scale}-failure-geometry.json`),caseInfo:{width,theme,scale,geometry}}).catch(error=>console.error('ROSTER_GEOMETRY_DIAGNOSTIC_FAILED '+error.message));if(process.env.ROSTER_FALLBACK_FONT){const fontReport=await captureRosterGeometry({page,browser,selector:'.cc-roster-view-toolbar button span',file:path.join(out,`${width}-${theme}-${scale}-font-evidence.json`),caseInfo:{width,theme,scale,requestedFont:process.env.ROSTER_FALLBACK_FONT}});assert.ok(fontReport.platformFonts?.length===7&&fontReport.platformFonts.every(fonts=>fonts.some(font=>/^DejaVu Sans/.test(font.familyName)&&font.glyphCount>0)),'known CI fallback must actually render');}assert.equal(geometry.overflow,false);assert.ok(geometry.buttons.every(b=>b.width>=48&&b.height>=48&&b.svg&&b.text&&!b.clipped&&b.labelLines===1),JSON.stringify(geometry));assert.deepEqual(errors,[]);assert.equal(external,0);assert.equal(await page.evaluate(()=>JSON.stringify(window.__initial)),before);await page.getByRole('button',{name:'Ver escala',exact:true}).click();const clockLabels=await verifyClockLabels(page,{width,theme,scale,out,browser});const programDetails=await verifyProgramDetails(page,openOptions,choice);const civilRest=await verifyCivilRestDays(page,openOptions,choice);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,`${width}-${theme}-${scale}-fallback.png`),fullPage:false});results.push({width,theme,scale,geometry,clockLabels,programDetails,civilRest,focus,sourceUnchanged:true,fonts:'fallback only; not Inter visual acceptance'});await context.close();}
assert.equal(shortcutCases.length,28);
assert.equal(results.length,12);
console.log('PASS 28 shortcut cases (24 mobile, 4 desktop)',{minText:Math.min(...shortcutCases.map(x=>x.contrast.text)),minMark:Math.min(...shortcutCases.map(x=>x.contrast.mark))});
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({synthetic:true,shippingCss:css,shortcutCases,scope:'real roster/Home components; inherited next-flight/shell/alerts/stay boundaries instrumented; no providers',results},null,2));console.log('Browser evidence',JSON.stringify({engine:browser.version(),playwright:createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url)('playwright/package.json').version}));console.log('PASS direct roster actions:12 viewport/theme/scale cases, all layouts/day/month/reset, keyboard/48px, repeated actions, account/publication and Home return; no real data or Inter acceptance');
}finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
