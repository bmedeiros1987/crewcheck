import { toast } from 'sonner';
import { androidAppHost, deliverOnAndroidApp, type DeliveryOptions } from './androidAppDownload';

function downloadName(fileName: string): string {
  const safeName = fileName.replace(/[\\/\u0000-\u001f\u007f]/g, '_') || 'CrewCheck-documento';
  const dot = safeName.lastIndexOf('.');
  const extension = dot > 0 && safeName.length - dot < 180 ? safeName.slice(dot) : '';
  return safeName.length > 180 ? safeName.slice(0, 180 - extension.length) + extension : safeName;
}

function browserDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.rel = 'noopener';
  anchor.hidden = true;
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    anchor.remove();
  }
  // Download navigation may consume the Blob after click() has returned.
  // Keep its URL alive; immediate revocation loses that race on some clients.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Saves a file to the device's Downloads and tells the user where it went, so callers
 * show no message of their own. Resolves false when it could not be saved (already told)
 * or when the account or the caller's own guard changed meanwhile (nothing is exported).
 * In a browser a click is not a receipt: the message says the download started.
 */
export function requestBlobDownload(blob: Blob, fileName: string, options: DeliveryOptions = {}): Promise<boolean> {
  if (!blob.size) throw new Error('O arquivo está vazio. Gere o documento novamente.');
  const name = downloadName(fileName);
  const host = androidAppHost();
  if (!host) {
    browserDownload(blob, name);
    toast.success('Download iniciado', { description: `${name} fica na pasta Downloads do aparelho.` });
    return Promise.resolve(true);
  }
  return deliverOnAndroidApp(host, blob, name, options).then((delivery) => {
    if (delivery.via === 'cancelled') return false;
    if (delivery.via === 'device') toast.success('Salvo em Downloads', { description: name, duration: 10_000, action: { label: 'Abrir', onClick: delivery.open } });
    else toast.message('O navegador do celular vai salvar o arquivo', { description: `${name} fica na pasta Downloads.`, duration: 10_000 });
    return true;
  }, (error) => {
    toast.error(error instanceof Error ? error.message : 'Não consegui salvar o arquivo.');
    return false;
  });
}
