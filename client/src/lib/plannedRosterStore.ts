import type { CrewRoster } from './pdfParser';
import { rosterFingerprint } from './rosterComparison';
import { financialRateOwner, financialRateSession } from './financialStatementLearning';

export type OwnedPlannedRoster = {
  version: 2;
  owner: string;
  period: { year: number; month: number };
  roster: CrewRoster;
  source: string;
  capturedAt: string;
  fingerprint: string;
};

export const plannedRosterKey = (owner: string) => 'crewcheck_planned_roster_snapshot_v2:' + encodeURIComponent(owner);

// Uma publicada por mês. A chave acima aponta para a do mês em comparação.
// Treze cobrem o ano da retrospectiva e o mês em curso.
const KEPT_MONTHS = 13;
const monthlyPrefix = (owner: string) => plannedRosterKey(owner) + ':';
const monthlyKey = (owner: string, period: { year: number; month: number }) => monthlyPrefix(owner) + period.year + '-' + String(period.month).padStart(2, '0');
function readSnapshot(key: string): OwnedPlannedRoster | null {
  try {
    const item: unknown = JSON.parse(localStorage.getItem(key) || 'null');
    return isCurrentPlannedRoster(item) ? item : null;
  } catch { return null; }
}
function keepMonthly(snapshot: OwnedPlannedRoster) {
  try {
    localStorage.setItem(monthlyKey(snapshot.owner, snapshot.period), JSON.stringify(snapshot));
    const prefix = monthlyPrefix(snapshot.owner), keys: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys.sort().slice(0, -KEPT_MONTHS)) localStorage.removeItem(key);
  } catch { /* Sem espaço: a comparação do mês atual continua na chave principal. */ }
}

export function isCurrentPlannedRoster(value: unknown): value is OwnedPlannedRoster {
  try {
  const owner = financialRateOwner();
  if (!owner || !value || typeof value !== 'object') return false;
  const item = value as OwnedPlannedRoster;
  const year = item.period?.year, month = item.period?.month;
  return item.version === 2 && item.owner === owner
    && Number.isInteger(year) && year >= 2000 && year <= 2200
    && Number.isInteger(month) && month >= 1 && month <= 12
    && item.roster?.year === year && item.roster?.month === month
    && Array.isArray(item.roster?.days) && item.roster.days.length > 0
    && typeof item.source === 'string' && Boolean(item.source.trim())
    && typeof item.capturedAt === 'string' && Number.isFinite(Date.parse(item.capturedAt))
    && typeof item.fingerprint === 'string' && item.fingerprint === rosterFingerprint(item.roster);
  } catch { return false; }
}

export function loadOwnedPlannedRoster(): OwnedPlannedRoster | null {
  try {
    const owner = financialRateOwner();
    if (!owner) return null;
    // The unowned v1 key is deliberately never read or migrated.
    const item: unknown = JSON.parse(localStorage.getItem(plannedRosterKey(owner)) || 'null');
    return isCurrentPlannedRoster(item) ? item : null;
  } catch { return null; }
}

export function saveOwnedPlannedRoster(roster: CrewRoster, source: string, expectedSession = financialRateSession()): OwnedPlannedRoster | null {
  try {
    const owner = financialRateOwner();
    if (!owner || !expectedSession || expectedSession !== financialRateSession()) return null;
    const snapshot: OwnedPlannedRoster = {
      version: 2, owner, period: { year: roster.year, month: roster.month },
      roster: JSON.parse(JSON.stringify(roster)), source: source || 'Escala publicada',
      capturedAt: new Date().toISOString(), fingerprint: rosterFingerprint(roster),
    };
    if (!isCurrentPlannedRoster(snapshot) || expectedSession !== financialRateSession()) return null;
    const previous = readSnapshot(plannedRosterKey(owner));
    if (previous && (previous.period.year !== roster.year || previous.period.month !== roster.month)
      && !readSnapshot(monthlyKey(owner, previous.period))) keepMonthly(previous);
    localStorage.setItem(plannedRosterKey(owner), JSON.stringify(snapshot));
    keepMonthly(snapshot);
    window.dispatchEvent(new CustomEvent('crewcheck:planned-roster-updated'));
    return snapshot;
  } catch { return null; }
}

/** Todas as publicadas guardadas neste aparelho para a conta, uma por mês. Só leitura. */
export function listOwnedPlannedRosters(): OwnedPlannedRoster[] {
  try {
    const owner = financialRateOwner();
    if (!owner) return [];
    const prefix = monthlyPrefix(owner), keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!).filter((key) => key?.startsWith(prefix));
    const months = new Map<string, OwnedPlannedRoster>();
    for (const key of [...keys, plannedRosterKey(owner)]) {
      const item = readSnapshot(key);
      if (item) months.set(monthlyKey(owner, item.period), item);
    }
    return [...months.values()];
  } catch { return []; }
}

/** Publicada já guardada para o mês da escala informada; passa a ser a referência da comparação. */
export function activatePublishedRoster(period: { year: number; month: number }, expectedSession = financialRateSession()): OwnedPlannedRoster | null {
  try {
    const owner = financialRateOwner();
    if (!owner || !expectedSession || expectedSession !== financialRateSession()) return null;
    const active = readSnapshot(plannedRosterKey(owner));
    if (active?.period.year === period.year && active.period.month === period.month) return active;
    const stored = readSnapshot(monthlyKey(owner, period));
    if (!stored || stored.period.year !== period.year || stored.period.month !== period.month) return null;
    if (active) keepMonthly(active);
    localStorage.setItem(plannedRosterKey(owner), JSON.stringify(stored));
    window.dispatchEvent(new CustomEvent('crewcheck:planned-roster-updated'));
    return stored;
  } catch { return null; }
}

export function clearOwnedPlannedRoster(expectedSession = financialRateSession()): boolean {
  try {
    const owner = financialRateOwner();
    if (!owner || !expectedSession || expectedSession !== financialRateSession()) return false;
    const active = readSnapshot(plannedRosterKey(owner));
    if (active) localStorage.removeItem(monthlyKey(owner, active.period));
    localStorage.removeItem(plannedRosterKey(owner));
    window.dispatchEvent(new CustomEvent('crewcheck:planned-roster-updated'));
    return true;
  } catch { return false; }
}

// Capture before any asynchronous import work. An older import or auth lifecycle
// cannot retain permission to publish under the next account or token.
let importRevision = 0;
let importWindow: Window | null = null;
export function beginOwnedPlannedImport(): { session: string; canCommit(): boolean } {
  if (typeof window !== 'undefined' && importWindow !== window) {
    importWindow = window;
    const invalidate = () => { importRevision += 1; };
    window.addEventListener('crewcheck:auth-changed', invalidate);
    window.addEventListener('crewcheck:auth-expired', invalidate);
    window.addEventListener('storage', (event) => {
      if (!(event as StorageEvent).key || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes((event as StorageEvent).key || '')) invalidate();
    });
  }
  const revision = ++importRevision;
  const session = financialRateSession() || '';
  return { session, canCommit: () => Boolean(session) && revision === importRevision && session === financialRateSession() };
}
