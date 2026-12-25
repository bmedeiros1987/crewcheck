/**
 * History-only roster archive: the original PDF plus what the parser read from it.
 *
 * It is deliberately a separate store. /api/rosters keeps one row per account and month and
 * replaces it in place, startup reopens the newest import, and the calendar gives each day to
 * the last import. An old PDF sent down that path would become the active roster. Nothing here
 * writes to the active roster, its history, the calendar, Telegram, notices or the network, and
 * no active-roster reader looks at this store.
 *
 * Contents live only on this device, in one database per account.
 */
import { captureAuthSession, getStoredUser, getToken } from './authClient';
import { sha256Hex } from './fileSha256';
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
type StoredRoster = ArchivedRoster & { pdf: ArrayBuffer };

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
export const ARCHIVE_LIMITS = Object.freeze({ files: 500, pdfBytes: 10 * 1024 * 1024, zipBytes: 100 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 });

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
  return { ...roster, rawText: '', days: roster.days.map((day) => ({ ...day, rawText: '' })) };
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
  if (report.added) await navigator.storage?.persist?.().catch(() => false);
  return report;
}

/** Newest month first; files without a period last. Same month: file name, never a guessed revision order. */
export async function listArchivedRosters(): Promise<ArchivedRoster[]> {
  const session = requireSession();
  const stored = await withStore<StoredRoster[]>(session, 'readonly', (store) => store.getAll());
  const ordinal = (item: ArchivedRoster) => (item.year && item.month ? item.year * 12 + item.month : 0);
  return stored.filter((item) => item.owner === session.owner)
    .map(({ pdf: _pdf, ...item }) => item)
    .sort((a, b) => ordinal(b) - ordinal(a) || a.fileName.localeCompare(b.fileName) || a.sha256.localeCompare(b.sha256));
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
  await withStore(requireSession(), 'readwrite', (store) => store.delete(sha256));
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
