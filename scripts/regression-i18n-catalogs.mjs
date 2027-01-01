// Called in both raw and prepared builds, and from the compiled-app browser suite.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

export async function testRosterCatalogs() {
  const { outputFiles } = await build({
    entryPoints: ['client/src/lib/rosterMessages.ts'], platform: 'node', bundle: true, write: false, format: 'esm',
  });
  const { rosterCatalogs, validateRosterCatalogs, rosterMessages } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  );
  const languages = ['pt', 'en', 'es', 'fr', 'it', 'de'];
  assert.deepEqual(Object.keys(rosterCatalogs).sort(), [...languages].sort());
  assert.deepEqual(validateRosterCatalogs(), []);
  for (const language of languages) {
    const t = rosterMessages(language);
    const file = 'Escala <tag> $& {origin}.txt';
    assert(t('roster.invalidPdf', { file }).includes(file), language + ' literal replacement');
    assert.throws(() => t('roster.invalidPdf', { filename: file }), /missing message parameter/i);
    assert.equal(Object.keys(rosterCatalogs[language]).length, 9);
    for (const mutate of [
      c => { delete c['roster.search']; },
      c => { c['roster.searchLabel'] = ' '; },
      c => { c.extra = 'extra'; },
      c => { c['roster.invalidPdf'] = 'test {filename}'; },
      c => { c['roster.invalidPdf'] = 'test {file} {file}'; },
      c => { c['roster.changeDetail'] = '{origin} {flight} {destination} {}'; },
      c => { c['roster.changeDetail'] = '{flight} {destination}'; },
    ]) {
      const bad = structuredClone(rosterCatalogs);
      mutate(bad[language]);
      assert.equal(validateRosterCatalogs(bad).length, 1, language + ' invalid catalog must fail');
    }
  }
  console.log('PASS 6 explicit catalogs, 54 entries, 42 rejected mutations, literal data and missing arguments');
}

const expected = {
  pt: ['Buscar voo', 'Buscar voo na escala', 'Número do voo ou aeroporto', 'não é um PDF válido', 'Escala atualizada', 'O voo LA1234 de BSB para JPA mudou.', 'Ver mudanças', 'Escala'],
  fr: ['Rechercher un vol', 'Rechercher un vol dans le planning', 'Numéro de vol ou aéroport', 'n’est pas un PDF valide', 'Planning mis à jour', 'Le vol LA1234 de BSB à JPA a été modifié.', 'Voir les modifications', 'Planning'],
  de: ['Flug suchen', 'Flug suchen im Dienstplan', 'Flugnummer oder Flughafen', 'keine gültige PDF-Datei', 'Dienstplan aktualisiert', 'Der Flug LA1234 von BSB nach JPA wurde geändert.', 'Änderungen anzeigen', 'Dienstplan'],
  en: ['Find flight', 'Find flight in roster', 'Flight number or airport', 'is not a valid PDF', 'Roster updated', 'Flight LA1234 from BSB to JPA has changed.', 'View changes', 'Roster'],
  es: ['Buscar vuelo', 'Buscar vuelo en la programación', 'Número de vuelo o aeropuerto', 'no es un PDF válido', 'Programación actualizada', 'El vuelo LA1234 de BSB a JPA ha cambiado.', 'Ver cambios', 'Escala'],
  it: ['Cerca volo', 'Cerca volo nella turnazione', 'Numero del volo o aeroporto', 'non è un PDF valido', 'Turnazione aggiornata', 'Il volo LA1234 da BSB a JPA è cambiato.', 'Vedi modifiche', 'Turnazione'],
};

export async function testRosterLanguage(browser) {
  const { outputFiles } = await build({
    entryPoints: ['scripts/fixtures/roster-language.tsx'], bundle: true, jsx: 'automatic',
    format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"production"' },
  });
  const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'Pacific/Auckland', serviceWorkers: 'block' });
  const errors = [], requests = [];
  try {
    await context.route('**/*', route => {
      if (route.request().url() === 'https://fixture.invalid/') {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset=utf-8><div id="root"></div>' });
      }
      requests.push(route.request().resourceType());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://fixture.invalid/');
    await page.evaluate(() => {
      localStorage.setItem('crewcheck_timezone', 'America/Sao_Paulo');
      window.sent = 0;
      window.Notification = class {
        static permission = 'denied';
        static requestPermission() { window.sent++; throw Error('No permission requests'); }
        constructor() { window.sent++; throw Error('No notifications'); }
      };
      navigator.sendBeacon = () => { window.sent++; return false; };
    });
    await page.addScriptTag({ content: outputFiles[0].text });
    const selector = page.locator('#language');
    const input = page.locator('#flight');
    const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await input.fill('Saída');
    const invalid = async name => {
      await page.locator('#pdf').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from('invalid') });
      await page.getByRole('alert').filter({ hasText: name }).waitFor();
    };
    const filename = 'Escala <b> $& {flight}.pdf';
    await invalid(filename);
    await page.getByRole('alert').waitFor();
    const original = JSON.parse(await page.locator('#notice').textContent()).payload;
    assert.equal(original.systemNotification, 'never');
    assert.equal(original.id, 'roster-import-change:2032:12:1');
    assert.equal(original.dedupeKey, original.id);
    const sequence = ['pt', 'fr', 'de', 'pt', 'en', 'es', 'it', 'pt'];
    const controlNames = {
      "pt": [
        "Idioma",
        "Selecionar PDF da escala"
      ],
      "en": [
        "Language",
        "Choose roster PDF"
      ],
      "es": [
        "Idioma",
        "Elegir PDF de la programación"
      ],
      "fr": [
        "Langue",
        "Choisir le PDF du planning"
      ],
      "it": [
        "Lingua",
        "Scegli il PDF della turnazione"
      ],
      "de": [
        "Sprache",
        "Dienstplan als PDF auswählen"
      ]
    };
    const verify = async lang => {
      await settle();
      const [label, accessible, placeholder, invalidText, title, detail, actionLabel, roster] = expected[lang];
      assert.equal(await selector.inputValue(), lang);
      assert.deepEqual(await page.locator('#language,#pdf').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), controlNames[lang]);
      assert.equal(await page.locator('label[for="flight"]').innerText(), label);
      assert.equal(await page.getByRole('textbox', { name: accessible, exact: true }).inputValue(), 'Saída');
      assert.equal(await input.getAttribute('placeholder'), placeholder);
      const error = await page.getByRole('alert').textContent();
      assert(error.includes(invalidText) && error.includes(filename), lang + ' dynamic error');
      assert.equal(await page.locator('[role="alert"] *').count(), 0);
      assert.deepEqual(JSON.parse(await page.locator('#notice').textContent()), { payload: original, copy: { title, detail, actionLabel } });
      assert.equal(await page.locator('#operation').textContent(), 'LA1234 · BSB/JPA · DH · +1 · iFlight · published · 2032-12-31 · America/Sao_Paulo · 23:40 · 02:10');
      assert.equal(await page.locator('.cc-roster-heading h1').textContent(), roster);
      assert.equal(await page.locator('#filename').textContent(), 'Abrir escala');
      if (lang === 'en' || lang === 'pt') {
        assert.equal(await page.locator('#sign-out').textContent(), lang === 'en' ? 'Sign out' : 'Sair');
        assert.equal(await page.locator('#open').textContent(), lang === 'en' ? 'Open roster' : 'Abrir escala');
        assert.deepEqual(await page.locator('#statement,[data-financial-screen-heading]').allTextContents(),
          Array(2).fill(lang === 'en' ? 'Statement' : 'Extrato'));
      }
      assert.equal(await page.locator('#legacy').textContent(), roster);
      assert.equal(await page.locator('.cz-database-status h2').textContent(), lang === 'en' ? 'Database connected' : 'Banco conectado');
      assert.deepEqual(await page.locator('#name,#note,#server-detail,#api,#db-name,#locked,#skipped,#editable,#prototype').allTextContents(),
        ['Saída', 'Escala', 'Alertas', 'Escala', 'Saída', 'Saída', 'Alertas', 'Escala', 'constructor']);
      assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, localStorage.getItem('crewcheck_timezone'), window.sent]),
        [lang === 'pt' ? 'pt-BR' : lang, 'America/Sao_Paulo', 0]);
    };
    for (const [index, language] of sequence.entries()) {
      if (index) await selector.selectOption(language);
      if (index === 1) {
        await settle();
        assert.equal(await page.locator('#move').textContent(), 'Départ');
        await page.locator('#move').evaluate(el => el.parentElement.setAttribute('translate', 'NO'));
      }
      await verify(language);
      if (index > 0) assert.equal(await page.locator('#move').textContent(), 'Saída', 'a formerly translated control restores its source when protected');
    }
    // A same-value reassignment by the app is not translator-owned. Keep
    // it even if protection and a language event happen in the same batch.
    await selector.selectOption('en');
    await page.locator('#move').evaluate(el => el.parentElement.removeAttribute('translate'));
    await settle();
    assert.equal(await page.locator('#move').textContent(), 'Depart');
    await page.locator('#move').evaluate(el => {
      el.firstChild.data = 'Depart';
      el.parentElement.setAttribute('translate', 'NO');
      localStorage.setItem('crewcheck_language', 'pt');
      window.dispatchEvent(new CustomEvent('crewcheck:language-change', {detail:{language:'pt'}}));
    });
    await verify('pt');
    assert.equal(await page.locator('#move').textContent(), 'Depart', 'app same-value write survives protection and language change');

    // Synthetic, non-React probe: preserve actual Text node identity across
    // removals, including the period after the removal observer has run.
    await selector.selectOption('en');
    await page.evaluate(() => {
      const host = document.createElement('section');
      host.id = 'detach-probe';
      host.innerHTML = '<nav class="cz-bottom-nav"><button><span id="detach-copy">Saída</span></button></nav><div data-user-content id="detach-protected">Escala</div>';
      document.body.append(host);
    });
    await settle();
    assert.equal(await page.locator('#detach-copy').textContent(), 'Depart');
    await page.evaluate(() => {
      const node = document.querySelector('#detach-copy').firstChild;
      node.remove();
      node.data = 'Depart'; // transient registration still observes this edit
      document.querySelector('#detach-protected').append(node);
    });
    await selector.selectOption('pt'); await settle();
    assert.equal(await page.locator('#detach-protected').textContent(), 'EscalaDepart');
    await page.evaluate(() => {
      const node = document.querySelector('#detach-protected').lastChild;
      document.querySelector('#detach-copy').append(node);
      node.data = 'Saída';
    });
    await selector.selectOption('en'); await settle();
    assert.equal(await page.locator('#detach-copy').textContent(), 'Depart');
    const detachedSource = await page.evaluate(async () => {
      const node = document.querySelector('#detach-copy').firstChild;
      node.remove();
      await Promise.resolve(); await Promise.resolve();
      const source = node.data;
      node.data = 'Depart'; // no transient registration remains
      document.querySelector('#detach-protected').append(node);
      return source;
    });
    assert.equal(detachedSource, 'Saída');
    await selector.selectOption('pt'); await settle();
    assert.equal(await page.locator('#detach-protected').textContent(), 'EscalaDepart');
    await page.evaluate(() => {
      const node = document.querySelector('#detach-protected').lastChild;
      document.querySelector('#detach-copy').append(node);
      node.data = 'Saída';
    });
    await selector.selectOption('en'); await settle();
    await page.evaluate(async () => {
      const parent = document.querySelector('#detach-copy');
      const node = parent.firstChild;
      node.remove(); await Promise.resolve(); await Promise.resolve();
      parent.append(node); // untouched reuse has the original source
    });
    await selector.selectOption('pt'); await settle();
    assert.equal(await page.locator('#detach-copy').textContent(), 'Saída');
    await page.locator('#detach-probe').evaluate(el => el.remove());
    await verify('pt');
    await invalid('Saída.pdf');
    assert((await page.getByRole('alert').textContent()).includes('Saída.pdf'));
    await invalid(filename);
    await page.evaluate(() => {
      localStorage.setItem('crewcheck_language', 'fr-FR');
      window.dispatchEvent(new CustomEvent('crewcheck:locale-change', { detail: { locale: 'fr-FR' } }));
    });
    await verify('fr');
    await page.evaluate(() => {
      localStorage.setItem('crewcheck_language', 'DE_de');
      window.dispatchEvent(new StorageEvent('storage', { key: 'crewcheck_language', newValue: 'DE_de' }));
    });
    await verify('de');
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'crewcheck_language') throw Error('Synthetic unavailable storage');
        return set.call(this, key, value);
      };
    });
    await selector.selectOption('pt');
    await verify('pt');
    assert.equal(await page.evaluate(() => localStorage.getItem('crewcheck_language')), 'DE_de');
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log('PASS same fixture PT -> FR -> DE -> PT, EN/ES/IT, accessible names, placeholder, invalid PDF, immutable operational data, protected text, storage failure, zero sends');
  } finally { await context.close(); }
}
