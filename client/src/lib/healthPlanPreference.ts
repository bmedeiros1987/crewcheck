import { getStoredUser, getToken } from './authClient';

/*
 * Health plan search choices (plan, type of care, region) kept on the device, one set per account.
 * The owner is the account id: an e-mail can be reused by another person. Without an id nothing is kept.
 */
const FIELD_PREFIX = 'crewcheck:amil-';
const ACCOUNT_PREFIX = 'crewcheck:amil:v2:';
/** Older versions kept one value for the whole device. It names no owner, so it is erased when the app opens and never read. */
const UNOWNED_KEYS = ['crewcheck:amil-plan', 'crewcheck:amil-care', 'crewcheck:amil-state', 'crewcheck:amil-city'];
try { for (const key of UNOWNED_KEYS) localStorage.removeItem(key); } catch {}

export function isHealthPlanSetting(key: string): boolean { return key.startsWith(FIELD_PREFIX); }

function accountKey(key: string): string | null {
  const owner = getToken() ? String(getStoredUser()?.id || '').trim().toLowerCase() : '';
  return owner ? `${ACCOUNT_PREFIX}${encodeURIComponent(owner)}:${key.slice(FIELD_PREFIX.length)}` : null;
}

export function readHealthPlanSetting(key: string, fallback = ''): string {
  try { const scoped = accountKey(key); return (scoped && localStorage.getItem(scoped)) ?? fallback; } catch { return fallback; }
}

export function writeHealthPlanSetting(key: string, value: string): boolean {
  try {
    const scoped = accountKey(key);
    if (!scoped) return false;
    localStorage.setItem(scoped, value);
    return true;
  } catch { return false; }
}
