import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const read = (path) => fs.readFileSync(path, 'utf8');

const gradle = read('android-wrapper/app/build.gradle');
const main = read('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java');
const release = JSON.parse(read('client/public/release.json'));

const canonical = process.argv.includes('--canonical');
const expectedVersion = canonical ? JSON.parse(read('scripts/android-play/release-policy.json')).versionName : '14.3.74';
assert.equal(release.version, expectedVersion, 'release.json deve corresponder à etapa de preparo selecionada');
assert.match(gradle, /generateCrewCheckOfflineAssets/, 'Gradle deve empacotar o dist canônico no APK/AAB');
assert.match(gradle, /main\.assets\.srcDir generatedCrewCheckAssets/, 'assets gerados devem entrar no sourceSet Android');
assert.match(gradle, /preBuild\.dependsOn generateCrewCheckOfflineAssets/, 'preBuild deve depender do bundle offline');
assert.match(gradle, /CrewCheck web dist ausente/, 'build deve falhar claramente se o Vite dist não existir');
assert.match(main, /CREWCHECK_BUNDLED_ASSET_PREFIX = "crewcheck"/, 'wrapper deve conhecer o prefixo dos assets empacotados');
assert.match(main, /shouldInterceptRequest\(WebView view, WebResourceRequest request\)/, 'wrapper deve interceptar requests estáticos');
assert.match(main, /serveBundledCrewCheckAsset\(request\)/, 'interceptor deve consultar o shell empacotado');
assert.match(main, /if \(path\.startsWith\("\/api\/"\)\) return null;/, 'API deve continuar indo para a rede, sem fixture local');
assert.match(main, /getAssets\(\)\.open\(assetPath\)/, 'assets devem ser servidos do APK/AAB');
assert.match(main, /loadCrewCheckEntryPoint\(webView\)/, 'primeiro frame deve passar pelo entry point protegido');
assert.doesNotMatch(main, /view\.loadUrl\("https:\/\/crewcheck\.online\?app=1"\)/, 'fallback não deve depender de reload direto da URL remota');

// Chromium rejects module workers served as octet-stream. Run the actual generated
// interceptor with small Android stand-ins, including the API pass-through path.
const method = main.match(/^    private WebResourceResponse serveBundledCrewCheckAsset\([\s\S]*?^    \}/m)?.[0];
assert.ok(method, 'método Android de resposta dos assets não encontrado');
const worker = canonical
  ? fs.readdirSync('dist/assets').find(name => /^pdf\.worker\.min-[\w-]+\.mjs$/.test(name))
  : 'pdf.worker.min-test.mjs';
assert.ok(worker, 'worker .mjs do PDF.js ausente no dist');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-bundled-shell-'));
try {
  const source = path.join(temp, 'BundledShell.java');
  fs.writeFileSync(source, `import java.io.*;
import java.util.*;
class BundledShell {
    static final String CREWCHECK_BUNDLED_ASSET_PREFIX = "crewcheck";
    record Uri(String getHost, String getPath) {}
    record WebResourceRequest(Uri getUrl, String getMethod) {}
    record WebResourceResponse(String mime, String encoding, InputStream data) {}
    BundledShell getAssets() { return this; }
    String opened;
    InputStream open(String asset) { opened = asset; return InputStream.nullInputStream(); }

${method}

    static void check(String path, String mime, String charset) {
        var request = new WebResourceRequest(new Uri("crewcheck.online", path), "GET");
        var shell = new BundledShell();
        var response = shell.serveBundledCrewCheckAsset(request);
        String expected = "crewcheck" + path + ("application/gzip".equals(mime) ? ".bin" : "");
        if (mime != null && !expected.equals(shell.opened)) throw new AssertionError(shell.opened);
        if (mime == null ? response != null : response == null || !mime.equals(response.mime()) || !Objects.equals(charset, response.encoding())) {
            throw new AssertionError(path + " received " + response);
        }
    }
    public static void main(String[] args) {
        check(args[0], "application/javascript", "UTF-8");
        check("/assets/worker.MJS", "application/javascript", "UTF-8");
        check("/ocr/v7/por.traineddata.gz", "application/gzip", null);
        check("/ocr/v7/eng.traineddata.gz", "application/gzip", null);
        check("/other/file.traineddata.gz", "application/octet-stream", null);
        check("/assets/index.js", "application/javascript", "UTF-8");
        check("/assets/logo.png", "image/png", null);
        check("/assets/worker.mjs.bin", "application/octet-stream", null);
        check("/api/worker.mjs", null, null);
    }
}`);
  execFileSync('java', [source, '/assets/' + worker], { stdio: 'inherit', timeout: 60_000 });
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
console.log('[regression-v14.3.73] Android bundled shell and PDF.js worker MIME/charset OK');
