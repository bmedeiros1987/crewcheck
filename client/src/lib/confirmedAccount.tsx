import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { captureAuthSession, captureConfirmedGetMe, getMe, getStoredUser, getToken, isConfirmedGetMeCurrent } from './authClient';

/*
 * The access token and the stored user are two separate writes, and another tab can be between them:
 * together they never prove whose session this is. The proof is the server's own answer (getMe), and authClient
 * already bounds it: this session's generation, the newest read, the server's session deadline and at most five minutes.
 * Nothing is kept here beyond it. Once it ends the account is unknown again, until the server answers another getMe.
 */
/** Id the server confirmed for this very session, while that proof is valid. An e-mail is not enough: another person can reuse it. */
export function confirmedAccountId(): string | null {
  try {
    const proof = captureConfirmedGetMe(), id = String(getStoredUser()?.id || '').trim().toLowerCase();
    return proof && id && proof.owner === id && isConfirmedGetMeCurrent(proof) ? id : null;
  } catch { return null; }
}

/*
 * Owner written in the records one device keeps for one person (address, position, hotel, places, car).
 * Proven account: its id. No token (demonstration, also after an expired session): 'demo', whatever user is stored.
 * Token never proven: a label derived from that very token, so another session cannot read what it saved.
 *
 * LINK is one single write that says which token the server proved to be which account, and when. It lets that same
 * session open its own records without a network for LINK_MS after the last proof. It is worth nothing for another token
 * or stored user, and any end of the session (sign-out, switch, refusal by the server) erases it, also for the same token.
 * It never proves the account to anything else: the health plan and the server's data need confirmedAccountId.
 */
const LINK = 'crewcheck_confirmed_session_v1', LINK_MS = 24 * 60 * 60_000;
if (typeof window !== 'undefined') for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-expired']) window.addEventListener(name, () => { unsaved = null; try { localStorage.removeItem(LINK); } catch {} });
/** The link when the device has no room for it. */
let unsaved: { session: string; accountId: string; provedAt: number; pending: boolean } | null = null;
let adoptedAt = 0;
const UNPROVEN = 'session:';
/** One-way mark of a token: enough to tell sessions apart, useless to sign in. */
function sessionLabel(token: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < token.length; i++) { const code = token.charCodeAt(i); a = Math.imul(a ^ code, 2654435761); b = Math.imul(b ^ code, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return UNPROVEN + (b >>> 0).toString(36) + '-' + (a >>> 0).toString(36);
}

/** Records whose owner is in a neighbour key. */
const PAIRED: Record<string, string[]> = {
  crewcheck_manual_route_account: ['crewcheck_manual_route_origin'],
  crewcheck_last_geo_meta: ['crewcheck_last_geo'],
  'crewcheck:places-origin-meta': ['crewcheck:places-location', 'crewcheck:places-mode'],
};
/** When a flight search was made; 0 for none or unreadable, just above it for a record that does not say. */
function checkedAt(record: string | null): number {
  if (record === null) return 0;
  try { const at = Date.parse(JSON.parse(record)?.checkedAt); return at > 0 && at <= Date.now() ? at : 1; } catch { return 1; } // a future time came from a wrong clock
}
/** Typed lists are joined, not replaced: the account may already have its own. */
const PLACES = 'crewcheck:manual-places:v2:';
/** What this very token saved before being proven passes to its account. What other tokens left unproven can no longer be read: it is erased. */
function adoptRecords(label: string, id: string): boolean {
  let complete = true;
  // Some records keep their own key, a JSON text, inside the value: there the quotes are escaped.
  const forms = (text: string) => { const quoted = JSON.stringify(text); return [JSON.stringify(quoted).slice(1, -1), quoted]; };
  const from = forms(label), to = forms(id), rename = (text: string) => from.reduce((result, form, index) => result.replaceAll(form, to[index]), text);
  for (const key of [...Array(localStorage.length)].map((_, index) => localStorage.key(index) || '').filter(name => name.startsWith('crewcheck'))) {
    // A full device keeps the label, which this session still reads, and it is tried again at the next proof.
    try {
      if ((key.includes('["' + UNPROVEN) || key.includes(encodeURIComponent(UNPROVEN))) && !key.includes(from[1]) && !key.endsWith(encodeURIComponent(label))) { localStorage.removeItem(key); continue; }
      const value = localStorage.getItem(key) || '', owner = value.startsWith(UNPROVEN) ? value : /"account(?:Id)?":"(session:[a-z0-9-]+)"/.exec(value)?.[1];
      if (owner && owner !== label) { for (const gone of [key, ...(PAIRED[key] || [])]) localStorage.removeItem(gone); continue; }
      if (key === PLACES + encodeURIComponent(label)) {
        const own = PLACES + encodeURIComponent(id.toLowerCase());
        localStorage.setItem(own, JSON.stringify([...JSON.parse(value || '[]'), ...JSON.parse(localStorage.getItem(own) || '[]')].slice(0, 120)));
        localStorage.removeItem(key);
        continue;
      }
      // A search in progress answers to the old name and is discarded there: it must not block the next one.
      if (key.includes(from[1]) && value.includes('"status":"checking"')) { localStorage.removeItem(key); continue; }
      const name = rename(key), next = value === label ? id : rename(value);
      if (name === key && next === value) continue;
      // The account may already have a record of the same search: the newer one stays.
      if (name === key || checkedAt(next) > checkedAt(localStorage.getItem(name))) localStorage.setItem(name, next);
      if (name !== key) localStorage.removeItem(key);
    } catch { complete = false; }
  }
  return complete;
}

/** Id proven for the token in use, now or in the last LINK_MS. Only for records of the device. */
function provenId(): string | null {
  const now = confirmedAccountId(), token = getToken(), stored = String(getStoredUser()?.id || '').trim();
  if (!token) return null;
  const label = sessionLabel(token);
  try {
    const saved = unsaved ?? JSON.parse(localStorage.getItem(LINK) || 'null'), age = Date.now() - Number(saved?.provedAt);
    const linked = saved?.session === label && String(saved.accountId).toLowerCase() === stored.toLowerCase() && age >= 0 && age < LINK_MS;
    const provedAt = now ? captureConfirmedGetMe()?.verifiedAt ?? 0 : 0;
    const adopt = !linked || (saved.pending && adoptedAt !== provedAt); // what is pending is tried once per proof
    if (now && (adopt || provedAt > saved.provedAt + 60_000)) { // never back in time: two tabs would answer each other forever
      if (adopt) adoptedAt = provedAt;
      const link = { session: label, accountId: stored, provedAt: linked ? Math.max(provedAt, saved.provedAt) : provedAt, pending: adopt ? !adoptRecords(label, stored) : saved.pending };
      try { localStorage.setItem(LINK, JSON.stringify(link)); unsaved = null; } catch { unsaved = link; }
    }
    if (!now && !linked) return null;
  } catch { if (!now) return null; }
  return stored || null;
}

export function recordOwner(): string {
  const token = getToken();
  return provenId() || (token ? sessionLabel(token) : 'demo');
}

/** Whether a kept record is of whoever is using the app now, counting what this same session saved before being proven. */
export function ownsRecord(owner: unknown): boolean {
  const name = String(owner ?? '').trim().toLowerCase();
  return Boolean(name) && (name === recordOwner().toLowerCase() || name === unprovenOwner());
}

/** The label of the token in use: what it saved before being proven. */
export function unprovenOwner(): string | null { const token = getToken(); return token ? sessionLabel(token) : null; }

/** False while nobody proved whose session this is, the demonstration included: records of someone else are not shown, but not erased either. */
export function ownerSettled(): boolean { return provenId() !== null; }
/** getMe never proves a visitor for local data, so nothing waits for it. */
export const canBeConfirmed = () => !['visitor', 'guest'].includes(getStoredUser()?.role || '');

let asking: { isCurrent: () => boolean; answer: Promise<unknown> } | null = null;
/** True when the account of this session is proven, asking the server if it is not known now. */
export async function confirmAccount(): Promise<boolean> {
  if (confirmedAccountId()) return true;
  if (!getToken()) return false;
  if (!asking?.isCurrent()) {
    const { isCurrent } = captureAuthSession(), mine = asking = { isCurrent, answer: getMe().finally(() => { if (asking === mine) asking = null; }) };
  }
  try { await asking!.answer; } catch { return false; }
  return confirmedAccountId() !== null;
}

const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 240_000];
/** For a screen opened before the server said whose session it is: keeps asking, and calls `done` once, in that same session.
 * `known` tells whether the account was already proven when the screen read its values. */
export function whenAccountConfirmed(known: boolean, isCurrent: () => boolean, done: () => void): () => void {
  if (known || !getToken() || !canBeConfirmed()) return () => {};
  let ended = false, attempt = 0, timer = 0;
  const events: Array<[EventTarget, string]> = [[window, 'focus'], [window, 'online'], [document, 'visibilitychange']];
  const end = () => { ended = true; window.clearTimeout(timer); for (const [target, name] of events) target.removeEventListener(name, ask); };
  const ask = async () => {
    window.clearTimeout(timer);
    if (!isCurrent()) return end();
    const proven = await confirmAccount();
    if (ended) return;
    if (!isCurrent()) return end();
    if (proven) { end(); return done(); }
    window.clearTimeout(timer);
    if (attempt < RETRY_MS.length) timer = window.setTimeout(ask, RETRY_MS[attempt++]);
  };
  for (const [target, name] of events) target.addEventListener(name, ask);
  void ask();
  return end;
}

/** False for good once the screen closed or the session changed: late answers must then neither show nor save anything. */
export function useAccountSession(): { isCurrent: () => boolean } {
  const mounted = useRef(true);
  const [session] = useState(captureAuthSession);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return { isCurrent: () => mounted.current && session.isCurrent() };
}

/** Starts its content again at every session change, so that nothing already on screen passes to the next account. */
export function AccountBoundary({ children }: { children: ReactNode }) {
  const [generation, setGeneration] = useState(0);
  const [opened] = useState(captureAuthSession); // before the content, so a change while it opens is noticed
  useEffect(() => {
    let session = opened;
    const restart = () => { session = captureAuthSession(); setGeneration(value => value + 1); };
    const storage = (event: StorageEvent) => { if (event.key === null || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) restart(); };
    const check = () => { if (!session.isCurrent()) restart(); };
    const events = ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'];
    for (const name of events) window.addEventListener(name, restart);
    window.addEventListener('storage', storage);
    window.addEventListener('focus', check);
    check();
    return () => {
      for (const name of events) window.removeEventListener(name, restart);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', check);
    };
  }, []);
  return <Fragment key={generation}>{children}</Fragment>;
}
