import fs from 'node:fs';

const VERSION = '14.3.74';
const VERSION_CODE = 140374;

function update(path, transform) {
  if (!fs.existsSync(path)) throw new Error(`[v14373] Arquivo ausente: ${path}`);
  const before = fs.readFileSync(path, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(path, after, 'utf8');
}

function replaceRequired(source, before, after, label) {
  if (source.includes(after)) return source;
  if (!source.includes(before)) throw new Error(`[v14373] Ponto não localizado: ${label}`);
  return source.replace(before, after);
}

update('android-wrapper/app/build.gradle', (source) => {
  let next = source;
  if (!next.includes('generatedCrewCheckAssets')) {
    next = replaceRequired(
      next,
      'def generatedCrewCheckRes = file("$buildDir/generated/res/crewcheckBrand")',
      'def generatedCrewCheckRes = file("$buildDir/generated/res/crewcheckBrand")\ndef generatedCrewCheckAssets = file("$buildDir/generated/assets/crewcheckOffline")',
      'diretório de assets offline',
    );
  }

  if (!next.includes("tasks.register('generateCrewCheckOfflineAssets')")) {
    const marker = "tasks.register('generateCrewCheckBrandAssets') {";
    const insert = `// A direct vite build does not generate the local OCR models. The Android
// build must verify them even when a preexisting web bundle is being reused.
def crewCheckOcr = file('../../client/public/ocr/v7')
def prepareCrewCheckOcr = tasks.register('prepareCrewCheckOcr', Exec) {
    workingDir rootProject.projectDir.parentFile
    commandLine 'node', 'scripts/stay-screenshot-assets.mjs'
}

tasks.register('generateCrewCheckOfflineAssets') {
    dependsOn prepareCrewCheckOcr
    inputs.dir(file('../../dist'))
    inputs.dir(crewCheckOcr)
    outputs.dir(file("$generatedCrewCheckAssets/crewcheck"))
    doLast {
        def sourceDir = file('../../dist')
        def indexFile = file('../../dist/index.html')
        if (!indexFile.exists()) {
            throw new GradleException('CrewCheck web dist ausente. Execute npx vite build antes do Gradle release.')
        }
        def targetDir = file("$generatedCrewCheckAssets/crewcheck")
        delete targetDir
        targetDir.mkdirs()
        copy {
            from(sourceDir) { exclude 'ocr/v7/**' }
            from(crewCheckOcr) {
                into 'ocr/v7'
                // Android packaging treats .gz as a compressed asset. Preserve the
                // exact compressed file that the OCR worker verifies by hash.
                rename { name -> name.endsWith('.traineddata.gz') ? name + '.bin' : name }
            }
            into targetDir
        }
    }
}

`;
    if (!next.includes(marker)) throw new Error('[v14373] Bloco de assets de marca não encontrado.');
    next = next.replace(marker, insert + marker);
  }

  if (!next.includes('main.assets.srcDir generatedCrewCheckAssets')) {
    next = replaceRequired(
      next,
      '        main.res.srcDir generatedCrewCheckRes',
      '        main.res.srcDir generatedCrewCheckRes\n        main.assets.srcDir generatedCrewCheckAssets',
      'sourceSet de assets offline',
    );
  }

  if (!next.includes('preBuild.dependsOn generateCrewCheckOfflineAssets')) {
    next = replaceRequired(
      next,
      'preBuild.dependsOn generateCrewCheckBrandAssets',
      'preBuild.dependsOn generateCrewCheckBrandAssets\npreBuild.dependsOn generateCrewCheckOfflineAssets',
      'dependência de preparo offline',
    );
  }

  return next
    .replace(/versionCode\s+\d+/, `versionCode ${VERSION_CODE}`)
    .replace(/versionName\s+['\"][^'\"]+['\"]/, `versionName \"${VERSION}\"`);
});

update('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java', (source) => {
  let next = source;
  if (!next.includes('CREWCHECK_BUNDLED_ASSET_PREFIX')) {
    next = replaceRequired(
      next,
      '    private static final int MAX_PDF_BYTES = 35 * 1024 * 1024;',
      '    private static final int MAX_PDF_BYTES = 35 * 1024 * 1024;\n    private static final String CREWCHECK_REMOTE_URL = \"https://crewcheck.online?app=1\";\n    private static final String CREWCHECK_BUNDLED_ASSET_PREFIX = \"crewcheck\";',
      'constantes de shell offline',
    );
  }

  next = next.replace(
    '                    if (isCrewCheckWebUrl(target)) return false;',
    '                    if (isCrewCheckWebUrl(target)) return false;',
  );

  if (!next.includes('WebResourceResponse bundled = serveBundledCrewCheckAsset(request);')) {
    const marker = '            @Override\n            public void onPageFinished(WebView view, String url) {';
    const method = `            @Override\n            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {\n                WebResourceResponse bundled = serveBundledCrewCheckAsset(request);\n                if (bundled != null) return bundled;\n                return super.shouldInterceptRequest(view, request);\n            }\n\n`;
    if (!next.includes(marker)) throw new Error('[v14373] WebViewClient onPageFinished não encontrado.');
    next = next.replace(marker, method + marker);
  }

  next = next.replace(
    '                        view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);\n                        view.loadUrl("https://crewcheck.online?app=1");',
    '                        view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);\n                        loadCrewCheckEntryPoint(view);',
  );

  next = next.replace(
    '        webView.loadUrl("https://crewcheck.online?app=1");',
    '        loadCrewCheckEntryPoint(webView);',
  );

  if (!next.includes('private WebResourceResponse serveBundledCrewCheckAsset(')) {
    const marker = '\n    private void requestInitialCrewCheckPermissions() {';
    const helpers = `

    private void loadCrewCheckEntryPoint(WebView target) {
        if (target == null) return;
        target.loadUrl(CREWCHECK_REMOTE_URL);
    }

    private WebResourceResponse serveBundledCrewCheckAsset(WebResourceRequest request) {
        if (request == null || request.getUrl() == null) return null;
        try {
            Uri uri = request.getUrl();
            String host = uri.getHost();
            if (host == null || !host.equalsIgnoreCase("crewcheck.online")) return null;
            if (!"GET".equalsIgnoreCase(request.getMethod())) return null;

            String path = uri.getPath();
            if (path == null || path.isEmpty() || "/".equals(path)) path = "/index.html";
            if (path.startsWith("/api/")) return null;
            if (path.contains("..")) return null;

            boolean ocrModel = path.startsWith("/ocr/v7/") && path.endsWith(".traineddata.gz");
            String assetPath = CREWCHECK_BUNDLED_ASSET_PREFIX + path + (ocrModel ? ".bin" : "");
            InputStream input = getAssets().open(assetPath);
            String lower = path.toLowerCase(Locale.ROOT);
            // PDF.js loads a module worker. WebView requires a JavaScript MIME type for .mjs too.
            boolean javascript = lower.endsWith(".js") || lower.endsWith(".mjs");
            String mime = lower.endsWith(".html") ? "text/html"
                    : ocrModel ? "application/gzip"
                    : javascript ? "application/javascript"
                    : lower.endsWith(".css") ? "text/css"
                    : lower.endsWith(".json") ? "application/json"
                    : lower.endsWith(".svg") ? "image/svg+xml"
                    : lower.endsWith(".png") ? "image/png"
                    : lower.endsWith(".webp") ? "image/webp"
                    : lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg"
                    : lower.endsWith(".woff2") ? "font/woff2"
                    : "application/octet-stream";
            return new WebResourceResponse(mime, lower.endsWith(".html") || javascript || lower.endsWith(".css") || lower.endsWith(".json") ? "UTF-8" : null, input);
        } catch (Exception ignored) {
            return null;
        }
    }
`;
    if (!next.includes(marker)) throw new Error('[v14373] Ponto de inserção dos helpers Android não encontrado.');
    next = next.replace(marker, helpers + marker);
  }

  return next;
});

update('package.json', (source) => {
  const data = JSON.parse(source);
  data.version = VERSION;
  data.description = `CrewCheck v${VERSION} - Android bundled offline shell`;
  return `${JSON.stringify(data, null, 2)}\n`;
});

update('client/src/pages/Home.tsx', (source) => source
  .replace(/const DEFAULT_VERSION = '[^']+';/, `const DEFAULT_VERSION = '${VERSION}';`)
  .replace(/const CREWCHECK_UI_CORE_NOTE = '[^']+';/, `const CREWCHECK_UI_CORE_NOTE = 'v${VERSION}: shell Android empacotado para abertura resiliente';`));

update('client/src/App.tsx', (source) => source
  .replace(/crewcheck_last_loaded_version',\s*'[^']+'/g, `crewcheck_last_loaded_version', '${VERSION}'`)
  .replace(/crewcheck-client-cleanup:[^']+/g, `crewcheck-client-cleanup:${VERSION}`));

update('server.mjs', (source) => source.replace(/(app\s*:\s*'CrewCheck',\s*version\s*:\s*)'[^']+'/g, `$1'${VERSION}'`));
update('server/platform.mjs', (source) => source.replace(/(app\s*:\s*'CrewCheck',\s*version\s*:\s*)'[^']+'/g, `$1'${VERSION}'`));

update('client/public/release.json', () => `${JSON.stringify({
  version: VERSION,
  channel: 'web',
  updatePolicy: 'automatic-safe',
  notes: 'APK/AAB passam a empacotar o shell Web canônico e servi-lo no mesmo origin, preservando APIs online e abertura resiliente.',
}, null, 2)}\n`);

update('client/public/manual.html', (source) => source
  .replace(/Manual CrewCheck v\d+\.\d+\.\d+/g, `Manual CrewCheck v${VERSION}`)
  .replace(/CrewCheck v\d+\.\d+\.\d+/g, `CrewCheck v${VERSION}`)
  .replace(/Última revisão: CrewCheck v\d+\.\d+\.\d+/g, `Última revisão: CrewCheck v${VERSION}`));

console.log(`[v14373] CrewCheck ${VERSION}: shell Android canônico empacotado para abertura resiliente; manual alinhado à release canônica.`);
