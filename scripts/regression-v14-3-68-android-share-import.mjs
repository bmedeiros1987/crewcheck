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
  const method = (signature) => { const body = javaMethodBody(delivery, signature); expect(body, `Método ausente: ${signature}`); return body; };
  const ackBody = method('synchronized boolean acknowledge(String received,String receipt)');
  expect(ackBody.includes('share.receipts.contains(receipt)&&release(share.id)') && ackBody.includes('receipt.isEmpty()') && ackBody.includes('listener.confirmed()'), 'ACK precisa do recibo dado a quem pegou este PDF.');
  expect(delivery.split('listener.confirmed(').length === 2 && !delivery.includes('listener::confirmed'), 'Só o ACK confirma.');
  expect(javaMethodBody(delivery, 'private synchronized boolean release(String share)').includes('!waiting.peek().id.equals(share)'), 'ACK de outro PDF não pode liberar este.');
  expect(method('synchronized boolean leave(String received)').includes('!share.receipts.isEmpty()') && !method('synchronized boolean leave(String received)').includes('confirmed'), 'O site antigo solta o PDF, mas não declara sucesso.');
  const take = method('synchronized String take(String received,String document,String account)');
  expect(take.includes('!fromCurrentPage(document)') && take.includes('now.isEmpty()') && take.includes('||share.taken||') && take.includes('SystemClock.elapsedRealtime()>=share.deadline'), 'Só a página atual, com conta confirmada e dentro do prazo, pega o PDF, e uma vez.');
  expect(take.includes('if(!share.owner.isEmpty()&&!share.owner.equals(now)){loseAll();return "";}') && take.includes('if(!IMPORTING.compareAndSet(null,this)){') && take.includes('share.receipts.add(share.receipt=UUID.randomUUID().toString())'), 'PDF de uma conta não pode ser pego por outra, e cada entrega tem recibo próprio.');
  const own = method('synchronized String own(String received,String document,String account,boolean signedIn)');
  expect(own.includes('if(share.fresh&&share.born==current&&signedIn&&share.owner.isEmpty())share.owner=now;') && own.includes('share.fresh=false;') && own.includes('loseAll();return REFUSED;'), 'Só a primeira página, com sessão, diz de quem é o PDF; outra conta não o recebe.');
  expect(method('synchronized boolean decline(String received,String proof)').includes('share.taken?proof.equals(share.receipt):fromCurrentPage(proof)'), 'Página anterior não pode recusar o PDF da atual.');
  expect(method('synchronized boolean giveBack(String received,String receipt)').includes('!share.taken||!share.receipt.equals(receipt)'), 'Só quem está importando devolve o PDF.');
  expect(method('synchronized boolean discard(String document)').includes('!fromCurrentPage(document)'), 'Página anterior não pode descartar o PDF da atual.');
  expect(!dispatchBody.includes('email') && dispatchBody.includes('if(now===seen)return;') && dispatchBody.indexOf("payload.owner==='") < dispatchBody.indexOf('window.__crewcheckPendingNativePdf=payload'), 'A página só recebe o PDF depois de conferida a conta, pelo id e nunca pelo e-mail.');
  expect(method('void reopen(Intent opened,Bundle saved)').includes('restoredOwner=') && method('void offer(String filename,String base64,Intent source)').includes('if(!share.fresh){share.owner=restoredOwner;share.end=restoredEnd;'), 'Tela reaberta precisa manter o dono e o prazo.');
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
expect(home.includes('owner.toLowerCase() !== session.owner') && home.includes('if (imported) native.confirmSharedPdf(shareId, receipt);'), 'Cliente só pode confirmar o PDF nativo depois de importar.');
expect(home.includes('else native.declineSharedPdf(shareId, receipt);'), 'Importação cancelada ou com erro precisa ser informada ao Android.');
const importer = home.slice(home.indexOf('async function handleFile(inputEvent:'), home.indexOf('async function copyCurrentSummarySilently('));
const saves = importer.search(/(?<!function )saveRoster\(roster, file\.name\)/);
const marks = importer.indexOf('importWatch.set(roster, sharedImports.get(file));');
expect(marks > importer.indexOf('!decision.ok') && marks < saves && saves > 0, 'A importação só conta depois de aceita na revisão, e a partir da gravação.');
expect(home.includes('syncRosterWithTelegramConcierge(roster, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com o Concierge/Telegram.');
expect(home.includes('syncPlatformRoster(roster, newCompliance, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com a plataforma.');

expect(android.includes('intent.getClipData().getItemAt(0).getUri()'), 'Android não aceita URI recebida via ClipData.');
expect(android.includes('sharedPdf.offer(filename, Base64.encodeToString(bytes, Base64.NO_WRAP), source);'), 'PDF compartilhado não passa pela entrega com confirmação.');
expect(/public boolean confirmSharedPdf\(final String shareId, final String receipt\) \{\s+return sharedPdf\.acknowledge\(shareId, receipt\);/.test(android), 'Bridge Android não expõe ACK do PDF.');
expect(/public boolean declineSharedPdf\(final String shareId, final String proof\) \{\s+return sharedPdf\.decline\(shareId, proof\);/.test(android), 'Bridge Android não aceita a recusa do PDF.');
expect(!/pendingSharedPdf|Dados recebidos pelo CrewCheck|PDF recebido do Drive/.test(android), 'MainActivity não pode guardar outra cópia nem declarar sucesso por conta própria.');
expect(android.includes('sharedPdf.pageStarted();') && android.includes('sharedPdf.pageReady();'), 'Uma página oficial nova precisa receber o PDF ainda não confirmado.');

nativeContract(delivery);
// Each fence taken away on purpose must be noticed (idea from #1039).
for (const [label, before, after] of [
  ['ACK without the same id', '!waiting.peek().id.equals(share)', 'false'],
  ['ACK without a receipt of this file', 'share.receipts.contains(receipt)&&', ''],
  ['file taken without an account', 'now.isEmpty()||share.taken', 'share.taken'],
  ['file taken by another account', 'if(!share.owner.isEmpty()&&!share.owner.equals(now)){loseAll();return "";}', ''],
  ['two imports at once on two screens', 'if(!IMPORTING.compareAndSet(null,this)){', 'if(false){'],
  ['file taken twice', '||share.taken||', '||'],
  ['file taken after its time', '||SystemClock.elapsedRealtime()>=share.deadline)return "";', ')return "";'],
  ['owner without a session', 'share.born==current&&signedIn&&', 'share.born==current&&'],
  ['owner given by a page that came later', 'share.fresh&&share.born==current&&', 'share.fresh&&'],
  ['owner changed by a later page', 'share.fresh=false;', ''],
  ['delivery to another account', 'loseAll();return REFUSED;', 'return share.owner;'],
  ['reopened file without its owner', 'share.owner=restoredOwner;', ''],
  ['success right after sending', 'if(!"true".equals(ran))notDelivered(share,to);', 'listener.confirmed();'],
  ['file released by sending it', 'if(!"true".equals(ran))notDelivered(share,to);', 'release(share.id);'],
  ['take from a page left behind', 'if(share==null||!fromCurrentPage(document)||now', 'if(share==null||now'],
  ['refusal from a page left behind', 'proof.equals(share.receipt):fromCurrentPage(proof)', 'true:true'],
  ['return without the receipt', '!share.receipt.equals(receipt)', 'false'],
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
const code = ts.transpileModule(`function mount(){${effect}return Object.assign(consumeNativePdf,{stop(){alive=false;}});}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
// Synthetic app, server and importer. `person` and `token` are the two values stored on the phone; the server knows whose each token is.
async function share(run, { old = false, owner = 'a', person = 'a', token = 'token-a', receipt = 'receipt', busy = false, after, expiresAt, answer = true, waiting, server, repeat } = {}) {
  const calls = [], listeners = {}, later = [];
  const payload = { shareId: 'share_a', filename: 'a.pdf', dataBase64: Buffer.from('%PDF-synthetic').toString('base64'), document: '4', owner, expiresAt };
  const auth = { person, token, generation: 0 };
  const log = (name, result) => (...given) => { calls.push([name, ...given].join(' ')); return result; };
  const window = {
    atob, confirm: (text) => { calls.push(`ask ${text.includes('a.pdf') ? 'with its name' : text.match(/\S+@\S+(?=\?)/)[0]}`); return typeof answer === 'function' ? answer(auth) : answer; },
    setTimeout: (work, after) => { if (after < 1000) setTimeout(work, 0); else later.push(work); }, dispatchEvent: (event) => { calls.push('again'); return event; },
    addEventListener: (name, work) => { assert.ok(!listeners[name], 'one watcher for every Home'); listeners[name] = work; },
    __crewcheckPendingNativePdf: waiting || payload,
    AndroidCrewCheckNative: old ? { acknowledgeSharedPdf: log('ack') }
      : { confirmSharedPdf: log('ack', true), declineSharedPdf: log('decline', true), returnSharedPdf: log('return', true), takeSharedPdf: (...given) => log('take', repeat && !calls.some((call) => call.startsWith('take')) ? '?' : receipt)(...given) },
  };
  const sharedImports = new WeakMap();
  const importer = async (request) => {
    calls.push('import');
    const stored = await run({ auth, listeners, window, payload, scope, home: () => scope.mount() });
    if (stored === undefined) return;
    if (stored !== null) sharedImports.get(request.target.files[0])(stored);
    if (after) await after({ auth, listeners });
  };
  const nativePdfBusy = { current: busy };
  const scope = vm.createContext({ rosterChoicePending: () => Boolean(nativePdfBusy.current),
    window, File, Uint8Array, CustomEvent: class { constructor(name, init) { Object.assign(this, { type: name }, init); } }, sharedImports, handleFile: importer,
    setView() {}, toast: { message() {}, error() {} },
    captureAuthSession: () => { const now = { ...auth }; return { token: now.token, owner: String(now.person).toLowerCase(), isCurrent: () => now.token === auth.token && now.person === auth.person && now.generation === auth.generation }; },
    confirmDeletionOwner: async (session) => {
      const at = auth.generation, id = { 'token-a': 'a', 'token-b': 'b', 'token-new-a': 'new-a' }[session.token];
      if (server) await server({ auth, window, scope, nativePdfBusy });
      if (at !== auth.generation) return { status: 'changed' };
      if (!id) return { status: 'unavailable' };
      return id === auth.person ? { status: 'confirmed', owner: id, email: 'same@example.com' } : { status: 'mismatch' };
    },
  });
  vm.runInContext(code, scope);
  const first = scope.mount();
  await first(payload);
  if (repeat) { repeat(auth); await first(payload); }
  await new Promise((done) => setTimeout(done, 5));
  // The retry asks again only while this file is still the one waiting.
  for (const work of later) work();
  return { calls, left: window.__crewcheckPendingNativePdf?.shareId };
}
const took = 'take share_a 4 a', ask = 'ask same@example.com';
const outcome = async (run, options, calls, left, label) => assert.deepEqual(await share(run, options), { calls, left }, label);
await outcome(() => 'a', {}, [took, 'import', 'ack share_a receipt'], undefined, 'stored for the account of the receipt');
await outcome(() => undefined, {}, [took, 'import', 'decline share_a receipt'], undefined, 'cancelled');
await outcome(() => { throw new Error('synthetic'); }, {}, [took, 'import', 'decline share_a receipt'], undefined, 'failed');
await outcome(() => null, {}, [took, 'import', 'decline share_a receipt'], undefined, 'storage was full');
await outcome(() => 'b', {}, [took, 'import', 'decline share_a receipt'], undefined, 'stored for someone else is not success');
await outcome(() => 'a', { receipt: '?' }, [took, 'again'], 'share_a', 'another screen is importing');
await outcome(() => 'a', { after: ({ listeners }) => { listeners.pagehide(); } }, [took, 'import', 'ack share_a receipt'], undefined, 'stored, then the page closed');
await outcome(() => 'a', { after: () => { throw new Error('synthetic'); } }, [took, 'import', 'ack share_a receipt'], undefined, 'stored, then the rest failed');
await outcome(() => 'a', { receipt: '' }, [took], undefined, 'the app no longer holds it');
await outcome(() => 'a', { waiting: { shareId: 'share_b', dataBase64: 'YQ==' } }, [], 'share_b', 'another file took its place');
// Whose it is: the server's word for this token, by id.
await outcome(() => 'a', { token: '' }, [], 'share_a', 'signed out');
await outcome(() => 'a', { token: 'token-b' }, ['again'], 'share_a', 'token of B, stored person A');
await outcome(() => 'a', { token: 'revoked' }, ['again'], 'share_a', 'revoked, or no connection');
await outcome(() => 'new-a', { person: 'new-a', token: 'token-new-a', receipt: '' }, ['take share_a 4 new-a'], undefined, 'deleted and made again with the same e-mail: the app compares ids');
await outcome(() => 'a', { server: ({ auth }) => { auth.generation += 1; } }, ['again'], 'share_a', 'away and back to A, with the same token, while the server answered');
await outcome(() => 'a', { server: ({ window }) => { delete window.__crewcheckPendingNativePdf; } }, [], undefined, 'dropped while the server answered');
await outcome(() => 'a', { busy: 'review' }, ['again'], 'share_a', 'another import under review is not cancelled');
await outcome(() => 'a', { server: ({ nativePdfBusy }) => { nativePdfBusy.current = true; } }, ['again'], 'share_a', 'another import began while the server answered');
await outcome(() => 'a', { busy: true, expiresAt: 1 }, [], undefined, 'nothing is kept in the page past its time');
// Shared with nobody signed in: asked, by the account's name only.
await outcome(() => 'a', { owner: '' }, [ask, took, 'import', 'ack share_a receipt'], undefined, 'accepted');
await outcome(() => 'a', { owner: '', repeat() {} }, [ask, took, took, 'import', 'ack share_a receipt'], undefined, 'accepted once while another screen imports');
await outcome(() => 'a', { owner: '', repeat: (auth) => { auth.generation += 1; } }, [ask, took, ask, took, 'import', 'ack share_a receipt'], undefined, 'another sign-in is asked again');
await outcome(() => 'a', { owner: '', answer: false }, [ask, 'decline share_a 4'], undefined, 'not wanted');
await outcome(() => 'a', { owner: '', answer: (auth) => { auth.token = 'token-b'; return true; } }, [ask, 'again'], 'share_a', 'account changed on another screen while asking');
// The session ends during the import.
const ends = (stored) => ({ auth }) => { auth.generation += 1; auth.token = ''; return stored; };
await outcome(ends(undefined), {}, [took, 'import', 'return share_a receipt'], undefined, 'given back for the same person');
await outcome(ends('a'), {}, [took, 'import', 'ack share_a receipt'], undefined, 'stored before it ended: done');
await outcome(({ auth }) => { Object.assign(auth, { person: 'b', token: 'token-b' }); return 'b'; }, {}, [took, 'import', 'return share_a receipt'], undefined, 'another account: no success');
await outcome(({ listeners }) => { listeners.pagehide(); }, {}, [took, 'import'], 'share_a', 'page closed during the review');
await outcome(async ({ home, payload, listeners }) => { await home()(payload); listeners.pagehide(); }, {}, [took, 'import', 'again'], 'share_a', 'Home mounted again, then the page closed');
await outcome(() => 'a', { server: async ({ window, scope }) => { await scope.mount()(window.__crewcheckPendingNativePdf); } }, [took, 'import', 'ack share_a receipt'], undefined, 'two Homes, one import');
// The apps already installed keep their contract.
await outcome(() => 'a', { old: true }, ['import', 'ack share_a'], undefined, 'old app');
await outcome(() => undefined, { old: true }, ['import', 'ack share_a'], undefined, 'old app, cancelled');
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
