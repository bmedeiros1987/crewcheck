import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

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
  // O único script executado é o leitor revisado, e só no Perfil do MyCrewCare.
  assert.equal(activity.match(/evaluateJavascript/g).length, 1);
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
