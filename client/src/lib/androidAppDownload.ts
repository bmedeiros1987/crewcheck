/**
 * The Android app's WebView drops page downloads without any error, so a file only
 * reaches the phone through the native bridge or through the phone's own browser.
 */
import { crewcheckAuthHeader } from './authClient';

type AndroidHost = {
  /** Apps with the native saver (Android 10+). Returns JSON: {ok, uri}. */
  saveDownload?(fileName: string, mimeType: string, base64: string): string;
  openDownload?(uri: string): boolean;
  openExternal?(url: string): boolean;
};
export type AndroidDelivery = { via: 'device'; open: () => void } | { via: 'browser' };

const RELAY_MAX_BYTES = 12 * 1024 * 1024;

export function androidAppHost(): AndroidHost | null {
  return (window as unknown as { AndroidCrewCheckNative?: AndroidHost }).AndroidCrewCheckNative || null;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(binary);
}

/** iv (12) + AES-GCM(metadata length (4) + metadata + file). The key never leaves the phone. */
async function sealFile(bytes: Uint8Array, name: string, type: string): Promise<{ sealed: Blob; key: string }> {
  const metadata = new TextEncoder().encode(JSON.stringify({ name, type }));
  const plain = new Uint8Array(4 + metadata.length + bytes.length);
  new DataView(plain.buffer).setUint32(0, metadata.length);
  plain.set(metadata, 4);
  plain.set(bytes, 4 + metadata.length);
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return { sealed: new Blob([iv, cipher]), key: toBase64(rawKey).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
}

async function openInPhoneBrowser(host: AndroidHost, bytes: Uint8Array, name: string, type: string): Promise<void> {
  if (bytes.length > RELAY_MAX_BYTES) throw new Error('Arquivo grande demais para esta versão do aplicativo. Baixe pelo site crewcheck.online.');
  const { sealed, key } = await sealFile(bytes, name, type);
  const response = await fetch('/api/downloads', {
    method: 'POST', cache: 'no-store', credentials: 'include',
    headers: crewcheckAuthHeader({ 'content-type': 'application/octet-stream' }), body: sealed,
  });
  const payload = await response.json().catch(() => null) as { ok?: boolean; id?: string; message?: string } | null;
  if (!response.ok || !payload?.id) throw new Error(payload?.message || 'Não consegui preparar o download agora.');
  // The key travels in the fragment, which browsers never send to a server.
  if (!host.openExternal?.(`${window.location.origin}/api/downloads/${payload.id}#${key}`)) throw new Error('Não consegui abrir o navegador do celular.');
}

export async function deliverOnAndroidApp(host: AndroidHost, blob: Blob, fileName: string, options: { localOnly?: boolean } = {}): Promise<AndroidDelivery> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const type = (blob.type || 'application/octet-stream').split(';')[0];
  if (typeof host.saveDownload === 'function') {
    let saved: { ok?: boolean; uri?: string } = {};
    try { saved = JSON.parse(host.saveDownload(fileName, type, toBase64(bytes))); } catch { /* falls back below */ }
    if (saved.ok && saved.uri) return { via: 'device', open: () => { host.openDownload?.(saved.uri!); } };
  }
  if (options.localOnly) throw new Error('Esta versão do aplicativo não salva este arquivo. Atualize o CrewCheck ou use o site crewcheck.online.');
  await openInPhoneBrowser(host, bytes, fileName, type);
  return { via: 'browser' };
}
