// Run after v139 preparation and vite build. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE
// for system Chromium. One PDF from the publication fixture, never sent to a server.
// Exercise MainActivity's actual JS dispatcher; the native message port is simulated.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { chromium } = require('node:module').createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || __filename)('playwright');
const dist = path.resolve('dist'), origin = 'http://127.0.0.1:4327';
const fixture = fs.readFileSync('scripts/regression-publication-import-flow.cjs', 'utf8');
const generator = fixture.slice(fixture.indexOf('function syntheticPDF('), fixture.indexOf("syntheticPDF('first'"));
let pdf;
vm.runInNewContext(generator + "\nsyntheticPDF('qa-only',['LA1234','LA1235'])", {
  Buffer, path, out: '.', fs: { writeFileSync: (_, bytes) => { pdf = Buffer.from(bytes); } },
});
assert(pdf?.length);
const java = fs.readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java', 'utf8');
const dispatch = java.split('private void dispatchPendingSharedPdf()')[1].match(/String js = "([^"\n]+)" \+ payload\.toString\(\) \+ "([^"\n]+)";/);
assert(dispatch, 'Review the Android dispatch expression');
const choice = 'crewcheck_roster_choice_v1_qa-a';
const keys = ['crewcheck_roster', 'crewcheck_compliance', 'crewcheck_source_file',
  'crewcheck_latest_roster_bundle', 'crewcheck_last_roster', choice,
  'crewcheck_planned_roster_snapshot_v2:qa-a', 'crewcheck:publication-review:v1:qa-a'];
const user = id => ({id, name:'QA', role:'user'});
const failures = [];
async function run(browser, test, prior) {
  const context = await browser.newContext({viewport:{width:390,height:900}, timezoneId:'UTC', serviceWorkers:'block'});
  let owner = 'qa-a', uploads = 0;
  const errors = [];
  let resume;
  const authReady = new Promise(resolve => { resume = resolve; });
  if (test !== 'cold') resume();
  try {
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/auth/me') {
        await authReady;
        return route.fulfill({json:{ok:true,authenticated:true,user:user(owner)}});
      }
      if (url.pathname.startsWith('/api/')) {
        if (req.method() === 'POST' && /roster|parse-pdf/.test(url.pathname)) uploads++;
        return route.fulfill({status:503,json:{ok:false,items:[],data:[],enabled:false}});
      }
      if (req.resourceType() === 'document') return route.fulfill({path:path.join(dist,'index.html')});
      const asset = path.resolve(dist, '.'+url.pathname);
      if (!asset.startsWith(dist + path.sep) || !fs.existsSync(asset) || !fs.statSync(asset).isFile()) return route.abort();
      return route.fulfill({path:asset});
    });
    await context.routeWebSocket('**/*', ws => ws.close());
    await context.addInitScript(({account, bytes, keys, prior}) => {
      if (top !== window) return;
      if (!localStorage.getItem('crewcheck_auth_user')) {
        localStorage.setItem('crewcheck_auth_user',JSON.stringify(account));
        localStorage.setItem('crewcheck_auth_token','synthetic-'+account.id);
        localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');
        if (prior) prior.forEach((value,i) => {
          if (value !== null) (i<3 ? sessionStorage : localStorage).setItem(keys[i],value);
        });
      }
      sessionStorage.setItem('crewcheck_initial_view','import');
      window.snapshot = () => keys.map((key,i) => (i<3 ? sessionStorage : localStorage).getItem(key));
      const qa = window.qa = {reads:0, acks:[], writes:0, reviews:0, ready:false, fault:false, claims:0};
      window.addEventListener('crewcheck:roster-updated', () => qa.writes++);
      const seen = new WeakSet();
      new MutationObserver(() => {
        for (const node of document.querySelectorAll('.cc-import-confirm-summary')) {
          if (!seen.has(node)) { seen.add(node); qa.reviews++; }
        }
      }).observe(document, {subtree:true,childList:true});
      window.__crewcheckPdfDocument = crypto.randomUUID();
      window.CrewCheckPdfChannel = {postMessage(raw) {
        const m = JSON.parse(raw), pending = qa.pending;
        let result = false;
        if (m.op === 'bind') result = JSON.parse(localStorage.getItem('crewcheck_auth_user')).id;
        if (m.op === 'status') { qa.ready = true; result = pending || null; }
        if (pending && pending.shareId === m.receipt && pending.owner === JSON.parse(localStorage.getItem('crewcheck_auth_user')).id) {
          if (m.op === 'read' && pending.phase === 'claimed') {
            qa.reads++;
            result = btoa(atob(bytes).slice(m.offset, m.offset + m.length));
          }
          if (m.op === 'claim' && pending.phase === 'unclaimed') { pending.phase = 'claimed'; qa.claims++; result = true; }
          if (m.op === 'begin' && pending.phase === 'claimed') { pending.phase = 'committing'; result = true; }
          if (m.op === 'confirm' && pending.phase === 'committing') { pending.phase = 'committed'; result = true; }
          if (m.op === 'ack' && pending.phase === 'committed') { qa.acks.push(m.receipt); qa.pending = null; result = true; }
        }
        const data = JSON.stringify({id:m.id, document:m.document, epoch:1, result});
        setTimeout(() => this.onmessage({data}), 0);
      }};
    }, {account:user(owner), bytes:pdf.toString('base64'), keys, prior});
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.name));
    page.on('dialog', dialog => dialog.accept());
    page.setDefaultTimeout(9000);
    await page.clock.setFixedTime(new Date('2026-10-05T12:00:00Z'));
    const ready = async () => {
      await page.locator('.cz-app').waitFor();
      await page.waitForFunction(() => window.qa.ready);
    };
    const deliver = async (id, repeat=false) => {
      const payload = {ok:true, filename:'qa-only.pdf',sourceFileName:'qa-only.pdf',shareId:id,byteLength:pdf.length,
        transport:'android-private-inbox',ownershipProtocol:'mainframe-host-session-v2',owner:'qa-a',phase:'unclaimed'};
      if (!repeat) await page.evaluate(p => { window.qa.pending = p; }, payload);
      await page.evaluate(dispatch[1]+JSON.stringify(payload)+dispatch[2]);
    };
    const snapshot = () => page.evaluate(() => window.snapshot());
    const qa = () => page.evaluate(() => window.qa);
    const review = page.locator('.cc-import-confirm-summary');
    const activate = page.locator('.cc-import-confirm-activate');
    await page.goto(origin+'/app',{waitUntil:'domcontentloaded'});
    if (test === 'cold') {
      await page.waitForFunction(() => window.qa.ready);
      assert.equal(await page.locator('.cz-app').count(),0,'Gate authentication until the early delivery');
    } else await ready();
    const before = await snapshot(), initialUploads = uploads;
    if (test === 'rejected') {
      // Simulate transport corruption of the header of the same fixture.
      await page.evaluate(() => {
        const port = window.CrewCheckPdfChannel;
        const send = port.postMessage;
        port.postMessage = function (raw) {
          if (JSON.parse(raw).op !== 'read') return send.call(this,raw);
          const reply = this.onmessage;
          this.onmessage = ({data}) => {
            const msg = JSON.parse(data);
            msg.result = btoa('!' + atob(msg.result).slice(1));
            reply({data:JSON.stringify(msg)});
          };
          send.call(this,raw);
        };
      });
      await deliver('receipt-a');
      await page.getByText(/não parece ser um PDF válido/i).first().waitFor();
      const current = await qa();
      assert.equal(current.reads,1);
      assert.equal(current.reviews + current.writes + current.acks.length,0);
      assert.equal(uploads,initialUploads);
      assert.deepEqual(await snapshot(),before);
      return;
    }
    await deliver('receipt-a');
    await deliver('receipt-a',true);
    if (test === 'cold') {
      assert.equal((await qa()).reads,0);
      assert.equal(await review.count(),0);
      resume();
      await ready();
    }
    await review.waitFor();
    const reviewed = await snapshot();
    assert.deepEqual(keys.filter((_,i) => reviewed[i] !== before[i]),[],'No change before approval');
    assert.equal((await qa()).reviews,1);
    assert.equal((await qa()).claims,1);
    assert.equal((await qa()).reads,1);
    assert.equal((await qa()).acks.length,0);
    if (test === 'cancel' || test === 'cold') {
      await page.locator('.cc-import-confirm-cancel').click();
      await review.waitFor({state:'hidden'});
      await deliver('receipt-a', true);
      await review.waitFor();
      await page.locator('.cc-import-confirm-cancel').click();
      assert.equal((await qa()).reviews,2);
    } else if (test.startsWith('switch')) {
      owner = 'qa-b';
      await page.evaluate(({account, storage}) => {
        if (!storage) window.dispatchEvent(new Event('crewcheck:auth-will-change'));
        localStorage.setItem('crewcheck_auth_user', JSON.stringify(account));
        localStorage.setItem('crewcheck_auth_token','synthetic-'+account.id);
        if (storage) window.dispatchEvent(new StorageEvent('storage',{key:'crewcheck_auth_user',newValue:JSON.stringify(account)}));
        else window.dispatchEvent(new Event('crewcheck:auth-changed'));
      }, {account:user(owner),storage:test==='switch-storage'});
      await ready();
      await page.waitForTimeout(350);
      assert.equal(await review.count(),0,'A review must close when B signs in');
      await deliver('receipt-a',true);
      await page.waitForTimeout(250);
      assert.equal((await qa()).reads,1,'No further read under B');
      assert.equal((await qa()).reviews,1,'No review under B');
      assert.equal(await page.evaluate(() => localStorage.getItem('crewcheck_roster_choice_v1_qa-b')), null);
      assert.equal((await snapshot())[5],before[5]);
      assert.equal((await qa()).acks.length,0);
      return;
    } else if (test === 'seed' || test.startsWith('duplicate') || test === 'replaced') {
      await activate.click();
      await page.waitForFunction(() => window.qa.acks.length === 1);
      const saved = await snapshot();
      assert.equal(JSON.parse(saved[5]).sourceFileName, 'qa-only.pdf');
      assert.equal((await qa()).writes,1);
      if (test === 'seed') return saved;
      if (test === 'replaced') {
        await page.evaluate(({key,value}) => localStorage.setItem(key,value), {key:choice, value:prior[5]});
      }
      if (test !== 'duplicate-warm') {
        await page.reload();
        await ready();
      }
      const oldState = await qa();
      const baseline = await snapshot(), sent = uploads;
      await deliver('receipt-b');
      await page.waitForFunction(old => window.qa.acks.length > old.acks.length || window.qa.reviews > old.reviews,oldState);
      const state = await qa();
      if (test === 'replaced') {
        assert.equal(state.reviews,1,'After another choice the same PDF must go through review');
        assert.deepEqual(state.acks,[]);
        await page.locator('.cc-import-confirm-cancel').click();
        assert.deepEqual(await snapshot(),baseline);
        return;
      }
      assert.equal(state.reviews,oldState.reviews,'Identical bytes under a new ID reopened review');
      assert.deepEqual(state.acks,[...oldState.acks,'receipt-b']);
      assert.equal(state.writes,oldState.writes);
      assert.deepEqual(await snapshot(),baseline);
      assert.equal(uploads,sent);
      return;
    } else {
      await page.evaluate(key => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k,v) {
          if (k===key && !window.qa.fault) {
            window.qa.fault=true;
            throw new DOMException('test only','QuotaExceededError');
          }
          return write.call(this,k,v);
        };
      }, test);
      await activate.click();
      await page.waitForFunction(() => window.qa.fault);
    }
    await page.waitForTimeout(400);
    const after = await snapshot(), state = await qa();
    const changed = keys.filter((_,i) => before[i]!==after[i]);
    assert.deepEqual({changed,writes:state.writes,acks:state.acks,uploads:uploads-initialUploads},
                     {changed:[],writes:0,acks:[],uploads:0});
    await page.reload();
    await ready();
    assert.equal((await snapshot())[5],before[5],'Previous explicit choice survives restart');
  } finally {
    resume();
    await context.close();
    assert.deepEqual(errors,[]);
  }
}
(async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, args:['--no-sandbox']});
  try {
    const seed = await run(browser,'seed',null);
    console.log('PASS approved single receipt, synthetic PDF',pdf.length,'bytes');
    // Simulate an existing older choice without generating or importing another PDF.
    const prior = seed.slice(0,6).map((value,i) => {
      if (i===2) return 'previous.pdf';
      if (value === null) return null;
      const obj = JSON.parse(value);
      delete obj.sharedPdfSha256;
      if (obj.roster) { obj.roster.days = obj.roster.days.slice(0,3); obj.sourceFileName='previous.pdf'; }
      return JSON.stringify(obj);
    });
    for (const test of ['cold','switch','switch-storage','duplicate','duplicate-warm','replaced','cancel','rejected',...keys.slice(0,6)]) {
      try { await run(browser,test,prior); console.log('PASS',test); }
      catch (e) { console.error('FAIL',test,e.message.slice(0,600)); failures.push(test); }
    }
    assert.deepEqual(failures,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
