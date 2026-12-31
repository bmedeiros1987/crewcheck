// Synthetic browser evidence. Compose a portable gallery from the actual mounted DOM,
// the shipped window stylesheet and the approved PNG. No app JS, account, PDF or web URL.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const themes = [
  ['day', 'Clássico', '2026-10-31'],
  ['christmas', 'Natal', '2026-12-25'],
  ['new-year', 'Réveillon', '2026-12-31'],
  ['easter', 'Páscoa', '2026-04-05'],
  ['carnival', 'Carnaval', '2026-02-17'],
];

async function gallery(browser, out, samples) {
  const logo = fs.readFileSync('client/public/icons/crewcheck-icon-v2.png').toString('base64');
  const scene = fs.readFileSync('client/src/components/roster/roster-import-scene.css', 'utf8');
  const cards = themes.map(([theme, title]) => {
    // React IDs are unique inside a document. Each case came from a new page.
    const sample = samples.get(theme)?.replace(/(id="|url\(#)([a-zA-Z0-9_-]+)/g, '$1'+theme+'-$2');
    assert.ok(sample && !/https?:|data:|<script|@example|900001|QA-A/i.test(sample.replaceAll('http://www.w3.org/2000/svg','')));
    return '<article><div class="slot">' + sample.replace(/src="[^"]+"/, 'src="data:image/png;base64,' + logo + '"') +
      '</div><h2>' + title + '</h2></article>';
  });
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'unsafe-inline'">
<title>CrewCheck · Janelas</title>
<style>
${scene}
*{box-sizing:border-box}
body{margin:0;color:#12253d;background:radial-gradient(ellipse at 45% 30%,#fff,#e2ebf4);font:16px/1.5 system-ui,sans-serif;min-height:100vh}
body.dark{background:radial-gradient(ellipse at 50% 34%,#24364b,#081221 80%);color:#f2f6ff}
main{max-width:1440px;margin:auto;padding:44px 4vw}header,nav{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
header{justify-content:space-between;gap:20px}h1,h2,p{margin:0}h1{font-size:28px;letter-spacing:-.05em}h2{font-size:17px;letter-spacing:-.02em}
button{min-height:44px;border-radius:99px;padding:10px 16px;font:600 14px system-ui;background:transparent;color:inherit;border:1px solid #8698b7;cursor:pointer}
button[aria-pressed=true]{color:white;background:#58399a;border-color:#58399a}
section{display:grid;gap:28px 10px;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));margin:44px auto}
article{min-width:0;text-align:center}.slot{display:grid;grid-template-columns:minmax(0,1fr);place-items:center;min-height:344px;margin-bottom:16px}
.cc-cabin .cc-window-mark img{display:block;box-sizing:border-box}.cc-cabin[data-scene="startup"] .cc-window-mark img{padding:16px}
p{font-size:14px;text-align:center;opacity:.86}
@media(max-width:550px){main{padding:24px 5vw}section{margin:18px auto}.slot{min-height:0;margin:20px 0}button{padding-inline:12px}}
</style>
<body><main>
<header><h1>CrewCheck</h1><nav><button aria-pressed="true" id="read">Importação</button><button aria-pressed="false" id="open">Abertura</button>
<button aria-pressed="false" id="night">Escuro</button><button id="again">Repetir</button></nav></header>
<section>${cards.join('')}</section>
<p>Prévia sem dados pessoais. No app, a janela desaparece assim que a próxima tela está pronta.</p>
</main>
<script>
const find=id=>document.getElementById(id);
let boot=false;
function show(start) {
  boot=start;
  find('read').setAttribute('aria-pressed',String(!boot));
  find('open').setAttribute('aria-pressed',String(boot));
  for(const node of document.querySelectorAll('.cc-cabin')){
    const copy=node.cloneNode(true);
    copy.dataset.scene=boot?'startup':'import';
    copy.querySelector('img').width=copy.querySelector('img').height=boot?96:80;
    node.replaceWith(copy);
  }
}
find('read').onclick=()=>show(false);
find('open').onclick=()=>show(true);
find('again').onclick=()=>show(boot);
find('night').onclick=()=>{
  const night=document.body.classList.toggle('dark');
  document.documentElement.classList.toggle('dark',night);
  find('night').setAttribute('aria-pressed',String(night));
};
</script></body></html>`;
  const name = path.join(out, 'CrewCheck-Janelas.html');
  fs.writeFileSync(name, html);
  // This page contains only the five isolated windows. Do not record /app.
  const galleryContext = await browser.newContext({
    viewport:{width:1440,height:650},serviceWorkers:'block',
    recordVideo:{dir:out,size:{width:1440,height:650}}
  });
  const page = await galleryContext.newPage();
  const video = page.video();
  try {
    await page.route('**/*', route => route.abort());
    await page.setContent(html);
    await page.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
    assert.equal(await page.locator('.cc-cabin').count(),5);
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('svg [id]')].every(el=>document.getElementById(el.id)===el)),true);
    for(const [mode, button] of [['import','read'],['startup','open']]) {
      await page.locator('#'+button).evaluate(el=>el.click());
      assert.equal(await page.locator('[data-scene="'+mode+'"]').count(),5);
      await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.animationName==='cc-window-lift').map(a=>a.finished)));
      await page.screenshot({path:path.join(out,'CrewCheck-'+mode+'.png'),fullPage:true,scale:'css'});
      // This timing is strictly for the synthetic recording.
      if(mode==='import') {
        const motion = await page.evaluate(()=>document.getAnimations().map(a=>a.animationName));
        for (const name of ['cc-distant-gold','cc-first-light','cc-prism','cc-high-cloud','cc-low-cloud']) {
          assert.ok(motion.includes(name),'missing '+name);
        }
        const sheet = await page.screenshot({type:'jpeg',quality:50});
        console.log('Cabin proof (JPEG): '+sheet.toString('base64'));
        await page.waitForTimeout(2400);
        await page.locator('#night').evaluate(el=>el.click());
        await page.locator('#again').evaluate(el=>el.click());
        await page.waitForTimeout(2300);
      } else {
        await page.waitForTimeout(1200);
      }
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.locator('#again').evaluate(el=>el.click());
    assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
    console.log('PASS offline gallery: five real windows, import, startup, dark, replay, reduced motion');
  } finally { await galleryContext.close(); }
  await video.saveAs(path.join(out,'CrewCheck-Janelas.webm'));
  await video.delete();
  assert.ok(fs.statSync(path.join(out,'CrewCheck-Janelas.webm')).size>10000);
}

module.exports = {themes,gallery};
