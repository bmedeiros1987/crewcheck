import fs from 'node:fs';

const VERSION = '14.3.66';
const LOGO = '/icons/crewcheck-icon-v2.png';

function update(path, transform) {
  if (!fs.existsSync(path)) throw new Error(`[v14366] Arquivo ausente: ${path}`);
  const before = fs.readFileSync(path, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(path, after, 'utf8');
}

update('client/src/App.tsx', (source) => {
  let next = source;
  // Keep the live component. Older preparations can only rewrite its URL.
  next = next.replace(/(<img className="cc1270-loader-brand" src=")[^"]+(")/g, '$1' + LOGO + '$2');
  next = next.replace(/crewcheck_last_loaded_version',\s*'[^']+'/g, `crewcheck_last_loaded_version', '${VERSION}'`);
  return next;
});

update('client/index.html', (source) => {
  let next = source;
  if (!next.includes(`rel="preload" as="image" href="${LOGO}"`)) {
    next = next.replace('</title>', `</title>\n    <link rel="preload" as="image" href="${LOGO}" fetchpriority="high" />`);
  }

  // Inline the same styles, static cloud banks and civil-date rule that
  // the import view uses. No second asset URL, runtime compilation or fetch.
  const dir = 'client/src/components/roster/';
  const read = file => fs.readFileSync(dir + file, 'utf8');
  const scene = read('roster-import-scene.css').split('/* Import only */')[0];
  const shell = fs.readFileSync('client/src/styles/opening-splash-identity.css', 'utf8').split('/* First paint */')[1];
  const light = read('cabinLight.ts').trim().replace('export function', 'function');
  if (!shell || !light.includes('function cabinLight(')) throw Error('Opening assets missing');
  const skies = [...read('cabinClouds.ts').matchAll(/<svg [^]*?<\/svg>/g)];
  if (skies.length !== 2) throw Error('Expected two local cloud banks');
  const clouds = skies.map(([svg], index) => svg.replaceAll('CCID', 'cc-initial-' + index)).join('');
  function embed(before, after, text) {
    const start = next.indexOf(before), end = next.indexOf(after, start);
    if (start < 0 || end < 0) throw Error('Missing opening anchor ' + before);
    next = next.slice(0,start + before.length) + text + next.slice(end);
  }
  embed('<!-- cc-cabin-styles -->', '<!-- cc-cabin-styles-end -->',
    '<style id="cc-first-style">' + scene + shell + '</style>');
  embed('<!-- cc-sky -->', '<!-- cc-sky-end -->', clouds);
  embed('/* cc-civil-date */', '/* cc-civil-date-end */', '\n' + light + '\n');

  const copy = fs.readFileSync('client/src/components/startupCopy.ts','utf8');
  const labels = [...copy.matchAll(/^  ([a-z]{2}): \{ opening: '([^']+)'/gm)];
  const opening = Object.fromEntries(labels.map(([,language,text]) => [language,text]));
  if (!opening.pt) throw Error('Missing opening copy');
  embed('/* cc-open-copy */','/* cc-open-copy-end */',JSON.stringify(opening).replaceAll('<','\\u003c'));

  // The canonical PWA coordinator lives in TypeScript. Inline HTML must never force a reload
  // or unregister a worker during boot, regardless of which historical patch inserted the block.
  next = next.replace(/\s*<script(?:\s+[^>]*)?>[\s\S]*?<\/script>\s*/g, (block) => {
    const forcesReload = /window\.location\.reload\s*\(/.test(block);
    const unregistersWorker = /registration\.unregister\s*\(/.test(block);
    const legacyReleaseWatcher = /crewcheck-release-watch-v\d+/.test(block);
    return forcesReload || unregistersWorker || legacyReleaseWatcher ? '\n' : block;
  });

  if (/window\.location\.reload\s*\(/.test(next)) throw new Error('[v14366] Reload automático ainda presente no HTML final.');
  if (/registration\.unregister\s*\(/.test(next)) throw new Error('[v14366] unregister destrutivo ainda presente no HTML final.');
  return next;
});

update('client/src/index.css', (source) => {
  const marker = '/* CrewCheck v14.3.66 — stable boot brand */';
  if (source.includes(marker)) return source;
  return `${source.trimEnd()}\n\n${marker}\n.cc1270-loader-brand {\n  display: block;\n  width: 96px;\n  height: 96px;\n  object-fit: contain;\n  flex: 0 0 96px;\n  opacity: 1 !important;\n  transform: none !important;\n  animation: none !important;\n  transition: none !important;\n}\n`;
});

update('client/public/release.json', () => `${JSON.stringify({
  version: VERSION,
  channel: 'web',
  updatePolicy: 'automatic-safe',
  notes: 'Boot estável: sem reload automático e logo canônica fixa desde o primeiro frame.',
}, null, 2)}\n`);

console.log(`[v14366] CrewCheck ${VERSION}: boot sem reload automático e logo fixa canônica.`);
