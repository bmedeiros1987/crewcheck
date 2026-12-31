import fs from 'node:fs';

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

const home = read('client/src/pages/Home.tsx');
const android = read('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java');
const delivery = read('android-wrapper/app/src/main/java/com/crewcheck/app/SharedPdfDelivery.java');
const manifest = read('android-wrapper/app/src/main/AndroidManifest.xml');
const chain = read('scripts/v14365/apply.mjs');

expect(home.includes("window.addEventListener('crewcheck:native-pdf'"), 'Home não escuta o PDF compartilhado pelo Android.');
expect(home.includes('await handleFile({ target: { files: [file] } }'), 'PDF compartilhado não reutiliza o fluxo canônico handleFile.');
expect(home.includes('answerNativePdf(shareId, imported === true);') && home.includes('else native?.acknowledgeSharedPdf?.(shareId);'), 'Cliente só pode confirmar o PDF nativo depois de importar.');
expect(home.includes('if (!imported && native?.declineSharedPdf) native.declineSharedPdf(shareId);'), 'Importação cancelada ou com erro precisa ser informada ao Android.');
const importer = home.slice(home.indexOf('async function handleFile(inputEvent:'), home.indexOf('async function copyCurrentSummarySilently('));
expect(importer.split('return true;').length === 2 && /setLocation\('\/result'\);\s+return true;\s+\} catch/.test(importer), 'Só o fim da importação conta como sucesso.');
expect(home.includes('syncRosterWithTelegramConcierge(roster, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com o Concierge/Telegram.');
expect(home.includes('syncPlatformRoster(roster, newCompliance, file.name)'), 'Fluxo canônico deixou de sincronizar a escala com a plataforma.');

expect(android.includes('intent.getClipData().getItemAt(0).getUri()'), 'Android não aceita URI recebida via ClipData.');
expect(android.includes('sharedPdf.offer(filename, Base64.encodeToString(bytes, Base64.NO_WRAP));'), 'PDF compartilhado não passa pela entrega com confirmação.');
expect(/public boolean acknowledgeSharedPdf\(final String shareId\) \{\s+return sharedPdf\.acknowledge\(shareId\);/.test(android), 'Bridge Android não expõe ACK do PDF.');
expect(/public boolean declineSharedPdf\(final String shareId\) \{\s+return sharedPdf\.decline\(shareId\);/.test(android), 'Bridge Android não aceita a recusa do PDF.');
expect(!/pendingSharedPdf|Dados recebidos pelo CrewCheck|PDF recebido do Drive/.test(android), 'MainActivity não pode guardar outra cópia nem declarar sucesso por conta própria.');
expect(android.includes('sharedPdf.pageStarted();') && android.includes('sharedPdf.pageReady();'), 'Uma página oficial nova precisa receber o PDF ainda não confirmado.');

expect(delivery.includes('.put("shareId",sending)'), 'Payload nativo não envia shareId.');
const dispatchBody = javaMethodBody(delivery, 'private void deliver()');
expect(dispatchBody, 'Não foi possível isolar a entrega.');
expect(!dispatchBody.includes('confirmed'), 'Android ainda declara sucesso logo após disparar o evento.');
expect(dispatchBody.split('release(').length === 2 && dispatchBody.includes('if(release(sending))listener.problem(TOO_LARGE);'), 'Só a falta de memória pode soltar o PDF antes do ACK, e com aviso.');
const ackBody = javaMethodBody(delivery, 'boolean acknowledge(String received)');
expect(ackBody.includes('!release(received.trim())') && ackBody.includes('listener::confirmed'), 'ACK precisa liberar o PDF com a mesma identidade antes de confirmar.');
expect(delivery.split('listener::confirmed').length === 2 && !delivery.includes('listener.confirmed'), 'Só o ACK confirma.');
expect(javaMethodBody(delivery, 'private synchronized boolean release(String share)').includes('!id.equals(share)'), 'ACK de outro PDF não pode liberar este.');

expect(manifest.includes('android:mimeType="application/pdf"'), 'Manifest perdeu suporte a application/pdf.');
expect(manifest.includes('android:mimeType="application/octet-stream"'), 'Manifest não aceita compartilhadores que enviam PDF como octet-stream.');
expect(chain.includes("await import('../v14368/apply.mjs');"), 'Hotfix v14.3.68 não está na preparação canônica.');

console.log('[v14.3.68] OK — PDF compartilhado permanece pendente até ACK, usa handleFile e sincroniza Telegram/plataforma.');
