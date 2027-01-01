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
