import { captureAuthSession, captureConfirmedGetMe, getMe, getStoredUser } from './authClient';

const TAG = 'crewcheck-local:';
const opaque = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
type Epoch = { id: string; born: number; lock: Capability; held: Promise<unknown>; release: () => void };
/** `yes` só depois de funcionar de fato; a API existir não basta. */
type Capability = 'pending' | 'yes' | 'no';

// Chave do aviso → tag aleatória. A chave pode ter dados da escala e fica só na memória.
const tags = new Map<string, string>();
// Avisos de `new Notification` não aparecem em getNotifications; só a referência os fecha.
const desktop = new Set<Notification>();
// Épocas que esta página já encerrou.
const ended = new Set<string>();

/**
 * Identifica esta página e esta sessão, sem conta, token ou conteúdo. Muda em qualquer troca de
 * autenticação. Enquanto vale, segura uma trava do navegador com o seu nome: é assim que outra aba
 * sabe que o aviso tem uma página viva cuidando dele.
 */
function beginEpoch(): Epoch {
  const id = opaque();
  let release = () => {};
  const until = new Promise<void>(resolve => { release = resolve; });
  const made: Epoch = { id, born: Date.now(), lock: 'pending', held: Promise.resolve(), release };
  made.held = new Promise<void>(resolve => {
    const settle = (lock: Capability) => { made.lock = lock; resolve(); };
    try {
      if (!navigator.locks?.request) return settle('no');
      navigator.locks.request(TAG + id, () => { settle('yes'); return until; }).catch(() => settle('no'));
    } catch { settle('no'); }
  });
  return made;
}
let epoch = beginEpoch();

// Leva um novo login às outras abas. Vale depois que uma mensagem de teste chega de verdade.
let channel: BroadcastChannel | null = null;
let link: Capability = 'pending';
const linked = new Promise<void>(resolve => {
  const fail = () => { link = 'no'; resolve(); };
  try {
    if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return fail();
    channel = new window.BroadcastChannel('crewcheck-local');
    const name = `crewcheck-local-teste:${opaque()}`, far = new window.BroadcastChannel(name), near = new window.BroadcastChannel(name);
    far.onmessage = () => { if (link === 'pending') link = 'yes'; far.close(); near.close(); resolve(); };
    near.postMessage(0);
  } catch { channel = null; fail(); }
});
/**
 * Aviso com dados da conta só sai onde as abas conseguem se coordenar: a trava impede duas operações ao
 * mesmo tempo e o canal leva um novo login às outras abas. Sem os dois funcionando, o aviso é recusado.
 */
const coordination = (): Capability => epoch.lock === 'no' || link === 'no' ? 'no' : epoch.lock === 'yes' && link === 'yes' ? 'yes' : 'pending';

const WAIT_MS = 600_000;
type Content = { title: string; body: string; key: string; session: ReturnType<typeof captureAuthSession>; allowed?: () => boolean; refused?: () => void };
/**
 * Um pedido de aviso. O conteúdo fica só aqui e sai da memória quando o pedido termina: exibido, recusado,
 * cancelado ou vencido. As esperas guardam o pedido, nunca o conteúdo.
 */
type Request = { content: Content | null; tag: string; minted: boolean; personal: boolean; epoch: Epoch; asked: number; rounds: number; waiting: boolean; timer?: ReturnType<typeof setTimeout> };
const open = new Set<Request>();

/** Encerra o pedido uma vez só. `refused` só roda se o aviso não saiu e a sessão ainda é a mesma. */
function settle(request: Request, outcome: 'shown' | 'refused' | 'replaced'): void {
  const { content } = request;
  if (!content) return;
  const stillHere = current(request);
  clearTimeout(request.timer);
  open.delete(request);
  request.content = null;
  if (outcome !== 'refused') return;
  if (request.minted && tags.get(content.key) === request.tag) tags.delete(content.key);
  if (stillHere) try { content.refused?.(); } catch {}
}
/** Nova tentativa apenas quando a rede ou a página volta. */
function retryWaiting(): void {
  for (const request of [...open]) if (request.waiting) { request.waiting = false; request.rounds = 0; prove(request); }
}
/** Desligar os avisos cancela na hora tudo que ainda espera; religar depois não traz de volta. */
export function cancelPendingNotices(): void {
  for (const request of [...open]) if (request.content?.allowed) settle(request, 'refused');
}

let asking: { isCurrent: () => boolean; answer: Promise<unknown> } | null = null;
/**
 * Token e usuário salvos são duas gravações e não provam a conta; só a resposta atual do servidor prova.
 * Conta salva só com e-mail não serve: o e-mail muda de dono, o id não.
 */
const proven = (owner: string) => captureConfirmedGetMe()?.owner === owner
  && String(getStoredUser()?.id || '').trim().toLowerCase() === owner;
/** Pergunta uma vez ao servidor quando há aviso e a prova venceu. Não há consulta periódica. */
async function confirm(owner: string): Promise<boolean> {
  // Outra leitura do app pode anular a nossa no meio; por isso, no máximo uma segunda.
  for (let attempt = 0; attempt < 2 && !proven(owner); attempt++) {
    if (!asking?.isCurrent()) {
      const mine = asking = { isCurrent: captureAuthSession().isCurrent, answer: getMe().finally(() => { if (asking === mine) asking = null; }) };
    }
    try { await asking!.answer; } catch (error) {
      // Só a releitura descartada no meio merece outra tentativa; recusa ou falta de rede, não.
      if ((error as { code?: string })?.code !== 'STALE_SESSION') return false;
    }
  }
  return proven(owner);
}

/**
 * Uma operação por vez, em todas as abas. No Chrome, ler os avisos enquanto outro está sendo exibido
 * apaga o registro dele: ninguém mais o encontra para fechar. A vez só passa quando a operação termina,
 * mesmo lenta; ninguém na tela espera por ela, e fechar a página a libera.
 * Sem travas, só chega aqui texto genérico.
 */
async function inTurn(run: () => Promise<void>): Promise<void> {
  return navigator.locks?.request ? navigator.locks.request(`${TAG}fila`, run) : run();
}

// A época já muda em toda troca de conta. A geração do authClient muda também quando outra aba só
// atualiza o perfil da mesma conta, e isso não pode descartar o aviso.
function current({ content, epoch: admitted }: Request): boolean {
  const now = captureAuthSession();
  return Boolean(content) && admitted === epoch && now.token === content!.session.token && now.owner === content!.session.owner;
}
/** `show`: pode exibir agora. `prove`: falta a prova do servidor ou das abas. `drop`: não pode mais sair. */
function verdict(request: Request): 'show' | 'prove' | 'drop' {
  const age = Date.now() - request.asked;
  if (!request.content || !current(request) || age < 0 || age > WAIT_MS || request.content.allowed?.() === false) return 'drop';
  if (!request.personal) return 'show';
  const together = coordination();
  return together === 'no' ? 'drop' : together === 'yes' && proven(request.content.session.owner) ? 'show' : 'prove';
}
function prove(request: Request): void {
  // Fora do prazo nem pergunta ao servidor.
  if (verdict(request) === 'drop') return settle(request, 'refused');
  void Promise.all([request.epoch.held, linked])
    .then(() => request.content && verdict(request) === 'prove' ? confirm(request.content.session.owner) : false)
    .then(() => {
      const now = verdict(request);
      if (now === 'drop' || now === 'show' && !display(request)) settle(request, 'refused');
      else if (now === 'prove') request.waiting = true;
    }).catch(() => settle(request, 'refused'));
}

/** Quem chama já tem `show` neste instante. O service worker espera; por isso, consulta de novo ao exibir. */
function display(request: Request): boolean {
  const { tag, epoch: admitted } = request;
  try {
    const notice = new Notification(request.content!.title, { body: request.content!.body, tag });
    desktop.add(notice);
    notice.onclose = () => desktop.delete(notice);
    settle(request, 'shown');
    return true;
  } catch { /* celular: segue pelo service worker */ }
  let ready: Promise<ServiceWorkerRegistration>;
  try {
    if (!navigator.serviceWorker?.controller) return false;
    ready = navigator.serviceWorker.ready;
  } catch { return false; }
  void Promise.all([ready, admitted.held]).then(([registration]) => inTurn(async () => {
    const now = verdict(request);
    if (now === 'drop') return settle(request, 'refused');
    // A prova pode vencer de novo na fila: renova poucas vezes e depois espera a rede ou a página voltar.
    if (now === 'prove') { if (++request.rounds < 3) prove(request); else request.waiting = true; return; }
    await registration.showNotification(request.content!.title, { body: request.content!.body, tag, icon: '/icons/crewcheck-icon-v2.png', data: { route: '/app', local: true, session: admitted.id, born: admitted.born } });
    // Cancelado, vencido ou de outra sessão enquanto o sistema exibia: fecha só este aviso, ainda na mesma vez.
    if (!current(request)) for (const notice of await registration.getNotifications({ tag })) notice.close();
    settle(request, 'shown');
  })).catch(() => settle(request, 'refused'));
  return true;
}

/**
 * Mostra um aviso com a página aberta. `new Notification` lança TypeError no Chrome do Android e em
 * quase todo navegador de celular; nesses casos só o service worker consegue exibir.
 * Aviso com dados da conta exige prova atual do servidor; sem ela, espera até 10 minutos e é
 * descartado. `personal: false` é só para texto genérico, que não identifica conta nem escala.
 * `true` quer dizer só que o pedido foi feito, nunca entrega. `refused` avisa quem pediu se, depois disso,
 * o aviso não saiu: o sistema recusou, o prazo passou ou `allowed` deixou de valer. Não é chamado quando a
 * sessão mudou. `allowed` é consultado de novo no instante de exibir.
 */
export function showBrowserNotice(title: string, body: string, { key = `${title}|${body}`, personal = true, allowed, refused }: { key?: string; personal?: boolean; allowed?: () => boolean; refused?: () => void } = {}): boolean {
  if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false;
  if (personal && coordination() === 'no') return false;
  // No celular só há um caminho; sem ele, recusa antes de perguntar ao servidor.
  try { if (/Android|iPhone|iPad/.test(navigator.userAgent) && !navigator.serviceWorker?.controller) return false; } catch {}
  const session = captureAuthSession();
  if (!session.token || !session.owner) return false;
  let minted = !tags.has(key);
  for (const older of [...open]) if (older.content?.key === key) { minted ||= older.minted; settle(older, 'replaced'); }
  const tag = tags.get(key) || `${TAG}${opaque()}`;
  tags.set(key, tag);
  const content: Content = { title, body, key, session, allowed, refused };
  const request: Request = { content, tag, minted, personal, epoch, asked: Date.now(), rounds: 0, waiting: false };
  const now = verdict(request);
  if (now === 'show' && display(request)) { if (request.content) hold(request); return true; }
  if (now !== 'prove') { content.refused = undefined; settle(request, 'refused'); return false; }
  hold(request);
  prove(request);
  return true;
}
/** Um só temporizador por pedido: vencido o prazo, termina mesmo que o navegador nunca responda. */
function hold(request: Request): void {
  open.add(request);
  request.timer = setTimeout(() => settle(request, 'refused'), WAIT_MS);
}

/**
 * Fecha avisos sem página viva e os das épocas que esta página encerrou. `before` vem só da aba onde a
 * conta mudou: fecha também os de outra aba nascidos até ali, mesmo que ela ainda não tenha reagido.
 * Sem travas não há como saber quem está vivo nem ler com segurança; lá só existe texto genérico.
 */
async function sweep(before = 0): Promise<void> {
  try {
    if (!navigator.locks?.request) return;
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await inTurn(async () => {
      const notices = (await registration.getNotifications()).filter(notice => notice.tag.startsWith(TAG));
      if (!notices.length) return;
      const held = new Set((await navigator.locks?.query?.())?.held?.map(lock => lock.name));
      for (const notice of notices) {
        const { session, born } = notice.data || {};
        if (session === epoch.id) continue;
        if (ended.has(session) || !held.has(TAG + session) || !(born > before)) notice.close();
      }
    });
  } catch {}
}
function endEpoch(): void {
  ended.add(epoch.id);
  epoch.release();
  epoch = beginEpoch();
  for (const request of [...open]) settle(request, 'refused');
  tags.clear();
  closeDesktop();
}
/** Dono salvo em `crewcheck_auth_user`, com a mesma regra do authClient. */
function ownerOf(raw: string | null): string {
  try { const user = JSON.parse(raw || 'null'); return String(user?.id || user?.email || '').trim().toLowerCase(); } catch { return ''; }
}
function closeDesktop(): void {
  for (const notice of desktop) try { notice.close(); } catch {}
  desktop.clear();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  void sweep();
  // Entrar de novo com token e usuário iguais não gera evento `storage`; o canal avisa as outras abas. Só
  // leva a hora. Uma época aberta depois do corte já é da sessão nova e continua.
  if (channel) (channel as BroadcastChannel).onmessage = ({ data }) => { if (epoch.born <= Number(data)) { endEpoch(); void sweep(); } };
  const tell = (cut: number) => { try { channel?.postMessage(cut); } catch { link = 'no'; } };
  let leaving = 0;
  window.addEventListener('crewcheck:auth-will-change', () => { leaving = Date.now(); endEpoch(); tell(leaving); void sweep(leaving); });
  for (const event of ['crewcheck:auth-changed', 'crewcheck:auth-expired']) window.addEventListener(event, () => {
    // O corte é o início da troca: outra aba pode já ter avisado pela conta nova.
    const since = leaving || Date.now();
    leaving = 0; endEpoch(); tell(since); void sweep(since);
  });
  window.addEventListener('storage', event => {
    const switched = event.key === null || event.key === 'crewcheck_auth_token'
      || event.key === 'crewcheck_auth_user' && ownerOf(event.oldValue) !== ownerOf(event.newValue);
    if (switched) { endEpoch(); void sweep(); }
    if (event.key === 'crewcheck_device_notifications' && event.newValue !== '1') cancelPendingNotices();
  });
  window.addEventListener('online', retryWaiting);
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'visible') retryWaiting(); });
  // Depois que a página sai, ninguém mais fecha os do computador; a trava sai junto.
  window.addEventListener('pagehide', endEpoch);
}
