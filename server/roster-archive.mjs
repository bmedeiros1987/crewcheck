// Old rosters kept for reference in the owner's account. This store never reads or writes the
// active roster, the calendar, Telegram or notices; those have their own tables and routes.
import { createHash, randomUUID } from 'node:crypto';
import { createAccountDeletionOwnerGuard } from './account-deletion-owner.mjs';
import { createFinancialLedgerHandler } from './financial-ledger-route.mjs';
import { ledgerOwner } from './financial-ledger.mjs';
import { withProfileLocks } from './profile-locks.mjs';

export const ROSTER_ARCHIVE_PATH = '/api/platform/roster-archive';
export const ROSTER_ARCHIVE_LIMITS = Object.freeze({ pdfBytes: 4 * 1024 * 1024, rosterBytes: 1024 * 1024, files: 1000, accountBytes: 100 * 1024 * 1024 });
const BODY_BYTES = Math.ceil(ROSTER_ARCHIVE_LIMITS.pdfBytes * 4 / 3) + ROSTER_ARCHIVE_LIMITS.rosterBytes + 4096;

class ArchiveError extends Error {
  constructor(code, status = 400, details = {}) { super(code); this.code = code; this.status = status; this.details = details; }
}
const send = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
};
async function readJson(req) {
  const parts = []; let size = 0;
  for await (const part of req) {
    const bytes = Buffer.from(part); size += bytes.length;
    // The rest is read and dropped, within reason: answering mid-upload resets the connection and the app never sees the 413.
    if (size <= BODY_BYTES) parts.push(bytes);
    else if (parts.length) parts.length = 0;
    if (size > BODY_BYTES * 4) break;
  }
  if (size > BODY_BYTES) throw new ArchiveError('ARCHIVE_REQUEST_TOO_LARGE', 413);
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new ArchiveError('ARCHIVE_INVALID_INPUT'); }
}

/** Validates an upload; the hash is always computed here, never taken from the client. */
export function archiveInput(input) {
  const fileName = typeof input?.fileName === 'string' ? input.fileName.trim().slice(0, 255) : '';
  const pdf = typeof input?.pdf === 'string' ? Buffer.from(input.pdf, 'base64') : Buffer.alloc(0);
  const archivedAt = new Date(input?.archivedAt ?? NaN);
  if (!fileName || !pdf.length || !Number.isFinite(archivedAt.getTime())) throw new ArchiveError('ARCHIVE_INVALID_INPUT');
  if (pdf.length > ROSTER_ARCHIVE_LIMITS.pdfBytes) throw new ArchiveError('ARCHIVE_PDF_TOO_LARGE', 413);
  if (!pdf.subarray(0, 1024).includes('%PDF-')) throw new ArchiveError('ARCHIVE_NOT_A_PDF');
  const roster = input.roster ?? null, restore = input.restore ?? null;
  if (restore !== null && typeof restore !== 'string') throw new ArchiveError('ARCHIVE_INVALID_INPUT');
  if (roster !== null && (!Array.isArray(roster.days) || !roster.days.length)) throw new ArchiveError('ARCHIVE_INVALID_INPUT');
  const json = roster && JSON.stringify(roster);
  if (json && Buffer.byteLength(json) > ROSTER_ARCHIVE_LIMITS.rosterBytes) throw new ArchiveError('ARCHIVE_ROSTER_TOO_LARGE', 413);
  const { year, month } = roster || {};
  const dated = Number.isInteger(year) && year >= 2000 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12;
  return { sha256: createHash('sha256').update(pdf).digest('hex'), fileName, size: pdf.length, year: dated ? year : null, month: dated ? month : null, archivedAt, roster: json, pdf, restore };
}

// Names one removal, compared only for equality. A removed row has no reading, so its roster column holds
// a random name instead: an instant could repeat. Rows removed before that existed fall back to deleted_at,
// which stops being accepted as soon as they are restored, because the next removal gets a random name.
const REVISION = "IF(deleted_at IS NULL,NULL,COALESCE(JSON_UNQUOTE(JSON_EXTRACT(roster,'$.removal')),DATE_FORMAT(deleted_at,'%Y%m%d%H%i%s%f'))) AS revision";
const ITEM = 'sha256,file_name,size,roster_year,roster_month,archived_at';
const item = (row) => ({ sha256: row.sha256, fileName: row.file_name, size: Number(row.size), year: row.roster_year, month: row.roster_month, archivedAt: new Date(row.archived_at).toISOString() });

export function createRosterArchiveStore(db, identity) {
  const ownerId = ledgerOwner(identity), publicId = identity?.publicId;
  if (typeof publicId !== 'string' || !publicId) throw new ArchiveError('ARCHIVE_OWNER_REQUIRED', 403);
  const locked = (owner, action) => {
    if (owner !== ownerId) throw new ArchiveError('ARCHIVE_OWNER_REQUIRED', 403);
    return withProfileLocks(db, [owner], action, { expectedPublicId: publicId });
  };
  return {
    async list(owner) {
      return locked(owner, async (client) => {
        const { rows } = await client.query(`SELECT ${ITEM},${REVISION} FROM crewcheck_roster_archive WHERE owner_id=$1 ORDER BY sha256`, [owner]);
        const removed = rows.filter((row) => row.revision);
        return { items: rows.filter((row) => !row.revision).map(item), removed: removed.map((row) => row.sha256), revisions: Object.fromEntries(removed.map((row) => [row.sha256, row.revision])) };
      });
    },
    async read(owner, sha256) {
      return locked(owner, async (client) => {
        const { rows } = await client.query(`SELECT ${ITEM},roster,pdf FROM crewcheck_roster_archive WHERE owner_id=$1 AND sha256=$2 AND deleted_at IS NULL`, [owner, sha256]);
        if (!rows.length) throw new ArchiveError('ARCHIVE_NOT_FOUND', 404);
        return { ...item(rows[0]), roster: rows[0].roster, pdf: Buffer.from(rows[0].pdf).toString('base64') };
      });
    },
    // The profile lock is the first lock of account erasure too: an upload cannot outlive the account.
    async add(owner, entry) {
      return locked(owner, async (client) => {
        const { rows } = await client.query(`SELECT sha256,size,${REVISION} FROM crewcheck_roster_archive WHERE owner_id=$1 FOR UPDATE`, [owner]);
        const live = rows.filter((row) => !row.revision);
        if (live.some((row) => row.sha256 === entry.sha256)) return false;
        // Only an explicit restore that names the current removal undoes it. A plain upload never does,
        // and neither does a restore meant for an earlier removal.
        const removed = rows.find((row) => row.revision && row.sha256 === entry.sha256);
        if (removed && entry.restore !== removed.revision) throw new ArchiveError('ARCHIVE_REMOVED', 409, { revision: removed.revision });
        if (live.length >= ROSTER_ARCHIVE_LIMITS.files || live.reduce((sum, row) => sum + Number(row.size), entry.size) > ROSTER_ARCHIVE_LIMITS.accountBytes) throw new ArchiveError('ARCHIVE_FULL', 409);
        await client.query(`INSERT INTO crewcheck_roster_archive(owner_id,sha256,file_name,size,roster_year,roster_month,archived_at,roster,pdf) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON DUPLICATE KEY UPDATE file_name=VALUES(file_name),roster_year=VALUES(roster_year),roster_month=VALUES(roster_month),archived_at=VALUES(archived_at),roster=VALUES(roster),pdf=VALUES(pdf),deleted_at=NULL`,
          [owner, entry.sha256, entry.fileName, entry.size, entry.year, entry.month, entry.archivedAt, entry.roster, entry.pdf]);
        return true;
      });
    },
    async remove(owner, sha256) {
      return locked(owner, (client) => client.query('UPDATE crewcheck_roster_archive SET deleted_at=CURRENT_TIMESTAMP(3),roster=$3,pdf=NULL WHERE owner_id=$1 AND sha256=$2 AND deleted_at IS NULL', [owner, sha256, JSON.stringify({ removal: randomUUID() })]));
    },
  };
}

/** Account erasure only. Runs in the caller's transaction, after its profile lock. */
export const rosterArchiveErasureStatements = (owner) => [['DELETE FROM crewcheck_roster_archive WHERE owner_id=$1', [owner]]];

export function createRosterArchiveHandler({ identityProvider, poolProvider, enabled = () => process.env.CREWCHECK_ROSTER_ARCHIVE_ENABLED !== 'false' }) {
  return async (req, res, url) => {
    if (url.pathname !== ROSTER_ARCHIVE_PATH && !url.pathname.startsWith(`${ROSTER_ARCHIVE_PATH}/`)) return false;
    try {
      const identity = await identityProvider(req);
      const owner = ledgerOwner(identity);
      // Uploads and removals need the app's bearer token; a cookie alone never authorizes them.
      if (req.method !== 'GET' && !/^Bearer\s+\S+$/i.test(req.headers.authorization || '')) throw new ArchiveError('ARCHIVE_TOKEN_REQUIRED', 403);
      if (!enabled()) throw new ArchiveError('ARCHIVE_DISABLED', 503);
      const sha256 = url.pathname.slice(ROSTER_ARCHIVE_PATH.length + 1);
      if (sha256 && !/^[0-9a-f]{64}$/.test(sha256)) throw new ArchiveError('ARCHIVE_NOT_FOUND', 404);
      const db = await poolProvider();
      if (!db) throw new ArchiveError('ARCHIVE_UNAVAILABLE', 503);
      const store = createRosterArchiveStore(db, identity), action = `${req.method} ${sha256 ? 'item' : 'list'}`;
      if (action === 'GET list') send(res, 200, { ok: true, ...await store.list(owner) });
      else if (action === 'GET item') send(res, 200, { ok: true, item: await store.read(owner, sha256) });
      else if (action === 'POST list') {
        const entry = archiveInput(await readJson(req));
        const added = await store.add(owner, entry);
        send(res, added ? 201 : 200, { ok: true, added, sha256: entry.sha256 });
      } else if (action === 'DELETE item') { await store.remove(owner, sha256); send(res, 200, { ok: true }); }
      else throw new ArchiveError('METHOD_NOT_ALLOWED', 405);
    } catch (error) {
      const known = Number.isInteger(error?.status), missing = error?.code === 'ER_NO_SUCH_TABLE';
      send(res, known ? error.status : 503, { ok: false, code: known ? error.code || 'ARCHIVE_OWNER_REQUIRED' : missing ? 'ARCHIVE_MIGRATION_REQUIRED' : 'ARCHIVE_UNAVAILABLE', ...(known && error.details) });
    }
    return true;
  };
}

/** Same identity and pool as the financial ledger, whose handler keeps every other path.
 *  The platform calls this before deleting an account: the guard answers only to refuse. */
export function createOwnerRecordHandlers(options) {
  const archive = createRosterArchiveHandler({ identityProvider: options.identityProvider, poolProvider: options.poolProvider });
  const ledger = createFinancialLedgerHandler(options);
  const deletionOwner = createAccountDeletionOwnerGuard({ identityProvider: options.identityProvider });
  return async (req, res, url) => await deletionOwner(req, res, url) || await archive(req, res, url) || ledger(req, res, url);
}
