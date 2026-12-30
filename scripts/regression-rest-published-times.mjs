import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
const {chromium}=createRequire(process.env.MENU_PLAYWRIGHT_PACKAGE || import.meta.url)('playwright');
// Physical PDF bytes, synthetic identity/flight numbers/year only. PDF.js and
// parsePDF are the production modules; no source flags are injected by tests.
function pdfBytes(lines,grid=false){
 const escape=s=>s.replaceAll('\\','\\\\').replaceAll('(','\\(').replaceAll(')','\\)');
 const linear=['BT /F1 10 Tf 35 800 Td',...lines.flatMap((line,index)=>[...(index?['0 -20 Td']:[]),'('+escape(line)+') Tj']),'ET'].join('\n');
 const content=grid ? ['BT /F1 8 Tf 35 800 Td ('+escape(lines[0])+') Tj ET','BT /F1 8 Tf 35 780 Td ('+escape(lines[1])+') Tj ET',...lines.slice(2,-1).flatMap((line,col)=>line.split(/\s+/).map((token,row)=>`BT /F1 8 Tf ${35+col*60} ${740-row*15} Td (${escape(token)}) Tj ET`)), 'BT /F1 8 Tf 35 300 Td ('+escape(lines.at(-1))+') Tj ET'].join('\n') : linear;
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+Buffer.byteLength(content)+' >>\nstream\n'+content+'\nendstream'];
 let body='%PDF-1.4\n';const offsets=[0];objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(body));body+=(i+1)+' 0 obj\n'+object+'\nendobj\n';});const xref=Buffer.byteLength(body);body+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return Buffer.from(body);
}
// Clocks printed next to a vacation or day off survive the real PDF parser and reach the roster card.
// They stay out of the duty fields, and a missing clock stays missing.
function lines(vacation, dayOff) {
  return ['Escala de Tripulante Convertida para padrao AIMS', 'Tripulante: SYNTHETIC TEST - BP: 99999999 - Base: BSB - 01/08/2026 31/08/2026',
    ...Array.from({ length: 10 }, (_, i) => `${String(i + 1).padStart(2, '0')}Aug Mon LA ${9001 + i} 06:05 07:00 BSB GRU 08:00 08:30`),
    `12Aug Wed VC ${vacation} BSB`, `13Aug Thu DO ${dayOff} BSB`, '14Aug Fri DR BSB', '15Aug Sat HSB 08:00 20:00 BSB', 'Timezone -3: Brasilia'];
}
const server=await createServer({configFile:false,cacheDir:process.env.CREWCHECK_EXPERIMENT_VITE_CACHE,root:path.resolve('client'),resolve:{alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared')}},optimizeDeps:{entries:[]},plugins:[{name:'synthetic-duty-probe',configureServer(server){server.middlewares.use((req,res,next)=>{if(req.url==='/__duty_probe'){res.setHeader('content-type','text/html');res.end('<html><body>Synthetic duty source probe</body></html>');}else next();});}}],server:{host:'127.0.0.1',port:0,fs:{allow:[process.cwd(),fs.realpathSync('node_modules')]}}});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});

try {
  for (const timezoneId of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) for (const grid of [false, true]) {
    const context = await browser.newContext({ timezoneId, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin + '/__duty_probe');
    const read = (vacation, dayOff) => page.evaluate(async base64 => {
      const { parsePDF } = await import('/src/lib/pdfParser.ts');
      const { buildCanonicalRosterEvents } = await import('/src/lib/canonicalRoster.ts');
      const { rosterCardPresentation } = await import('/src/lib/rosterPresentation.ts');
      const roster = await parsePDF(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'synthetic.pdf', { type: 'application/pdf' }));
      const events = buildCanonicalRosterEvents(roster);
      return Object.fromEntries(roster.days.filter(day => Number(day.date.slice(0, 2)) >= 12).map(day => {
        const canonical = events.find(event => event.publishedDay?.date === day.date);
        const card = canonical ? rosterCardPresentation({ id: canonical.id, kind: canonical.kind, title: day.pairingCode, day, canonical }) : null;
        return [day.date.slice(0, 2), { code: day.pairingCode, report: day.dutyReport, debrief: day.dutyDebrief, hours: day.dutyHours, mode: card?.mode, shown: card && [card.start, card.end] }];
      }));
    }, pdfBytes(lines(vacation, dayOff), grid).toString('base64'));
    const label = `${timezoneId} ${grid ? 'grid' : 'human'}`;

    const printed = await read('00:00 23:59', '01:46 23:59');
    assert.deepEqual(printed['12'], { code: 'VC', report: null, debrief: null, hours: 0, mode: 'rest', shown: ['00:00', '23:59'] }, label);
    assert.deepEqual(printed['13'].shown, ['01:46', '23:59'], label);
    assert.deepEqual([printed['13'].report, printed['13'].debrief, printed['13'].hours], [null, null, 0], 'a day off is never a duty');
    assert.deepEqual(printed['14'].shown, ['—', '—'], 'nothing is filled in without a printed clock');
    assert.deepEqual([printed['15'].report, printed['15'].debrief], ['08:00', '20:00'], 'the standby is untouched');

    const missing = await read('', '08:30');
    assert.deepEqual(missing['12'].shown, ['—', '—'], label);
    assert.deepEqual(missing['13'].shown, ['08:30', '—'], 'only the printed end of the interval is shown');
    // Roster Report: the clocks outlive the source text, which the account copy does not keep.
    const report = await page.evaluate(async base64 => {
      const { parsePDF } = await import('/src/lib/pdfParser.ts');
      const { buildCanonicalRosterEvents } = await import('/src/lib/canonicalRoster.ts');
      const { rosterCardPresentation } = await import('/src/lib/rosterPresentation.ts');
      const parsed = await parsePDF(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'synthetic.pdf', { type: 'application/pdf' }));
      const roster = JSON.parse(JSON.stringify({ ...parsed, rawText: '', days: parsed.days.map(day => ({ ...day, rawText: '' })) }));
      return Object.fromEntries(buildCanonicalRosterEvents(roster).filter(event => /^(DO|VC|DR)$/.test(event.publishedDay?.pairingCode)).map(event => {
        const card = rosterCardPresentation({ id: event.id, kind: event.kind, title: event.code, day: event.publishedDay, canonical: event });
        return [event.publishedDay.date.slice(0, 2), [card.start, card.end, card.endDate, event.publishedDay.dutyReport]];
      }));
    }, pdfBytes(['Roster Report', '01-Aug-2026 to 31-Aug-2026', 'SYNTHETIC TEST | 99999999 | BSB | CCM', '10-Aug-2026 DO 22:00 BSB 22:00 BSB 21:59(+1) 21:59(+1) 0:00',
      '12-Aug-2026 VC 00:00 BSB 00:00 BSB 23:59 23:59 0:00', '14-Aug-2026 DR', '15-Aug-2026 HSB 08:00 BSB 08:00 BSB 20:00 20:00 12:00']).toString('base64'));
    assert.deepEqual(report, { 10: ['22:00', '21:59', 'dia seguinte', null], 12: ['00:00', '23:59', '', null], 14: ['—', '—', '', null] }, `${label} saved Roster Report`);
    await context.close();
  }
  console.log('PASS: printed vacation and day-off times reach the card without becoming duty (2 layouts, 3 time zones)');
} finally { await browser.close(); await server.close(); }
