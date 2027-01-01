import { captureAuthSession } from './authClient';

const TAG = 'crewcheck-local:';

function controlledRegistration(): Promise<ServiceWorkerRegistration> | null {
  try { return navigator.serviceWorker?.controller ? navigator.serviceWorker.ready : null; } catch { return null; }
}

/**
 * Mostra um aviso com a página aberta. `new Notification` lança TypeError no Chrome do Android e em
 * quase todo navegador de celular; nesses casos só o service worker consegue exibir.
 * `true` quer dizer pedido aceito, nunca entrega confirmada.
 */
export function showBrowserNotice(title: string, body: string, tag?: string): boolean {
  if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false;
  try {
    new Notification(title, tag ? { body, tag } : { body });
    return true;
  } catch { /* celular: segue pelo service worker */ }
  const ready = controlledRegistration();
  if (!ready) return false;
  const session = captureAuthSession();
  const localTag = TAG + (tag || `${title}|${body}`);
  void ready.then(async registration => {
    if (!session.isCurrent()) return;
    await registration.showNotification(title, { body, tag: localTag, icon: '/icons/crewcheck-icon-v2.png', data: { route: '/app', local: true, owner: session.owner } });
    // A conta pode ter saído enquanto o sistema exibia o aviso.
    if (!session.isCurrent()) await closeBrowserNotices();
  }).catch(() => undefined);
  return true;
}

/** Fecha só os avisos criados aqui; os do push têm vínculo e limpeza próprios. */
export async function closeBrowserNotices(keepOwner?: string): Promise<void> {
  try {
    const registration = await controlledRegistration();
    for (const notice of await registration?.getNotifications() || [])
      if (notice.tag.startsWith(TAG) && !(keepOwner && notice.data?.owner === keepOwner)) notice.close();
  } catch {}
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Armazenamento bloqueado não pode derrubar a abertura do app.
  const currentOwner = () => { try { return captureAuthSession().owner; } catch { return ''; } };
  let owner = currentOwner();
  // A troca de conta pode ter acontecido com a página fechada.
  void closeBrowserNotices(owner);
  const changed = () => { const next = currentOwner(); if (next !== owner) { owner = next; void closeBrowserNotices(); } };
  window.addEventListener('crewcheck:auth-expired', () => { void closeBrowserNotices(); });
  window.addEventListener('crewcheck:auth-changed', changed);
  window.addEventListener('storage', event => { if (event.key === null || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) changed(); });
}
