// The footer must be identical on every screen: same bar, same buttons, icons
// and labels, whichever one is active, also with a phone's system bar inset.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE||import.meta.url),{chromium}=require('playwright');
const assets='dist/assets',css=fs.readdirSync(assets).filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join(assets,f),'utf8'));
assert(css.some(s=>s.includes('cz-bottom-nav')),'run after the build');
const views=['cockpit','roster','departure','presentation','alerts','radar','salary','perdiem','regulation','concierge'];
const labels=['FlightDeck','Escala','Saída','Alertas','Menu'];
const active={cockpit:0,roster:1,departure:2,alerts:3};
const browser=await chromium.launch();
try{
 for(const theme of ['light','dark'])for(const [width,height] of [[320,640],[390,844],[820,1180],[1280,800]])for(const inset of [0,34]){
  const page=await browser.newPage({viewport:{width,height}});
  await page.setContent(`<html data-crew-theme="${theme}" data-theme="${theme}"><head></head><body><div id="root"><main class="cz-app" data-version="14.4.11" data-view="cockpit"></main></div><nav class="cz-bottom-nav" aria-label="Navegação principal">${labels.map(l=>`<button><svg class="lucide" width="23" height="23"></svg><span>${l}</span></button>`).join('')}</nav></body></html>`);
  for(const content of css)await page.addStyleTag({content});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{bottom:inset,bottomMax:inset}});
  let reference;
  for(const view of views){
   const layout=await page.evaluate(({view,index})=>{
    document.querySelector('.cz-app').dataset.view=view;
    const buttons=[...document.querySelectorAll('.cz-bottom-nav button')];
    buttons.forEach((button,i)=>{button.style.transition='none';button.classList.toggle('active',i===index);});
    // The tap feedback animation ends at the same resting place.
    document.getAnimations().forEach(animation=>animation.finish());
    const box=element=>{const r=element.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n*10)/10);};
    // Label width follows its weight; its vertical position must not move.
    return {bar:box(document.querySelector('.cz-bottom-nav')),buttons:buttons.map(box),icons:buttons.map(b=>box(b.querySelector('svg'))),labels:buttons.map(b=>{const r=box(b.querySelector('span'));return [r[1],r[3]];})};
   },{view,index:active[view]??4});
   assert.equal(layout.bar[3]>40,true);
   reference??=layout;
   assert.deepEqual(layout,reference,`${theme} ${width}px inset ${inset}: ${view} keeps the same footer`);
  }
  await page.close();
 }
 console.log('PASS footer: identical bar, buttons, icons and labels on every screen, theme, width and system bar inset');
}finally{await browser.close();}
