import { localHistoryKey } from './offlineSync';

/** A month imported on this device whose upload to the account was not confirmed.
 * Only the reference is stored: the roster itself stays in the device history. */
export type PendingAccountRoster = { crew: string; year: number; month: number; savedAt: string };
type Period = Pick<PendingAccountRoster, 'crew' | 'year' | 'month'>;

/** Capture before any await: the key belongs to the account that made the import. */
export function pendingAccountRosterKey(): string {
  return localHistoryKey().replace('crewcheck_local_history_v11_', 'crewcheck_roster_account_pending_v1_');
}

const samePeriod = (a: Period, b: Period) => a.crew === b.crew && a.year === b.year && a.month === b.month;

export function readPendingAccountRosters(key = pendingAccountRosterKey()): PendingAccountRoster[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item?.crew && item.year && item.month && Number.isFinite(Date.parse(item.savedAt))) : [];
  } catch {
    return [];
  }
}

export function clearPendingAccountRoster(period: Period, key = pendingAccountRosterKey()): void {
  try {
    const rest = readPendingAccountRosters(key).filter((item) => !samePeriod(item, period));
    if (rest.length) localStorage.setItem(key, JSON.stringify(rest));
    else localStorage.removeItem(key);
  } catch {}
}

export function markPendingAccountRoster(item: PendingAccountRoster, key = pendingAccountRosterKey()): void {
  try {
    const rest = readPendingAccountRosters(key).filter((other) => !samePeriod(other, item));
    localStorage.setItem(key, JSON.stringify([...rest, item].slice(-72)));
  } catch {}
}

export const PENDING_ACCOUNT_ROSTERS_EVENT = 'crewcheck:roster-account-pending';

/** Call once an upload settles, never while it is in flight. Returns whether anything is still pending. */
export function announcePendingAccountRosters(): boolean {
  window.dispatchEvent(new CustomEvent(PENDING_ACCOUNT_ROSTERS_EVENT));
  return readPendingAccountRosters().length > 0;
}
