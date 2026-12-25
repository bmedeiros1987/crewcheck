// Conexão com o iFlight por conta do CrewCheck. Guarda só metadados da última
// leitura neste aparelho; nunca senha, código MFA, cookie ou token do portal.
// O login acontece no portal oficial, no navegador do próprio usuário.
import type { CrewRoster } from './pdfParser';

export const IFLIGHT_PORTAL_URL = 'https://iflightla.ibsplc.aero/iflight-cwp/web/getMainPage';
export const IFLIGHT_STALE_AFTER_MS = 24 * 60 * 60_000;
export const IFLIGHT_RUN_WINDOW_MS = 30 * 60_000;
const CHANGE_EVENT = 'crewcheck:iflight-connection';

export type IFlightConnectionState = {
  schema: 1;
  owner: string;
  /** O usuário iniciou a conexão nesta conta. */
  connected: boolean;
  /** Emissão do relatório, quando o PDF informa; senão, momento da importação. */
  updatedAt: number;
  period: string;
  runUntil: number;
  /** Versão vencida que já gerou aviso. */
  noticeFor: number;
};

/** Só `import` segue para a confirmação; os demais mantêm a escala ativa como está. */
export type IFlightReview = 'import' | 'unchanged' | 'crew-mismatch' | 'older' | 'clock-shift';
export type IFlightStatus = 'signed-out' | 'disconnected' | 'current' | 'stale';

const storageKey = (owner: string) => `crewcheck:iflight-connection:v1:${encodeURIComponent(owner)}`;

export function iflightOwner(): string {
  try {
    if (!localStorage.getItem('crewcheck_auth_token')) return '';
    const user = JSON.parse(localStorage.getItem('crewcheck_auth_user') || 'null');
    return String(user?.id || user?.email || '').trim().toLowerCase();
  } catch { return ''; }
}

function blank(owner: string): IFlightConnectionState {
  return { schema: 1, owner, connected: false, updatedAt: 0, period: '', runUntil: 0, noticeFor: 0 };
}

export function readIFlightConnection(owner = iflightOwner()): IFlightConnectionState {
  if (!owner) return blank('');
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(owner)) || 'null');
    if (saved?.schema !== 1 || saved.owner !== owner) return blank(owner);
    const instant = (value: unknown) => (Number.isFinite(value) && Number(value) > 0 ? Number(value) : 0);
    return {
      schema: 1, owner, connected: saved.connected === true, updatedAt: instant(saved.updatedAt), period: String(saved.period || ''),
      runUntil: instant(saved.runUntil), noticeFor: instant(saved.noticeFor),
    };
  } catch { return blank(owner); }
}

/** Só a conta aberta agora pode ser alterada: uma resposta atrasada de outra conta é descartada. */
function write(owner: string, change: Partial<IFlightConnectionState>): boolean {
  if (!owner || owner !== iflightOwner()) return false;
  try {
    localStorage.setItem(storageKey(owner), JSON.stringify({ ...readIFlightConnection(owner), ...change }));
  } catch { return false; }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return true;
}

export function subscribeIFlightConnection(refresh: () => void): () => void {
  const events = [CHANGE_EVENT, 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'storage', 'online', 'offline', 'focus'];
  events.forEach((name) => window.addEventListener(name, refresh));
  return () => events.forEach((name) => window.removeEventListener(name, refresh));
}

export function iflightStatus(state: IFlightConnectionState, now = Date.now()): IFlightStatus {
  if (!state.owner) return 'signed-out';
  if (!state.connected || !state.updatedAt) return 'disconnected';
  const age = now - state.updatedAt;
  // Relógio do aparelho atrasado não prova que o dado é atual.
  return age >= -5 * 60_000 && age < IFLIGHT_STALE_AFTER_MS ? 'current' : 'stale';
}

export function startIFlightRun(now = Date.now()): boolean {
  return write(iflightOwner(), { connected: true, runUntil: now + IFLIGHT_RUN_WINDOW_MS });
}

/** A próxima importação responde a esta conexão uma única vez, na mesma conta e dentro do prazo. */
export function takeIFlightRun(now = Date.now()): boolean {
  const state = readIFlightConnection();
  if (!state.owner || !state.runUntil) return false;
  const valid = now < state.runUntil && state.runUntil - now <= IFLIGHT_RUN_WINDOW_MS;
  return write(state.owner, { runUntil: 0 }) && valid;
}

export function disconnectIFlight(): boolean {
  return write(iflightOwner(), { connected: false, runUntil: 0 });
}

export function claimIFlightStaleNotice(now = Date.now()): boolean {
  const state = readIFlightConnection();
  if (iflightStatus(state, now) !== 'stale' || state.noticeFor === state.updatedAt) return false;
  return write(state.owner, { noticeFor: state.updatedAt });
}

export function isIFlightReport(roster: CrewRoster): boolean {
  return /Roster\s+Report/i.test(String(roster.rawText || ''));
}

/** Instante em que o portal emitiu o PDF. O nome do arquivo muda ao compartilhar; o metadado, não. */
export async function iflightReportIssuedAt(file: Blob, now = Date.now()): Promise<number> {
  const text = new TextDecoder('latin1').decode(await file.arrayBuffer());
  const stamp = /\/CreationDate\s*\(D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z/.exec(text);
  if (!stamp) return 0;
  const [year, month, day, hour, minute, second] = stamp.slice(1).map(Number);
  const issued = Date.UTC(year, month - 1, day, hour, minute, second);
  return issued <= now + 5 * 60_000 ? issued : 0;
}

const periodOf = (roster: CrewRoster) => `${Number(roster.year)}-${String(Number(roster.month)).padStart(2, '0')}`;

/** Conteúdo publicado inteiro (inclui hotel e tripulação), sem depender da ordem das chaves. */
export function iflightDigest(roster: CrewRoster): string {
  const stable = (value: any): any => (Array.isArray(value) ? value.map(stable)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, stable(value[key])]))
      : value);
  const text = JSON.stringify([periodOf(roster), stable(roster.days || [])]);
  let a = 2166136261, b = 3335557771;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b ^ code, 2246822519);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

const crewId = (roster: CrewRoster) => String(roster.crewId || '').replace(/\D/g, '').replace(/^0+/, '');

type Clock = { flight: string; at: number };
/** Partidas publicadas, com o relógio impresso lido como minuto absoluto só para comparar duas leituras. */
function departures(roster: CrewRoster): Clock[] {
  return (roster.days || []).flatMap((day) => {
    const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(day.date || ''));
    return !date ? [] : (day.legs || []).flatMap((leg) => {
      const time = /^(\d{1,2}):(\d{2})(?:\(\+(\d)\))?/.exec(String(leg.departureTime || ''));
      if (!time) return [];
      const at = Date.UTC(+date[3], +date[2] - 1, +date[1] + Number(time[3] || 0), +time[1], +time[2]) / 60_000;
      return [{ flight: [leg.flightNumber, leg.origin, leg.destination].join('|').toUpperCase(), at }];
    });
  });
}

/**
 * O iFlight emite o mesmo relatório em hora local ou UTC sem escrever qual usou. Quando quase
 * todos os voos em comum andam juntos o mesmo número de horas, mudou o relógio, não a escala.
 */
export function iflightClockShift(incoming: CrewRoster, active: CrewRoster): number {
  const known = departures(active);
  const shifts = departures(incoming).flatMap(({ flight, at }) => {
    const nearest = known.filter((item) => item.flight === flight && Math.abs(item.at - at) <= 6 * 60)
      .map((item) => at - item.at).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
    return nearest === undefined ? [] : [nearest];
  });
  const counts = new Map<number, number>();
  shifts.forEach((shift) => counts.set(shift, (counts.get(shift) || 0) + 1));
  const [shift, count] = [...counts].sort((a, b) => b[1] - a[1])[0] || [0, 0];
  return count >= 3 && count >= shifts.length * 0.6 && Math.abs(shift) >= 60 && shift % 60 === 0 ? shift : 0;
}

/** Compara a leitura com a escala ativa antes de gravar qualquer coisa. */
export function reviewIFlightRoster(incoming: CrewRoster, active: CrewRoster, issuedAt: number): IFlightReview {
  if (!active.days?.length) return 'import';
  if (crewId(incoming) && crewId(active) && crewId(incoming) !== crewId(active)) return 'crew-mismatch';
  if (!isIFlightReport(incoming)) return 'import';
  // No Brasil o UTC está à frente da hora local: horários adiantados indicam PDF em UTC;
  // atrasados indicam que a escala ativa é que estava em UTC, e o usuário pode corrigi-la.
  if (iflightClockShift(incoming, active) > 0) return 'clock-shift';
  if (periodOf(incoming) !== periodOf(active)) return 'import';
  if (iflightDigest(incoming) === iflightDigest(active)) return 'unchanged';
  const state = readIFlightConnection();
  return issuedAt && state.period === periodOf(incoming) && issuedAt < state.updatedAt ? 'older' : 'import';
}

/** Registra uma leitura do mês atual ou de um mês futuro. Mês passado não atualiza a conexão. */
export function recordIFlightRoster(owner: string, roster: CrewRoster, issuedAt: number, now = Date.now()): boolean {
  const today = new Date(now);
  if (!isIFlightReport(roster) || periodOf(roster) < `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`) return false;
  return write(owner, { updatedAt: issuedAt || now, period: periodOf(roster) });
}
