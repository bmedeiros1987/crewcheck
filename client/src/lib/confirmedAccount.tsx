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
 * Records that one device keeps for one person: address, position, hotel, typed places, car, check-ins, positioning flights.
 * The device is read and written only while the server's proof above is valid. Without it (offline start, proof out of
 * date, demonstration, visitor) nothing is read from the device nor saved on it: what is typed stays in the memory of
 * this page, only for this very session, and reaches the device when the server confirms that same session.
 * The memory ends at any session change, even if an identical token comes back. Nothing derived from the token is stored,
 * and no key outside this list is ever read, moved or rewritten.
 */
type Rename = (key: string, value: string, owner: string) => [key: string, value: string] | null;
const same: Rename = (key, value) => [key, value];
const ownerField = (field: 'accountId' | 'account'): Rename => (key, value, owner) => [key, JSON.stringify({ ...JSON.parse(value), [field]: owner })];
/** The key of a flight search is a list that starts with the owner, repeated inside the record. */
const searched = (prefix: string): Rename => (key, value, owner) => {
  const record = JSON.parse(value), contextId = JSON.stringify([owner, ...JSON.parse(key.slice(prefix.length)).slice(1)]);
  return record.status === 'checking' ? null : [prefix + contextId, JSON.stringify({ ...record, contextId })]; // a search in progress must not block the next one
};
const PLACES = 'crewcheck:manual-places:v2:', FLIGHT = 'crewcheck_positioning_flight:', SEARCH = 'crewcheck_positioning_search:';
const RECORDS: Record<string, Rename> = {
  crewcheck_last_address: ownerField('accountId'),
  crewcheck_my_car_parking_position_v1: ownerField('accountId'),
  crewcheck_platform_gym_checkins_local_v2: ownerField('accountId'),
  crewcheck_departure_area: ownerField('account'),
  crewcheck_last_geo: same,
  crewcheck_last_geo_meta: ownerField('accountId'),
  crewcheck_manual_route_origin: same,
  crewcheck_manual_route_account: (key, _value, owner) => [key, owner],
  'crewcheck:places-mode': same,
  'crewcheck:places-location': same,
  'crewcheck:places-origin-meta': ownerField('accountId'),
};
const SCOPED: Array<[prefix: string, rename: Rename]> = [
  [PLACES, (_key, value, owner) => [PLACES + encodeURIComponent(owner.toLowerCase()), value]], [FLIGHT, searched(FLIGHT)], [SEARCH, searched(SEARCH)],
];
const renameFor = (key: string) => Object.hasOwn(RECORDS, key) ? RECORDS[key] : SCOPED.find(([prefix]) => key.startsWith(prefix))?.[1];

/** Lists are joined with the one on the device, which this page may never have been able to read. */
const listOf: Record<string, { items: (value: any) => any[]; id: string; most: number; wrap: (items: any[], owner: string) => unknown }> = {
  [PLACES]: { items: value => Array.isArray(value) ? value : [], id: 'id', most: 120, wrap: items => items },
  crewcheck_platform_gym_checkins_local_v2: { items: value => Array.isArray(value?.entries) ? value.entries : [], id: 'gymName', most: 20, wrap: (entries, accountId) => ({ accountId, entries }) },
};
const listFor = (key: string) => listOf[key.startsWith(PLACES) ? PLACES : key];
const read = (value: string | null): any => { try { return JSON.parse(value || 'null'); } catch { return null; } };
const isOf = (saved: string | null, owner: string) => String(read(saved)?.accountId ?? '').trim().toLowerCase() === owner.toLowerCase();

/** `waiting`: not on the device yet. A null value is a record the person deleted. */
type Held = { value: string | null; waiting: boolean };
type Page = { isCurrent: () => boolean; owner: string; proven: boolean; held: Map<string, Held>; asks: boolean; askedAt: number };
let page: Page | null = null, pages = 0;
if (typeof window !== 'undefined') for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-expired']) window.addEventListener(name, () => { page = null; });

function currentPage(): Page {
  if (!page?.isCurrent()) page = { isCurrent: captureAuthSession().isCurrent, owner: getToken() ? 'unproven:' + ++pages : 'demo', proven: false, held: new Map(), asks: page === null, askedAt: performance.now() };
  const mine = page;
  if (!mine.proven && confirmedAccountId()) {
    // First proof of this very session: what it holds takes the name of the account.
    const owner = String(getStoredUser()!.id).trim(), held = [...mine.held];
    mine.owner = owner; mine.proven = true; mine.held.clear();
    for (const [key, entry] of held) try {
      const named = entry.value === null ? [key, null] as const : renameFor(key)!(key, entry.value, owner);
      if (named) mine.held.set(named[0], { ...entry, value: named[1] });
    } catch {}
  }
  if (mine.proven && confirmedAccountId()) for (const key of [...mine.held.keys()]) settle(mine, key);
  return mine;
}
/** Takes one waiting record to the device. A full device keeps it waiting, still readable, for the next time. */
function settle(mine: Page, key: string): void {
  const entry = mine.held.get(key);
  if (!entry?.waiting) return;
  try {
    const saved = localStorage.getItem(key), list = listFor(key);
    if (entry.value === null) { if (isOf(saved, mine.owner)) localStorage.removeItem(key); mine.held.delete(key); return; }
    if (list) {
      const own = list.items(read(entry.value)), ids = new Set(own.map(item => item?.[list.id]));
      const before = key.startsWith(PLACES) || isOf(saved, mine.owner) ? list.items(read(saved)) : [];
      entry.value = JSON.stringify(list.wrap([...own, ...before.filter(item => !ids.has(item?.[list.id]))].slice(0, list.most), mine.owner));
    }
    localStorage.setItem(key, entry.value);
    if (list) mine.held.delete(key); else entry.waiting = false;
  } catch {}
}

const RENEW_MS = 240_000, ASK_MS = 60_000;
/** A proof lasts at most five minutes: it is asked for again a little before, by whoever still uses these records.
 * Not in a session that replaced another without notice: a reading halfway through a sign-in would finish it here. */
function renewProof(mine: Page): void {
  const proof = captureConfirmedGetMe();
  if (!getToken() || !(mine.proven || mine.asks) || !canBeConfirmed() || (proof && Date.now() - proof.verifiedAt < RENEW_MS) || performance.now() - mine.askedAt < ASK_MS) return;
  mine.askedAt = performance.now();
  void getMe().then(() => { if (!proof && confirmedAccountId()) { currentPage(); window.dispatchEvent(new Event('crewcheck:account-confirmed')); } }).catch(() => {});
}

/** The only way to the records above. Without a valid proof it answers only what this page saved in this session. */
export const personalRecords = {
  get(key: string, fallback = ''): string {
    const mine = currentPage(), held = mine.held.get(key);
    renewProof(mine);
    try { return (confirmedAccountId() && !held?.waiting ? localStorage.getItem(key) : held?.value) ?? fallback; } catch { return fallback; }
  },
  set(key: string, value: string): boolean {
    if (!renameFor(key)) return false;
    const mine = currentPage();
    renewProof(mine);
    if (!confirmedAccountId()) { if (value) mine.held.set(key, { value, waiting: true }); else mine.held.delete(key); return true; }
    try { localStorage.setItem(key, value); } catch { return false; }
    // The page keeps what it wrote itself, so that the screen in use does not lose it when the proof ends without a network.
    if (value && !listFor(key)) mine.held.set(key, { value, waiting: false }); else mine.held.delete(key);
    return true;
  },
  /** Deletes a record that names its owner, and only if it is of this account. */
  remove(key: string): void { const mine = currentPage(); mine.held.set(key, { value: null, waiting: true }); if (confirmedAccountId()) settle(mine, key); },
};

/** Name written in those records: the account's id once this session was proven, 'demo' without a token, or a name that
 * only this page knows. It is a name, never a permission: the device is opened by personalRecords alone. */
export const recordOwner = (): string => currentPage().owner;
/** Whether a record that personalRecords answered is of whoever is using the app now. */
export function ownsRecord(owner: unknown): boolean {
  const name = String(owner ?? '').trim().toLowerCase();
  return Boolean(name) && name === recordOwner().toLowerCase();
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
