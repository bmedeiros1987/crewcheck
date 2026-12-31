import { createHash } from 'node:crypto';
import { createOwnerGenerationFence } from './owner-generation-fence.mjs';
import { dbPool, hasMainSessionClaims, matchesSessionProfile, requestToken, verifyJwt } from './v139/common.mjs';

const normalize = value => String(value || '').trim().toLowerCase();
const failure = (status, code) => Object.assign(new Error(code), { status, code });
function snapshotRecord(raw) {
  if (typeof raw === 'string') { try { return JSON.parse(raw); } catch { return null; } }
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
}
function snapshotDigest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** A request generation may outlive the legacy dispatch check; never trust a
 * verified token alone to authorize a later Concierge read or write. Durable
 * snapshot reads bypass the email-only disk cache, which can survive erasure.
 * No migration, external provider or persistent lock is performed by a read. */
export function createRadarConciergeFence(req, expectedEmail, dependencies = {}) {
  const db = dependencies.db || dbPool;
  const payload = Object.freeze({ ...(dependencies.verify || verifyJwt)((dependencies.token || requestToken)(req)) });
  const email = normalize(expectedEmail);
  if (payload?.aud === 'crewcheck-visitor' || payload?.role === 'visitor') throw failure(403, 'ROSTER_OWNER_MISMATCH');
  if (!hasMainSessionClaims(payload) || normalize(payload.email) !== email) throw failure(401, 'AUTH_REQUIRED');
  const key = `snapshot:${email}`;
  const owner = createOwnerGenerationFence({db, verify:()=>payload, token:()=>null}).fromRequest(req);
  async function database() {
    const pool = await db();
    if (!pool) throw failure(503, 'DATABASE_OFFLINE');
    return pool;
  }
  async function current() {
    if (!hasMainSessionClaims(payload)) return false;
    const pool = await database();
    const [rows] = await pool.query('SELECT email,public_id FROM crewcheck_platform_profiles WHERE email=? AND BINARY public_id=BINARY ? LIMIT 1', [email,payload.sub]);
    return matchesSessionProfile(payload, rows?.[0]);
  }
  async function loadRecord(stateKey) {
    if (!hasMainSessionClaims(payload)) throw failure(401,'AUTH_REQUIRED');
    const pool = await database();
    const [rows] = await pool.query('SELECT p.email,p.public_id,s.payload FROM crewcheck_platform_profiles p LEFT JOIN crewcheck_telegram_state s ON s.state_key=? WHERE p.email=? AND BINARY p.public_id=BINARY ? LIMIT 1', [stateKey,email,payload.sub]);
    const row = rows?.[0];
    if (!matchesSessionProfile(payload,row)) throw failure(401,'AUTH_REQUIRED');
    const record = snapshotRecord(row.payload);
    if (!record || record.ownerGeneration !== payload.sub || normalize(record.email) !== email) return null;
    return record;
  }
  async function loadSnapshot() {
    const snapshot = await loadRecord(key);
    return snapshot ? {snapshot,revision:snapshotDigest(snapshot)} : null;
  }
  async function loadLink() {
    const link = await loadRecord(`link-email:${email}`);
    return link?.chatId && normalize(link.email) === email ? link : null;
  }
  /** Update only the same existing snapshot, under the profile lock also used
   * for account erasure. Never insert or revive a deleted snapshot. */
  async function writeSnapshot(revision, project, allowCreate = false) {
    if (!hasMainSessionClaims(payload) || (!allowCreate && !revision) || typeof project !== 'function') return null;
    try {
      return await owner.withOwnerLock(async tx => {
        const proof = await tx.read(key);
        if (proof.status !== 'current' && !(allowCreate && proof.status === 'absent')) return null;
        const snapshot = proof.value;
        if (!allowCreate && snapshotDigest(snapshot) !== revision) return null;
        const next = project(snapshot || {});
        if (!next || normalize(next.key || next.email) !== email || normalize(next.email) !== email) return null;
        return proof.status === 'current' ? tx.replace(key,next) : tx.create(key,next);
      });
    } catch (error) {
      if (error?.status === 401 || error?.status === 409) return null;
      throw error;
    }
  }
  async function saveSnapshot(revision, project) { return Boolean(await writeSnapshot(revision,project)); }
  // Preference-only app writes may create the initial snapshot, but never
  // revive another generation's data. Same profile lock serializes erasure.
  async function savePreferences(project) { return writeSnapshot(null,project,true); }
  async function saveRoster(project) { return writeSnapshot(null,project,true); }
  async function deleteSnapshot() {
    return owner.withOwnerLock(async tx=>{
      const proof=await tx.read(key);
      if(proof.status==='absent') return true;
      if(proof.status!=='current') throw failure(409,'OWNER_STATE_CONFLICT');
      await tx.remove(key);return true;
    });
  }
  return { current, loadSnapshot, loadLink, saveSnapshot, savePreferences, saveRoster, deleteSnapshot, generation:payload.sub };
}
