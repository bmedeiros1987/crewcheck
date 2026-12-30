import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/java') : '/usr/lib/jvm/java-21-openjdk-amd64/bin/java';
const debug = 'android-wrapper/app/src/debug/java/com/crewcheck/app/';
const activity = readFileSync(`${debug}CrewCheckMyCrewCareSessionTestActivity.java`, 'utf8');
const flow = readFileSync(`${debug}CrewCheckMyCrewCareSessionFlow.java`, 'utf8');

test('percurso do login, expiração, destinos e diagnóstico', () => {
  const out = mkdtempSync(join(tmpdir(), 'mcc-session-flow-'));
  try {
    execFileSync(java, ['com.sun.tools.javac.Main', '-source', '17', '-target', '17', '-d', out,
      `${debug}CrewCheckMyCrewCareSessionFlow.java`, 'scripts/fixtures/mycrewcare-native/SessionFlowHarness.java'], { encoding: 'utf8' });
    assert.match(execFileSync(java, ['-cp', out, 'com.crewcheck.app.SessionFlowHarness'], { encoding: 'utf8' }), /PASS session flow/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('sem disfarce de navegador, sem ler senha ou cookies, sem ponte JavaScript', () => {
  assert.doesNotMatch(activity + flow, /setUserAgentString|UserAgentMetadata|CookieManager|JavascriptInterface|onReceivedHttpAuthRequest|getIntent|Log\.|println|X-Requested-With/);
  assert.doesNotMatch(activity, /\.submit\(|\.click\(\)|password|HttpURLConnection|FileOutputStream/i);
  // Só dois scripts revisados: o leitor do Perfil e a descrição mascarada da página, esta por toque.
  assert.equal(activity.match(/evaluateJavascript/g).length, 2);
  assert.match(activity, /evaluateJavascript\(asset\("page-structure-v1\.js"\)/);
  assert.equal(activity.match(/copyStructure\(\)/g).length, 2, 'declaração e botão');
  assert.match(activity, /evaluateJavascript\(readerAsset\(\)/);
  assert.match(activity, /handler\.cancel\(\)/);
});

test('a sessão fica no perfil isolado, pode ser apagada e o pacote não faz backup', () => {
  assert.match(activity, /profiles\.create\(this, portal\(\)\.account\)/);
  assert.match(activity, /profiles\.clear\(this, portal\(\)\.account/);
  assert.match(readFileSync('android-wrapper/app/src/main/AndroidManifest.xml', 'utf8'), /android:allowBackup="false"/);
  // Só horários são gravados pelo app de teste.
  assert.deepEqual([...new Set([...activity.matchAll(/\.put\w+\((\w+)/g)].map((match) => match[1]))].sort(), ['CONFIRMED_AT', 'CONNECTED_AT']);
});

test('o toque sempre responde: página visível desde o início, prazo e motivo quando não há suporte', () => {
  const check = activity.slice(activity.indexOf('private void check()'), activity.indexOf('private void openingLate()'));
  assert.match(check, /page\.setVisibility\(View\.VISIBLE\)/);
  assert.match(check, /postDelayed\(openingLate/);
  assert.match(check, /!profiles\.isSupported\(\)\) \{[^}]*fail\(/);
  assert.doesNotMatch(activity, /connect\.setEnabled\([^)]*isSupported/);
  const manifest = readFileSync('android-wrapper/app/src/debug/AndroidManifest.xml', 'utf8');
  assert.equal(manifest.match(/category\.LAUNCHER/g).length, 2, 'só os dois testes têm ícone');
});

const structure = (body, url = 'https://mccplus.example.invalid/') => {
  const { JSDOM } = createRequire(process.env.WAKEUP_JSDOM_PACKAGE ?? import.meta.url)('jsdom');
  const dom = new JSDOM(`<body>${body}</body>`, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.document.querySelectorAll('[data-shadow]').forEach((host) => {
    host.attachShadow({ mode: 'open' }).innerHTML = host.dataset.shadow;
  });
  return dom.window.eval(`${readFileSync('android-wrapper/app/src/debug/assets/page-structure-v1.js', 'utf8')}();`);
};

test('a estrutura copiada mantém rótulos e formato, nunca o conteúdo', () => {
  const card = (n) => `<li class="stay-card item-${n}" data-testid="stay"><h3>Hotel Fictício Ágata</h3><p>Pick up: 05:4${n} · GRU</p></li>`;
  const text = structure(`<main id="app"><div id="guest-778899" title="SEGREDO"><b>Maria Sintética</b><a href="/r/123?token=SEGREDO" class="maria@x.invalid">+55 11 98765-4321</a></div>
    <input value="SEGREDO"><textarea>SEGREDO</textarea><img alt="SEGREDO"><script>var SEGREDO</script><ul>${[1, 2, 3, 4].map(card).join('')}</ul><p>Check-in 28 Dec 2026</p></main>`,
  'https://mccplus.example.invalid/stays/778899?token=SEGREDO#SEGREDO');
  assert.doesNotMatch(text, /segredo|maria|sint|fict|gata|GRU|7788|8765|4321|05:4|2026|invalid|token|guest/i);
  assert.match(text, /^Caminho: \/stays\/\?$/m);
  assert.match(text, /h3 "Hotel Xx Xx"/);
  assert.match(text, /li\.stay-card\.item-9\[testid=stay\]/);
  assert.match(text, /p "Pick up: 99:99 · XXX"/);
  assert.match(text, /p "Check-in 99 Xx 9999"/);
  assert.match(text, /\(\+2 li\.stay-card/);
  assert.match(text, /textarea$/m, 'texto digitado não entra');
});

test('nomes e segredos só com letras não passam por id, classe, testid, papel, tag ou endereço', () => {
  const text = structure(`<div id="bruno-saraiva" class="secretToken brunoSaraiva stay-card-Maria abcdefSECRETghij" data-testid="maria" role="maria">Maria BRUNO JOÃO</div>
    <bruno-saraiva class="bruno-saraiva">x</bruno-saraiva><maria>y</maria>`, 'https://mccplus.example.invalid/Maria/secretToken/stays/bruno-saraiva');
  assert.doesNotMatch(text, /maria|bruno|saraiva|secret|token|joão|abcdef|ghij/i);
  assert.match(text, /^Caminho: \/\?\/\?\/stays\/\?$/m);
  assert.match(text, /\.stay-card-x\d+/, 'a parte técnica conhecida continua útil');
  assert.match(text, /\[role=\?\]/);
});

test('o que não está visível não entra, inclusive em shadow root', () => {
  const text = structure(`<p hidden>Hotel um</p><p aria-hidden="true">Hotel um</p><p style="display:none">Hotel um</p><p style="visibility:hidden">Hotel um</p>
    <div style="opacity:0"><p>Hotel um</p></div><section data-shadow="<p style='display:none'>Hotel</p><h2>Check-in</h2>"><p>Pickup não encaixado</p></section>`);
  assert.doesNotMatch(text, /Hotel|Pickup/);
  assert.match(text, /h2 "Check-in"/);
});

test('a saída tem limite total, contando os resumos', () => {
  const block = (n) => `<div class="card x${'abcdefghij'[n % 10]}${'abcdefghij'[Math.floor(n / 10) % 10]}">${'<p>Hotel</p>'.repeat(4)}</div>`;
  const wide = structure(Array.from({ length: 100 }, (_, n) => block(n)).join(''));
  assert.ok(wide.split('\n').length <= 261);
  assert.match(wide, /\(cortado\)$/);
  const heavy = structure(Array.from({ length: 250 }, (_, n) => `<p class="${Array.from({ length: 5 }, (_, k) => `card-list-item-row-content-z${String.fromCharCode(97 + (n % 26), 97 + Math.floor(n / 26), 97 + k)}`).join(' ')}">${'Hotel '.repeat(40)}</p>`).join(''));
  assert.ok(heavy.length <= 14020 && heavy.endsWith('(cortado)'));
  assert.match(structure(`${'<div>'.repeat(60)}Hotel${'</div>'.repeat(60)}`), /\(cortado\)$/);
});
