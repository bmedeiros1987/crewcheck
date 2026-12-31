import { getToken } from './authClient';
import { confirmAccount, confirmedAccountId } from './confirmedAccount';

/*
 * Health plan search choices (plan, type of care, region) kept on the device, one set per account.
 * The owner is the account id the server confirmed for the token in use: the stored user alone proves nothing,
 * and an e-mail can be reused by another person. Without that proof nothing is read or kept.
 */
const FIELD_PREFIX = 'crewcheck:amil-';
const ACCOUNT_PREFIX = 'crewcheck:amil:v2:';
const PROFILE_PLAN = 'crewcheck:amil-profile-plan';
/** Older versions kept one value for the whole device. It names no owner, so it is erased when the app opens and never read. */
const UNOWNED_KEYS = ['crewcheck:amil-plan', 'crewcheck:amil-care', 'crewcheck:amil-state', 'crewcheck:amil-city'];
try { for (const key of UNOWNED_KEYS) localStorage.removeItem(key); } catch {}

/** Choices made before the server said whose token this is. They wait in memory, tied to that exact token, and are never read as anyone's. */
let waiting: { token: string; changes: Array<() => void> } | null = null;

function accountKey(key: string): string | null {
  const owner = confirmedAccountId();
  if (owner && waiting) {
    const { token, changes } = waiting;
    waiting = null;
    if (token === getToken()) for (const change of changes) change();
  }
  return owner ? `${ACCOUNT_PREFIX}${encodeURIComponent(owner)}:${key.slice(FIELD_PREFIX.length)}` : null;
}

function waitForAccount(change: () => void): void {
  const token = getToken();
  if (!token) return;
  if (waiting?.token !== token) waiting = { token, changes: [] };
  waiting.changes.push(change);
}

/** Asks the server whose token this is and then saves what was waiting for it. */
export async function settleHealthPlan(): Promise<void> {
  try { if (waiting && await confirmAccount()) accountKey(PROFILE_PLAN); } catch {}
}

export function readHealthPlanSetting(key: string, fallback = ''): string {
  try {
    const stored = (name: string) => { const scoped = accountKey(name); return scoped && localStorage.getItem(scoped); };
    return stored(key) ?? (key === 'crewcheck:amil-plan' ? stored(PROFILE_PLAN) : null) ?? fallback;
  } catch { return fallback; }
}

/** The search follows the plan of the saved medical profile until this account chooses another one there; saving the profile renews it. */
export function rememberProfilePlan(profile?: { healthPlanProvider?: string; healthPlanCode?: string } | null, saved = false): void {
  // An answer without the field (nothing saved, or a profile the server could not read) says nothing about the plan.
  if (typeof profile?.healthPlanProvider !== 'string') return;
  try {
    const scoped = accountKey(PROFILE_PLAN), code = profile?.healthPlanProvider === 'Amil' ? String(profile.healthPlanCode || '') : '';
    if (!scoped) return waitForAccount(() => rememberProfilePlan(profile, saved));
    if (!['S450', 'S750'].includes(code)) return localStorage.removeItem(scoped);
    localStorage.setItem(scoped, code);
    const choice = saved && accountKey('crewcheck:amil-plan');
    if (choice) localStorage.removeItem(choice);
  } catch {}
}

/** False when the choice is not on the device yet: it waits for the account, or nobody is signed in. */
export function writeHealthPlanSetting(key: string, value: string): boolean {
  try {
    const scoped = accountKey(key);
    if (!scoped) { waitForAccount(() => writeHealthPlanSetting(key, value)); return false; }
    localStorage.setItem(scoped, value);
    return true;
  } catch { return false; }
}
