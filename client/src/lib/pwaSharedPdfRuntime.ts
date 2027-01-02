import { getStoredUser } from './authClient';

const SHARED_PDF_QUERY = 'crewcheckSharedPdf';
const SHARED_PDF_ROUTE = '/__crewcheck_shared_pdf/';

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return window.btoa(binary);
}

async function consumePwaSharedPdf() {
  const url = new URL(window.location.href);
  const shareId = String(url.searchParams.get(SHARED_PDF_QUERY) || '').trim();
  if (!shareId) return;

  try {
    const response = await fetch(`${SHARED_PDF_ROUTE}${encodeURIComponent(shareId)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error('shared_pdf_unavailable');

    const blob = await response.blob();
    if (!blob.size || blob.size > 20 * 1024 * 1024) throw new Error('shared_pdf_invalid_size');

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const signature = new TextDecoder('ascii').decode(bytes.subarray(0, 5));
    if (signature !== '%PDF-') throw new Error('shared_pdf_invalid_signature');

    const encodedName = response.headers.get('x-crewcheck-filename') || '';
    let filename = 'CrewCheck-escala.pdf';
    try {
      filename = decodeURIComponent(encodedName) || filename;
    } catch {}
    if (!filename.toLowerCase().endsWith('.pdf')) filename = `${filename}.pdf`;

    const payload = {
      sourceFileName: filename,
      shareId: `pwa:${shareId}`,
      dataBase64: bytesToBase64(bytes),
    };

    (window as any).__crewcheckPendingNativePdf = payload;
    window.dispatchEvent(new CustomEvent('crewcheck:native-pdf', { detail: payload }));

    url.searchParams.delete(SHARED_PDF_QUERY);
    url.searchParams.delete('crewcheckShareError');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    (window as any).__crewcheckPwaShareError = 'Não consegui abrir o PDF compartilhado. Abra Importar escala e tente novamente.';
    window.dispatchEvent(new CustomEvent('crewcheck:pwa-share-error', {
      detail: { message: (window as any).__crewcheckPwaShareError },
    }));
    url.searchParams.delete(SHARED_PDF_QUERY);
    url.searchParams.set('view', 'import');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

/** Outside the newer app the page holds the whole file: signing out or another account drops it here, on any screen. */
function dropOnAccountChange() {
  const who = () => ({ id: String(getStoredUser()?.id || '').trim(), email: String(getStoredUser()?.email || '').trim().toLowerCase() });
  let seen = who();
  const moved = () => {
    const before = seen;
    seen = who();
    // A login from before the ids gets its id later: the same e-mail is then the same person. The server still has the last word.
    const other = before.id ? before.id !== seen.id : Boolean(before.email) && before.email !== seen.email;
    if (other && (window as any).__crewcheckPendingNativePdf?.dataBase64) delete (window as any).__crewcheckPendingNativePdf;
  };
  for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'storage']) window.addEventListener(name, moved);
}

if (typeof window !== 'undefined') {
  dropOnAccountChange();
  window.setTimeout(() => { void consumePwaSharedPdf(); }, 0);
}
