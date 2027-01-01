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
const TRAVEL = 'crewcheck_departure_travel_v2:', PLACES = 'crewcheck:manual-places:v2:', FLIGHT = 'crewcheck_positioning_flight:', SEARCH = 'crewcheck_positioning_search:';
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
  [TRAVEL, (key, value, owner) => [TRAVEL + JSON.stringify([owner, ...JSON.parse(key.slice(TRAVEL.length)).slice(1)]), value]],
];
const renameFor = (key: string) => Object.hasOwn(RECORDS, key) ? RECORDS[key] : SCOPED.find(([prefix]) => key.startsWith(prefix))?.[1];

/** Lists are joined with the one on the device, which this page may never have been able to read. */
const listOf: Record<string, { items: (value: any) => any[]; id: string; most: number; wrap: (items: any[], owner: string) => unknown }> = {
  [PLACES]: { items: value => Array.isArray(value) ? value : [], id: 'id', most: 120, wrap: items => items },
  crewcheck_platform_gym_checkins_local_v2: { items: value => Array.isArray(value?.entries) ? value.entries : [], id: 'gymName', most: 20, wrap: (entries, accountId) => ({ accountId, entries }) },
};
const listFor = (key: string) => listOf[key.startsWith(PLACES) ? PLACES : key];
const read = (value: string | null): any => { try { return JSON.parse(value || 'null'); } catch { return null; } };

/** Records written in more than one key, the first of which names the owner: they are of one person or of nobody, never mixed. */
const GROUPS = [['crewcheck_manual_route_account', 'crewcheck_manual_route_origin'], ['crewcheck_last_geo_meta', 'crewcheck_last_geo'], ['crewcheck:places-origin-meta', 'crewcheck:places-location', 'crewcheck:places-mode']];
const groupOf = (key: string) => GROUPS.find(group => group.includes(key)) ?? [key];
/** Who the record on the device names. '' for nobody. A key that carries the owner in its own name only gets here past `admits`. */
function deviceOwner(key: string, me: string): string {
  if (!Object.hasOwn(RECORDS, key)) return me.toLowerCase();
  const first = groupOf(key)[0], raw = localStorage.getItem(first), saved = read(raw);
  if (raw !== null && fits(first, raw, me)) return me.toLowerCase();
  const name = String(first === 'crewcheck_manual_route_account' ? raw ?? '' : saved?.accountId ?? saved?.account ?? '').trim().toLowerCase();
  return name === me.toLowerCase() ? '?' : name; // names this owner without the shape of its record: not its own
}
const object = (value: string) => { const record = read(value); return record && typeof record === 'object' && !Array.isArray(record) ? record : null; };
/** The owner written in the key itself, '' when the key is not exactly as this app writes it. */
function keyOwner(key: string): string {
  try {
    if (key.startsWith(PLACES)) { const name = decodeURIComponent(key.slice(PLACES.length)); return key === PLACES + encodeURIComponent(name.toLowerCase()) ? name : ''; }
    const prefix = [FLIGHT, SEARCH, TRAVEL].find(start => key.startsWith(start)) ?? '', parts = JSON.parse(key.slice(prefix.length));
    return prefix && Array.isArray(parts) && parts.length > 1 && typeof parts[0] === 'string' && key === prefix + JSON.stringify(parts) ? parts[0] : '';
  } catch { return ''; }
}
/** The one gate of get, set, remove and settle: a key of the list and, when it carries an owner, of this very page's owner. */
const admits = (key: string, mine: Page) => Object.hasOwn(RECORDS, key) || (Boolean(mine.owner) && keyOwner(key) === (key.startsWith(PLACES) ? mine.owner.toLowerCase() : mine.owner));
/** Whether a value has the shape of its record and names this owner. Anything else is neither answered nor saved, and stays as it is. */
function fits(key: string, value: string, owner: string): boolean {
  const named = (name: unknown) => String(name ?? '').trim().toLowerCase() === owner.toLowerCase(), record = object(value);
  if (key.startsWith(PLACES)) return Array.isArray(read(value));
  if (key.startsWith(TRAVEL)) return /^\d{1,3}$/.test(value);
  if (key.startsWith(FLIGHT) || key.startsWith(SEARCH)) return record?.contextId === key.slice(key.indexOf(':') + 1);
  switch (key) {
    case 'crewcheck_last_geo': return /^\s*-?\d+(\.\d+)?(e-?\d+)?\s*,\s*-?\d+(\.\d+)?(e-?\d+)?\s*$/i.test(value);
    case 'crewcheck:places-mode': return value === 'current' || value === 'layover';
    case 'crewcheck_manual_route_origin': case 'crewcheck:places-location': return true; // free text, whose owner is in the key beside it
    case 'crewcheck_manual_route_account': return named(value);
    case 'crewcheck_departure_area': return named(record?.account);
    case 'crewcheck_platform_gym_checkins_local_v2': return named(record?.accountId) && Array.isArray(record.entries);
    default: return named(record?.accountId);
  }
}
/** When a record was made, by its own date; 0 if it does not say, or if it says the future (a wrong clock). */
function madeAt(value: string | null): number {
  const record = read(value), date = record?.savedAt ?? record?.capturedAt ?? record?.checkedAt ?? record?.updatedAt ?? record?.selectedAt ?? record?.at;
  const at = typeof date === 'number' ? date : Date.parse(date);
  return at > 0 && at <= Date.now() ? at : 0;
}

/** `waiting`: not on the device yet. A null value is a record the person cleared, at that time. */
type Held = { value: string | null; waiting: boolean; at: number };
type Page = { isCurrent: () => boolean; owner: string; before: string; proven: boolean; missed: boolean; telling: boolean; held: Map<string, Held>; asks: boolean; askedAt: number };
let page: Page | null = null;
if (typeof window !== 'undefined') for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-expired']) window.addEventListener(name, () => { page = null; });
if (typeof window !== 'undefined') window.addEventListener('crewcheck:account-confirmed', () => { if (page) { page.missed = false; currentPage(); } }); // what waited goes to the device now

function currentPage(): Page {
  if (!page?.isCurrent()) page = { isCurrent: captureAuthSession().isCurrent, owner: getToken() ? 'unproven:' + Math.random().toString(36).slice(2) : 'demo', before: '', proven: false, missed: false, telling: false, held: new Map(), asks: page === null, askedAt: performance.now() };
  const mine = page;
  if (!mine.proven && confirmedAccountId()) {
    // First proof of this very session: what it holds takes the name of the account.
    const owner = String(getStoredUser()!.id).trim(), held = [...mine.held];
    mine.before = mine.owner; mine.owner = owner; mine.proven = true; mine.held.clear();
    for (const [key, entry] of held) try {
      const named = entry.value === null ? [key, null] as const : renameFor(key)!(key, entry.value, owner);
      if (named) mine.held.set(named[0], { ...entry, value: named[1] });
    } catch {}
  }
  if (mine.proven && confirmedAccountId()) for (const key of [...mine.held.keys()]) if (mine.held.get(key)?.waiting) settle(mine, groupOf(key));
  // Whoever read nothing while the proof was missing reads again. After the reading in progress, which may be drawing a screen.
  if (mine.missed && !mine.telling && confirmedAccountId()) { mine.telling = true; setTimeout(() => { mine.telling = false; if (mine.missed && mine.isCurrent() && confirmedAccountId()) window.dispatchEvent(new Event('crewcheck:account-confirmed')); }, 0); }
  return mine;
}
function putBack(before: ReadonlyArray<readonly [string, string | null]>): void {
  for (const [key, value] of before) if (value === null) localStorage.removeItem(key);
  for (const [key, value] of before) try { if (value !== null && localStorage.getItem(key) !== value) localStorage.setItem(key, value); } catch {}
}
/** Takes waiting records to the device, a group as a whole. A full device keeps them waiting, still readable, for the next time. */
function settle(mine: Page, group: string[]): void {
  const waiting = group.flatMap(key => { const entry = mine.held.get(key); return entry?.waiting ? [[key, entry] as const] : []; });
  if (!group.every(key => admits(key, mine))) return;
  const done = () => { for (const [key, entry] of waiting) if (entry.value === null || listFor(key)) mine.held.delete(key); else entry.waiting = false; };
  const before = group.map(key => [key, localStorage.getItem(key)] as const);
  try {
    const own = deviceOwner(group[0], mine.owner) === mine.owner.toLowerCase(), saved = localStorage.getItem(group[0]);
    // Another page of the same account may have saved a newer one meanwhile.
    const made = Math.max(...waiting.map(([, entry]) => entry.value === null ? entry.at : madeAt(entry.value)));
    if (own && !listFor(group[0]) && made > 0 && madeAt(saved) > made) { for (const [key] of waiting) mine.held.delete(key); return; }
    // Only cleared, apart from the owner's name: it clears what is of this account and nothing else.
    if (waiting.every(([key, entry]) => entry.value === null || (group.length > 1 && key === group[0]))) { if (own) for (const [key, entry] of waiting) if (entry.value === null) localStorage.removeItem(key); return done(); }
    if (!own) for (const key of group) if (!listFor(key)) localStorage.removeItem(key); // the place of one record, now of this account
    for (const [key, entry] of waiting) {
      if (entry.value === null) { localStorage.removeItem(key); continue; }
      const list = listFor(key);
      if (list) {
        const items = list.items(read(entry.value)), ids = new Set(items.map(item => item?.[list.id]));
        entry.value = JSON.stringify(list.wrap([...items, ...(own ? list.items(read(saved)) : []).filter(item => !ids.has(item?.[list.id]))].slice(0, list.most), mine.owner));
      }
      localStorage.setItem(key, entry.value);
    }
    done();
  } catch {
    putBack(before);
  }
}

const RENEW_MS = 240_000, ASK_MS = 60_000;
/** A proof lasts at most five minutes: it is asked for again a little before, by whoever still uses these records, and after the reading
 * in progress, because the question itself ends the proof. Whoever read in between is told when the answer comes.
 * Not in a session that replaced another without notice: a reading halfway through a sign-in would finish it here. */
function renewProof(mine: Page): void {
  const proof = captureConfirmedGetMe();
  if (!proof && getToken()) mine.missed = true;
  if (!getToken() || !(mine.proven || mine.asks) || !canBeConfirmed() || (proof && Date.now() - proof.verifiedAt < RENEW_MS) || performance.now() - mine.askedAt < ASK_MS) return;
  mine.askedAt = performance.now();
  setTimeout(() => {
    if (!mine.isCurrent()) return;
    void getMe().then(() => { if (mine.isCurrent()) currentPage(); }).catch(() => {});
  }, 0);
}

/** The only way to the records above: it answers those of the proven account and, without a valid proof, only what this page saved in this session. */
export const personalRecords = {
  get(key: string, fallback = ''): string {
    const mine = currentPage(), held = mine.held.get(key);
    if (!admits(key, mine)) return fallback;
    renewProof(mine);
    try {
      if (!confirmedAccountId() || held?.waiting) return held?.value ?? fallback;
      const saved = deviceOwner(key, mine.owner) === mine.owner.toLowerCase() ? localStorage.getItem(key) : null;
      return saved !== null && fits(key, saved, mine.owner) ? saved : fallback;
    } catch { return fallback; }
  },
  /** An empty value clears the record, and only if it is of this account. */
  set(key: string, value: string): boolean {
    const mine = currentPage();
    if (!admits(key, mine) || (value && !fits(key, value, mine.owner))) return false;
    renewProof(mine);
    if (!value || !confirmedAccountId()) {
      mine.held.set(key, { value: value || null, waiting: true, at: Date.now() });
      if (confirmedAccountId()) settle(mine, groupOf(key));
      return true;
    }
    const before = groupOf(key).map(old => [old, localStorage.getItem(old)] as const);
    try {
      const owner = deviceOwner(key, mine.owner);
      // Never half of each person, nor of nobody: of the record being replaced only what this page itself just wrote stays.
      if (owner !== mine.owner.toLowerCase()) for (const [old, saved] of before) if (saved === null || mine.held.get(old)?.value !== saved) localStorage.removeItem(old);
      localStorage.setItem(key, value);
    } catch {
      putBack(before);
      // What this page wrote beside it would stay on the device naming nobody.
      if (deviceOwner(key, mine.owner) === '') for (const [other, saved] of before) if (saved !== null && mine.held.get(other)?.value === saved) localStorage.removeItem(other);
      // Not on the device, so the caller is told; the page still keeps it, with the keys that go together, and tries again.
      if (!listFor(key)) { mine.held.set(key, { value, waiting: false, at: Date.now() }); for (const other of groupOf(key)) { const entry = mine.held.get(other); if (entry) entry.waiting = true; } }
      return false;
    }
    // The page keeps what it wrote itself, so that the screen in use does not lose it when the proof ends without a network.
    if (listFor(key)) mine.held.delete(key); else mine.held.set(key, { value, waiting: false, at: Date.now() });
    return true;
  },
  remove(key: string): void { personalRecords.set(key, ''); },
  /** False while what is saved lives only in this page: the person must be told. */
  onDevice: () => { currentPage(); return confirmedAccountId() !== null; },
};

/** Name written in those records: the account's id once this session was proven, 'demo' without a token, or a name that
 * only this page knows. It is a name, never a permission: the device is opened by personalRecords alone. */
export const recordOwner = (): string => currentPage().owner;
/** Whether a record that personalRecords answered is of whoever is using the app now. */
export function ownsRecord(owner: unknown): boolean {
  const name = String(owner ?? '').trim().toLowerCase();
  return Boolean(name) && (name === recordOwner().toLowerCase() || name === page?.before); // the page's own name, from before the proof of this same session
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
  if (confirmedAccountId() === null) return false;
  currentPage(); // what waited goes to the device now
  return true;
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
