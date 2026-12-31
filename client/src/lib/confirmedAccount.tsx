import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { captureAuthSession, captureConfirmedGetMe, getMe, getStoredUser, getToken, isConfirmedGetMeCurrent } from './authClient';

/*
 * The access token and the stored user are two separate writes, and another tab can be between them:
 * together they never prove whose session this is. The proof is the server's own answer (getMe) for the
 * token that was sent. It is kept in memory only, tied to that exact token, and is never guessed again.
 */
let confirmed: { token: string; id: string } | null = null;
const storedId = () => String(getStoredUser()?.id || '').trim().toLowerCase();

/** Call right after getMe. Keeps the proof only if it names a stable id; an e-mail can be reused by another person. */
export function rememberConfirmedAccount(): void {
  const proof = captureConfirmedGetMe(), session = captureAuthSession(), id = storedId();
  if (!proof || !session.token || !id || proof.owner !== id) return;
  // Everything above was read before this check, so it all belongs to the token the server answered for.
  if (session.isCurrent() && isConfirmedGetMeCurrent(proof)) confirmed = { token: session.token, id };
}

/** Id the server confirmed for the token in use now; null while it is unknown, expired, a demonstration or half changed. */
export function confirmedAccountId(): string | null {
  try {
    rememberConfirmedAccount();
    return confirmed && confirmed.token === getToken() && confirmed.id === storedId() ? confirmed.id : null;
  } catch { return null; }
}

/*
 * Owner written in the records one device keeps for one person (address, position, hotel, places, car).
 * Proven account: its id. No token (demonstration, also after an expired session): 'demo', whatever user is stored.
 * Token not proven yet: a label of this page and this token, which nobody else can read.
 */
let unproven: { token: string; label: string } | null = null;
export function recordOwner(): string {
  if (confirmedAccountId()) return String(getStoredUser()?.id).trim();
  const token = getToken();
  if (!token) return 'demo';
  if (unproven?.token !== token) unproven = { token, label: `session:${Date.now().toString(36)}${Math.random().toString(36).slice(2)}` };
  return unproven.label;
}

/** Whether a kept record is of whoever is using the app now, counting what this same session saved before being proven. */
export function ownsRecord(owner: unknown): boolean {
  const name = String(owner ?? '').trim().toLowerCase();
  return Boolean(name) && (name === recordOwner().toLowerCase() || (unproven !== null && unproven.token === getToken() && name === unproven.label));
}

/** The label used by this session before being proven, if any: what it saved meanwhile can then move to the account. */
export function unprovenOwner(): string | null { return unproven && unproven.token === getToken() ? unproven.label : null; }

/** False while the server has not said whose token this is: a record of someone else may be of this person, so it is not shown nor erased. */
export function ownerSettled(): boolean { return !getToken() || confirmedAccountId() !== null; }

let asking: { token: string; answer: Promise<unknown> } | null = null;
/** True when the account of the token in use is proven, asking the server if it is not known yet. */
export async function confirmAccount(): Promise<boolean> {
  if (confirmedAccountId()) return true;
  const token = getToken();
  if (!token) return false;
  if (asking?.token !== token) {
    const mine = asking = { token, answer: getMe().finally(() => { if (asking === mine) asking = null; }) };
  }
  try { await asking.answer; } catch { return false; }
  return confirmedAccountId() !== null;
}

const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 240_000];
/** For a screen opened before the server said whose session it is: keeps asking, and calls `done` once, in that same session.
 * `known` tells whether the account was already proven when the screen read its values. */
export function whenAccountConfirmed(known: boolean, isCurrent: () => boolean, done: () => void): () => void {
  if (known || !getToken()) return () => {};
  let ended = false, attempt = 0, timer = 0;
  const events: Array<[EventTarget, string]> = [[window, 'focus'], [window, 'online'], [document, 'visibilitychange']];
  const end = () => { ended = true; window.clearTimeout(timer); for (const [target, name] of events) target.removeEventListener(name, ask); };
  const ask = async () => {
    window.clearTimeout(timer);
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
