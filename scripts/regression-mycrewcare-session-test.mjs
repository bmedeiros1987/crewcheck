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

test('a estrutura copiada mantém rótulos e formato, nunca o conteúdo', () => {
  const { JSDOM } = createRequire(process.env.WAKEUP_JSDOM_PACKAGE ?? import.meta.url)('jsdom');
  const script = readFileSync('android-wrapper/app/src/debug/assets/page-structure-v1.js', 'utf8');
  const card = (n) => `<li class="stay-card item-${n}" data-testid="stay"><h3>Hotel Fictício Ágata</h3><p>Pick up: 05:4${n} · GRU</p></li>`;
  const dom = new JSDOM(`<body><main id="app"><div id="guest-778899" title="SEGREDO"><b>Maria Sintética</b><a href="/r/123?token=SEGREDO" class="maria@x.invalid">+55 11 98765-4321</a></div>
    <input value="SEGREDO"><textarea>SEGREDO</textarea><img alt="SEGREDO"><script>var SEGREDO</script><ul>${[1, 2, 3, 4].map(card).join('')}</ul><p>Check-in 28 Dec 2026</p></main></body>`,
  { url: 'https://mccplus.example.invalid/stays/778899?token=SEGREDO#SEGREDO', runScripts: 'outside-only' });
  const text = dom.window.eval(`${script}();`);
  assert.doesNotMatch(text, /SEGREDO|Maria|Sint|Fict|gata|GRU|7788|8765|4321|05:4|2026|x\.invalid|token/);
  assert.match(text, /^Caminho: \/stays\/\?$/m);
  assert.match(text, /h3 "Hotel Aaaaaaaa Aaaaa"/);
  assert.match(text, /p "Pick up: 99:99 · AAA"/);
  assert.match(text, /p "Check-in 99 Aaa 9999"/);
  assert.match(text, /\(\+2 li\.stay-card/);
  assert.match(text, /textarea$/m, 'texto digitado não entra');
  assert.ok(text.split('\n').length < 30);
});
