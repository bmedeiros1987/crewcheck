import { captureAuthSession } from './authClient';
import { alertAccount, alertDigest, type AlertIdentity } from './alertReviewStore';
import { alertRosterOwned } from './alertRosterOwnership';
import type { CrewRoster } from './pdfParser';

/** Reading is a UI receipt only. It must never participate in review, dispatch,
 * regulatory classification, or safety-alert suppression. No title, date,
 * roster, raw account identifier, credential, or notice detail is persisted. */
export const ALERT_READ_EVENT = 'crewcheck:alert-read-changed';
const KEY = 'crewcheck:alert-read:v1';
const LIMIT = 4096;
let boundary = false;
function reset() {
  try { sessionStorage.removeItem(KEY); } catch {}
  window.dispatchEvent(new Event(ALERT_READ_EVENT));
}
if (typeof window !== 'undefined') {
  window.addEventListener('crewcheck:auth-will-change', () => { boundary = true; reset(); });
  window.addEventListener('crewcheck:auth-expired', () => { boundary = true; reset(); });
  window.addEventListener('crewcheck:auth-changed', () => { boundary = false; reset(); });
  window.addEventListener('storage', event => {
    if (!event.key || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) reset();
  });
}
type ReadScope = { owner: string; isCurrent: () => boolean };
export function captureAlertReadScope(roster: CrewRoster): ReadScope | null {
  try {
    const owner = alertAccount(), session = captureAuthSession();
    if (boundary || !owner || !session.token || !alertRosterOwned(roster)) return null;
    return { owner, isCurrent: () => {
      try { return !boundary && session.isCurrent() && owner === alertAccount() && alertRosterOwned(roster); }
      catch { return false; }
    }};
  } catch { return null; }
}
/** Alert review has its own identity; additionally fence changes in the
 * evidence payload used in the reading UI (without migrating review records). */
export function alertReadKey(identity: AlertIdentity, alert: any): string {
  return identity.occurrence + ':' + alertDigest([identity.version, alert.dateEvidence, alert.confidence, alert.actionable, alert.explain]);
}
const validKey = (key: unknown): key is string => typeof key === 'string' && /^[0-9a-f]{16}:[0-9a-f]{16}$/.test(key);
export function readAlertReads(scope: ReadScope | null): Set<string> {
  if (!scope?.isCurrent()) return new Set();
  try {
    const record = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return new Set(record?.owner === scope.owner && Array.isArray(record?.keys)
      ? record.keys.filter(validKey).slice(-LIMIT) : []);
  } catch { return new Set(); }
}
export function saveAlertReads(scope: ReadScope | null, keys: readonly string[]): boolean {
  if (!scope?.isCurrent() || !keys.length || keys.length > LIMIT || !keys.every(validKey)) return false;
  try {
    const old = readAlertReads(scope), next = new Set(old);
    // Move recently chosen receipts to the retained tail.
    for (const key of keys) { next.delete(key); next.add(key); }
    if (!scope.isCurrent()) return false;
    sessionStorage.setItem(KEY, JSON.stringify({ owner: scope.owner, keys: [...next].slice(-LIMIT) }));
    window.dispatchEvent(new Event(ALERT_READ_EVENT));
    return true;
  } catch { return false; }
}
