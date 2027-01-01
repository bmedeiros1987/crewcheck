import { captureAuthSession, captureConfirmedGetMe, getMe } from './authClient';

const TAG = 'crewcheck-local:';
const opaque = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
type Epoch = { id: string; born: number; held: Promise<unknown>; release: () => void };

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
  const held = new Promise<unknown>(resolve => {
    try {
      if (!navigator.locks?.request) return resolve(null);
      navigator.locks.request(TAG + id, () => { resolve(null); return until; }).catch(() => resolve(null));
    } catch { resolve(null); }
  });
  return { id, born: Date.now(), held, release };
}
let epoch = beginEpoch();

// Sem rede ou com o servidor fora, o aviso espera a prova só na memória e por pouco tempo. Nova tentativa
// apenas quando a rede ou a página volta.
const WAIT_MS = 600_000;
const waiting = new Map<string, () => void>();
function retryWaiting(): void {
  const attempts = [...waiting.values()];
  waiting.clear();
  for (const attempt of attempts) attempt();
}

let asking: { isCurrent: () => boolean; answer: Promise<unknown> } | null = null;
/** Token e usuário salvos são duas gravações e não provam a conta; só a resposta atual do servidor prova. */
const proven = (owner: string) => captureConfirmedGetMe()?.owner === owner;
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

let tail: Promise<unknown> = Promise.resolve();
/**
 * Uma operação por vez, em todas as abas. No Chrome, ler os avisos enquanto outro está sendo exibido
 * apaga o registro dele: ninguém mais o encontra para fechar. A vez só passa quando a operação termina,
 * mesmo lenta; ninguém na tela espera por ela, e fechar a página a libera. Sem travas, vale só nesta página.
 */
async function inTurn(run: () => Promise<void>): Promise<void> {
  if (navigator.locks?.request) return navigator.locks.request(`${TAG}fila`, run);
  const turn = tail.then(run);
  tail = turn.catch(() => undefined);
  return turn;
}

/** `show`: pode exibir agora. `prove`: a prova do servidor venceu. `drop`: a sessão mudou ou o prazo passou. */
type Verdict = 'show' | 'prove' | 'drop';
type Request = { title: string; body: string; tag: string; epoch: Epoch; current: () => boolean; verdict: () => Verdict; prove: () => void };

/** Quem chama já tem `show` neste instante. O service worker espera; por isso, consulta de novo ao exibir. */
function display({ title, body, tag, epoch: admitted, current, verdict, prove }: Request): boolean {
  try {
    const notice = new Notification(title, { body, tag });
    desktop.add(notice);
    notice.onclose = () => desktop.delete(notice);
    return true;
  } catch { /* celular: segue pelo service worker */ }
  let ready: Promise<ServiceWorkerRegistration>;
  try {
    if (!navigator.serviceWorker?.controller) return false;
    ready = navigator.serviceWorker.ready;
  } catch { return false; }
  void Promise.all([ready, admitted.held]).then(async ([registration]) => {
    let now: Verdict = 'drop';
    await inTurn(async () => {
      now = verdict();
      if (now !== 'show') return;
      await registration.showNotification(title, { body, tag, icon: '/icons/crewcheck-icon-v2.png', data: { route: '/app', local: true, session: admitted.id, born: admitted.born } });
      // A sessão pode ter mudado enquanto o sistema exibia: fecha só este aviso, ainda na mesma vez.
      if (!current()) for (const notice of await registration.getNotifications({ tag })) notice.close();
    });
    if (now as Verdict === 'prove') prove();
  }).catch(() => undefined);
  return true;
}

/**
 * Mostra um aviso com a página aberta. `new Notification` lança TypeError no Chrome do Android e em
 * quase todo navegador de celular; nesses casos só o service worker consegue exibir.
 * Aviso com dados da conta exige prova atual do servidor; sem ela, espera até 10 minutos e é
 * descartado. `personal: false` é só para texto genérico, que não identifica conta nem escala.
 * `true` quer dizer pedido aceito, nunca entrega confirmada.
 */
export function showBrowserNotice(title: string, body: string, { key = `${title}|${body}`, personal = true } = {}): boolean {
  if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false;
  // No celular só há um caminho; sem ele, recusa antes de perguntar ao servidor.
  try { if (/Android|iPhone|iPad/.test(navigator.userAgent) && !navigator.serviceWorker?.controller) return false; } catch {}
  const session = captureAuthSession();
  if (!session.token || !session.owner) return false;
  const admitted = epoch;
  // A época já muda em toda troca de conta. A geração do authClient muda também quando outra aba só
  // atualiza o perfil da mesma conta, e isso não pode descartar o aviso.
  const current = () => {
    const now = captureAuthSession();
    return admitted === epoch && now.token === session.token && now.owner === session.owner;
  };
  const tag = tags.get(key) || `${TAG}${opaque()}`;
  tags.set(key, tag);
  const asked = Date.now();
  const verdict = (): Verdict => {
    const age = Date.now() - asked;
    if (!current() || age < 0 || age > WAIT_MS) return 'drop';
    return !personal || proven(session.owner) ? 'show' : 'prove';
  };
  let rounds = 0;
  const prove = () => void confirm(session.owner).then(() => {
    const now = verdict();
    if (now === 'show') display(request);
    else if (now === 'prove') waiting.set(key, () => { rounds = 0; prove(); });
  }).catch(() => undefined);
  // A prova pode vencer de novo na fila: renova poucas vezes e depois espera a rede ou a página voltar.
  const request: Request = { title, body, tag, epoch: admitted, current, verdict, prove: () => { if (++rounds < 3) prove(); else waiting.set(key, () => { rounds = 0; prove(); }); } };
  if (verdict() === 'show') return display(request);
  prove();
  return true;
}

/**
 * Fecha avisos sem página viva e os das épocas que esta página encerrou. `before` vem só da aba onde a
 * conta mudou: fecha também os de outra aba nascidos até ali, mesmo que ela ainda não tenha reagido.
 * Sem suporte a travas não há como saber quem está vivo, então fecha tudo que não é desta época.
 */
async function sweep(before = 0): Promise<void> {
  try {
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
  tags.clear();
  waiting.clear();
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
  let leaving = 0;
  window.addEventListener('crewcheck:auth-will-change', () => { leaving = Date.now(); endEpoch(); void sweep(leaving); });
  for (const event of ['crewcheck:auth-changed', 'crewcheck:auth-expired']) window.addEventListener(event, () => {
    // O corte é o início da troca: outra aba pode já ter avisado pela conta nova.
    const since = leaving || Date.now();
    leaving = 0; endEpoch(); void sweep(since);
  });
  window.addEventListener('storage', event => {
    const switched = event.key === null || event.key === 'crewcheck_auth_token'
      || event.key === 'crewcheck_auth_user' && ownerOf(event.oldValue) !== ownerOf(event.newValue);
    if (switched) { endEpoch(); void sweep(); }
  });
  window.addEventListener('online', retryWaiting);
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'visible') retryWaiting(); });
  // Depois que a página sai, ninguém mais fecha os do computador; a trava sai junto.
  window.addEventListener('pagehide', endEpoch);
}
