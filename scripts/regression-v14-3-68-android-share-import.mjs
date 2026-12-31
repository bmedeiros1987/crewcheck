import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function read(path) {
  if (!fs.existsSync(path)) throw new Error(`[v14.3.68] Arquivo ausente: ${path}`);
  return fs.readFileSync(path, 'utf8');
}
function expect(condition, message) {
  if (!condition) throw new Error(`[v14.3.68] ${message}`);
}
function javaMethodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return '';
  const open = source.indexOf('{', start);
  if (open < 0) return '';
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  return '';
}

const auth = fs.readFileSync('client/src/lib/authClient.ts', 'utf8');
const notifies = (name) => auth.slice(auth.indexOf(`export function ${name}(`)).split('\n}\n')[0].includes("'crewcheck:auth-changed'");
function nativeContract(delivery) {
  expect(delivery.includes('.put("shareId",share.id)'), 'Payload nativo não envia shareId.');
  const dispatchBody = javaMethodBody(delivery, 'private void send(WebView web,Share share,int to,long left)');
  expect(/USER_KEY = 'crewcheck_auth_user'/.test(auth) && notifies('clearSession') && !notifies('expireSession') && delivery.includes("addEventListener('crewcheck:auth-changed'"), 'Sair ou trocar de conta precisa descartar o PDF que ninguém importou.');
  expect(dispatchBody, 'Não foi possível isolar a entrega.');
  expect(!dispatchBody.includes('confirmed'), 'Android ainda declara sucesso logo após disparar o evento.');
  expect(dispatchBody.split('release(').length === 2 && dispatchBody.includes('if(release(share.id)){listener.problem(TOO_LARGE);'), 'Só a falta de memória pode soltar o PDF antes do ACK, e com aviso.');
  const ackBody = javaMethodBody(delivery, 'boolean acknowledge(String received)');
  expect(ackBody.includes('!release(received.trim())') && ackBody.includes('listener.confirmed()'), 'ACK precisa liberar o PDF com a mesma identidade antes de confirmar.');
  expect(delivery.split('listener.confirmed(').length === 2 && !delivery.includes('listener::confirmed'), 'Só o ACK confirma.');
  expect(javaMethodBody(delivery, 'private synchronized boolean release(String share)').includes('!waiting.peek().id.equals(share)'), 'ACK de outro PDF não pode liberar este.');
  for (const answer of ['synchronized boolean take(String received,String document)', 'synchronized boolean decline(String received,String document)', 'synchronized boolean giveBack(String received,String document)']) expect(javaMethodBody(delivery, answer).includes('!fromCurrentPage(document)'), 'Página anterior não pode pegar nem recusar o PDF da atual.');
  expect(javaMethodBody(delivery, 'private boolean fromCurrentPage(String document)').includes('String.valueOf(current).equals(document)') && delivery.includes('.put("document",String.valueOf(to))'), 'A entrega precisa dizer a que página pertence.');
  const offerBody = javaMethodBody(delivery, 'void offer(String filename,String base64,Intent source)');
  expect(offerBody.includes('elsewhere|=screen.handOver(base64)') && offerBody.indexOf('if(elsewhere)') < offerBody.indexOf('waiting.add('), 'PDF em importação em outra tela não pode começar de novo.');
}

const home = read('client/src/pages/Home.tsx');
const android = read('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java');
const delivery = read('android-wrapper/app/src/main/java/com/crewcheck/app/SharedPdfDelivery.java');
const manifest = read('android-wrapper/app/src/main/AndroidManifest.xml');
const chain = read('scripts/v14365/apply.mjs');

expect(home.includes("window.addEventListener('crewcheck:native-pdf'"), 'Home não escuta o PDF compartilhado pelo Android.');
expect(home.includes('await handleFile({ target: { files: [file] } }'), 'PDF compartilhado não reutiliza o fluxo canônico handleFile.');
expect(home.includes('answerNativePdf(payload, Boolean(saved && rosterIsStored(saved)), session);') && home.includes('else native?.acknowledgeSharedPdf?.(shareId);'), 'Cliente só pode confirmar o PDF nativo depois de importar.');
expect(home.includes('if (!imported && native?.declineSharedPdf) native.declineSharedPdf(shareId, payload.document);'), 'Importação cancelada ou com erro precisa ser informada ao Android.');
const importer = home.slice(home.indexOf('async function handleFile(inputEvent:'), home.indexOf('async function copyCurrentSummarySilently('));
const saves = importer.search(/(?<!function )saveRoster\(roster, file\.name\)/);
const marks = importer.indexOf('savedImports.set(file, roster);');
expect(marks > importer.indexOf('!decision.ok') && marks < saves && saves > 0, 'A importação só conta depois de aceita na revisão, e a partir da gravação.');
expect(home.includes('syncRosterWithTelegramConcierge(roster, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com o Concierge/Telegram.');
expect(home.includes('syncPlatformRoster(roster, newCompliance, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com a plataforma.');

expect(android.includes('intent.getClipData().getItemAt(0).getUri()'), 'Android não aceita URI recebida via ClipData.');
expect(android.includes('sharedPdf.offer(filename, Base64.encodeToString(bytes, Base64.NO_WRAP), source);'), 'PDF compartilhado não passa pela entrega com confirmação.');
expect(/public boolean acknowledgeSharedPdf\(final String shareId\) \{\s+return sharedPdf\.acknowledge\(shareId\);/.test(android), 'Bridge Android não expõe ACK do PDF.');
expect(/public boolean declineSharedPdf\(final String shareId, final String document\) \{\s+return sharedPdf\.decline\(shareId, document\);/.test(android), 'Bridge Android não aceita a recusa do PDF.');
expect(!/pendingSharedPdf|Dados recebidos pelo CrewCheck|PDF recebido do Drive/.test(android), 'MainActivity não pode guardar outra cópia nem declarar sucesso por conta própria.');
expect(android.includes('sharedPdf.pageStarted();') && android.includes('sharedPdf.pageReady();'), 'Uma página oficial nova precisa receber o PDF ainda não confirmado.');

nativeContract(delivery);
// Each fence taken away on purpose must be noticed (idea from #1039).
for (const [label, before, after] of [
  ['ACK without the same id', '!waiting.peek().id.equals(share)', 'false'],
  ['ACK that confirms without releasing', '!release(received.trim())&&!wasLate(received.trim())', 'false'],
  ['success right after sending', 'if(!"true".equals(ran))notDelivered(share,to);', 'listener.confirmed();'],
  ['file released by sending it', 'if(!"true".equals(ran))notDelivered(share,to);', 'release(share.id);'],
  ['take from a page left behind', 'if(received==null||!fromCurrentPage(document)||waiting.isEmpty()', 'if(received==null||waiting.isEmpty()'],
  ['refusal from a page left behind', 'if(received==null||!fromCurrentPage(document)||!release(', 'if(received==null||!release('],
  ['return from a page left behind', 'if(received==null||!fromCurrentPage(document)||waiting.isEmpty()||!waiting.peek().id.equals(received.trim())||', 'if('],
  ['any page accepted as current', 'String.valueOf(current).equals(document)', 'true'],
  ['delivery without its page', '.put("document",String.valueOf(to))', ''],
  ['second import on another screen', 'elsewhere|=screen.handOver(base64)', 'screen.handOver(base64)'],
]) {
  expect(delivery.includes(before), `Âncora do teste ausente: ${label}`);
  assert.throws(() => nativeContract(delivery.replace(before, () => after)), undefined, label);
}

expect(manifest.includes('android:mimeType="application/pdf"'), 'Manifest perdeu suporte a application/pdf.');
expect(manifest.includes('android:mimeType="application/octet-stream"'), 'Manifest não aceita compartilhadores que enviam PDF como octet-stream.');
expect(chain.includes("await import('../v14368/apply.mjs');"), 'Hotfix v14.3.68 não está na preparação canônica.');

// The prepared code itself, with a synthetic app object and importer.
const effect = home.slice(home.indexOf('    let alive = true;\n    // On window, for an import'), home.indexOf('    const onNativePdf = '));
expect(effect.includes('consumeNativePdf'), 'Não foi possível isolar o consumo do PDF.');
const code = ts.transpileModule(`function mount(){${effect}return consumeNativePdf;}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
async function share(outcome, { old = false, waiting, twice = false, expiresAt, held = true, leaves = false, token = 'synthetic', expires = false, again = false, remount = false } = {}) {
  const calls = [];
  const payload = { shareId: 'share_a', filename: 'a.pdf', dataBase64: Buffer.from('%PDF-synthetic').toString('base64'), expiresAt, document: '4' };
  let current = true;
  const listeners = {};
  const window = { atob, addEventListener: (name, run) => { assert.ok(!listeners[name], 'one watcher for every Home'); listeners[name] = run; }, __crewcheckPendingNativePdf: waiting || payload, AndroidCrewCheckNative: { acknowledgeSharedPdf: (id) => calls.push(`ack ${id}`) } };
  if (!old) Object.assign(window.AndroidCrewCheckNative, { declineSharedPdf: (id, page) => calls.push(`decline ${id} ${page}`), returnSharedPdf: (id, page) => { calls.push(`return ${id} ${page}`); window.__crewcheckPendingNativePdf = payload; }, takeSharedPdf: (id, page) => { calls.push(`take ${id} ${page}`); return held; } });
  const savedImports = new WeakMap(), rosters = { stored: { days: ['now'] }, full: { days: ['before'] } };
  const scope = vm.createContext({ savedImports, window, File, Uint8Array, setView() {}, captureAuthSession: () => { current = true; return { token, isCurrent: () => current }; }, toast: { message() {}, error() {} }, rosterIsStored: (roster) => roster === rosters.stored, handleFile: async (request) => { calls.push('import'); if (remount) await scope.mount()(payload); if (leaves) listeners.pagehide(); if (expires) current = false; const saved = rosters[outcome()]; if (saved) savedImports.set(request.target.files[0], saved); } });
  vm.runInContext(code, scope);
  await Promise.all([scope.mount()(payload), ...(twice ? [scope.mount()(payload)] : [])]);
  if (again) { held = true; expires = false; await scope.mount()(payload); }
  return { calls, left: window.__crewcheckPendingNativePdf?.shareId };
}
assert.deepEqual(await share(() => 'stored'), { calls: ['take share_a 4', 'import', 'ack share_a'], left: undefined });
assert.deepEqual(await share(() => undefined), { calls: ['take share_a 4', 'import', 'decline share_a 4'], left: undefined });
assert.deepEqual(await share(() => { throw new Error('synthetic'); }), { calls: ['take share_a 4', 'import', 'decline share_a 4'], left: undefined });
assert.deepEqual(await share(() => undefined, { old: true }), { calls: ['import', 'ack share_a'], left: undefined });
assert.deepEqual(await share(() => 'stored', { waiting: { shareId: 'share_b', dataBase64: 'YQ==' } }), { calls: ['take share_a 4', 'import', 'ack share_a'], left: 'share_b' });
assert.deepEqual(await share(() => 'stored', { expiresAt: 1 }), { calls: ['decline share_a 4'], left: undefined });
assert.deepEqual(await share(() => 'stored', { held: false }), { calls: ['take share_a 4'], left: undefined });
assert.deepEqual(await share(() => undefined, { leaves: true }), { calls: ['take share_a 4', 'import'], left: 'share_a' });
assert.deepEqual(await share(() => 'stored', { twice: true }), { calls: ['take share_a 4', 'import', 'ack share_a'], left: undefined });
// The session ended during the import: the app gets the file back, and the same person signing in starts it again.
assert.deepEqual(await share(() => undefined, { expires: true }), { calls: ['take share_a 4', 'import', 'return share_a 4'], left: 'share_a' });
assert.deepEqual(await share(() => { throw new Error('synthetic'); }, { expires: true, again: true }), { calls: ['take share_a 4', 'import', 'return share_a 4', 'take share_a 4', 'import', 'decline share_a 4'], left: undefined });
assert.deepEqual(await share(() => undefined, { expires: true, old: true }), { calls: ['import', 'ack share_a'], left: undefined });
assert.deepEqual(await share(() => 'stored', { token: '' }), { calls: [], left: 'share_a' });
// Saved, then the session ended: it is imported. Not saved: it is not.
assert.deepEqual(await share(() => 'stored', { expires: true }), { calls: ['take share_a 4', 'import', 'ack share_a'], left: undefined });
assert.deepEqual(await share(() => 'full'), { calls: ['take share_a 4', 'import', 'decline share_a 4'], left: undefined });
// Home mounted again during the import, then the page closed or the session ended.
assert.deepEqual(await share(() => undefined, { remount: true, leaves: true }), { calls: ['take share_a 4', 'import'], left: 'share_a' });
assert.deepEqual(await share(() => undefined, { remount: true, expires: true }), { calls: ['take share_a 4', 'import', 'return share_a 4'], left: 'share_a' });
// Refused by the app, then sent again to this page.
assert.deepEqual(await share(() => 'stored', { held: false, again: true }), { calls: ['take share_a 4', 'take share_a 4', 'import', 'ack share_a'], left: undefined });
// The importer's own word on storage: saved and read back by the page's own code, whole, full or for another account.
const storeCode = ts.transpileModule(home.slice(home.indexOf('function loadRoster()'), home.indexOf('type PlannedRosterSnapshot =')), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function kept({ full = false, other = false } = {}) {
  const memory = () => { const items = new Map(); return { items, getItem: (key) => items.get(key) ?? null, setItem(key, value) { if (full) throw new Error('synthetic quota'); items.set(key, value); } }; };
  let owner = 'a';
  const localStorage = memory(), sessionStorage = memory();
  localStorage.items.set('startup:a', JSON.stringify({ owner: 'a', cacheSchema: 's', selection: 'explicit', roster: { days: ['before'] } }));
  return vm.runInNewContext(`${storeCode};saveRoster(roster, 'a.pdf');change();rosterIsStored(roster)`, {
    localStorage, sessionStorage, roster: { days: ['now'] }, ROSTER_CACHE_SCHEMA: 's', change() { if (other) owner = 'b'; },
    startupOwner: () => owner, startupKey: () => `startup:${owner}`, startupIntentRevision: () => 1,
    analyzeSafe: () => ({}), neutralCompliance: () => ({}), emptyRoster: () => ({ days: [] }),
    window: { dispatchEvent() {} }, CustomEvent: class {},
  });
}
assert.equal(kept(), true);
assert.equal(kept({ full: true }), false, 'the roster from before is not this one');
assert.equal(kept({ other: true }), false);

console.log('[v14.3.68] OK — PDF compartilhado permanece pendente até ACK, usa handleFile e sincroniza Telegram/plataforma.');
