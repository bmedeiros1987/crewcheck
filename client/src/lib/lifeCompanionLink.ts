import { captureAuthSession } from './authClient';

/**
 * Samsung Health belongs to the device, not to a CrewCheck account, and its summary carries no account.
 * The owner is therefore never inferred: one signed-in account claims this device by an explicit tap,
 * and only that account reads the summary. The key is device-wide on purpose; it holds no health data.
 */
const LINK_KEY = 'crewcheck:life:companion-link:v1';
export type CompanionLink = 'this' | 'other' | 'none';

function currentOwner(): string | null {
  try {
    const session = captureAuthSession();
    return session.token && session.owner && session.isCurrent() ? session.owner : null;
  } catch { return null; }
}

export function companionLink(): CompanionLink {
  const owner = currentOwner();
  try {
    const raw = localStorage.getItem(LINK_KEY);
    if (!raw) return 'none';
    const linked = JSON.parse(raw)?.owner;
    // An unreadable link is treated as someone else's: it asks for a new choice instead of reading.
    return owner !== null && linked === owner ? 'this' : 'other';
  } catch { return 'other'; }
}

export function linkCompanion(): boolean {
  const owner = currentOwner();
  if (!owner) return false;
  try { localStorage.setItem(LINK_KEY, JSON.stringify({ owner })); } catch { return false; }
  return companionLink() === 'this';
}

/** Only the linked account can undo its own link. */
export function unlinkCompanion(): boolean {
  if (companionLink() !== 'this') return false;
  try { localStorage.removeItem(LINK_KEY); return true; } catch { return false; }
}
