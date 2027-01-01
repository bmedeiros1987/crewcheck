// Alerts show proven days compactly ("do dia 30/11 ao dia 01/12") in the selected language, and the
// static translator never leaves a label in the previous language. Synthetic data only, offline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { testRosterCatalogs } from './regression-i18n-catalogs.mjs';

await testRosterCatalogs();
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.CREWCHECK_QA_JSDOM_PACKAGE ? path.dirname(process.env.CREWCHECK_QA_JSDOM_PACKAGE) : 'jsdom');

// 1. Pure grouping and formatting.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-language-'));
await build({ entryPoints: ['client/src/lib/alertDateRanges.ts'], bundle: true, format: 'esm', platform: 'node', outfile: path.join(dir, 'ranges.mjs'), logLevel: 'silent' });
const R = await import(path.join(dir, 'ranges.mjs'));
const fmt = (dates, language = 'pt') => R.formatCivilDateRanges(R.groupCivilDates(dates), language);
for (const bad of ['', null, undefined, 'invalid', '31/02/2032', '00/01/2032', '2032-13-01', '1/2/2032', '30/11/32']) assert.equal(R.parseCivilDate(bad), null, String(bad));
assert.equal(R.parseCivilDate('2032-12-01').iso, '2032-12-01');
assert.equal(fmt(['03/11/2032', '04/11/2032', '05/11/2032']), 'do dia 03/11 ao dia 05/11', 'contiguous');
assert.equal(fmt(['05/11/2032']), 'dia 05/11', 'single day');
assert.equal(fmt(['05/11/2032', '03/11/2032', '05/11/2032', 'invalid']), 'dia 03/11; dia 05/11', 'gap never filled, duplicates and invalid dropped');
assert.equal(fmt(['30/11/2032', '01/12/2032', '04/12/2032']), 'do dia 30/11 ao dia 01/12; dia 04/12', 'month boundary is contiguous; disjoint group separate');
assert.equal(fmt(['31/12/2032', '01/01/2033']), 'do dia 31/12/2032 ao dia 01/01/2033', 'year boundary shows the year');
assert.equal(fmt(['30/12/2032', '02/01/2033']), 'dia 30/12/2032; dia 02/01/2033', 'year shown on every group when the set spans years');
assert.equal(fmt(['28/02/2032', '01/03/2032']), 'dia 28/02; dia 01/03', 'leap year: 29/02 missing splits');
assert.equal(fmt(['28/02/2033', '01/03/2033']), 'do dia 28/02 ao dia 01/03', 'non-leap year: contiguous');
assert.equal(fmt([]), '');
assert.equal(fmt(['30/11/2032', '01/12/2032'], 'en'), 'Nov 30 to Dec 1');
assert.equal(fmt(['30/11/2032', '01/12/2032'], 'es'), 'del 30 nov al 1 dic');
assert.equal(fmt(['30/11/2032', '01/12/2032'], 'fr'), 'du 30 nov. au 1 déc.');
assert.equal(fmt(['30/11/2032', '01/12/2032'], 'it'), 'dal 30 nov al 1 dic');
assert.equal(fmt(['30/11/2032', '01/12/2032'], 'de'), '30. Nov. bis 1. Dez.');
// Civil days, not instants: the process time zone never shifts a date.
for (const zone of ['UTC', 'America/Sao_Paulo', 'Pacific/Auckland', 'Pacific/Honolulu']) {
  const out = (await import('node:child_process')).execFileSync(process.execPath, ['--input-type=module', '-e', `import * as R from ${JSON.stringify(path.join(dir, 'ranges.mjs'))};console.log(R.formatCivilDateRanges(R.groupCivilDates(['31/12/2032','01/01/2033']),'en'))`], { env: { ...process.env, TZ: zone }, encoding: 'utf8' }).trim();
  assert.equal(out, 'Dec 31, 2032 to Jan 1, 2033', `TZ ${zone}`);
}

// 2. Real AlertCenter and translator in a DOM.
await build({ entryPoints: ['scripts/fixtures/alerts-language-app.tsx'], bundle: true, jsx: 'automatic', format: 'iife', outfile: path.join(dir, 'app.js'), logLevel: 'silent', loader: { '.css': 'empty' } });
const errors = [], vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(e.message));
function open(storage = {}, device = 'pt-BR') {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://synthetic.invalid/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  Object.defineProperty(w.navigator, 'language', { value: device, configurable: true });
  Object.defineProperty(w.navigator, 'languages', { value: [device], configurable: true });
  for (const [key, value] of Object.entries(storage)) w.localStorage.setItem(key, value);
  w.HTMLElement.prototype.scrollIntoView = () => {}; w.fetch = () => { throw Error('No network in this test'); };
  w.eval(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'));
  return w;
}
const settle = () => new Promise(resolve => setTimeout(resolve, 80));
const text = el => el?.textContent.replace(/\s+/g, ' ').trim();
const nav = w => [...w.document.querySelectorAll('nav span')].map(text);
const dates = w => [...w.document.querySelectorAll('.cc-alert-dates')].map(el => [el.dataset.alertDates, text(el)]);
// Visible text outside elements explicitly marked as the Portuguese original analysis.
const ownText = w => { const out = []; const walk = node => { if (node.nodeType === 3) { const v = node.nodeValue.trim(); if (v) out.push(v); return; } if (node.nodeType !== 1 || node.getAttribute('lang') === 'pt-BR' || ['SCRIPT', 'STYLE'].includes(node.tagName)) return; node.childNodes.forEach(walk); }; walk(w.document.body); return out.join(' | '); };

// Portuguese (device pt-BR, nothing saved).
let w = open(); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Escala', 'Saída', 'Alertas', 'Menu']);
// Pending analysis is listed first (its own section), then the alert cards.
assert.deepEqual(dates(w), [
  ['possible', 'Datas possíveis (dados pendentes): dia 02/12; dia 31/12'],
  ['review', 'Dias a revisar: do dia 30/11 ao dia 01/12; dia 04/12'],
  ['date', 'Data: 05/12/2032'],
  ['unproven', 'Datas não comprovadas na escala.'],
]);
// The count in the description (3) never produces dates: only the evidence (30/11, 01/12, 04/12) does.
assert.doesNotMatch(dates(w)[1][1], /02\/12|03\/12/);
// The undated insufficient-history notice gets no date line and is never presented as a confirmed day.
const historyNotice = [...w.document.querySelectorAll('details')].find(d => text(d.querySelector('summary')) === 'Histórico insuficiente para concluir a janela de 28 dias');
assert(historyNotice && !historyNotice.querySelector('.cc-alert-dates'));
assert.equal(w.document.querySelectorAll('[data-alert-dates="review"]').length, 1, 'only the confirmed sequence is "to review"');
assert.equal(w.document.querySelector('[data-alert-dates="review"] time').getAttribute('datetime'), '2032-11-30');
const evidence = w.document.querySelector('.cc-alert-card section[aria-label]');
assert.equal(text(evidence.querySelector('h3')), 'Datas e evidências da contagem');
assert.deepEqual([...evidence.querySelectorAll('button')].map(text), ['Abrir 30/11/2032 na escala', 'Abrir 01/12/2032 na escala', 'Abrir 01/12/2032 na escala', 'Abrir 04/12/2032 na escala']);
assert.doesNotMatch(ownText(w), /\b(Days to review|Review|Details|Alerts|Roster|Depart|Open)\b/, 'no English in the Portuguese screen');
assert.equal(w.__alertsBefore, JSON.stringify([w.__alerts, w.__pending]), 'alerts are not mutated');

// English selected: the whole screen in English; the original analysis stays marked pt-BR.
w.__setLanguage('en'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Roster', 'Depart', 'Alerts', 'Menu']);
assert.deepEqual(dates(w).map(([, value]) => value), ['Possible dates (pending data): Dec 2; Dec 31', 'Days to review: Nov 30 to Dec 1; Dec 4', 'Date: Dec 5, 2032', 'Dates not proven in the roster.']);
assert.equal(text(w.document.querySelector('h1')), 'Alerts');
assert.doesNotMatch(ownText(w), /\b(Dias|Revisar|Detalhes|Alertas|Escala|Saída|Abrir|Datas|Madrugada)\b/, 'no Portuguese outside the marked original analysis');
assert([...w.document.querySelectorAll('[lang="pt-BR"]')].length > 0, 'original analysis kept and marked');
// Back to Portuguese in the same session: nothing stays in English (the reported mixed screen).
w.__setLanguage('pt'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Escala', 'Saída', 'Alertas', 'Menu']);
assert.equal(text(w.document.querySelector('h1')), 'Alertas');
assert.doesNotMatch(ownText(w), /\b(Days to review|Review|Details|Alerts|Roster|Depart)\b/);
// Account settings store pt-BR/en-US and announce crewcheck:locale-change: both directions apply.
w.__setLocaleSetting('en-US'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Roster', 'Depart', 'Alerts', 'Menu']);
w.__setLocaleSetting('pt-BR'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Escala', 'Saída', 'Alertas', 'Menu']);
// A label changed by the app after translation becomes the new source, never the stale one.
w.__setLanguage('en'); await settle();
const span = w.document.querySelectorAll('nav span')[1]; span.firstChild.nodeValue = 'Alertas'; await settle();
assert.equal(text(span), 'Alerts');
w.__setLanguage('pt'); await settle();
assert.equal(text(span), 'Alertas', 'restores the latest source, not an older one');
assert.equal(w.localStorage.getItem('crewcheck_language'), 'pt', 'selection saved');

// Check fixed controls and lookalike data together, both before and after
// canonical preparation. No user data, network calls or live actions.
const region = w.document.createElement('section');
region.innerHTML = `
  <main class="cz-app" data-view="features">
    <section class="cz-feature-grid"></section>
    <section class="cz-toolbox"><div class="cz-tool-actions">
      <button data-copy>E-mail</button><button data-keep>Escala</button>
      <button data-keep translate="no">E-mail</button><button data-keep data-i18n-skip>E-mail</button>
      <button data-keep data-user-content>E-mail</button><button data-keep lang="fr">E-mail</button>
      <button data-keep><span>E-mail</span></button>
    </div></section>
    <section class="cz-toolbox"><div class="cz-tool-actions"><button data-keep>E-mail</button></div></section>
    <section class="cz-mini-status"><p data-keep>E-mail</p></section>
  </main>
  <section class="cc-sharing-center">
    <div class="cp-form"><label><span data-copy>E-mail</span><input value="E-mail"></label></div>
    <div class="cp-permissions"><label><span><strong data-copy>Escala</strong></span></label></div>
    <div class="cp-list"><strong data-keep>Escala</strong></div>
  </section>
  <div class="cc-month-actions"><button><span data-copy>E-mail</span></button></div>
  <section class="cc-recap"><div class="cc-recap-send"><button data-copy>E-mail</button></div></section>
  <span class="cc-next-gate-gate"><small data-copy>Portão</small><b data-keep>Portão</b></span>
  <section class="cc-operational-briefing"><div><ul><li data-copy>Saída<br>Saída </li></ul></div></section>
  <div class="cc-routine-activities"><button><span data-copy>Academia</span></button></div>
  <section class="cc-ops-dashboard"><div class="cc-ops-grid"><button><span data-copy>Minha escala</span></button></div></section>
  <section class="cc-life-metrics"><article><small data-copy>Estudo</small><strong data-keep>Estudo</strong></article></section>
  <section class="cz-report-grid"><article><h2 data-copy>Conformidade</h2><p data-keep>Conformidade</p></article></section>`;
w.document.body.append(region);
const labelsIn = attribute => [...region.querySelectorAll(attribute)].map(text);
const untouched = labelsIn('[data-keep]');
const originals = labelsIn('[data-copy]');
for (const [language, labels] of [
  ['en', ['Email','Email','Roster','Email','Email','Gate','SaídaDepart','Gym','My roster','Study','Compliance']],
  ['es', ['Email','Email','Escala','Email','Email','Puerta','SaídaSalida','Gimnasio','Mi escala','Estudo','Conformidad']],
  ['pt', originals],
]) {
  w.__setLanguage(language); await settle();
  assert.deepEqual(labelsIn('[data-copy]'), labels, language + ' scoped control labels');
  assert.deepEqual(labelsIn('[data-keep]'), untouched, language + ' protected data and other controls');
  assert.equal(region.querySelector('input').value, 'E-mail');
}
// A translated label can stop being copy without a language switch. Revert
// only our own applied value, release its record, and never overwrite a new
// application value. These cases use the same Text object throughout.
const changing = region.querySelector('[data-copy]');
const originalNode = changing.firstChild;
const parent = region.querySelector('main');
const toolbox = changing.closest('section.cz-toolbox');
const protectedRegion = w.document.createElement('div');
protectedRegion.setAttribute('data-user-content', '');
region.append(protectedRegion);
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Email');
changing.setAttribute('translate', 'NO'); await settle();
assert.equal(originalNode.data, 'E-mail', 'new protection restores source without language change');
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'E-mail', 'protected label remains original in PT');
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'E-mail', 'protected label is not translated again');
changing.removeAttribute('translate'); await settle();
assert.equal(originalNode.data, 'Email', 'removing protection restores eligibility');
protectedRegion.append(originalNode); await settle();
assert.equal(originalNode.data, 'E-mail', 'moving translated Text into protected content restores only its source');
assert.equal(protectedRegion.firstChild, originalNode, 'same node, not recreated');
changing.append(originalNode); await settle();
assert.equal(originalNode.data, 'Email');
parent.dataset.view = 'settings'; await settle();
assert.equal(originalNode.data, 'E-mail', 'view change restores a label that no longer matches');
parent.dataset.view = 'features'; await settle();
assert.equal(originalNode.data, 'Email', 'view change alone restores eligibility');
toolbox.classList.remove('cz-toolbox'); await settle();
assert.equal(originalNode.data, 'E-mail', 'class change restores ineligible source');
toolbox.classList.add('cz-toolbox'); await settle();
assert.equal(originalNode.data, 'Email');
originalNode.remove(); await settle();
assert.equal(originalNode.data, 'E-mail', 'detached translated node is restored and forgotten');
changing.append(originalNode); await settle();
assert.equal(originalNode.data, 'Email', 'reinserted node has a fresh eligible source');
originalNode.data = 'Dado livre novo';
changing.setAttribute('data-user-content', ''); await settle();
assert.equal(originalNode.data, 'Dado livre novo', 'application edit wins over former translation record');
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'Dado livre novo', 'language switch cannot overwrite protected app edit');
changing.removeAttribute('data-user-content'); await settle();
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Dado livre novo', 'unrecognized app edit is never translated');
originalNode.data = 'E-mail'; await settle();
assert.equal(originalNode.data, 'Email', 'a fresh literal can be translated again');
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'E-mail');

// Even reassigning the exact currently translated value is an app edit.
// When protection/movement and the write are batched, no stale source can
// be restored, irrespective of the ordering or a language change.
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Email');
let writes = 0;
const writeCount = new w.MutationObserver(records => { writes += records.length; });
writeCount.observe(originalNode, { characterData: true });
originalNode.data = 'Email';
changing.setAttribute('translate', 'no');
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'Email', 'external same-value write before protection is authoritative');
assert.equal(writes, 1, 'only the explicit app write occurred');
changing.removeAttribute('translate');
originalNode.data = 'E-mail'; await settle();
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Email');
changing.setAttribute('data-user-content', '');
originalNode.data = 'Email';
w.__setLanguage('es'); await settle();
assert.equal(originalNode.data, 'Email', 'external same-value write after protection is authoritative');
changing.removeAttribute('data-user-content');
originalNode.data = 'E-mail'; await settle();
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Email');
protectedRegion.append(originalNode);
originalNode.data = 'Email';
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'Email', 'external same-value write after a move is authoritative');
changing.append(originalNode);
originalNode.data = 'E-mail'; await settle();
// A normal translator-owned write still restores its source on losing
// eligibility; it must not be confused with an external write.
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Email');
changing.setAttribute('translate', 'no'); await settle();
assert.equal(originalNode.data, 'E-mail', 'translator-owned value still restores');
const settledWrites = writes;
await settle(); await settle();
assert.equal(writes, settledWrites, 'own mutations do not cause repeated writes');
writeCount.disconnect();
changing.removeAttribute('translate');
w.__setLanguage('pt'); await settle();

// The document observer observes detached descendants only until delivery
// of their removal. Reuse after that microtask is a genuine app value, even
// if it equals our former translation. No stale ownership may cross it.
w.__setLanguage('en'); await settle();
assert.equal(originalNode.data, 'Email');
originalNode.remove();
await Promise.resolve(); await Promise.resolve();
originalNode.data = 'Email';
protectedRegion.append(originalNode);
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'Email', 'same-value write after delivered removal is authoritative');
changing.append(originalNode);
originalNode.data = 'E-mail'; await settle();
w.__setLanguage('en'); await settle();
originalNode.remove();
await Promise.resolve(); await Promise.resolve();
assert.equal(originalNode.data, 'E-mail', 'unmodified detached Text is released at removal delivery');
changing.append(originalNode);
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'E-mail', 'untouched reinsert cannot retain an old language');
w.__setLanguage('en'); await settle();
const controls = changing.parentElement;
changing.remove();
await Promise.resolve(); await Promise.resolve();
originalNode.data = 'Email';
protectedRegion.append(changing);
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'Email', 'same-value write after ancestor removal is authoritative');
controls.prepend(changing);
originalNode.data = 'E-mail'; await settle();
w.__setLanguage('en'); await settle();
changing.remove();
await Promise.resolve(); await Promise.resolve();
assert.equal(originalNode.data, 'E-mail', 'unmodified detached ancestor has source restored at delivery');
controls.prepend(changing);
w.__setLanguage('pt'); await settle();
assert.equal(originalNode.data, 'E-mail');

const briefing = region.querySelector('.cc-operational-briefing li');
const afterBreak = briefing.lastChild;
const br = briefing.querySelector('br');
w.__setLanguage('en'); await settle();
assert.equal(afterBreak.data, 'Depart ');
br.remove(); await settle();
assert.equal(afterBreak.data, 'Saída ', 'briefing text loses eligibility if no longer after a break');
assert.equal(briefing.firstChild.data, 'Saída', 'operational text is unchanged');
briefing.insertBefore(br, afterBreak); await settle();
assert.equal(afterBreak.data, 'Depart ');
w.__setLanguage('pt'); await settle();
assert.equal(afterBreak.data, 'Saída ');
region.remove();
console.log('PASS fixed controls PT -> EN -> ES -> PT, eligibility/protection, moved/detached text, app edits and exact source restoration');

// Saved choice wins over the device; device language is the fallback; unsupported falls back to pt.
w = open({ crewcheck_language: 'es' }, 'en-US'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Escala', 'Salida', 'Alertas', 'Menu']);
assert.match(dates(w)[1][1], /^Días a revisar: del 30 nov al 1 dic; día 4 dic$/);
w = open({}, 'en-US'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Roster', 'Depart', 'Alerts', 'Menu'], 'device language without a saved choice');
w = open({ crewcheck_language: 'xx' }, 'ja-JP'); await settle();
assert.deepEqual(nav(w), ['FlightDeck', 'Escala', 'Saída', 'Alertas', 'Menu'], 'unsupported saved and device language fall back to Portuguese');
for (const [language, label] of [['fr', 'Jours à examiner'], ['it', 'Giorni da verificare'], ['de', 'Zu prüfende Tage']]) {
  w = open({ crewcheck_language: language }); await settle();
  assert(dates(w)[1][1].startsWith(label + ':'), language);
}
assert.deepEqual(errors, []);
console.log('PASS alerts language and dates: contiguous/disjoint/duplicate/invalid/month/year/leap grouping without filling gaps, civil dates independent of TZ, review vs possible vs unproven vs undated kept apart, count never becomes dates, 6 languages, saved choice > device > pt, language switch both ways (menu and account settings) with no label left in the previous language, alerts unmutated');
