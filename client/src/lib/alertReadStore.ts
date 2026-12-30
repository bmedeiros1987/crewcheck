import { captureAuthSession, getToken } from './authClient';
import { alertAccount, alertDigest, type AlertIdentity } from './alertReviewStore';
import { alertRosterOwned } from './alertRosterOwnership';
import type { CrewRoster } from './pdfParser';

/** Reading is a UI receipt only. It must never participate in review, dispatch,
 * regulatory classification, or safety-alert suppression.
 *
 * The issuer currently has no unique per-login session ID. Even the same JWT
 * may be reissued to the same account. Therefore receipts exist only in the
 * visible document's memory, never in browser storage. A restored tab cannot
 * reuse a prior receipt after an auth change it did not observe. */
export const ALERT_READ_EVENT = 'crewcheck:alert-read-changed';
const LIMIT = 4096;
let boundary = false;
let epoch = 0;
let receipt: { owner: string; epoch: number; sameCredential: () => boolean; keys: Set<string> } | null = null;
function reset() {
  epoch++;
  receipt = null;
  window.dispatchEvent(new Event(ALERT_READ_EVENT));
}
function sameStoredOwner(oldValue: string | null, newValue: string | null): boolean {
  try {
    const previous = JSON.parse(oldValue || 'null'), next = JSON.parse(newValue || 'null');
    return typeof previous?.id === 'string' && Boolean(previous.id) && previous.id === next?.id;
  } catch { return false; }
}
function visible() { return document.visibilityState !== 'hidden'; }
if (typeof window !== 'undefined') {
  window.addEventListener('crewcheck:auth-will-change', () => { boundary = true; reset(); });
  window.addEventListener('crewcheck:auth-expired', () => { boundary = true; reset(); });
  window.addEventListener('crewcheck:auth-changed', () => { boundary = false; reset(); });
  window.addEventListener('storage', event => {
    if (!event.key || event.key === 'crewcheck_auth_token' || event.key === 'crewcheck_auth_user' && !sameStoredOwner(event.oldValue, event.newValue)) reset();
    // Same-ID profile refresh does not discard receipts in a visible document.
    // captureAuthSession still invalidates callbacks retained from the old render.
  });
  window.addEventListener('pagehide', reset);
  window.addEventListener('pageshow', event => { if (event.persisted) reset(); });
  document.addEventListener('visibilitychange', () => { if (!visible()) reset(); else window.dispatchEvent(new Event(ALERT_READ_EVENT)); });
  // Drop any receipts from the pre-release draft; never read them.
  try { sessionStorage.removeItem('crewcheck:alert-read:v1'); } catch {}
}
type ReadScope = { owner: string; epoch: number; sameCredential: () => boolean; isCurrent: () => boolean };
export function captureAlertReadScope(roster: CrewRoster): ReadScope | null {
  try {
    const owner = alertAccount(), session = captureAuthSession(), capturedEpoch = epoch;
    if (boundary || !visible() || !owner || !session.token || !alertRosterOwned(roster)) return null;
    const sameCredential = () => {
      try { return Boolean(session.token && session.token === getToken() && owner === alertAccount()); }
      catch { return false; }
    };
    return { owner, epoch: capturedEpoch, sameCredential, isCurrent: () => {
      try { return !boundary && visible() && capturedEpoch === epoch && session.isCurrent() && sameCredential() && alertRosterOwned(roster); }
      catch { return false; }
    }};
  } catch { return null; }
}
/** Alert review has its own identity; additionally fence changes in the
 * evidence payload used in the reading UI (without migrating review records). */
export function alertReadKey(identity: AlertIdentity, alert: any): string {
  return identity.occurrence + ':' + alertDigest([identity.version, alert.title, alert.dateEvidence, alert.confidence, alert.actionable, alert.explain]);
}
const validKey = (key: unknown): key is string => typeof key === 'string' && /^[0-9a-f]{16}:[0-9a-f]{16}$/.test(key);
export function readAlertReads(scope: ReadScope | null): Set<string> {
  if (!scope?.isCurrent() || !receipt || receipt.owner !== scope.owner || receipt.epoch !== scope.epoch || !receipt.sameCredential()) return new Set();
  return new Set(receipt.keys);
}
export function saveAlertReads(scope: ReadScope | null, keys: readonly string[]): boolean {
  if (!scope?.isCurrent() || !keys.length || keys.length > LIMIT || !keys.every(validKey)) return false;
  const next = readAlertReads(scope);
  for (const key of keys) { next.delete(key); next.add(key); }
  if (!scope.isCurrent()) return false;
  receipt = { owner: scope.owner, epoch: scope.epoch, sameCredential: scope.sameCredential, keys: new Set([...next].slice(-LIMIT)) };
  window.dispatchEvent(new Event(ALERT_READ_EVENT));
  return true;
}
