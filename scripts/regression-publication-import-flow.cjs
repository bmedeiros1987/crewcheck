const { createRequire } = require('node:module');
const {chooseRosterFormat,openRosterViewOptions}=require('./lib/roster-format-controls.cjs');
const { chromium } = createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || __filename)('playwright');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const phase = process.argv[2] || 'after', out = path.resolve(process.env.PUBLICATION_EVIDENCE_DIR || 'artifacts/publication-import-flow');
fs.mkdirSync(out, { recursive: true });
// Execute the actual mount-effect fragment: an explicit destination survives,
// while an import without a destination still consumes its one-shot fallback.
const homeSource = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
const forcedStart = homeSource.indexOf("    const forced = sessionStorage.getItem('crewcheck_force_view_once');");
const forcedEnd = homeSource.indexOf("    window.addEventListener('crewcheck:open-menu'", forcedStart);
assert.ok(forcedStart >= 0 && forcedEnd > forcedStart);
for (const [search, expected] of [['', ['roster']], ['?view=perdiem&fscreen=changes', []], ['?connect=synthetic', []]]) {
    let value = 'roster';const selected = [];
    require('node:vm').runInNewContext(homeSource.slice(forcedStart, forcedEnd), {URLSearchParams,window:{location:{search}},sessionStorage:{getItem:()=>value,removeItem:()=>{value=null;}},setView:view=>selected.push(view),normalizeInitialView:view=>view});
    assert.deepEqual(selected, expected);assert.equal(value, null, 'one-shot navigation is consumed');
}
let origin;
const dist = path.resolve('dist');
const server = http.createServer((req, res) => { const pathname = new URL(req.url, 'http://localhost').pathname; const file = pathname.startsWith('/assets/') || pathname === '/icons/crewcheck-icon-v2.png' ? path.join(dist, pathname) : path.join(dist, 'index.html'); if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
} res.setHeader('Content-Type', (/\.m?js$/.test(file)) ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : file.endsWith('.png') ? 'image/png' : 'text/html'); res.end(fs.readFileSync(file)); });
// Real PDF bytes; PDF.js and the production import confirmation remain unmodified.
function syntheticPDF(name, codes, partial = false) {
    const lines = ['SYNTHETIC QA ROSTER', 'Tripulante: TESTE SINTETICO BP: 900001 Base: BSB 01/10/2026', 'TESTE SINTETICO | 900001 | A320 | BSB | CCM'];
    for (let day = 1; day <= 31; day++) {
        if (partial && day !== 10)
            continue;
        if (day === 10) {
            lines.push('10-Oct-2026 VOO');
            codes.forEach((code, i) => lines.push(`${code} BSB ${String(8 + i * 3).padStart(2, '0')}:00 GRU ${String(9 + i * 3).padStart(2, '0')}:00 OP`));
        }
        else
            lines.push(`${String(day).padStart(2, '0')}-Oct-2026 DO`);
    }
    const content = lines.map((line, i) => `BT /F1 10 Tf 35 ${800 - i * 19} Td (${line}) Tj ET`).join('\n');
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const start = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
    fs.writeFileSync(path.join(out, name + '.pdf'), pdf);
}

// Delay only a synthetic file's read. No product timer, parser replacement or upload.
async function checkImportWindows(context, browser) {
    const {themes,gallery} = require('./lib/cabin-window-evidence.cjs');
    const samples = new Map(), errors = [];
    const page = await context.newPage();
    try {
        page.setDefaultTimeout(15000);
        page.on('pageerror', e => errors.push(e.message));
        const input = page.locator('input[hidden][accept="application/pdf,.pdf"]');
        const scene = page.locator('.cz-busy .cc-cabin[data-scene="import"]');
        const cancel = page.locator('.cc-import-confirm-overlay .cc-import-confirm-cancel');
        const chosen = () => page.evaluate(() => localStorage.getItem('crewcheck:publication-review:v1:publication-QA-A'));
        await page.addInitScript(() => {
            const read = File.prototype.arrayBuffer;
            File.prototype.arrayBuffer = async function () {
                if (this.name === 'first.pdf' && window.holdRead) {
                    window.readAttempts++;
                    await window.holdRead;
                }
                return read.call(this);
            };
        });
        const previous = null;
        const openDay = async date => {
            // Do not jump through months in a live authenticated document.
            await page.clock.setFixedTime(new Date(date+'T12:00:00Z'));
            await page.goto(origin + '/app');
            await page.locator('.cz-app').waitFor();
            assert.equal(await chosen(),previous);
        };
        const closed = async () => {
            await page.locator('.cz-busy').waitFor({state:'detached'});
            await page.waitForFunction(()=>!history.state?.crewcheckOverlay);
        };
        const confirm = async () => {
            await page.locator('.cc-import-confirm-overlay').waitFor().catch(async e=>{
                console.error('Synthetic import did not reach review', await page.evaluate(()=>({
                    reading:!!document.querySelector('.cz-busy'), attempts:window.readAttempts,
                    overlay:!!history.state?.crewcheckOverlay, home:!!document.querySelector('.cz-app'),
                    toasts:[...document.querySelectorAll('[data-sonner-toast]')].map(n=>n.textContent?.slice(0,100))
                })));
                throw e;
            });
        };
        const cases = [...themes, ['day','reduced','2026-10-31'],['new-year','zoom','2027-01-01']];
        for (const [index, [key, label, date]] of cases.entries()) {
            const width = [320,360,390,430,390,430,160][index];
            const reduced = label === 'reduced';
            const dark = index % 2 === 1;
            await page.setViewportSize({width,height:label==='zoom'?284:reduced?280:720});
            await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference',colorScheme:dark?'dark':'light'});
            await openDay(date);
            await page.evaluate(({dark,scale}) => {
                const root = document.documentElement;
                root.dataset.crewTheme = dark?'dark':'light';
                root.classList.toggle('dark',dark);
                root.style.setProperty('--cc-text-scale',String(scale));
                window.readAttempts=0;
                window.holdRead=new Promise(resolve=>{window.finishRead=resolve;});
            },{dark,scale:index===0||index===3?2:1});
            await input.setInputFiles(path.join(out,'first.pdf'));
            await scene.waitFor();
            await page.waitForFunction(()=>window.readAttempts===1);
            await scene.locator('img[data-logo-ready="true"]').waitFor();
            console.log('Read window',key,width,label);
            assert.equal(await scene.getAttribute('data-light'),key);
            assert.equal(await page.locator('.cz-busy [role="status"]').textContent(),'Lendo sua escala');
            assert.equal(await page.locator('.cc-import-confirm-overlay').count(),0);
            const geometry = await scene.evaluate(node=>{
                const status = document.querySelector('.cz-busy [role=status]');
                const fits = el => {
                    const b = el.getBoundingClientRect();
                    return b.left>=-1 && b.right<=innerWidth+1 && b.top>=-1 && b.bottom<=innerHeight+1;
                };
                const logo=node.querySelector('img');
                const port=node.querySelector('.cc-pane'), sky=port.getBoundingClientRect();
                const pane=port.querySelector('.cc-horizon').getBoundingClientRect();
                const banks=[...port.querySelectorAll('svg')].map(svg=>svg.getBoundingClientRect());
                return {fits:fits(node)&&fits(status)&&fits(logo)&&fits(port)&&sky.width>0&&sky.bottom<=logo.getBoundingClientRect().top+1,
                    fullSky:banks.length===2&&banks.every(b=>b.left<=pane.left&&b.right>=pane.right),
                    animations:node.getAnimations({subtree:true}).map(a=>a.animationName),
                    budget:node.getAnimations({subtree:true}).every(a=>a.effect.getComputedTiming().endTime<=9000),
                    brand:logo.currentSrc===document.querySelector('link[rel=preload][as=image][href*="crewcheck-icon-v2.png"]').href,
                    text:status.textContent, details:node.closest('.cz-busy').innerText};
            });
            assert.ok(geometry.fits && geometry.brand && geometry.budget && geometry.fullSky,JSON.stringify({width,geometry}));
            assert.doesNotMatch(geometry.details,/900001|TESTE|first.pdf|%/);
            if (reduced) assert.deepEqual(geometry.animations,[]);
            else assert.ok(['cc-high-cloud','cc-low-cloud'].every(name=>geometry.animations.includes(name)),JSON.stringify(geometry));
            if(!reduced)assert.equal(geometry.animations.filter(a=>a==='cc-distant-gold').length,key==='new-year'?2:0);
            if (index < themes.length) samples.set(key,await scene.evaluate(node=>node.outerHTML));
            if(index===0) {
                await scene.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).filter(a=>a.animationName==='cc-window-lift').map(a=>a.finished)));
                await page.screenshot({path:path.join(out,'CrewCheck-reading.png')});
                console.log('Boot reading (JPEG): '+(await page.screenshot({type:'jpeg',quality:58})).toString('base64'));
            }
            if (key==='new-year' && label!=='zoom') {
                // Keep the REAL synthetic file pending beyond the longest CSS pass.
                // Only the test controls this barrier. The app has no sleep or deadline.
                await page.waitForTimeout(9300);
                const atRest = () => scene.evaluate(node=>({
                    active:node.closest('.cz-busy').getAnimations({subtree:true}).length,
                    message:node.closest('.cz-busy').querySelector('[role=status]').textContent,
                    shade:getComputedStyle(node.querySelector('.cc-shade')).transform,
                    cloud:getComputedStyle(node.querySelector('.cc-cloud-front')).transform,
                    reads:window.readAttempts
                }));
                const rest=await atRest();
                assert.equal(rest.active,0,'no animated layers after 9 s');
                assert.equal(rest.message,'Lendo sua escala');
                assert.equal(rest.cloud,'none');
                assert.equal(rest.reads,1);
                assert.equal(await page.locator('.cc-import-confirm-overlay').count(),0);
                await page.screenshot({path:path.join(out,'CrewCheck-pdf-pending-static.png')});
                await page.waitForTimeout(220);
                assert.deepEqual(await atRest(),rest,'the window remains still during a stalled read');
                console.log('PASS held PDF at 9.3s: zero active loader animations, still reading once, no premature review');
            }
            if (key==='christmas') {
                await page.emulateMedia({reducedMotion:'reduce'});
                await page.waitForFunction(()=>!document.querySelector('.cc-import-scene [data-lift]'));
                await page.emulateMedia({reducedMotion:'no-preference'});
                assert.equal(await scene.evaluate(el=>el.getAnimations({subtree:true}).length),0,'no replay on motion change');
            }
            if (key==='carnival') {
                await page.evaluate(()=> {
                    Object.defineProperty(document,'hidden',{value:true,configurable:true});
                    document.dispatchEvent(new Event('visibilitychange'));
                    Reflect.deleteProperty(document,'hidden');
                    document.dispatchEvent(new Event('visibilitychange'));
                });
                assert.equal(await scene.evaluate(el=>el.getAnimations({subtree:true}).length),0,'no replay on return');
            }
            // Keep the production PDF and its time-dependent validation in the fixture's October.
            await page.clock.setFixedTime(new Date('2026-10-31T12:00:00Z'));
            await page.evaluate(()=>window.finishRead());
            await confirm();
            await scene.waitFor({state:'detached'});
            assert.equal(await page.locator('.cz-busy').isVisible(),false);
            assert.equal(await page.evaluate(()=>window.readAttempts),1,'single PDF read');
            assert.equal(await chosen(),previous,'confirmation remains explicit');
            if (key==='new-year' && label!=='zoom') console.log('PASS held PDF released: confirmation visible, window detached, history unchanged');
            await page.keyboard.press('Escape');
            await closed();
            assert.equal(await chosen(),previous,'cancel preserves history');
        }
        await gallery(browser,out,samples);
        await page.setViewportSize({width:390,height:844});
        await openDay('2026-10-31');
        // Warm the parser in the measurement document before taking samples.
        await input.setInputFiles(path.join(out,'first.pdf'));
        await confirm();
        await cancel.click();
        await closed();
        // Compare immediate reads on this runner with and without decorative motion.
        // Warm PDF.js above, then interleave the two modes and measure to dialog, not activation.
        const timing={normal:[],reduced:[]};
        for(const mode of ['normal','reduced','reduced','normal','normal','reduced']){
            await page.emulateMedia({reducedMotion:mode==='reduced'?'reduce':'no-preference'});
            await input.evaluate(el=>el.addEventListener('change',()=>{
                const start=performance.now();
                const observer=new MutationObserver(()=>{
                    if(!document.querySelector('.cc-import-confirm-overlay'))return;
                    window.elapsed=performance.now()-start;
                    observer.disconnect();
                });
                observer.observe(document.body,{childList:true});
            },{once:true,capture:true}));
            await input.setInputFiles(path.join(out,'first.pdf'));
            await confirm();
            timing[mode].push(await page.evaluate(()=>Math.round(window.elapsed)));
            await cancel.click();
            await closed();
        }
        assert.equal(await chosen(),previous);
        // Local failure cannot leave a spinning window or open confirmation.
        await page.route(origin+'/api/parse-pdf*', route=>route.fulfill({status:422,contentType:'application/json',body:'{"ok":false}'}));
        await input.setInputFiles({name:'empty.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(0)});
        await page.waitForFunction(()=>document.querySelector('input[accept="application/pdf,.pdf"]')?.value==='' && !document.querySelector('.cz-busy'));
        assert.equal(await page.locator('.cc-import-confirm-overlay').count(),0);
        assert.equal(await chosen(),previous);
        assert.deepEqual(errors,[]);
        console.log('PASS PDF window: 5 lights, 320-430, text 200%, 160 CSS px, reduced, cancel. Warm change-to-confirm ms',JSON.stringify(timing));
    } finally { await page.close(); }
}

syntheticPDF('first', ['LA1234', 'LA1235']);
syntheticPDF('added', ['LA1234', 'LA1235', 'LA1236']);
syntheticPDF('removed', ['LA1234']);
syntheticPDF('partial', ['LA1234'], true);
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    const b = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox'] });
    const results = [];
    try {
        const c = await b.newContext({ viewport: { width: 1100, height: 900 }, timezoneId: 'UTC', serviceWorkers: 'block' });
        const requests = [];
        let remotePayload = null, activeRequests = 0;
        const parsedRosters = {};
        await c.route('**/*', r => { const u = new URL(r.request().url()); if (u.origin !== origin)
            return r.abort(); if (u.pathname.startsWith('/api/')) {
            requests.push(u.pathname);
            // Only the synthetic B credential can read B's remote publication. Never log headers.
            const authenticatedB = r.request().method() === 'GET' && r.request().headers().authorization === 'Bearer synthetic-not-valid-outside-local-QA-publication-QA-B';
            // Reload uses the real latest-import bootstrap, not a demo roster.
            if (remotePayload && authenticatedB && u.pathname === '/api/rosters' && u.searchParams.get('manager') === '1')
                return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,rosters:[{...remotePayload.roster,sourceFileName:'synthetic-authenticated.pdf',createdAt:'2026-10-01T12:00:00Z'}]})});
            if (remotePayload && authenticatedB && u.pathname === '/api/rosters/synthetic-remote-publication')
                return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(remotePayload)});
            if (u.pathname === '/api/rosters/active' && remotePayload && authenticatedB) {
                activeRequests++;
                return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(remotePayload) });
            }
            return r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false,"items":[],"data":[],"enabled":false}' });
        } return r.continue(); });
        await c.addInitScript(() => { if (!localStorage.getItem('crewcheck_auth_user'))
            localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'publication-QA-A', name: 'TESTE SINTETICO', role: 'user' })); localStorage.setItem('crewcheck_auth_token', 'synthetic-not-valid-outside-local-QA-' + JSON.parse(localStorage.getItem('crewcheck_auth_user')).id); localStorage.setItem('crewcheck:first-access-tour:v1434:disabled', '1'); localStorage.setItem('crewcheck_demo_mode_seen', '1'); sessionStorage.setItem('crewcheck_initial_view', 'import'); });
        const {openingProof} = await import('./lib/opening-proof.mjs');
        await openingProof(b,origin,dist,out);
        await checkImportWindows(c, b);
        const p = await c.newPage();
        p.setDefaultTimeout(15000);
        const errors = [];
        p.on('pageerror', e => errors.push(e.message));
        await p.clock.setFixedTime(new Date('2026-10-31T12:00:00Z'));
        await p.goto(origin + '/app');
        const read = () => p.evaluate(() => { const u = JSON.parse(localStorage.getItem('crewcheck_auth_user')); return JSON.parse(localStorage.getItem('crewcheck:publication-review:v1:' + u.id) || 'null'); });
        const ui = async ({openProgram=true}={}) => {
            await p.locator('.cz-app').waitFor();
            await p.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'roster' })));
            await chooseRosterFormat(p,'aims');
            if(openProgram)await p.getByLabel('Abrir programação publicada',{exact:true}).selectOption('0');
            assert.equal(await p.locator('.cc-publication-history').count(), 0, 'history moved out of roster');
            await openRosterViewOptions(p);
            await p.getByRole('link', { name: 'Alterações', exact: true }).click();
            await p.getByRole('heading', { name: 'Alterações', exact: true }).waitFor().catch(async error=>{console.error((await p.locator('body').innerText()).slice(-2500));throw error;});
            await p.getByRole('combobox', { name: 'Filtro financeiro', exact: true }).selectOption('month');
            assert.equal(await p.getByRole('combobox',{name:'Competência de referência',exact:true}).inputValue(),'2026-10','history must use the PDF competence, never a demo month');
            const history = p.locator('.cc-financial-changes');
            await history.waitFor();
            const disclosure = history.locator('details').filter({has: p.locator('summary', {hasText:'diferenças a conferir'})});
            if (await disclosure.count() && !(await disclosure.evaluate(e => e.open))) await disclosure.locator('summary').click();
            return history.innerText();
        };
        const imported = async (name) => { await p.locator('input[hidden][accept="application/pdf,.pdf"]').setInputFiles(out + '/' + name + '.pdf'); await p.getByRole('button', { name: 'Ativar escala', exact: true }).click().catch(async error => { console.error((await p.locator('body').innerText()).slice(-2000)); throw error; }); await p.waitForFunction(() => !document.querySelector('.cc-import-confirm-overlay')); await p.waitForFunction(() => document.querySelector('input[accept="application/pdf,.pdf"]')?.value === ''); const s = await read(); console.log('Imported',name,'version',s?.version); parsedRosters[name] = await p.evaluate(() => JSON.parse(sessionStorage.getItem('crewcheck_roster')).roster); assert.equal(parsedRosters[name].crewId, '900001', 'real PDF parser must bind the synthetic crew identity'); const text = await ui(); results.push({ name, version: s.version, coverage: s.publication.completeDates, flights: s.publication.items.filter(x => x.kind === 'FLIGHT').map(x => x.code), history: s.history, unconfirmed: s.unconfirmed, unknown: s.unknown, ui: text }); return s; };
        let s = await imported('first');
        assert.equal(s.version, 1);
        assert.equal(s.history.length, 0);
        assert.equal(s.publication.items.filter(x => x.kind === 'FLIGHT').length, 2);
        assert.deepEqual(s.publication.completeDates, []);
        const initial = JSON.stringify(s);
        s = await imported('first');
        assert.equal(JSON.stringify(s), initial);
        s = await imported('added');
        assert.equal(s.version, 2);
        assert.equal(s.history.length, 0);
        assert.equal(s.unknown, true);
        assert.equal(s.publication.items.filter(x => x.kind === 'FLIGHT').length, 3);
        if (phase === 'after') {
            assert.equal(s.unconfirmed.filter(x => x.kind === 'newly-observed' && x.item.code === 'LA1236').length, 1);
            assert.match(results.at(-1).ui, /LA1236/);
            assert.match(results.at(-1).ui, /Inclusão não confirmada/);
        }
        s = await imported('removed');
        assert.equal(s.history.length, 0);
        if (phase === 'after') {
            assert.equal(s.unconfirmed.filter(x => x.kind === 'not-observed' && x.item.kind === 'FLIGHT').length, 2);
            assert.match(results.at(-1).ui, /Ausência não confirmada/);
        }
        s = await imported('partial');
        assert.equal(s.history.length, 0);
        assert.ok(s.baseline.items.some(x => x.date === '2026-10-31'));
        assert.deepEqual(s.publication.completeDates, []);
        if (phase === 'after')
            assert.ok(s.unconfirmed.some(x => x.item.date === '2026-10-31'));
        const stable = JSON.stringify(s);
        await p.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'roster' })));
        await chooseRosterFormat(p,'cards');
        await ui();
        assert.equal(JSON.stringify(await read()), stable);
        await p.reload();
        await ui();
        assert.equal(JSON.stringify(await read()), stable);
        results.push({ name: 'selection-reload', unchanged: true });
        const a = await read();
        await p.evaluate(() => { localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'publication-QA-B', name: 'OUTRA CONTA', role: 'user' })); localStorage.setItem('crewcheck_auth_token', 'synthetic-not-valid-outside-local-QA-publication-QA-B'); window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_auth_user' })); });
        assert.equal(await read(), null);
        await p.waitForFunction(() => !document.querySelector('.cc-financial-changes')?.textContent.includes('LA1236'));
        assert.doesNotMatch(await p.locator('body').innerText(), /LA1236/, 'previous owner publication must not remain visible');
        assert.equal(await p.locator('.cc-financial-changes article').count(), 0, 'another account cannot display prior owner history');
        s = await imported('partial');
        assert.equal(s.version, 1);
        assert.equal(s.history.length, 0);
        const savedA = await p.evaluate(() => JSON.parse(localStorage.getItem('crewcheck:publication-review:v1:publication-QA-A')));
        assert.deepEqual(savedA, a);
        results.push({ name: 'multiple-accounts', isolated: true });
        // Exercise authenticated active-roster refresh with a body produced by the real PDF import.
        remotePayload = { ok: true, roster: { id: 'synthetic-remote-publication', month: 10, year: 2026, isActive: true }, data: { roster: structuredClone(parsedRosters.first), compliance: null, gym: [] } };
        // A's credentials must not receive B's list, body or active payload, even after B enables it.
        const denied = await p.evaluate(async () => {
            const answers = [];
            for (const url of ['/api/rosters?limit=72&manager=1', '/api/rosters/synthetic-remote-publication', '/api/rosters/active']) {
                const response = await fetch(url, {headers:{authorization:'Bearer synthetic-not-valid-outside-local-QA-publication-QA-A'}});
                const body = await response.text();
                answers.push({status:response.status, leaked:body.includes('synthetic-remote-publication') || body.includes('LA1234')});
            }
            return answers;
        });
        assert.deepEqual(denied, Array.from({length:3}, () => ({status:503,leaked:false})), 'A must not read B remote fixtures');
        console.log('Starting authenticated refresh',s.version);
        const previousVersion = s.version;
        await p.evaluate(() => window.dispatchEvent(new Event('focus')));
        await p.waitForFunction(v => JSON.parse(localStorage.getItem('crewcheck:publication-review:v1:publication-QA-B'))?.version > v, previousVersion);
        s = await read();
        assert.equal(s.history.length, 0);
        assert.deepEqual(s.publication.completeDates, []);
        assert.ok(activeRequests > 0);
        if (phase === 'after')
            assert.ok(s.unconfirmed.length > 0);
        results.push({ name: 'authenticated-refresh-full-without-attestation', version: s.version, unknown: s.unknown });
        remotePayload.data.roster.days.find(d => d.legs.length).legs[0].departureTime = '08:10';
        console.log('Starting changed authenticated refresh',s.version);
        const beforeChanged = s.version;
        for (let attempt=0; attempt<30 && (await read()).version===beforeChanged; attempt++) {
            await p.evaluate(() => window.dispatchEvent(new Event('focus')));
            await p.waitForTimeout(100);
        }
        assert.ok((await read()).version > beforeChanged, 'Changed authenticated response must reach producer');
        s = await read();
        assert.ok(s.history.some(x => x.kind === 'changed' && x.after.code === 'LA1234'));
        assert.ok(!s.history.some(x => x.kind === 'removed' || x.kind === 'added'));
        // Inspecting the occurrence would legitimately create a seen receipt.
        const changedText = await ui({openProgram:false});
        assert.match(changedText, /Não vista/);
        results.push({ name: 'new-version-known-flight-change', history: s.history, unknown: s.unknown, ui: changedText });
        // After the link's reload, inspect the actual roster DOM, not session cache or history.
        await p.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', {detail:'roster'})));
        await chooseRosterFormat(p,'aims');
        const refreshedFlight = p.locator('.cc-aims-document .cc-doc-overview').getByRole('button', {name:/LA1234, dia 2026-10-10/});
        await refreshedFlight.waitFor();
        assert.equal(await refreshedFlight.count(), 1, 'the selected roster renders the unique imported flight/date');
        const renderedFlight = await refreshedFlight.innerText();
        assert.match(renderedFlight, /08:10[\s\S]*09:00/, 'the selected roster renders the authenticated changed departure');
        results.push({name:'rendered-refreshed-roster',flight:'LA1234',date:'2026-10-10',ui:renderedFlight,wrongOwnerDenied:denied});
        await p.evaluate(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', {detail:'perdiem'})));
        await p.getByRole('heading', {name:'Alterações',exact:true}).waitFor();
        const change = s.history.find(x => x.kind === 'changed' && x.after.code === 'LA1234');
        assert.equal(change.seen, false, 'opening Alterações alone does not mark a change seen');
        assert.equal((await read()).history.find(x=>x.id===change.id).seen,false,'current persisted receipt remains unread before explicit detail');
        const article = p.locator('.cc-financial-changes article').filter({has: p.getByRole('button', {name:/LA1234/})});
        await article.getByRole('button').click();
        const pair = article.locator('.cc-financial-change-pair');
        await pair.waitFor();assert.match(await pair.innerText(), /Antes[\s\S]*08:00[\s\S]*Depois[\s\S]*08:10/);
        await article.locator('.cc-publication-change').scrollIntoViewIfNeeded();
        await p.waitForFunction(id => JSON.parse(localStorage.getItem('crewcheck:publication-review:v1:publication-QA-B')).history.find(x => x.id === id)?.seen === true, change.id);
        assert.equal((await read()).history.find(x => x.id === change.id).seen, true);
        assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('crewcheck:publication-review:v1:publication-QA-A'))), a, 'B detail receipt must not mutate A history');
        results.push({name:'financial-detail-before-after-seen',before:change.before.departure,after:change.after.departure,seen:true,otherOwnerUnchanged:true});
        const unchangedVersion = s.version;
        const priorRequests = activeRequests;
        await p.evaluate(() => window.dispatchEvent(new Event('focus')));
        await p.waitForFunction(() => true);
        for (let i = 0; i < 40 && activeRequests === priorRequests; i++)
            await p.waitForTimeout(50);
        assert.ok(activeRequests > priorRequests);
        await p.waitForTimeout(100);
        assert.equal((await read()).version, unchangedVersion);
        results.push({ name: 'identical-authenticated-refresh', unchanged: true });
        assert.ok(!requests.includes('/api/parse-pdf'), 'PDF must be parsed locally, not fallback');
        assert.deepEqual(errors, []);
        await p.screenshot({ path: out + '/' + phase + '-final.png' });
        fs.writeFileSync(out + '/' + phase + '-import-flow.json', JSON.stringify({ phase, results, realAPIRequests: 0, interceptedAPIRequests: requests, errors }, null, 2));
        console.log('PASS real PDF import → confirmation → canonical events → runtime → storage → roster link → Financial Alterações/history; ' + phase);
    }
    finally {
        await b.close();
        await new Promise(resolve => server.close(resolve));
    }
})().catch(e => { console.error(e); process.exit(1); });
