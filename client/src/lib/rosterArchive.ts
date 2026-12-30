/**
 * History-only roster archive: the original PDF plus what the parser read from it.
 *
 * It is deliberately a separate store. /api/rosters keeps one row per account and month and
 * replaces it in place, startup reopens the newest import, and the calendar gives each day to
 * the last import. An old PDF sent down that path would become the active roster. Nothing here
 * writes to the active roster, its history, the calendar, Telegram or notices, and no
 * active-roster reader looks at this store.
 *
 * Each device keeps a full copy, in one database per account, and syncs it with the account
 * through /api/platform/roster-archive. Without the account copy everything still works here.
 */
import { authFetch, captureAuthSession, getStoredUser, getToken } from './authClient';
import { sha256Hex } from './fileSha256';
import { keepPublishedRestWindows } from './freeDayStartEvidence';
import { withImportedDocument } from './rosterClockBasis';
import type { CrewRoster } from './pdfParser';

export type ArchivedRoster = {
  /** SHA-256 of the PDF bytes; also the deduplication key. */
  sha256: string;
  owner: string;
  fileName: string;
  size: number;
  archivedAt: string;
  year: number | null;
  month: number | null;
  /** Null when the parser could not read the file. The PDF is kept anyway. */
  roster: CrewRoster | null;
};
/** `synced`: the account has had this file, so its absence there means it was removed. */
type StoredRoster = ArchivedRoster & {
  pdf: ArrayBuffer;
  synced?: boolean;
  /**
   * The account no longer has this file, and this copy never reached it. It stays apart, out of the
   * history and never uploaded, until the user restores or removes it. The value is the server's
   * name for the removal this device last saw; restoring has to send it back.
   */
  removedRevision?: string;
  /** The account answered 413 to this file. It is not sent again until the user asks (retryRefusedRosters). */
  refused?: keyof ArchiveBlocked;
};

export type ArchiveReport = {
  added: number;
  duplicates: number;
  /** Archived without a reading; a subset of `added`. */
  unread: number;
  /** Not archived, with the reason shown to the user. */
  rejected: { fileName: string; reason: string }[];
};
export type ParseRoster = (file: File) => Promise<CrewRoster>;

const DB_PREFIX = 'crewcheck-roster-archive-v1:account:';
const STORE = 'rosters';
export const ARCHIVE_LIMITS = Object.freeze({ files: 500, pdfBytes: 10 * 1024 * 1024, accountPdfBytes: 4 * 1024 * 1024, accountRosterBytes: 1024 * 1024, zipBytes: 100 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 });

type Session = ReturnType<typeof captureAuthSession>;
const staleSession = () => Object.assign(new Error('A conta mudou durante a operação. Nada mais foi gravado.'), { code: 'STALE_SESSION' });

function requireSession(): Session {
  const session = captureAuthSession();
  if (!getToken() || !session.owner || ['visitor', 'guest'].includes(String(getStoredUser()?.role || ''))) {
    throw Object.assign(new Error('Entre na sua conta para usar o arquivo de escalas antigas.'), { code: 'AUTH_REQUIRED' });
  }
  return session;
}
function assertCurrent(session: Session): void { if (!session.isCurrent()) throw staleSession(); }
const databaseName = (owner: string) => DB_PREFIX + encodeURIComponent(owner);

function openDatabase(owner: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName(owner), 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'sha256' }); };
    request.onsuccess = () => {
      // Lets account erasure in another tab delete the database instead of waiting for this one.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Armazenamento indisponível neste navegador.'));
  });
}

async function withStore<T>(session: Session, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  assertCurrent(session);
  const db = await openDatabase(session.owner);
  try {
    assertCurrent(session);
    const result = await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(request.error || tx.error || new Error('Não foi possível gravar neste dispositivo.'));
    });
    assertCurrent(session);
    return result;
  } finally { db.close(); }
}

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;
const isPdf = (bytes: ArrayBuffer) => new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, Math.min(1024, bytes.byteLength))).includes('%PDF-');
const isZip = (file: File) => /\.zip$/i.test(file.name) || /^application\/(x-)?zip/i.test(file.type);

type Candidate = { fileName: string; read: () => Promise<ArrayBuffer> };

/** Expands ZIPs lazily: one PDF in memory at a time. */
async function collect(files: File[], report: ArchiveReport): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  for (const file of files) {
    if (!isZip(file)) { candidates.push({ fileName: file.name, read: () => file.arrayBuffer() }); continue; }
    if (file.size > ARCHIVE_LIMITS.zipBytes) { report.rejected.push({ fileName: file.name, reason: 'ZIP acima de 100 MB' }); continue; }
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const entries = Object.values(zip.files).filter((entry) => !entry.dir && /\.pdf$/i.test(entry.name) && !/(^|\/)(__MACOSX\/|\._)/.test(entry.name));
      if (!entries.length) report.rejected.push({ fileName: file.name, reason: 'ZIP sem PDFs' });
      for (const entry of entries) candidates.push({ fileName: baseName(entry.name), read: () => entry.async('arraybuffer') });
    } catch { report.rejected.push({ fileName: file.name, reason: 'não consegui abrir o ZIP' }); }
  }
  return candidates;
}

/** The PDF is the source; its raw text would only repeat it, with other people's names. */
function withoutRawText(roster: CrewRoster): CrewRoster {
  const kept = keepPublishedRestWindows(withImportedDocument(roster));
  return { ...kept, rawText: '', days: kept.days.map((day) => ({ ...day, rawText: '' })) };
}
function period(roster: CrewRoster | null): Pick<ArchivedRoster, 'year' | 'month'> {
  const year = Number(roster?.year), month = Number(roster?.month);
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12 ? { year, month } : { year: null, month: null };
}

/**
 * Archives PDFs (loose or inside ZIPs) one by one. Safe to repeat: bytes already archived in
 * this account are counted as duplicates and left untouched. Two different files of the same
 * month are both kept, and neither is treated as a revision of the other.
 */
export async function archiveRosterFiles(files: File[], parse: ParseRoster, onProgress?: (done: number, total: number) => void): Promise<ArchiveReport> {
  const session = requireSession();
  const report: ArchiveReport = { added: 0, duplicates: 0, unread: 0, rejected: [] };
  const candidates = await collect(files, report);
  if (candidates.length > ARCHIVE_LIMITS.files) throw new Error(`Envie até ${ARCHIVE_LIMITS.files} PDFs por vez.`);
  let total = 0, done = 0;
  for (const { fileName, read } of candidates) {
    assertCurrent(session);
    onProgress?.(done, candidates.length);
    done += 1;
    let pdf: ArrayBuffer;
    try { pdf = await read(); } catch { report.rejected.push({ fileName, reason: 'arquivo ilegível' }); continue; }
    total += pdf.byteLength;
    if (total > ARCHIVE_LIMITS.totalBytes) throw new Error('O lote passou de 200 MB. O que já foi arquivado continua salvo; envie o restante em partes.');
    if (pdf.byteLength > ARCHIVE_LIMITS.pdfBytes) { report.rejected.push({ fileName, reason: 'PDF acima de 10 MB' }); continue; }
    if (!isPdf(pdf)) { report.rejected.push({ fileName, reason: 'não é um PDF' }); continue; }
    const sha256 = await sha256Hex(pdf);
    if (await withStore(session, 'readonly', (store) => store.count(sha256))) { report.duplicates += 1; continue; }
    let roster: CrewRoster | null = null;
    try {
      // The parser gets its own copy: PDF.js may detach the buffer it reads.
      const parsed = await parse(new File([pdf.slice(0)], fileName, { type: 'application/pdf' }));
      if (parsed?.days?.length) roster = withoutRawText(parsed);
    } catch { /* kept without a reading */ }
    const record: StoredRoster = { sha256, owner: session.owner, fileName, size: pdf.byteLength, archivedAt: new Date().toISOString(), ...period(roster), roster, pdf };
    try { await withStore(session, 'readwrite', (store) => store.add(record)); }
    catch (error) {
      // Another tab archived the same bytes between the check and the write.
      if ((error as DOMException)?.name === 'ConstraintError') { report.duplicates += 1; continue; }
      if ((error as DOMException)?.name === 'QuotaExceededError') throw new Error('Sem espaço neste dispositivo. O que já foi arquivado continua salvo.');
      throw error;
    }
    report.added += 1;
    if (!roster) report.unread += 1;
  }
  onProgress?.(done, candidates.length);
  await settled(); // so the next sync starts after these files
  if (report.added) await navigator.storage?.persist?.().catch(() => false);
  return report;
}

const ROUTE = '/api/platform/roster-archive';
const SYNC_INTERVAL = 5 * 60_000;
/**
 * `account` false: the account copy is unavailable. `pending`: files still only on this device.
 * `blocked`: files that stay here because the account refuses their size: the PDF, what was read
 * from it, or the whole request. Never part of `pending`.
 * `refused`: how many of those the account itself refused; only the user sends them again.
 * `missing`: files in the account that did not arrive here.
 */
export type ArchiveSync = { account: boolean; pending: number; blocked: ArchiveBlocked; refused: number; missing: number };
export type ArchiveBlocked = { pdf: number; reading: number; request: number };
const noneBlocked = (): ArchiveBlocked => ({ pdf: 0, reading: 0, request: 0 });
type AccountItem = Omit<ArchivedRoster, 'owner' | 'roster'>;
type AccountList = { items: AccountItem[]; removed: string[]; revisions?: Record<string, string> };

const uploadBody = (item: StoredRoster, restore?: string) => JSON.stringify({ fileName: item.fileName, archivedAt: item.archivedAt, roster: item.roster, pdf: toBase64(item.pdf), restore });
/** What the account would refuse for its size, known without sending it. */
function oversize(item: StoredRoster): keyof ArchiveBlocked | null {
  if (item.size > ARCHIVE_LIMITS.accountPdfBytes) return 'pdf';
  return item.roster && new TextEncoder().encode(JSON.stringify(item.roster)).length > ARCHIVE_LIMITS.accountRosterBytes ? 'reading' : null;
}
/** The size the account reported. A 413 without a known code can only be about the whole request. */
function refusedSize(error: unknown): keyof ArchiveBlocked | null {
  const { status, code } = error as { status?: number; code?: string };
  if (status !== 413) return null;
  return code === 'ARCHIVE_PDF_TOO_LARGE' ? 'pdf' : code === 'ARCHIVE_ROSTER_TOO_LARGE' ? 'reading' : 'request';
}
/** The current removal named by the account's refusal, or undefined when it was refused for another reason. */
function refusedRemoval(error: unknown): string | undefined {
  const { code, payload } = error as { code?: string; payload?: { revision?: string } };
  return code === 'ARCHIVE_REMOVED' ? String(payload?.revision ?? '') : undefined;
}

function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes); let binary = '';
  for (let start = 0; start < view.length; start += 0x8000) binary += String.fromCharCode(...view.subarray(start, start + 0x8000));
  return btoa(binary);
}
const fromBase64 = (value: string): ArrayBuffer => Uint8Array.from(atob(value), (char) => char.charCodeAt(0)).buffer;

async function syncSession(session: Session): Promise<ArchiveSync> {
  const local = await withStore<StoredRoster[]>(session, 'readonly', (store) => store.getAll());
  let remote: AccountList;
  try { remote = await authFetch<AccountList>(ROUTE, { cache: 'no-store' }); }
  catch { assertCurrent(session); return { account: false, pending: local.filter((item) => !item.synced && item.removedRevision === undefined).length, blocked: noneBlocked(), refused: 0, missing: 0 }; }
  assertCurrent(session);
  if (!Array.isArray(remote?.items) || !Array.isArray(remote.removed)) return { account: false, pending: local.length, blocked: noneBlocked(), refused: 0, missing: 0 };
  const inAccount = new Set(remote.items.map((item) => item.sha256)), removed = new Set(remote.removed);
  const blocked = noneBlocked();
  let pending = 0, refused = 0;
  for (const item of local) {
    const { sha256 } = item;
    // Removed on another device after the account had it from here. A copy that never got there is set apart below.
    if (item.synced && removed.has(sha256)) { await withStore(session, 'readwrite', (store) => store.delete(sha256)); continue; }
    if (!inAccount.has(sha256)) {
      const setApart = (removedRevision: string) => withStore(session, 'readwrite', (store) => store.put({ ...item, removedRevision }));
      if (removed.has(sha256)) { await setApart(remote.revisions?.[sha256] ?? ''); continue; }
      if (item.removedRevision !== undefined) continue;
      const size = oversize(item);
      if (size) { blocked[size] += 1; continue; }
      if (item.refused) { blocked[item.refused] += 1; refused += 1; continue; }
      try { await authFetch(ROUTE, { method: 'POST', body: uploadBody(item) }); }
      catch (error) {
        assertCurrent(session);
        const removal = refusedRemoval(error), tooLarge = refusedSize(error);
        if (removal !== undefined) await setApart(removal); // removed elsewhere since the list was read
        else if (tooLarge) {
          await withStore(session, 'readwrite', (store) => store.put({ ...item, refused: tooLarge }));
          blocked[tooLarge] += 1; refused += 1;
        }
        else pending += 1;
        continue;
      }
    }
    if (!item.synced) await withStore(session, 'readwrite', (store) => store.put({ ...item, synced: true, removedRevision: undefined, refused: undefined }));
  }
  const here = new Set(local.map((item) => item.sha256));
  const queue = remote.items.filter((item) => !here.has(item.sha256));
  let missing = queue.length;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      let received: { item: AccountItem & { roster: CrewRoster | null; pdf: string } };
      try { received = await authFetch(`${ROUTE}/${next.sha256}`, { cache: 'no-store' }); } catch { assertCurrent(session); continue; }
      const { sha256, fileName, size, year, month, archivedAt, roster } = received.item, pdf = fromBase64(received.item.pdf);
      if (sha256 !== next.sha256 || await sha256Hex(pdf) !== sha256) continue;
      await withStore(session, 'readwrite', (store) => store.put({ sha256, owner: session.owner, fileName, size, year, month, archivedAt, roster, pdf, synced: true }));
      missing -= 1;
    }
  }));
  return { account: true, pending, blocked, refused, missing };
}

let running: { session: Session; result: Promise<ArchiveSync> } | null = null;
const settled = async () => { await running?.result.catch(() => undefined); };
let lastSync: { session: Session; at: number } | null = null;
/** Sends what only this device has and brings what only the account has. Safe to repeat. */
export function syncRosterArchive(): Promise<ArchiveSync> {
  const session = requireSession();
  if (running?.session.isCurrent()) return running.result;
  const started = { session, result: syncSession(session).then((result) => { if (result.account && !result.missing) lastSync = { session, at: Date.now() }; return result; })
    .finally(() => { if (running === started) running = null; }) };
  running = started;
  return started.result;
}

/** Sends once more, at the user's request, what the account refused for its size. */
export async function retryRefusedRosters(): Promise<void> {
  const session = requireSession();
  await settled();
  for (const item of await withStore<StoredRoster[]>(session, 'readonly', (store) => store.getAll())) {
    if (item.refused) await withStore(session, 'readwrite', (store) => store.put({ ...item, refused: undefined }));
  }
}

/** Newest month first; files without a period last. Same month: file name, never a guessed revision order. */
async function readList(apart = false): Promise<ArchivedRoster[]> {
  const session = requireSession();
  const stored = await withStore<StoredRoster[]>(session, 'readonly', (store) => store.getAll());
  const ordinal = (item: ArchivedRoster) => (item.year && item.month ? item.year * 12 + item.month : 0);
  return stored.filter((item) => item.owner === session.owner && (item.removedRevision !== undefined) === apart)
    .map(({ pdf: _pdf, synced: _synced, removedRevision: _removed, refused: _refused, ...item }) => item)
    .sort((a, b) => ordinal(b) - ordinal(a) || a.fileName.localeCompare(b.fileName) || a.sha256.localeCompare(b.sha256));
}
/** Device and account together. `sync: false` reads only what is already on this device. */
export async function listArchivedRosters({ sync = true } = {}): Promise<ArchivedRoster[]> {
  if (sync && !(lastSync?.session.isCurrent() && Date.now() - lastSync.at < SYNC_INTERVAL)) {
    await syncRosterArchive().catch((error) => { if (['STALE_SESSION', 'AUTH_REQUIRED'].includes(error?.code)) throw error; });
  }
  return readList();
}

/** Copies kept only here because the file was removed on another device. Never part of the history. */
export const listRemovedRosters = (): Promise<ArchivedRoster[]> => readList(true);

/** Puts one of those copies back in the account, only at the user's request. */
export async function restoreRemovedRoster(sha256: string): Promise<void> {
  const session = requireSession();
  await settled();
  const stored = await withStore<StoredRoster | undefined>(session, 'readonly', (store) => store.get(sha256));
  if (!stored || stored.removedRevision === undefined) return;
  try { await authFetch(ROUTE, { method: 'POST', body: uploadBody(stored, stored.removedRevision) }); }
  catch (error) {
    assertCurrent(session);
    const removal = refusedRemoval(error);
    if (removal === undefined) throw new Error('Não consegui restaurar na sua conta. A cópia continua neste dispositivo.');
    await withStore(session, 'readwrite', (store) => store.put({ ...stored, removedRevision: removal }));
    throw new Error('A escala foi removida de novo em outro dispositivo. A cópia continua aqui; toque em Restaurar se ainda quiser recuperá-la.');
  }
  await withStore(session, 'readwrite', (store) => store.put({ ...stored, synced: true, removedRevision: undefined, refused: undefined }));
}

/** The archived bytes, checked against the hash they were stored under. */
export async function readArchivedPdf(sha256: string): Promise<Blob> {
  const session = requireSession();
  const stored = await withStore<StoredRoster | undefined>(session, 'readonly', (store) => store.get(sha256));
  if (!stored || stored.owner !== session.owner) throw new Error('Escala não encontrada neste dispositivo.');
  if (await sha256Hex(stored.pdf) !== sha256) throw new Error('O arquivo guardado está danificado.');
  return new Blob([stored.pdf], { type: 'application/pdf' });
}

export async function deleteArchivedRoster(sha256: string): Promise<void> {
  const session = requireSession();
  await settled(); // a sync in progress could put the file back
  const stored = await withStore<StoredRoster | undefined>(session, 'readonly', (store) => store.get(sha256));
  // The account goes first: a copy left there would come back on the next sync.
  if (stored?.synced) {
    try { await authFetch(`${ROUTE}/${sha256}`, { method: 'DELETE' }); }
    catch { assertCurrent(session); throw new Error('Não consegui remover da sua conta. Confira a conexão e tente de novo.'); }
  }
  await withStore(session, 'readwrite', (store) => store.delete(sha256));
}

/** Successful account erasure only. Takes the erased owner because the session may already be gone. */
export function eraseRosterArchive(ownerId: string | null | undefined): Promise<boolean> {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!owner) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.deleteDatabase(databaseName(owner));
      request.onsuccess = () => resolve(true);
      request.onerror = request.onblocked = () => resolve(false);
    } catch { resolve(false); }
  });
}
