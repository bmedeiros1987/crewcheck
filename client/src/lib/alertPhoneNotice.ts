import { alertAccount, type AlertIdentity } from './alertReviewStore';

/**
 * Notificação no celular só para limite ultrapassado, uma vez por fato. A identidade do alerta muda
 * quando muda a programação que o causa; só então ele pode notificar de novo.
 */
const EXCEEDED_CODES = new Set(['NIGHT_WORKED_SEQUENCE', 'NIGHT_168H_LIMIT', 'WEEKLY_WORK_LIMIT', 'MONTHLY_WORK_LIMIT', 'SINGLE_DAY_OFF_LIMIT']);
/** Alertas sem código próprio só contam quando o próprio cálculo confirma a irregularidade. */
const exceeded = (alert: { code?: string; severity?: string; classification?: string }) =>
  EXCEEDED_CODES.has(alert.code || '') || (alert.severity === 'error' && alert.classification === 'confirmada');
const KEEP = 60;
const storageKey = (owner: string) => 'crewcheck:alert-phone-notice:v1:' + owner;
const token = (identity: AlertIdentity) => `${identity.occurrence}:${identity.version}`;

function sent(owner: string): string[] {
  try { const rows = JSON.parse(localStorage.getItem(storageKey(owner)) || '[]'); return Array.isArray(rows) ? rows.filter(row => typeof row === 'string') : []; } catch { return []; }
}

/** Escala de mês já encerrado (horário de Brasília) nunca notifica. */
export function phoneNoticeDue(alert: { code?: string; severity?: string; classification?: string }, identity: AlertIdentity, roster: { year?: number; month?: number }, now = Date.now()): boolean {
  const owner = alertAccount();
  if (!owner || !exceeded(alert)) return false;
  const today = new Date(now - 3 * 3_600_000);
  if (Number(roster.year) * 12 + Number(roster.month) < today.getUTCFullYear() * 12 + today.getUTCMonth() + 1) return false;
  return !sent(owner).includes(token(identity));
}

/** `shown = false` desfaz o registro quando o aparelho recusou o aviso depois de pedido. */
export function recordPhoneNotice(identity: AlertIdentity, shown = true): void {
  const owner = alertAccount();
  if (!owner) return;
  const others = sent(owner).filter(row => row !== token(identity));
  try { localStorage.setItem(storageKey(owner), JSON.stringify((shown ? [...others, token(identity)] : others).slice(-KEEP))); } catch {}
}
