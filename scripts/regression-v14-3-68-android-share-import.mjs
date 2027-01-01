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
  const dispatchBody = javaMethodBody(delivery, 'private void send(WebView web,Share share,int to,long left,String offer)');
  expect(/USER_KEY = 'crewcheck_auth_user'/.test(auth) && notifies('clearSession') && !notifies('expireSession') && javaMethodBody(delivery, 'private void watch(int to)').includes("'crewcheck:auth-changed'"), 'Sair ou trocar de conta precisa descartar o PDF que ninguém importou.');
  expect(dispatchBody, 'Não foi possível isolar a entrega.');
  expect(!dispatchBody.includes('confirmed'), 'Android ainda declara sucesso logo após disparar o evento.');
  expect(!dispatchBody.includes('release('), 'Avisar a página não pode soltar o PDF.');
  expect(!/share\.(name|data|hint|owner)|dataBase64|filename/.test(dispatchBody), 'Antes da prova da conta, a página só pode saber que há um PDF.');
  const method = (signature) => { const body = javaMethodBody(delivery, signature); expect(body, `Método ausente: ${signature}`); return body; };
  const ackBody = method('synchronized boolean acknowledge(String received,String receipt,String document,String account,String commit)');
  expect(ackBody.includes('share.receipts.get(receipt)') && ackBody.includes('!grant.matches(received,document,account)') && ackBody.includes('commit.trim().isEmpty()') && ackBody.indexOf('return false') < ackBody.indexOf('late.remove(receipt)') && ackBody.includes('listener.confirmed()'), 'ACK precisa do recibo dado a quem pegou este PDF.');
  expect(delivery.includes('return this.id.equals(id)&&this.document.equals(document)&&this.owner.equals(owner);'), 'O recibo vale só para o seu PDF, a sua página e a sua conta.');
  expect(delivery.split('listener.confirmed(').length === 2 && !delivery.includes('listener::confirmed'), 'Só o ACK confirma.');
  expect(javaMethodBody(delivery, 'private synchronized boolean release(String share)').includes('!waiting.peek().id.equals(share)'), 'ACK de outro PDF não pode liberar este.');
  expect(!delivery.includes('boolean leave('), 'Só o recibo ou a oferta em vigor respondem por um PDF.');
  const take = method('synchronized String take(String received,String document,String offer,String account,boolean agreed)');
  expect(take.includes('offered(received,document,offer)') && take.includes('now.isEmpty()') && take.includes('||share.taken||') && take.includes('SystemClock.elapsedRealtime()>=share.deadline'), 'Só a página atual, com conta confirmada e dentro do prazo, pega o PDF, e uma vez.');
  expect(take.includes('if((share.ask||share.bound().isEmpty())&&!agreed)return "";'), 'Sem dono ou depois de mudar a sessão, só com a escolha da pessoa.');
  expect(javaMethodBody(delivery, 'private Share offered(').includes('!share.offer.isEmpty()&&share.offer.equals(offer)&&fromCurrentPage(document)'), 'Só a oferta em vigor, na página atual, vale.');
  expect(javaMethodBody(delivery, 'private Share granted(').includes('share.taken&&share.receipt.equals(receipt)&&share.epoch==epoch&&fromCurrentPage(document)'), 'O conteúdo só sai com o recibo, na mesma página e na mesma sessão.');
  expect(method('synchronized String describe(').includes('granted(received,receipt,document)') && method('synchronized String read(').includes('granted(received,receipt,document)'), 'Nome e conteúdo só saem depois da permissão.');
  expect(javaMethodBody(delivery, 'private Share granted(').includes('SystemClock.elapsedRealtime()<share.deadline'), 'Passado o prazo, nada mais é lido.');
  expect(delivery.split(/\.hint=(?!=)/).length === 3 && delivery.includes('if(share.bound().isEmpty())share.hint=here;') && delivery.includes('share.ask=here.isEmpty()||!here.equals(share.bound());'), 'O indício de dono é a sessão conhecida antes do compartilhamento.');
  expect(delivery.split(/\bhere=(?!=)/).length === 6 && javaMethodBody(delivery, 'synchronized void pageStarted()').includes('here="";') && method('synchronized boolean session(String document,String account)').includes('if(!fromCurrentPage(document))return false;'), 'Página nova: sessão desconhecida até ela dizer.');
  const hold = method('synchronized boolean hold(String received,String document,String offer)');
  expect(hold.includes('offered(received,document,offer)') && hold.includes('share.taken||now>=share.deadline||now>=share.cap') && hold.includes('Math.min(share.cap,share.end)'), 'Esperar mais só vale para a oferta em vigor, e tem limite.');
  const renew = method('synchronized boolean renew(String document)');
  expect(renew.includes('epoch++;here="";') && renew.includes('share.ask=true;share.offer="";') && renew.includes('!fromCurrentPage(document)'), 'Mudar a sessão encerra a oferta anterior.');
  expect(take.includes('if(!share.bound().isEmpty()&&!share.bound().equals(now)){loseAll();return "";}') && take.includes('if(!IMPORTING.compareAndSet(null,this)){') && take.includes('share.receipts.put(share.receipt=UUID.randomUUID().toString(),new Grant(share.id,document,now))'), 'PDF de uma conta não pode ser pego por outra, e cada entrega tem recibo próprio.');
  const own = method('synchronized String own(String received,String document,String offer,String account)');
  expect(own.includes('if(share.bound().isEmpty()){share.ask=true;return ASK;}') && !/(owner|hint)=/.test(own) && own.includes('loseAll();return REFUSED;'), 'Quem está no aparelho na entrega nunca vira dono; outra conta não recebe.');
  expect(method('synchronized boolean decline(String received,String proof)').includes('!proof.equals(share.taken?share.receipt:share.offer)'), 'Página anterior não pode recusar o PDF da atual.');
  expect(method('synchronized boolean giveBack(String received,String receipt)').includes('!share.taken||!share.receipt.equals(receipt)'), 'Só quem está importando devolve o PDF.');
  const discard = method('synchronized boolean discard(String document)');
  expect(discard.includes('!fromCurrentPage(document)'), 'Página anterior não pode descartar o PDF da atual.');
  expect(discard.includes('epoch++;here="";late.clear();') && discard.includes('loseAll();') && !discard.includes('post('), 'O descarte vale na hora, não depois.');
  const watching = method('private void watch(int to)');
  expect(!/email/.test(dispatchBody + watching) && watching.includes('who()!==seen') && watching.includes('AndroidCrewCheckNative.renewSharedPdfs(d)') && watching.includes("signed()?seen:''") && watching.includes("'crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired','storage'") && dispatchBody.indexOf("if(state==='") < dispatchBody.indexOf('window.__crewcheckPendingNativePdf=payload'), 'A página só recebe o PDF depois de conferida a conta, pelo id e nunca pelo e-mail.');
  expect(method('void reopen(Intent opened,Bundle saved)').includes('restoredOwner=') && method('void offer(String filename,String base64,Intent source)').includes('if(source!=null&&source==restored){share.hint=restoredOwner;share.ask=true;share.end=restoredEnd;'), 'Tela reaberta precisa manter o dono e o prazo.');
  expect(javaMethodBody(delivery, 'private boolean fromCurrentPage(String document)').includes('String.valueOf(current).equals(document)') && delivery.includes('.put("document",String.valueOf(to))'), 'A entrega precisa dizer a que página pertence.');
  const offerBody = javaMethodBody(delivery, 'void offer(String filename,String base64,Intent source)');
  expect(offerBody.includes('elsewhere|=screen.handOver(base64,room)') && offerBody.indexOf('boolean room=!full(base64);') > 0 && javaMethodBody(delivery, 'private boolean handOver(String base64,boolean room)').includes('if(!room)return false;') && offerBody.indexOf('if(elsewhere)') < offerBody.indexOf('waiting.add('), 'PDF em importação em outra tela não pode começar de novo.');
}

const home = read('client/src/pages/Home.tsx');
const android = read('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java');
const delivery = read('android-wrapper/app/src/main/java/com/crewcheck/app/SharedPdfDelivery.java');
const manifest = read('android-wrapper/app/src/main/AndroidManifest.xml');
const chain = read('scripts/v14365/apply.mjs');

expect(home.includes("window.addEventListener('crewcheck:native-pdf'"), 'Home não escuta o PDF compartilhado pelo Android.');
expect(home.includes('await handleFile({ target: { files: [file] } }'), 'PDF compartilhado não reutiliza o fluxo canônico handleFile.');
expect(home.includes('if (!taken || owner !== taken.owner || now.token !== session.token || now.owner !== session.owner) return;') && home.includes("if (imported) native.confirmSharedPdf(shareId, receipt, payload.document, taken?.owner || '', commit);"), 'Cliente só pode confirmar o PDF nativo depois de importar.');
expect(home.includes('else native.declineSharedPdf(shareId, receipt);'), 'Importação cancelada ou com erro precisa ser informada ao Android.');
const importer = home.slice(home.indexOf('async function handleFile(inputEvent:'), home.indexOf('async function copyCurrentSummarySilently('));
const saves = importer.search(/(?<!function )saveRoster\(roster, file\.name\)/);
const marks = importer.indexOf('importWatch.set(roster, shared?.stored);');
const admitted = importer.indexOf('if (shared && !(await shared.admit())) return;');
expect(admitted > importer.indexOf('!decision.ok') && admitted < importer.indexOf('preservePlannedRosterBeforeImport(bundle'), 'O servidor confirma a conta de novo depois da revisão, antes de guardar.');
expect(marks > importer.indexOf('!decision.ok') && marks < saves && saves > 0, 'A importação só conta depois de aceita na revisão, e a partir da gravação.');
expect(home.includes('syncRosterWithTelegramConcierge(roster, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com o Concierge/Telegram.');
expect(home.includes('syncPlatformRoster(roster, newCompliance, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com a plataforma.');

expect(android.includes('intent.getClipData().getItemAt(0).getUri()'), 'Android não aceita URI recebida via ClipData.');
expect(android.includes('sharedPdf.offer(filename, Base64.encodeToString(bytes, Base64.NO_WRAP), source);'), 'PDF compartilhado não passa pela entrega com confirmação.');
expect(/public boolean confirmSharedPdf\(final String shareId, final String receipt, final String document, final String account, final String commit\) \{\s+return sharedPdf\.acknowledge\(shareId, receipt, document, account, commit\);/.test(android), 'Bridge Android não expõe ACK do PDF.');
expect(/public boolean declineSharedPdf\(final String shareId, final String proof\) \{\s+return sharedPdf\.decline\(shareId, proof\);/.test(android), 'Bridge Android não aceita a recusa do PDF.');
expect(!/pendingSharedPdf|Dados recebidos pelo CrewCheck|PDF recebido do Drive/.test(android), 'MainActivity não pode guardar outra cópia nem declarar sucesso por conta própria.');
expect(android.includes('sharedPdf.pageStarted();') && android.includes('sharedPdf.pageReady();'), 'Uma página oficial nova precisa receber o PDF ainda não confirmado.');

nativeContract(delivery);
// Each fence taken away on purpose must be noticed (idea from #1039).
for (const [label, before, after] of [
  ['ACK without the same id', '!waiting.peek().id.equals(share)', 'false'],
  ['ACK of another file, page or account', '!grant.matches(received,document,account)||', ''],
  ['ACK that ignores the page', '&&this.document.equals(document)', ''],
  ['ACK without a stored roster', '||commit==null||commit.trim().isEmpty()', ''],
  ['content sent before the account is known', '.put("offer",offer)', '.put("offer",offer).put("dataBase64",share.data)'],
  ['name sent before the account is known', '.put("offer",offer)', '.put("offer",offer).put("filename",share.name)'],
  ['content after the session changed', 'share.epoch==epoch&&', ''],
  ['content without the receipt', 'share.receipt.equals(receipt)&&share.epoch', 'share.epoch'],
  ['earlier offer still good', 'share.offer.equals(offer)&&', ''],
  ['offer that survives a change of session', 'share.ask=true;share.offer="";', ''],
  ['no question when nobody was signed in', 'if((share.ask||share.bound().isEmpty())&&!agreed)return "";', ''],
  ['whoever is here when it is delivered taken as the one that shared', 'if(share.bound().isEmpty()){share.ask=true;return ASK;}', 'if(share.bound().isEmpty())share.hint=account;'],
  ['what the phone says taken as proof', 'share.hint=here;', 'share.owner=here;'],
  ['session of the page before', 'current++;ready=false;here="";', 'current++;ready=false;'],
  ['no question when the session was not known', 'share.ask=here.isEmpty()||!here.equals(share.bound());', 'share.ask=false;'],
  ['content after its time', '\n            &&SystemClock.elapsedRealtime()<share.deadline?share:null', '?share:null'],
  ['discard that takes effect later', 'if(!waiting.isEmpty())loseAll();', 'main.post(this::abandon);'],
  ['receipts alive after the account changed', 'epoch++;here="";late.clear();', 'here="";late.clear();'],
  ['file taken without an account', 'now.isEmpty()||share.taken||', 'share.taken||'],
  ['file taken by another account', 'if(!share.bound().isEmpty()&&!share.bound().equals(now)){loseAll();return "";}', ''],
  ['two imports at once on two screens', 'if(!IMPORTING.compareAndSet(null,this)){', 'if(false){'],
  ['file taken twice', '||share.taken||', '||'],
  ['file taken after its time', '||SystemClock.elapsedRealtime()>=share.deadline)return "";', ')return "";'],
  ['owner without a session', "signed()?seen:''", 'seen'],
  ['delivery to another account', 'loseAll();return REFUSED;', 'return KNOWN;'],
  ['reopened file without its owner', 'share.hint=restoredOwner;', ''],
  ['success right after sending', 'if(!"true".equals(ran))notDelivered(share,to);', 'listener.confirmed();'],
  ['file released by sending it', 'if(!"true".equals(ran))notDelivered(share,to);', 'release(share.id);'],
  ['take from a page left behind', 'share.offer.equals(offer)&&fromCurrentPage(document)', 'share.offer.equals(offer)'],
  ['refusal from a page left behind', '||!proof.equals(share.taken?share.receipt:share.offer)', ''],
  ['return without the receipt', '!share.receipt.equals(receipt)', 'false'],
  ['any page accepted as current', 'String.valueOf(current).equals(document)', 'true'],
  ['delivery without its page', '.put("document",String.valueOf(to))', ''],
  ['second import on another screen', 'elsewhere|=screen.handOver(base64,room)', 'screen.handOver(base64,room)'],
  ['a copy given up for a screen without room', 'if(!room)return false;', ''],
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
async function share(run, { old = false, ask: asked = false, size = 0, stops, person = 'a', token = 'token-a', receipt = 'receipt', busy = false, after, expiresAt, answer = true, waiting, server, repeat, reviewed, admitted, generation } = {}) {
  const calls = [], listeners = {}, later = [];
  const content = Buffer.from(size ? 'x'.repeat(size) : '%PDF-synthetic').toString('base64');
  // What the new app announces has no name and no content; the old app sends both.
  const payload = old ? { shareId: 'share_a', filename: 'a.pdf', dataBase64: content, ...(expiresAt && { expiresAt }) } : { shareId: 'share_a', document: '4', offer: 'o', ask: asked, expiresAt };
  let allowed = false;
  const auth = { person, token, generation: 0 };
  const log = (name, result) => (...given) => { calls.push([name, ...given].join(' ')); return result; };
  const window = {
    atob, confirm: (text) => { calls.push(`ask ${text.includes('a.pdf') ? 'with its name' : text.match(/\S+@\S+(?=\?)/)[0]}`); return typeof answer === 'function' ? answer(auth) : answer; },
    setTimeout: (work, after) => { if (after < 1000) setTimeout(work, 0); else later.push(work); }, dispatchEvent: (event) => { calls.push('again'); return event; },
    addEventListener: (name, work) => { assert.ok(!listeners[name], 'one watcher for every Home'); listeners[name] = work; },
    __crewcheckPendingNativePdf: waiting || payload,
    AndroidCrewCheckNative: old ? { acknowledgeSharedPdf: log('ack') }
      : { confirmSharedPdf: log('ack', true), declineSharedPdf: log('decline', true), returnSharedPdf: log('return', true), takeSharedPdf: (...given) => { const answer = log('take', repeat && !calls.some((call) => call.startsWith('take')) ? '?' : receipt)(...given); allowed = answer.length > 1; return answer; },
        holdSharedPdf: log('hold', true),
        describeSharedPdf: (...given) => { assert.deepEqual([allowed, ...given], [true, 'share_a', 'receipt', '4'], 'the name only after the receipt'); return JSON.stringify({ filename: 'a.pdf', size: content.length }); },
        readSharedPdf: (...given) => {
          assert.deepEqual([allowed, ...given.slice(0, 3)], [true, 'share_a', 'receipt', '4'], 'the content only after the receipt');
          const from = Number(given[3]);
          if (stops && from) { stops(auth); return ''; }
          return content.slice(from, from + 1024);
        } },
  };
  const sharedImports = new WeakMap();
  const importer = async (request) => {
    calls.push('import');
    assert.equal(request.target.files[0].name, 'a.pdf');
    assert.equal(Buffer.from(await request.target.files[0].arrayBuffer()).toString('base64'), content, 'the same file, whole');
    const stored = await run({ auth, listeners, window, payload, scope, home: () => scope.mount() });
    if (stored === undefined) return;
    const shared = sharedImports.get(request.target.files[0]);
    if (reviewed) reviewed(auth);
    if (!(await shared.admit())) return;
    if (admitted) admitted(auth);
    if (stored !== null) shared.stored(stored, 'commit');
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
      if (auth.other) return { status: 'mismatch' };
      if (!id || auth.revoked) return { status: 'unavailable' };
      return id === auth.person ? { status: 'confirmed', owner: id, email: 'same@example.com', ...(generation && { generation: generation(auth) }) } : { status: 'mismatch' };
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
const held = 'hold share_a 4 o', took = 'take share_a 4 o a false', agreed = 'take share_a 4 o a true', ask = 'ask same@example.com';
const outcome = async (run, options, calls, left, label) => assert.deepEqual(await share(run, options), { calls, left }, label);
await outcome(() => 'a', {}, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'stored for the account of the receipt');
await outcome(() => undefined, {}, [took, 'import', 'decline share_a receipt'], undefined, 'cancelled');
await outcome(() => { throw new Error('synthetic'); }, {}, [took, 'import', 'decline share_a receipt'], undefined, 'failed');
await outcome(() => null, {}, [took, 'import', 'decline share_a receipt'], undefined, 'storage was full');
await outcome(() => 'b', {}, [took, 'import', 'decline share_a receipt'], undefined, 'stored for someone else is not success');
await outcome(() => 'a', { receipt: '?' }, [took, 'again'], 'share_a', 'another screen is importing');
await outcome(() => 'a', { after: ({ listeners }) => { listeners.pagehide(); } }, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'stored, then the page closed');
await outcome(() => 'a', { after: () => { throw new Error('synthetic'); } }, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'stored, then the rest failed');
await outcome(() => 'a', { receipt: '' }, [took], undefined, 'the app no longer holds it');
await outcome(() => 'a', { waiting: { shareId: 'share_b', dataBase64: 'YQ==' } }, [], 'share_b', 'another file took its place');
// Whose it is: the server's word for this token, by id.
await outcome(() => 'a', { token: '' }, [], 'share_a', 'signed out');
await outcome(() => 'a', { token: 'token-b' }, ['again'], 'share_a', 'token of B, stored person A');
await outcome(() => 'a', { token: 'revoked' }, [held, 'again'], 'share_a', 'revoked, or no connection');
await outcome(() => 'new-a', { person: 'new-a', token: 'token-new-a', receipt: '' }, ['take share_a 4 o new-a false'], undefined, 'deleted and made again with the same e-mail: the app compares ids');
await outcome(() => 'a', { server: ({ auth }) => { auth.generation += 1; } }, ['again'], 'share_a', 'away and back to A, with the same token, while the server answered');
await outcome(() => 'a', { server: ({ window }) => { delete window.__crewcheckPendingNativePdf; } }, [], undefined, 'dropped while the server answered');
await outcome(() => 'a', { busy: 'review' }, [held, 'again'], 'share_a', 'another import under review is not cancelled');
await outcome(() => 'a', { server: ({ nativePdfBusy }) => { nativePdfBusy.current = true; } }, ['again'], 'share_a', 'another import began while the server answered');
await outcome(() => 'a', { busy: true, expiresAt: 1 }, [held, 'again'], 'share_a', 'kept while the app keeps it');
await outcome(() => 'a', { token: 'token-b', expiresAt: 1 }, [], undefined, 'nothing is kept in the page past its time');
// Shared with nobody signed in: asked, by the account's name only.
await outcome(() => 'a', { ask: true }, [held, ask, agreed, 'import', 'ack share_a receipt 4 a commit'], undefined, 'accepted');
await outcome(() => 'a', { ask: true, answer: (auth) => { auth.revoked = true; return true; } }, [held, ask, held, 'again'], 'share_a', 'login revoked by the server while the question was open');
await outcome(() => 'a', { ask: true, repeat() {} }, [held, ask, agreed, agreed, 'import', 'ack share_a receipt 4 a commit'], undefined, 'accepted once while another screen imports');
await outcome(() => 'a', { ask: true, repeat: (auth) => { auth.generation += 1; } }, [held, ask, agreed, held, ask, agreed, 'import', 'ack share_a receipt 4 a commit'], undefined, 'another sign-in is asked again');
await outcome(() => 'a', { ask: true, answer: false }, [held, ask, 'decline share_a o'], undefined, 'not wanted');
await outcome(() => 'a', { ask: true, answer: (auth) => { auth.token = 'token-b'; return true; } }, [held, ask, 'again'], 'share_a', 'account changed on another screen while asking');
await outcome(() => 'a', { size: 5000 }, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'in pieces');
await outcome(() => 'a', { size: 5000, stops() {} }, [took, 'decline share_a receipt'], undefined, 'half a file is not a file');
await outcome(() => 'a', { size: 5000, stops: (auth) => { auth.generation += 1; } }, [took, 'return share_a receipt'], undefined, 'session changed halfway through the content');
await outcome(() => 'a', { person: 'b', token: 'token-b', receipt: '' }, ['take share_a 4 o b false'], undefined, 'another account gets nothing to read');
// The session ends during the import.
const ends = (stored) => ({ auth }) => { auth.generation += 1; auth.token = ''; return stored; };
await outcome(ends(undefined), {}, [took, 'import', 'return share_a receipt'], undefined, 'given back for the same person');
await outcome(ends('a'), {}, [took, 'import', 'return share_a receipt'], undefined, 'ended before it was stored: not stored');
// The review may take long: the server answers again before anything is stored.
await outcome(() => 'a', { reviewed: (auth) => { auth.revoked = true; } }, [took, 'import', 'return share_a receipt'], undefined, 'revoked, or no connection, after the review');
await outcome(() => 'a', { reviewed: (auth) => { auth.other = true; } }, [took, 'import', 'decline share_a receipt'], undefined, 'the server names someone else after the review');
await outcome(() => 'a', { admitted: (auth) => { auth.generation += 1; } }, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'stored, with a notice of the same sign-in just before: done, not offered again');
await outcome(() => 'a', { admitted: (auth) => { auth.generation += 1; auth.token = 'token-new'; } }, [took, 'import', 'return share_a receipt'], undefined, 'another sign-in just before it was stored');
await outcome(() => 'a', { generation: () => 'g1' }, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'same generation');
await outcome(() => 'a', { generation: (auth) => auth.made || 'g1', reviewed: (auth) => { auth.made = 'g2'; } }, [took, 'import', 'decline share_a receipt'], undefined, 'account made again under the same id during the review');
await outcome(() => 'a', { ask: true, generation: (auth) => auth.made || 'g1', answer: (auth) => { auth.made = 'g2'; return true; } }, [held, ask, 'again'], 'share_a', 'account made again while the question was open');
await outcome(({ auth }) => { Object.assign(auth, { person: 'b', token: 'token-b' }); return 'b'; }, {}, [took, 'import', 'return share_a receipt'], undefined, 'another account: no success');
await outcome(({ listeners }) => { listeners.pagehide(); }, {}, [took, 'import'], 'share_a', 'page closed during the review');
await outcome(async ({ home, payload, listeners }) => { await home()(payload); listeners.pagehide(); }, {}, [took, 'import', 'again'], 'share_a', 'Home mounted again, then the page closed');
await outcome(() => 'a', { server: async ({ window, scope }) => { await scope.mount()(window.__crewcheckPendingNativePdf); } }, [took, 'import', 'ack share_a receipt 4 a commit'], undefined, 'two Homes, one import');
// The apps already installed keep their contract.
await outcome(() => 'a', { old: true }, [ask, 'import', 'ack share_a'], undefined, 'old app: asked, and for the account the server names');
await outcome(({ listeners }) => { listeners.pagehide(); }, { old: true }, [ask, 'import', 'ack share_a'], undefined, 'no copy of the file stays in a page that was left');
await outcome(() => undefined, { old: true }, [ask, 'import', 'ack share_a'], undefined, 'old app, cancelled');
await outcome(() => 'a', { old: true, answer: false }, [ask, 'ack share_a'], undefined, 'old app, not wanted');
await outcome(() => 'a', { old: true, reviewed: (auth) => { auth.revoked = true; } }, [ask, 'import', 'again'], 'share_a', 'old app, no connection after the review: kept for a retry');
await outcome(() => 'a', { old: true, reviewed: (auth) => { auth.other = true; } }, [ask, 'import', 'ack share_a'], undefined, 'old app, the server names someone else after the review');
await outcome(() => 'a', { old: true, token: '' }, [], 'share_a', 'old app, signed out: it waits for the sign-in');
await outcome(() => 'a', { old: true, token: 'token-b' }, ['again'], 'share_a', 'old app, token of B with A stored');
await outcome(() => 'a', { old: true, expiresAt: 1 }, [], undefined, 'old app, past its time in the page');
// The page that holds a whole file lets go of it when the account changes, on any screen.
const keeper = read('client/src/lib/pwaSharedPdfRuntime.ts');
const dropCode = ts.transpileModule(`${keeper.slice(keeper.indexOf('function dropOnAccountChange()'), keeper.indexOf("if (typeof window !== 'undefined')"))}dropOnAccountChange();`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
for (const [from, to, file, kept] of [['a', 'b', { dataBase64: 'x' }, false], ['a', '', { dataBase64: 'x' }, false], ['', 'a', { dataBase64: 'x' }, true], ['a', 'a', { dataBase64: 'x' }, true], ['a', 'b', { shareId: 's' }, true], ['@a', 'a', { dataBase64: 'x' }, true], ['@a', '@a', { dataBase64: 'x' }, true], ['@a', '@b', { dataBase64: 'x' }, false], ['@a', 'b', { dataBase64: 'x' }, false], ['a', '@a', { dataBase64: 'x' }, false]]) {
  let person = from;
  const works = {}, page = { __crewcheckPendingNativePdf: file, addEventListener: (name, work) => { works[name] = work; } };
  vm.runInNewContext(dropCode, { window: page, getStoredUser: () => (person ? { ...(person[0] !== '@' && { id: person }), email: `${person.replace('@', '')}@example.com` } : null) });
  assert.deepEqual(Object.keys(works), ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'storage']);
  person = to; works['crewcheck:auth-changed']();
  assert.equal(Boolean(page.__crewcheckPendingNativePdf), kept, `${from} to ${to}`);
}
// The importer's own word on storage: saved and read back by the page's own code, whole, full or for another account.
const storeCode = ts.transpileModule(home.slice(home.indexOf('function loadRoster()'), home.indexOf('type PlannedRosterSnapshot =')), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function kept({ full = false, other = false } = {}) {
  const memory = () => { const items = new Map(); return { items, getItem: (key) => items.get(key) ?? null, setItem(key, value) { if (full) throw new Error('synthetic quota'); items.set(key, value); } }; };
  let owner = 'a';
  const localStorage = memory(), sessionStorage = memory();
  localStorage.items.set('startup:a', JSON.stringify({ owner: 'a', cacheSchema: 's', selection: 'explicit', roster: { days: ['before'] } }));
  return vm.runInNewContext(`${storeCode};saveRoster(roster, 'a.pdf');change();storedRosterCommit(roster)`, {
    localStorage, sessionStorage, roster: { days: ['now'] }, ROSTER_CACHE_SCHEMA: 's', change() { if (other) owner = 'b'; },
    startupOwner: () => owner, startupKey: () => `startup:${owner}`, startupIntentRevision: () => 1,
    analyzeSafe: () => ({}), neutralCompliance: () => ({}), emptyRoster: () => ({ days: [] }),
    window: { dispatchEvent() {} }, CustomEvent: class {},
  });
}
assert.match(kept(), /^\d+:[0-9a-f]+$/);
assert.equal(kept({ full: true }), '', 'the roster from before is not this one');
assert.equal(kept({ other: true }), '');

console.log('[v14.3.68] OK — PDF compartilhado permanece pendente até ACK, usa handleFile e sincroniza Telegram/plataforma.');
