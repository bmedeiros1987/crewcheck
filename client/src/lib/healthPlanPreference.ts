import { captureAuthSession } from './authClient';
import { confirmedAccountId, whenAccountConfirmed } from './confirmedAccount';

/*
 * Health plan search choices (plan, type of care, region) kept on the device, one set per account.
 * The owner is the account id the server confirmed for the token in use: the stored user alone proves nothing,
 * and an e-mail can be reused by another person. Without that proof nothing is read or kept.
 */
const FIELD_PREFIX = 'crewcheck:amil-';
const ACCOUNT_PREFIX = 'crewcheck:amil:v2:';
const PROFILE_PLAN = 'crewcheck:amil-profile-plan';
/** Older versions kept one value for the whole device. It names no owner, so no account ever reads it. It is set aside, not erased:
 * out of the keys that a page still on an older version would read, in one that nothing in the app opens. */
const UNOWNED_KEYS = ['crewcheck:amil-plan', 'crewcheck:amil-care', 'crewcheck:amil-state', 'crewcheck:amil-city'];
const SET_ASIDE = 'crewcheck:health-plan-unowned:v1';
try {
  const old = UNOWNED_KEYS.flatMap(key => { const value = localStorage.getItem(key); return value === null ? [] : [[key, value]]; });
  if (old.length) {
    let kept: unknown = null;
    const saved = localStorage.getItem(SET_ASIDE);
    try { kept = JSON.parse(saved || '[]'); } catch {}
    const entries = Array.isArray(kept) ? kept : [saved], entry = JSON.stringify(old); // what cannot be read stays too
    if (!entries.includes(entry)) localStorage.setItem(SET_ASIDE, JSON.stringify([...entries, entry]));
    for (const [key, value] of old) if (localStorage.getItem(key) === value) localStorage.removeItem(key); // only what is already safe there
  }
} catch {} // no room: they stay where they were, unread

/** Choices made while the account is not proven. They wait in memory for this exact session, are never read as anyone's, and end with it. */
let waiting: { isCurrent: () => boolean; changes: Array<() => void> } | null = null;
if (typeof window !== 'undefined') for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired']) window.addEventListener(name, () => { waiting = null; });

function accountKey(key: string): string | null {
  const owner = confirmedAccountId();
  if (owner && waiting) {
    const { isCurrent, changes } = waiting;
    waiting = null;
    if (isCurrent()) for (const change of changes) change();
  }
  return owner ? `${ACCOUNT_PREFIX}${encodeURIComponent(owner)}:${key.slice(FIELD_PREFIX.length)}` : null;
}

function waitForAccount(change: () => void): void {
  const { token, isCurrent } = captureAuthSession();
  if (!token) return;
  if (waiting?.isCurrent()) { waiting.changes.push(change); return; }
  waiting = { isCurrent, changes: [change] };
  // The proof lasts minutes and a screen stays open longer: the server is asked again, and what waited is saved then.
  whenAccountConfirmed(false, isCurrent, () => { accountKey(PROFILE_PLAN); });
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

/** State and city of an address are one region: a new state never keeps the city of the old one, also when both wait for the account. */
export function rememberHealthPlanRegion(state = '', city = ''): void {
  try {
    const savedState = accountKey('crewcheck:amil-state'), savedCity = accountKey('crewcheck:amil-city');
    if (!savedState || !savedCity) return waitForAccount(() => rememberHealthPlanRegion(state, city));
    if (city || (state && state !== localStorage.getItem(savedState))) localStorage.setItem(savedCity, city);
    if (state) localStorage.setItem(savedState, state);
  } catch {}
}
