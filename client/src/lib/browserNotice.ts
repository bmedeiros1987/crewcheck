import { captureAuthSession } from './authClient';

const TAG = 'crewcheck-local:';
const opaque = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

// Identifica esta página e esta sessão. Nasce a cada abertura e muda em qualquer troca de
// autenticação, mesmo para a mesma conta. Não contém conta, token nem conteúdo do aviso.
let epoch = opaque();
// Chave do aviso → tag aleatória. A chave pode ter dados da escala e fica só na memória.
const tags = new Map<string, string>();
// Avisos de `new Notification` não aparecem em getNotifications; só a referência os fecha.
const desktop = new Set<Notification>();

/**
 * Mostra um aviso com a página aberta. `new Notification` lança TypeError no Chrome do Android e em
 * quase todo navegador de celular; nesses casos só o service worker consegue exibir.
 * `true` quer dizer pedido aceito, nunca entrega confirmada.
 */
export function showBrowserNotice(title: string, body: string, key = `${title}|${body}`): boolean {
  if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false;
  const session = captureAuthSession();
  if (!session.token || !session.owner) return false;
  const admitted = epoch;
  const current = () => admitted === epoch && session.isCurrent();
  let tag = tags.get(key);
  if (!tag) { tag = `${TAG}${epoch}:${opaque()}`; tags.set(key, tag); }
  const localTag = tag;
  try {
    const notice = new Notification(title, { body, tag: localTag });
    desktop.add(notice);
    notice.onclose = () => desktop.delete(notice);
    return true;
  } catch { /* celular: segue pelo service worker */ }
  let ready: Promise<ServiceWorkerRegistration>;
  try {
    if (!navigator.serviceWorker?.controller) return false;
    ready = navigator.serviceWorker.ready;
  } catch { return false; }
  void ready.then(async registration => {
    if (!current()) return;
    await registration.showNotification(title, { body, tag: localTag, icon: '/icons/crewcheck-icon-v2.png', data: { route: '/app', local: true, session: admitted } });
    // A sessão pode ter mudado enquanto o sistema exibia: fecha só este aviso.
    if (!current()) for (const notice of await registration.getNotifications({ tag: localTag })) notice.close();
  }).catch(() => undefined);
  return true;
}

/** Fecha os avisos locais de qualquer outra sessão ou abertura. Os do push têm limpeza própria. */
async function closeForeignNotices(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    for (const notice of await registration?.getNotifications() || [])
      if (notice.tag.startsWith(TAG) && notice.data?.session !== epoch) notice.close();
  } catch {}
}
function closeDesktop(): void {
  for (const notice of desktop) try { notice.close(); } catch {}
  desktop.clear();
}
function endSession(): void {
  epoch = opaque();
  tags.clear();
  closeDesktop();
  void closeForeignNotices();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Sem prova de que a sobra é desta sessão, a abertura fecha tudo que veio antes.
  void closeForeignNotices();
  for (const event of ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired']) window.addEventListener(event, endSession);
  window.addEventListener('storage', event => { if (event.key === null || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) endSession(); });
  // Depois que a página sai, ninguém mais consegue fechar estes.
  window.addEventListener('pagehide', closeDesktop);
}
