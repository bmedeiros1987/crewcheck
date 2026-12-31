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

/** False for good once the screen closed or the session changed: late answers must then neither show nor save anything. */
export function useAccountSession(): { isCurrent: () => boolean } {
  const mounted = useRef(true);
  const [session] = useState(captureAuthSession);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return { isCurrent: () => mounted.current && session.isCurrent() };
}

/**
 * Starts its content again at every session change, so that nothing already on screen passes to the next account.
 * If the app opened without an answer about the account (slow server, no network), asks again here, when the
 * network returns and when the person comes back, and starts the content again with that account's choices.
 */
export function AccountBoundary({ children }: { children: ReactNode }) {
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    let session = captureAuthSession(), mounted = true, asking = false;
    const restart = () => { session = captureAuthSession(); setGeneration(value => value + 1); };
    const confirmAgain = async () => {
      if (asking || !getToken() || confirmedAccountId()) return;
      asking = true;
      try { await getMe(); rememberConfirmedAccount(); if (mounted && confirmedAccountId()) restart(); } catch {} finally { asking = false; }
    };
    const storage = (event: StorageEvent) => { if (event.key === null || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) restart(); };
    const check = () => { if (!session.isCurrent()) restart(); void confirmAgain(); };
    const events = ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'];
    for (const name of events) window.addEventListener(name, restart);
    window.addEventListener('storage', storage);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    check();
    return () => {
      mounted = false;
      for (const name of events) window.removeEventListener(name, restart);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
    };
  }, []);
  return <Fragment key={generation}>{children}</Fragment>;
}
